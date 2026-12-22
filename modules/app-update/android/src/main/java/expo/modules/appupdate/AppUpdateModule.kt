package expo.modules.appupdate

import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.FileProvider
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.install.model.UpdateAvailability
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

class AppUpdateModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext)
  private var domesticUpdates: DomesticStoreUpdates? = null

  override fun definition() = ModuleDefinition {
    Name("AppUpdate")
    AsyncFunction("checkDomesticStoreUpdate") { id: String, store: String, promise: Promise ->
      check(domesticStoresEnabled()) { "Domestic stores are disabled for this distribution" }
      val updates = domesticUpdates ?: createDomesticStoreUpdates(context.applicationContext).also { domesticUpdates = it }
      updates.check(id, store, promise)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("cancelDomesticStoreUpdate") { id: String -> domesticUpdates?.cancel(id) }
      .runOnQueue(Queues.MAIN)
    OnDestroy {
      val updates = domesticUpdates
      domesticUpdates = null
      Handler(Looper.getMainLooper()).post { updates?.dispose() }
    }
    Function("getDomesticStore") {
      if (domesticStoresEnabled()) DomesticStores(context).resolve() else null
    }
    AsyncFunction("openDomesticStore") { store: String ->
      check(domesticStoresEnabled()) { "Domestic stores are disabled for this distribution" }
      DomesticStores(context).open(store)
    }.runOnQueue(Queues.MAIN)
    Function("isApkInstallationEnabled") { apkInstallationEnabled() }
    Function("canInstallPackages") {
      apkInstallationEnabled() &&
        (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls())
    }
    AsyncFunction("installApk") {
      check(apkInstallationEnabled()) { "APK installation is disabled for this distribution" }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
        "permissionRequired"
      } else {
        val file = File(context.cacheDir, "app-updates/update.apk")
        val failure = runCatching { validateApk(file) }.getOrElse { error ->
          Log.w("AppUpdate", "APK validation failed unexpectedly: ${error.javaClass.simpleName}")
          ApkValidationFailure.INVALID_PACKAGE
        }
        if (failure != null) {
          Log.w("AppUpdate", "APK validation failed: ${failure.detail}")
          failure.code
        } else {
          val uri = FileProvider.getUriForFile(context, "${context.packageName}.app-update", file)
          val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          context.startActivity(intent)
          // Opening the installer is not proof of installation. The next process reads its native version.
          "opened"
        }
      }
    }
    AsyncFunction("checkPlayUpdate") { promise: Promise ->
      val handler = Handler(Looper.getMainLooper())
      val settled = AtomicBoolean(false)
      val timeout = Runnable {
        if (settled.compareAndSet(false, true)) {
          promise.reject("ERR_STORE_TIMEOUT", "Google Play update check timed out", null)
        }
      }
      handler.postDelayed(timeout, 10_000)
      AppUpdateManagerFactory.create(context).appUpdateInfo
        .addOnSuccessListener { info ->
          if (settled.compareAndSet(false, true)) {
            handler.removeCallbacks(timeout)
            val availability = info.updateAvailability()
            if (availability == UpdateAvailability.UNKNOWN) {
              promise.reject("ERR_STORE_UNAVAILABLE", "Google Play update status is unknown", null)
            } else {
              promise.resolve(mapOf(
                "available" to (availability == UpdateAvailability.UPDATE_AVAILABLE ||
                  availability == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS),
                "versionCode" to info.availableVersionCode(),
              ))
            }
          }
        }
        .addOnFailureListener { error ->
          if (settled.compareAndSet(false, true)) {
            handler.removeCallbacks(timeout)
            promise.reject("ERR_STORE_CHECK", "Google Play update check failed", error)
          }
        }
    }
  }

  private fun domesticStoresEnabled(): Boolean =
    BuildConfig.DOMESTIC_STORES_ENABLED && nativeChannel() == "production-domestic-stores"

  @Suppress("DEPRECATION")
  private fun apkInstallationEnabled(): Boolean {
    val info = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
    if (info.metaData?.getBoolean("expo.modules.appupdate.APK_UPDATES_ENABLED", false) != true) return false
    val channel = nativeChannel()
    return channel == "production-apk" ||
      (channel.isEmpty() && info.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0)
  }

  @Suppress("DEPRECATION")
  private fun nativeChannel(): String {
    // Read the embedded manifest, never mutable JS config or an OTA-supplied header override.
    val info = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
    val headers = info.metaData?.getString("expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY") ?: "{}"
    return JSONObject(headers).optString("expo-channel-name")
  }

  private enum class ApkValidationFailure(val code: String, val detail: String) {
    MISSING_PACKAGE("missingPackage", "missing_or_evicted_file"),
    INVALID_PACKAGE("invalidPackage", "unreadable_archive"),
    PACKAGE_MISMATCH("incompatiblePackage", "package_name_mismatch"),
    VERSION_NOT_NEWER("incompatiblePackage", "version_code_not_newer"),
    SIGNATURE_MISMATCH("incompatiblePackage", "signing_certificate_mismatch"),
  }

  private fun validateApk(file: File): ApkValidationFailure? {
    if (!file.isFile || file.canonicalFile != File(context.cacheDir.canonicalFile, "app-updates/update.apk")) {
      return ApkValidationFailure.MISSING_PACKAGE
    }
    val verifier = ApkSignatureVerifier(context.packageManager)
    val installed = verifier.getInstalledPackage(context.packageName)
    val archive = verifier.getArchivePackage(file.path) ?: return ApkValidationFailure.INVALID_PACKAGE
    if (archive.packageName != context.packageName) {
      return ApkValidationFailure.PACKAGE_MISMATCH
    }
    if (versionCode(archive) <= versionCode(installed)) {
      return ApkValidationFailure.VERSION_NOT_NEWER
    }
    if (!verifier.hasMatchingSigners(installed, archive)) {
      return ApkValidationFailure.SIGNATURE_MISMATCH
    }
    return null
  }

  @Suppress("DEPRECATION")
  private fun versionCode(info: PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()
}
