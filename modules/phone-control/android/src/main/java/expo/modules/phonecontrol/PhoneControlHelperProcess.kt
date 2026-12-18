package expo.modules.phonecontrol

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.AttributionSource
import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.ProviderInfo
import android.os.Binder
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.os.Process
import android.system.Os
import android.util.Log
import java.io.File
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Proxy
import kotlin.system.exitProcess

/**
 * Persistent shell-UID helper process (uid 2000).
 *
 * Stays alive across Cherry process restarts: when Cherry dies, it releases displays/audio/clipboard
 * cleanly, watches Cherry's UID via ActivityManager, and re-delivers its Binder with the rotated
 * resume nonce as soon as Cherry comes back.
 */
@SuppressLint("NewApi")
object PhoneControlHelperProcess {
  private const val TAG = "CherryPhoneHelper"
  private const val USER_RANGE = 100_000
  private const val SHELL_PACKAGE = "com.android.shell"
  private val RETRY_DELAYS_MS = longArrayOf(0L, 1_000L, 3_000L, 10_000L)

  @JvmStatic
  fun main(args: Array<String>) {
    if (Build.VERSION.SDK_INT < 31 || args.size != 3 ||
      !PhoneControlProtocol.packagePattern.matches(args[0]) ||
      !PhoneControlProtocol.certPinPattern.matches(args[2])
    ) exitProcess(2)
    val packageName = args[0]
    val appUid = args[1].toIntOrNull()?.takeIf { it % USER_RANGE in 10_000..19_999 } ?: exitProcess(2)
    val certPin = args[2]
    try {
      val launchNonce = readNonce() ?: exitProcess(2)
      // Re-exec before opening Binder: changing Linux uid cannot change an existing Binder identity.
      if (Process.myUid() == 0) {
        relaunchAsShell(packageName, appUid, certPin, launchNonce)
      }
      check(Process.myUid() == Process.SHELL_UID)
      Looper.prepareMainLooper()
      val context = shellContext()
      val service = PhoneControlShellService(context, appUid, packageName)
      service.recoverMuted()
      val helper = PersistentHelper(context, service, packageName, appUid, certPin)
      helper.start(launchNonce)
      Looper.loop()
    } catch (error: Exception) {
      Log.e(TAG, "Helper startup failed", error)
      exitProcess(1)
    }
  }

  private fun relaunchAsShell(packageName: String, appUid: Int, certPin: String, nonce: String): Nothing {
    Os.setgid(Process.SHELL_UID)
    Os.setuid(Process.SHELL_UID)
    val child = ProcessBuilder(
      "setsid",
      "app_process",
      "/system/bin",
      "--nice-name=${PhoneControlProtocol.processName(packageName)}",
      PhoneControlProtocol.HELPER_CLASS,
      packageName,
      appUid.toString(),
      certPin,
    )
      .redirectOutput(File("/dev/null"))
      .redirectError(File("/dev/null"))
      .start()
    child.outputStream.use { output ->
      output.write("$nonce\n".toByteArray(Charsets.US_ASCII))
      output.flush()
    }
    exitProcess(0)
  }

  private fun readNonce(): String? = System.`in`.buffered().use { input ->
    val bytes = ByteArray(64)
    for (index in bytes.indices) {
      val next = input.read()
      if (next < 0 || next == '\n'.code) return null
      bytes[index] = next.toByte()
    }
    if (input.read() != '\n'.code) return null
    String(bytes, Charsets.US_ASCII).takeIf(PhoneControlProtocol.noncePattern::matches)
  }

  @SuppressLint("PrivateApi")
  private fun shellContext(): Context {
    val activityThread = Class.forName("android.app.ActivityThread")
    val thread = activityThread.getMethod("systemMain").invoke(null)
    val system = activityThread.getMethod("getSystemContext").invoke(thread) as Context
    return system.createPackageContext(SHELL_PACKAGE, 0)
  }

