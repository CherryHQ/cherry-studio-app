package expo.modules.phonecontrol

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import android.os.Process

/** The shell UID is shared by ADB processes, so the handoff also requires Cherry's rotating nonce and PID attestation. */
class HelperHandoffProvider : ContentProvider() {
  override fun onCreate(): Boolean {
    context?.let(HelperHub::init)
    return true
  }

  @Suppress("DEPRECATION") // The integer PackageManager overload is also available on Android 12.
  override fun call(method: String, arg: String?, extras: Bundle?): Bundle? {
    val callingUid = Binder.getCallingUid()
    val callingPid = Binder.getCallingPid()
    if (callingUid != Process.SHELL_UID) throw SecurityException("ADB shell required")
    if (method != "attach" || extras == null || extras.getInt("pid") != callingPid || callingPid <= 0) return null
    val app = context ?: return null
    val nonce = extras.getString("nonce")?.takeIf(PhoneControlProtocol.noncePattern::matches) ?: return null
    val binder = extras.getBinder("shell") ?: return null
    val apk = extras.getString("apk")?.takeIf { it == app.applicationInfo.sourceDir } ?: return null

    // Binder attests the shell UID/PID. PackageManager attests the APK used for the launch.
    val identity = Binder.clearCallingIdentity()
    try {
      val certFlags = signingCertificateFlags()
      val archive = app.packageManager.getPackageArchiveInfo(apk, certFlags)
      val installed = app.packageManager.getPackageInfo(app.packageName, certFlags)
      val fingerprint = installed.signerFingerprint() ?: return null
      if (archive == null || archive.packageName != app.packageName || archive.signerFingerprint() != fingerprint ||
        extras.getString("certSha256") != fingerprint) return null
      val attached = HelperHub.attach(app, nonce, binder, callingPid) ?: return null
      return Bundle().apply {
        putBoolean("accepted", true)
        putBinder("appDeathToken", attached.appDeathToken)
        putString("nextNonce", attached.nextNonce)
      }
    } finally {
      Binder.restoreCallingIdentity(identity)
    }
  }

  override fun query(
    uri: Uri, projection: Array<out String>?, selection: String?,
    selectionArgs: Array<out String>?, sortOrder: String?,
  ): Cursor? = null
  override fun getType(uri: Uri): String? = null
  override fun insert(uri: Uri, values: ContentValues?): Uri? = null
  override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
}
