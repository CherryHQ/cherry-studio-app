package expo.modules.workspacerunner

import android.app.ActivityManager
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.util.Log
import com.caoccao.javet.interop.loader.JavetLibLoader
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject

private typealias Fields = Map<String, Any?>

private fun toBridge(value: Any?): Any? = when (value) {
  null, JSONObject.NULL -> null
  is JSONArray -> (0 until value.length()).map { toBridge(value.get(it)) }
  is JSONObject -> value.keys().asSequence().associateWith { toBridge(value.get(it)) }
  else -> value
}

private class Channel(context: Context) {
  val root = File(context.noBackupFilesDir.canonicalFile, "workspace-runtime")
  val bundledRoot = File(root, "bundled")
  private val metadata = JSONObject(context.assets.open("workspace-runner.json").bufferedReader().use { it.readText() })
  val hosts: JSONArray = metadata.getJSONArray("hosts")

  init { require(hosts.length() > 0) }

  // Android assets can be compressed. Publish a seekable copy for the disk reader.
  fun restoreBundledAsset(context: Context, hash: String) {
    val digests = metadata.getJSONObject("bundle").getJSONArray("digests")
    require(hash.matches(Regex("[a-f0-9]{64}")) && (0 until digests.length()).any { digests.getString(it) == hash })
    require(bundledRoot.canonicalFile == bundledRoot && (bundledRoot.mkdirs() || bundledRoot.isDirectory))
    val target = File(bundledRoot, hash)
    val temp = File.createTempFile(hash, ".part", bundledRoot)
    try {
      context.assets.open("CherryWorkspace.bundle/$hash").use { input ->
        FileOutputStream(temp).use { output ->
          input.copyTo(output, 128 * 1024)
          output.fd.sync()
        }
      }
      Files.move(temp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    } finally {
      temp.delete()
    }
  }

  fun configuration(): Any? {
    metadata.remove("hosts")
    metadata.put("host", "android-v8")
    metadata.put("environmentVersion", 1)
    metadata.put("projectProtocol", 3)
    metadata.put("verifiesImages", true)
    metadata.put("snapshotVersion", 1)
    metadata.put("privateRoot", Uri.fromFile(root).toString())
    metadata.put("bundledRoot", Uri.fromFile(bundledRoot).toString())
    metadata.put("fingerprint", "${JavetLibLoader.LIB_VERSION}/${Build.FINGERPRINT}")
    return toBridge(metadata)
  }
}

class WorkspaceRunnerModule : Module() {
  private val lock = Any()
  private val executor = Executors.newSingleThreadExecutor { task -> Thread(task, "WorkspaceRunner") }
  private var application: Context? = null
  private var active: String? = null
  private var worker: Thread? = null
  private var reply: Pair<String, CompletableFuture<String>>? = null
  private var activeEngine: WorkspaceV8? = null
  // Accessed only on the serial engine executor.
  private var lastRelease: String? = null
  private var cancelledBeforeStart: String? = null
  private var disposed = false

