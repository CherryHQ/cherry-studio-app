package expo.modules.phonecontrol

import android.content.Context
import android.os.Bundle
import android.os.PowerManager

internal fun phoneControlAccessibilityComponent(packageName: String): String =
  "$packageName/expo.modules.phonecontrol.PhoneControlAccessibilityService"

internal fun permissionGrantCommand(packageName: String, userId: Int): String {
  require(PhoneControlProtocol.packagePattern.matches(packageName) && userId >= 0)
  val component = phoneControlAccessibilityComponent(packageName)
  val settings = "settings --user $userId"
  return """
    |component=${shellQuote(component)}
    |if original=$($settings get secure enabled_accessibility_services); then
    |  services="${'$'}original"
    |  [ "${'$'}services" != null ] || services=
    |  case ":${'$'}services:" in
    |    *":${'$'}component:"*) ;;
    |    *) services="${'$'}{services:+${'$'}services:}${'$'}component" ;;
    |  esac
    |  if [ "${'$'}services" = "${'$'}original" ] ||
    |     { [ "$($settings get secure enabled_accessibility_services)" = "${'$'}original" ] &&
    |       $settings put secure enabled_accessibility_services "${'$'}services"; }; then
    |    if $settings put secure accessibility_enabled 1; then
    |      current=$($settings get secure enabled_accessibility_services)
    |      case ":${'$'}current:" in
    |        *":${'$'}component:"*) [ "$($settings get secure accessibility_enabled)" = 1 ] && echo accessibility_granted ;;
    |      esac
    |    fi
    |  fi
    |fi
    |cmd deviceidle whitelist ${shellQuote("+$packageName")} >/dev/null
  """.trimMargin()
}

internal fun readPermissionGrant(context: Context, packageName: String, output: String): Bundle {
  val accessibility = output.lineSequence().any { it.trim() == "accessibility_granted" }
  val power = context.getSystemService(PowerManager::class.java)
  val battery = runCatching { power?.isIgnoringBatteryOptimizations(packageName) == true }.getOrDefault(false)
  return permissionGrantResult(accessibility, battery)
}

internal fun permissionGrantResult(
  accessibility: Boolean, battery: Boolean,
  message: String? = if (accessibility && battery) null else "permission_grant_incomplete",
): Bundle = Bundle().apply {
  putBoolean("ok", accessibility && battery)
  putBoolean("accessibilityGranted", accessibility)
  putBoolean("batteryWhitelisted", battery)
  message?.let { putString("message", it) }
}
