package expo.modules.phonecontrol

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings

internal fun phoneControlAccessibilityComponent(packageName: String): String =
  "$packageName/expo.modules.phonecontrol.PhoneControlAccessibilityService"

internal fun isAccessibilityListedInSettings(context: Context): Boolean = runCatching {
  val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)
    ?: return@runCatching false
  val full = phoneControlAccessibilityComponent(context.packageName)
  val short = "${context.packageName}/.PhoneControlAccessibilityService"
  val entries = enabled.split(':').filter { it.isNotBlank() }
  full in entries || short in entries
}.getOrDefault(false)

/** Returns "on" | "enabled_not_running" | "off" to diagnose zombie accessibility bindings. */
internal fun accessibilityBindingStatus(context: Context): String {
  if (PhoneControlAccessibilityService.instance != null) return "on"
  return if (isAccessibilityListedInSettings(context)) "enabled_not_running" else "off"
}

internal fun hasWriteSecureSettings(context: Context): Boolean =
  context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) == PackageManager.PERMISSION_GRANTED

internal fun repairAccessibilityDirect(context: Context, gapMs: Long = 1_000L): Boolean {
  if (!hasWriteSecureSettings(context)) return false
  val cr = context.contentResolver
  val full = phoneControlAccessibilityComponent(context.packageName)
  val short = "${context.packageName}/.PhoneControlAccessibilityService"
  val raw = runCatching {
    Settings.Secure.getString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
  }.getOrElse { return false }
  val entries = raw.split(':').filter { it.isNotBlank() }
  val restored = (entries.filterNot { it == full || it == short } + full).joinToString(":")
  val alreadyPresent = full in entries || short in entries
  var strippedApplied = false
  return try {
    if (alreadyPresent) {
      val stripped = entries.filterNot { it == full || it == short }.joinToString(":")
      Settings.Secure.putString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, stripped)
      strippedApplied = true
      Thread.sleep(gapMs)
    }
    Settings.Secure.putString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, restored)
    Settings.Secure.putInt(cr, Settings.Secure.ACCESSIBILITY_ENABLED, 1)
    strippedApplied = false
    true
  } catch (_: Throwable) {
    false
  } finally {
    // Guarantee Cherry is never left permanently stripped if interrupted mid-sleep.
    if (strippedApplied) {
      runCatching {
        Settings.Secure.putString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, restored)
        Settings.Secure.putInt(cr, Settings.Secure.ACCESSIBILITY_ENABLED, 1)
      }
    }
  }
}

internal fun permissionGrantCommand(
  packageName: String,
  userId: Int,
  forceRestart: Boolean = false,
): String {
  require(PhoneControlProtocol.packagePattern.matches(packageName) && userId >= 0)
  val component = phoneControlAccessibilityComponent(packageName)
  val shortComponent = "$packageName/.PhoneControlAccessibilityService"
  val settings = "settings --user $userId"
  val restartBlock = if (forceRestart) {
    """
      |  case ":${'$'}services:" in
      |    *":${'$'}component:"*|*":${'$'}short_component:"*)
      |      stripped=""
      |      old_ifs="${'$'}IFS"
      |      IFS=:
      |      for item in ${'$'}services; do
      |        [ -z "${'$'}item" ] && continue
      |        [ "${'$'}item" = "${'$'}component" ] && continue
      |        [ "${'$'}item" = "${'$'}short_component" ] && continue
      |        stripped="${'$'}{stripped:+${'$'}stripped:}${'$'}item"
      |      done
      |      IFS="${'$'}old_ifs"
      |      $settings put secure enabled_accessibility_services "${'$'}stripped"
      |      sleep 1
      |      services="${'$'}{stripped:+${'$'}stripped:}${'$'}component"
      |      ;;
      |    *)
      |      services="${'$'}{services:+${'$'}services:}${'$'}component"
      |      ;;
      |  esac
    """.trimMargin()
  } else {
    """
      |  case ":${'$'}services:" in
      |    *":${'$'}component:"*|*":${'$'}short_component:"*) ;;
      |    *) services="${'$'}{services:+${'$'}services:}${'$'}component" ;;
      |  esac
    """.trimMargin()
  }
  return """
    |component=${shellQuote(component)}
    |short_component=${shellQuote(shortComponent)}
    |if original=$($settings get secure enabled_accessibility_services); then
    |  services="${'$'}original"
    |  [ "${'$'}services" != null ] || services=
    |$restartBlock
    |  if $settings put secure enabled_accessibility_services "${'$'}services"; then
    |    if $settings put secure accessibility_enabled 1; then
    |      current=$($settings get secure enabled_accessibility_services)
    |      case ":${'$'}current:" in
    |        *":${'$'}component:"*|*":${'$'}short_component:"*) [ "$($settings get secure accessibility_enabled)" = 1 ] && echo accessibility_granted ;;
    |      esac
    |    fi
    |  fi
    |fi
    |pm grant --user $userId ${shellQuote(packageName)} android.permission.WRITE_SECURE_SETTINGS >/dev/null 2>&1 && echo secure_settings_granted
    |cmd deviceidle whitelist ${shellQuote("+$packageName")} >/dev/null 2>&1
  """.trimMargin()
}

internal fun readPermissionGrant(context: Context, packageName: String, output: String): Bundle {
  val accessibility = output.lineSequence().any { it.trim() == "accessibility_granted" }
  val secureSettings = output.lineSequence().any { it.trim() == "secure_settings_granted" } ||
    runCatching {
      context.packageManager.checkPermission(Manifest.permission.WRITE_SECURE_SETTINGS, packageName) ==
        PackageManager.PERMISSION_GRANTED
    }.getOrDefault(false)
  val power = context.getSystemService(PowerManager::class.java)
  val battery = runCatching { power?.isIgnoringBatteryOptimizations(packageName) == true }.getOrDefault(false)
  return permissionGrantResult(accessibility, battery, secureSettings = secureSettings)
}

internal fun permissionGrantResult(
  accessibility: Boolean,
  battery: Boolean,
  message: String? = if (accessibility && battery) null else "permission_grant_incomplete",
  secureSettings: Boolean = false,
): Bundle = Bundle().apply {
  putBoolean("ok", accessibility && battery)
  putBoolean("accessibilityGranted", accessibility)
  putBoolean("batteryWhitelisted", battery)
  putBoolean("writeSecureSettingsGranted", secureSettings)
  message?.let { putString("message", it) }
}
