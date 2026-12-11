package expo.modules.phonecontrol

import android.app.ActivityManager
import android.content.AttributionSource
import android.content.Context
import android.content.pm.PackageManager
import android.content.pm.ProviderInfo
import android.os.Binder
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.Looper
import android.os.Process
import android.system.Os
import android.util.Log
import java.io.File
import kotlin.system.exitProcess

object PhoneControlHelperProcess {
  @JvmStatic
  @Suppress("DEPRECATION")
  fun main(args: Array<String>) {
    if (Build.VERSION.SDK_INT < 31 || args.size != 3 || !PhoneControlProtocol.packagePattern.matches(args[0]) ||
      !PhoneControlProtocol.noncePattern.matches(args[2])) exitProcess(2)
    val appUid = args[1].toIntOrNull()?.takeIf { it % USER_RANGE in 10_000..19_999 } ?: exitProcess(2)
    try {
      val nonce = readNonce() ?: exitProcess(2)
      // Re-exec before opening Binder: changing Linux uid cannot change an existing Binder identity.
      if (Process.myUid() == 0) {
        Os.setgid(Process.SHELL_UID)
        Os.setuid(Process.SHELL_UID)
        val child = ProcessBuilder(
          APP_PROCESS, "/system/bin", "--nice-name=${args[0]}:phonehelper",
          PhoneControlProtocol.HELPER_CLASS, *args,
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
      check(Process.myUid() == Process.SHELL_UID)
      Looper.prepareMainLooper()
      val context = shellContext()
      val service = PhoneControlShellService(context, appUid, args[0])
      val token = attach(context, args[0], appUid, args[2], nonce, service) ?: exitProcess(1)
      token.linkToDeath({
        service.releaseAll()
        exitProcess(0)
      }, 0)
      Looper.loop()
    } catch (error: Exception) {
      Log.e("CherryPhoneHelper", "Helper startup failed", error)
      exitProcess(1)
    }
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

  private fun shellContext(): Context {
    val activityThread = Class.forName("android.app.ActivityThread")
    val thread = activityThread.getMethod("systemMain").invoke(null)
    val system = activityThread.getMethod("getSystemContext").invoke(thread) as Context
    return system.createPackageContext(SHELL_PACKAGE, 0)
  }

  @Suppress("DEPRECATION")
  private fun attach(
    context: Context, packageName: String, appUid: Int, fingerprint: String,
    nonce: String, service: IPhoneControlShell,
  ): IBinder? {
    // A standalone app_process has no registered application thread for ContentResolver acquisition.
    val manager = ActivityManager::class.java.getMethod("getService").invoke(null) ?: return null
    val api = Class.forName("android.app.IActivityManager")
    val authority = PhoneControlProtocol.authority(packageName)
    val externalToken = Binder()
    val holder = api.getMethod("getContentProviderExternal", String::class.java, Integer.TYPE,
      IBinder::class.java, String::class.java)
      .invoke(manager, authority, appUid / USER_RANGE, externalToken, "CherryPhoneHelper") ?: return null
    try {
      val providerInfo = holder.javaClass.getField("info").get(holder) as? ProviderInfo ?: return null
      val apk = providerInfo.applicationInfo.sourceDir
      if (providerInfo.packageName != packageName || providerInfo.applicationInfo.uid != appUid ||
        apk != System.getenv("CLASSPATH")) return null
      val archive = context.packageManager.getPackageArchiveInfo(apk, PackageManager.GET_SIGNING_CERTIFICATES)
        ?: return null
      if (archive.packageName != packageName || archive.signerFingerprint() != fingerprint) return null

      val provider = holder.javaClass.getField("provider").get(holder) ?: return null
      val call = Class.forName("android.content.IContentProvider").getMethod("call",
        AttributionSource::class.java, String::class.java, String::class.java, String::class.java, Bundle::class.java)
      val caller = AttributionSource.Builder(Process.SHELL_UID).setPackageName(SHELL_PACKAGE).build()
      val extras = Bundle().apply {
        putBinder("shell", service.asBinder())
        putString("nonce", nonce)
        putInt("pid", Process.myPid())
        putString("apk", apk)
        putString("certSha256", fingerprint)
      }
      val reply = call.invoke(provider, caller, authority, "attach", null, extras) as? Bundle
      return reply?.getBinder("appDeathToken")
    } finally {
      runCatching {
        api.getMethod("removeContentProviderExternalAsUser", String::class.java, IBinder::class.java, Integer.TYPE)
          .invoke(manager, authority, externalToken, appUid / USER_RANGE)
      }
    }
  }

  private const val USER_RANGE = 100_000
  private const val APP_PROCESS = "/system/bin/app_process"
  private const val SHELL_PACKAGE = "com.android.shell"
}