  private class PersistentHelper(
    private val context: Context,
    private val service: PhoneControlShellService,
    private val packageName: String,
    private val appUid: Int,
    private val certPin: String,
  ) {
    private val authority = PhoneControlProtocol.authority(packageName)
    private val userId = appUid / USER_RANGE
    private val worker = Handler(HandlerThread("cherry-helper-handoff").apply { start() }.looper)
    private var nextNonce: String? = null
    private var appToken: IBinder? = null
    private var retrying = false

    private enum class Outcome { Accepted, Rejected, Failed }

    fun start(launchNonce: String) {
      worker.post {
        when (deliver(launchNonce)) {
          Outcome.Accepted -> {
            killOtherInstances()
            watchUid()
          }
          Outcome.Rejected -> exitProcess(0)
          Outcome.Failed -> exitProcess(1)
        }
      }
    }

    @Suppress("DEPRECATION")
    @SuppressLint("PrivateApi", "DiscouragedPrivateApi")
    private fun deliver(nonce: String?): Outcome {
      if (nonce == null) return Outcome.Rejected
      if (!signedAsPinned()) {
        Log.e(TAG, "$packageName is missing or signature changed; exiting")
        runCatching { service.releaseAllInternal() }
        exitProcess(0)
      }
      val manager = runCatching {
        ActivityManager::class.java.getMethod("getService").invoke(null)
      }.getOrNull() ?: return Outcome.Failed
      val api = Class.forName("android.app.IActivityManager")
      val externalToken = Binder()
      val holder = runCatching {
        api.getMethod(
          "getContentProviderExternal",
          String::class.java,
          Integer.TYPE,
          IBinder::class.java,
          String::class.java,
        ).invoke(manager, authority, userId, externalToken, TAG)
      }.getOrNull() ?: return Outcome.Failed

      try {
        val providerInfo = holder.javaClass.getField("info").get(holder) as? ProviderInfo ?: return Outcome.Rejected
        val apk = providerInfo.applicationInfo.sourceDir
        val expectedApk = System.getenv("CLASSPATH") ?: System.getProperty("java.class.path")
        if (providerInfo.packageName != packageName || providerInfo.applicationInfo.uid != appUid || apk != expectedApk) {
          return Outcome.Rejected
        }
        val archive = context.packageManager.getPackageArchiveInfo(apk, PackageManager.GET_SIGNING_CERTIFICATES)
          ?: return Outcome.Rejected
        if (archive.packageName != packageName || archive.signerFingerprint() != certPin) {
          return Outcome.Rejected
        }

        val provider = holder.javaClass.getField("provider").get(holder) ?: return Outcome.Failed
        val call = Class.forName("android.content.IContentProvider").getMethod(
          "call",
          AttributionSource::class.java,
          String::class.java,
          String::class.java,
          String::class.java,
          Bundle::class.java,
        )
        val caller = AttributionSource.Builder(Process.SHELL_UID).setPackageName(SHELL_PACKAGE).build()
        val extras = Bundle().apply {
          putBinder("shell", service.asBinder())
          putString("nonce", nonce)
          putInt("pid", Process.myPid())
          putString("apk", apk)
          putString("certSha256", certPin)
        }
        val reply = call.invoke(provider, caller, authority, "attach", null, extras) as? Bundle
        val token = reply?.getBinder("appDeathToken") ?: return Outcome.Rejected
        nextNonce = reply.getString("nextNonce")
        appToken = token
        service.markClientAttached()
        try {
          token.linkToDeath({ worker.post { onAppDied(token) } }, 0)
        } catch (_: Throwable) {
          worker.post { onAppDied(token) }
        }
        Log.i(TAG, "Helper attached to $packageName")
        return Outcome.Accepted
      } catch (error: Throwable) {
        Log.w(TAG, "Helper handoff failed", error)
        return Outcome.Failed
      } finally {
        runCatching {
          api.getMethod(
            "removeContentProviderExternalAsUser",
            String::class.java,
            IBinder::class.java,
            Integer.TYPE,
          ).invoke(manager, authority, externalToken, userId)
        }
      }
    }

    private fun onAppDied(token: IBinder) {
      if (appToken !== token) return
      appToken = null
      runCatching { service.releaseAllInternal() }.onFailure { Log.w(TAG, "Cleanup on app death failed", it) }
      if (!installed()) {
        Log.i(TAG, "$packageName uninstalled; exiting helper")
        exitProcess(0)
      }
      Log.i(TAG, "$packageName process exited; keeping shell helper alive for re-attach")
    }

    @SuppressLint("PrivateApi", "DiscouragedPrivateApi")
    private fun watchUid() {
      runCatching {
        val manager = ActivityManager::class.java.getDeclaredConstructor(Context::class.java, Handler::class.java)
          .apply { isAccessible = true }.newInstance(context, worker)
        val listenerClass = Class.forName("android.app.ActivityManager\$OnUidImportanceListener")
        val listener = Proxy.newProxyInstance(PhoneControlHelperProcess::class.java.classLoader, arrayOf(listenerClass)) { proxy, method, args ->
          when (method.name) {
            "onUidImportance" -> {
              val uid = args[0] as Int
              val importance = args[1] as Int
              if (uid == appUid && importance != ActivityManager.RunningAppProcessInfo.IMPORTANCE_GONE) {
                worker.post { if (appToken == null && !retrying) redeliver(0) }
              }
              null
            }
            "hashCode" -> System.identityHashCode(proxy)
            "equals" -> proxy === args?.getOrNull(0)
            "toString" -> "CherryHelperUidListener"
            else -> null
          }
        }
        ActivityManager::class.java.getMethod("addOnUidImportanceListener", listenerClass, Int::class.javaPrimitiveType)
          .invoke(manager, listener, ActivityManager.RunningAppProcessInfo.IMPORTANCE_CACHED)
      }.onFailure { Log.w(TAG, "UID watcher unavailable; app will re-launch helper if needed", it) }
    }

    private fun redeliver(attempt: Int) {
      if (appToken != null) return
      when (deliver(nextNonce)) {
        Outcome.Accepted -> retrying = false
        Outcome.Rejected -> exitProcess(0)
        Outcome.Failed -> {
          retrying = attempt + 1 < RETRY_DELAYS_MS.size
          if (retrying) {
            worker.postDelayed({ redeliver(attempt + 1) }, RETRY_DELAYS_MS[attempt + 1])
          }
        }
      }
    }

    @SuppressLint("DiscouragedPrivateApi")
    private fun signedAsPinned(): Boolean = runCatching {
      val pm = context.packageManager
      val flags = signingCertificateFlags()
      val info = if (userId == 0) pm.getPackageInfo(packageName, flags)
      else pm.javaClass.getMethod("getPackageInfoAsUser", String::class.java, Int::class.javaPrimitiveType, Int::class.javaPrimitiveType)
        .invoke(pm, packageName, flags, userId) as PackageInfo
      info.applicationInfo?.uid == appUid && info.signerFingerprint() == certPin
    }.getOrDefault(false)

    @SuppressLint("DiscouragedPrivateApi")
    private fun installed(): Boolean = runCatching {
      context.packageManager.javaClass
        .getMethod("getPackageUidAsUser", String::class.java, Int::class.javaPrimitiveType, Int::class.javaPrimitiveType)
        .invoke(context.packageManager, packageName, 0, userId)
      true
    }.getOrElse { error ->
      val cause = (error as? InvocationTargetException)?.targetException ?: error
      cause !is PackageManager.NameNotFoundException
    }

    private fun killOtherInstances() {
      val me = Process.myPid()
      val name = PhoneControlProtocol.processName(packageName)
      File("/proc").listFiles()?.forEach { dir ->
        val pid = dir.name.toIntOrNull() ?: return@forEach
        if (pid == me) return@forEach
        val cmdline = runCatching { File(dir, "cmdline").readBytes() }.getOrNull() ?: return@forEach
        val argv0 = String(cmdline.takeWhile { it != 0.toByte() }.toByteArray())
        if (argv0 == name) {
          Log.i(TAG, "Stopping older helper pid=$pid")
          Process.killProcess(pid)
        }
      }
    }
  }
}
