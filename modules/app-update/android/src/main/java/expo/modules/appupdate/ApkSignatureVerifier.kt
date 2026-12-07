package expo.modules.appupdate

import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build

@Suppress("DEPRECATION")
internal class ApkSignatureVerifier(private val packageManager: PackageManager) {
  private val flags = when {
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.R -> PackageManager.GET_SIGNING_CERTIFICATES
    // Android 9 and 10 only collect archive certificates when GET_SIGNATURES is set.
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ->
      PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
    else -> PackageManager.GET_SIGNATURES
  }

  fun getInstalledPackage(packageName: String): PackageInfo =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
    } else {
      packageManager.getPackageInfo(packageName, flags)
    }

  fun getArchivePackage(path: String): PackageInfo? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      packageManager.getPackageArchiveInfo(path, PackageManager.PackageInfoFlags.of(flags.toLong()))
    } else {
      packageManager.getPackageArchiveInfo(path, flags)
    }

  fun requireMatchingSigners(installed: PackageInfo, archive: PackageInfo) {
    val installedSigners = signers(installed)
    check(installedSigners.isNotEmpty() && installedSigners == signers(archive)) {
      "APK signing certificate does not match"
    }
  }

  private fun signers(info: PackageInfo): Set<String> {
    val certificates = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      info.signingInfo?.apkContentsSigners
    } else {
      null
    }
    return (certificates?.takeIf { it.isNotEmpty() } ?: info.signatures)
      .orEmpty()
      .mapTo(mutableSetOf()) { it.toCharsString() }
  }
}