  @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
  private val memoryCallbacks = object : ComponentCallbacks2 {
    override fun onConfigurationChanged(newConfig: Configuration) {}
    override fun onLowMemory() = releaseWorkspace("memory")
    override fun onTrimMemory(level: Int) {
      when {
        level in ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW..ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL ->
          releaseWorkspace("memory")
        level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN -> releaseWorkspace("memory", onlyIfLow = true)
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("WorkspaceRunner")
    Events("onWorkspaceRequest")
    Function("startGit") { key: String, url: String, headers: Map<String, String>, length: Double ->
      synchronized(lock) {
        val engine = activeEngine
        if (disposed || reply?.first != key || worker?.isInterrupted != false ||
          engine == null || !engine.expectsGit || engine.git != null) false
        else {
          val stream = WorkspaceGit(url, headers, length.toLong())
          engine.git = stream
          stream.start()
          true
        }
      }
    }
    Function("reply") { key: String, response: String ->
      synchronized(lock) { reply?.takeIf { it.first == key }?.second?.complete(response) }
      Unit
    }
    Function("configuration") {
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < 37 || !Build.SUPPORTED_ABIS.contains("arm64-v8a")) null
      else runCatching { Channel(context).configuration() }.getOrNull()
    }
    Function("memoryInfo") {
      memoryInfo(appContext.reactContext)?.let { info ->
        val available = if (info.lowMemory) 0L else (info.availMem - info.threshold).coerceAtLeast(0L)
        mapOf("totalMiB" to (info.totalMem shr 20).toInt(), "availableMiB" to (available shr 20).toInt())
      }
    }
    AsyncFunction("restoreBundledAsset") { hash: String ->
      val context = checkNotNull(appContext.reactContext)
      Channel(context).restoreBundledAsset(context, hash)
    }
    AsyncFunction("prepare") { id: String, installation: Fields, promise: Promise ->
      launch(id, "prepare", installation, null, promise)
    }
    AsyncFunction("probe") { id: String, installation: Fields, promise: Promise ->
      launch(id, "probe", installation, null, promise)
    }
    AsyncFunction("execute") { id: String, installation: Fields, operation: Fields, promise: Promise ->
      launch(id, "execute", installation, operation, promise)
    }
    Function("cancel") { id: String ->
      synchronized(lock) {
        if (active == id && worker != null) interrupt() else cancelledBeforeStart = id
      }
    }
    Function("releaseWorkspace") { releaseWorkspace() }
    OnDestroy {
      synchronized(lock) {
        disposed = true
        application?.unregisterComponentCallbacks(memoryCallbacks)
        interrupt()
        if (activeEngine != null) executor.execute { discardEngine() }
        executor.shutdown()
      }
    }
  }

  private fun exchange(id: String, request: String): String {
    val key = UUID.randomUUID().toString()
    val pending = CompletableFuture<String>()
    synchronized(lock) {
      check(!disposed && active == id && !Thread.currentThread().isInterrupted)
      reply = key to pending
    }
    try {
      sendEvent("onWorkspaceRequest", mapOf("id" to id, "key" to key, "request" to request))
      // Only the dedicated Wasm worker waits. Cancellation interrupts get().
      return pending.get(11, TimeUnit.MINUTES)
    } finally {
      synchronized(lock) { reply = null }
    }
  }

  private fun interrupt() {
    worker?.let {
      it.interrupt()
      activeEngine?.git?.close()
      activeEngine?.cancel()
    }
  }

  private fun memoryInfo(context: Context?): ActivityManager.MemoryInfo? = runCatching {
    val manager = checkNotNull(context?.getSystemService(ActivityManager::class.java))
    ActivityManager.MemoryInfo().also { manager.getMemoryInfo(it) }
  }.getOrNull()

  private fun lowMemory(): Boolean = memoryInfo(application)?.lowMemory ?: true

  // Queue release behind the current commit and ahead of the next dispatch. Never close V8 on the UI thread.
  private fun releaseWorkspace(reason: String = "explicit", onlyIfLow: Boolean = false) {
    synchronized(lock) {
      if (disposed || (active == null && activeEngine == null)) return
      executor.execute {
        if (!onlyIfLow || lowMemory()) discardEngine(reason)
      }
    }
  }

  private fun discardEngine(reason: String? = null) {
    val engine = synchronized(lock) { activeEngine.also { activeEngine = null } }
    if (engine != null) lastRelease = reason
    runCatching { engine?.close() }.onFailure { Log.w("WorkspaceRunner", "Failed to close workspace engine") }
  }

  private fun launch(id: String, mode: String, installation: Fields, operation: Fields?, promise: Promise) {
    val context = appContext.reactContext
    synchronized(lock) {
      if (context == null || active != null || disposed || cancelledBeforeStart == id) {
        promise.reject("ERR_WORKSPACE_UNAVAILABLE", "Workspace operation unavailable", null)
        return
      }
      if (application == null) {
        application = context.applicationContext.also { it.registerComponentCallbacks(memoryCallbacks) }
      }
      active = id
      cancelledBeforeStart = null
      executor.execute {
        var reusable = false
        val result = runCatching {
          synchronized(lock) {
            check(!disposed && cancelledBeforeStart != id)
            worker = Thread.currentThread()
          }
          val channel = Channel(context)
          val retained = synchronized(lock) { activeEngine }
          val restart = if (retained != null) "checkpoint" else lastRelease
          lastRelease = null
          val engine = retained ?: WorkspaceV8().also {
            synchronized(lock) { activeEngine = it }
          }
          WorkspaceFiles(channel.root, channel.bundledRoot, channel.hosts, context.filesDir.canonicalFile) { hash ->
            channel.restoreBundledAsset(context, hash)
          }.use { files ->
            if (operation?.get("connection") != null) {
              engine.expectsGit = operation["connection"] == "git"
              engine.exchange = WorkspaceV8.Exchange { message ->
                val request = if (message == "git-response") checkNotNull(engine.git).head() else message
                exchange(id, request)
              }
            }
            val value = try {
              files.run(engine, mode, JSONObject(installation), operation?.let { JSONObject(it) })
            } finally {
              engine.expectsGit = false
              engine.exchange = null
              engine.closeGit()
            }
            reusable = files.canResume()
            val lifecycle = (value as? JSONObject)?.optJSONObject("lifecycle")
            if (restart != null && lifecycle != null && lifecycle.optString("kernel") != "resumed") {
              lifecycle.put("restart", restart)
            }
            toBridge(value)
          }
        }
        val interrupted = synchronized(lock) {
          worker = null
          active = null
          Thread.interrupted() || disposed
        }
        if (result.isFailure || !reusable || interrupted) discardEngine()
        else if (lowMemory()) discardEngine("memory")
        result.fold({ promise.resolve(it) }, {
          promise.reject("ERR_WORKSPACE_OPERATION", "Workspace operation failed", null)
        })
        // No command can run on the engine until this serial worker returns.
        activeEngine?.collectIdle()
      }
    }
  }
}
