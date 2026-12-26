package expo.modules.workspacerunner

import android.content.Context
import android.net.Uri
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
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
  private val metadata = JSONObject(context.assets.open("workspace-runner.json").bufferedReader().use { it.readText() })
  val hosts: JSONArray = metadata.getJSONArray("hosts")

  init { require(hosts.length() > 0) }

  fun configuration(context: Context): Any? {
    val build = context.packageManager.getPackageInfo(context.packageName, 0).longVersionCode
    metadata.remove("hosts")
    metadata.put("host", "android-v8")
    metadata.put("privateRoot", Uri.fromFile(root).toString())
    metadata.put("fingerprint", "$build/${Build.FINGERPRINT}")
    return toBridge(metadata)
  }
}

class WorkspaceRunnerModule : Module() {
  private val lock = Any()
  private var active: String? = null
  private var worker: Thread? = null
  private var activeEngine: WorkspaceV8? = null
  private var cancelledBeforeStart: String? = null
  private var disposed = false

  override fun definition() = ModuleDefinition {
    Name("WorkspaceRunner")
    Function("configuration") {
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < 37 || !Build.SUPPORTED_ABIS.contains("arm64-v8a")) null
      else runCatching { Channel(context).configuration(context) }.getOrNull()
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
        if (active == id) interrupt() else cancelledBeforeStart = id
      }
    }
    OnDestroy {
      synchronized(lock) {
        disposed = true
        interrupt()
      }
    }
  }

  private fun interrupt() {
    worker?.interrupt()
    activeEngine?.cancel()
  }

  private fun launch(id: String, mode: String, installation: Fields, operation: Fields?, promise: Promise) {
    val context = appContext.reactContext
    synchronized(lock) {
      if (context == null || active != null || disposed || cancelledBeforeStart == id) {
        promise.reject("ERR_WORKSPACE_UNAVAILABLE", "Workspace operation unavailable", null)
        return
      }
      active = id
      cancelledBeforeStart = null
      val thread = Thread({
        val result = runCatching {
          val channel = Channel(context)
          val engine = WorkspaceV8()
          synchronized(lock) { activeEngine = engine }
          WorkspaceFiles(channel.root, channel.hosts).use {
            toBridge(it.run(engine, mode, JSONObject(installation), operation?.let { fields -> JSONObject(fields) }))
          }
        }
        synchronized(lock) {
          activeEngine = null
          worker = null
          active = null
        }
        result.fold({ promise.resolve(it) }, {
          promise.reject("ERR_WORKSPACE_OPERATION", "Workspace operation failed", null)
        })
      }, "WorkspaceRunner")
      worker = thread
      thread.start()
    }
  }
}
