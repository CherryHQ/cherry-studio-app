package expo.modules.phonecontrol

import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings

internal class AndroidOemSetup(private val context: Context) {
  val oemFamily = detectOemFamily()

  fun isBatteryOptimizationIgnored(): Boolean = runCatching {
    context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) == true
  }.getOrDefault(false)

  fun supportsRestrictedSettingsUnlock(): Boolean = Build.VERSION.SDK_INT >= 33

  fun hasWirelessDebuggingSettings(): Boolean = Build.VERSION.SDK_INT >= 30 && runCatching {
    Intent(WIFI_DEBUGGING_SETTINGS).resolveActivity(context.packageManager) != null
  }.getOrDefault(false)

  fun needsOemShellSecuritySetting(shellConnected: Boolean): Boolean =
    !shellConnected && (oemFamily == "xiaomi" || oemFamily == "oppo")

  fun openAccessibility(): Boolean = open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) || openAppDetails()

  fun openAppDetails(): Boolean = open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri()))

  fun openOverlay(): Boolean = open(
    Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, packageUri()),
    Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION),
  ) || openAppDetails()

  fun openBatteryOptimization(): Boolean =
    open(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, packageUri())) ||
      open(*batterySettings()) || open(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) || openAppDetails()

  fun openOemBackgroundSettings(): Boolean = open(*backgroundSettings()) || openBatteryOptimization()

  fun openWirelessDebugging(): Boolean = open(
    Intent(WIFI_DEBUGGING_SETTINGS),
    Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS),
    Intent(Settings.ACTION_SETTINGS),
  )

  fun openOemDeveloperSecuritySettings(): Boolean =
    (oemFamily == "xiaomi" && open(*xiaomiSecuritySettings())) ||
      open(Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)) || openAppDetails()

  fun openXiaomiAutostart(): Boolean = open(*xiaomiAutostartSettings()) || openAppDetails()

  fun openXiaomiSecurity(): Boolean = open(*xiaomiSecuritySettings()) || openAppDetails()

  private fun backgroundSettings(): Array<Intent> = when (oemFamily) {
    "xiaomi" -> xiaomiAutostartSettings()
    "oppo" -> arrayOf(
      activity("com.coloros.safecenter", ".permission.startup.StartupAppListActivity"),
      activity("com.coloros.safecenter", ".startupapp.StartupAppListActivity"),
      activity("com.coloros.safecenter", ".startupapp.AppStartUpManagerActivity"),
      activity("com.oplus.safecenter", ".startupapp.view.StartupAppListActivity"),
      activity("com.oneplus.security", ".chainlaunch.view.ChainLaunchAppListActivity"),
      activity("com.coloros.safecenter", "com.coloros.privacypermissionsentry.PermissionTopActivity"),
      activity("com.oplus.battery", "com.oplus.powermanager.fuelgaue.PowerConsumptionActivity"),
    )
    "vivo" -> arrayOf(
      activity("com.iqoo.secure", ".ui.phoneoptimize.BgStartUpManagerActivity"),
      activity("com.iqoo.secure", ".ui.phoneoptimize.BgStartUpManager"),
      activity("com.vivo.permissionmanager", ".activity.BgStartUpManagerActivity"),
    )
    "huawei" -> arrayOf(
      activity("com.hihonor.systemmanager", ".appcontrol.activity.StartupAppControlActivity"),
      activity("com.hihonor.systemmanager", ".startupmgr.ui.StartupNormalAppListActivity"),
      activity("com.huawei.systemmanager", ".startupmgr.ui.StartupNormalAppListActivity"),
      activity("com.huawei.systemmanager", ".optimize.process.ProtectActivity"),
    )
    "samsung" -> arrayOf(
      samsungSleepingApps("com.samsung.android.lool"),
      samsungSleepingApps("com.samsung.android.sm_cn"),
    )
    else -> emptyArray()
  }

  private fun batterySettings(): Array<Intent> = when (oemFamily) {
    "xiaomi" -> arrayOf(activity("com.miui.powerkeeper", ".ui.HiddenAppsContainerManagementActivity"))
    "oppo" -> arrayOf(
      activity("com.oplus.battery", "com.oplus.powermanager.fuelgaue.PowerUsageModelActivity"),
      activity("com.coloros.oppoguardelf", "com.coloros.powermanager.fuelgaue.PowerUsageModelActivity"),
    )
    "vivo" -> arrayOf(activity("com.vivo.abe", "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity"))
    "huawei" -> arrayOf(activity("com.huawei.systemmanager", ".optimize.process.ProtectActivity"))
    "samsung" -> arrayOf(
      activity("com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity"),
      activity("com.samsung.android.sm_cn", "com.samsung.android.sm.ui.battery.BatteryActivity"),
    )
    else -> emptyArray()
  }

  private fun xiaomiAutostartSettings(): Array<Intent> = arrayOf(
    Intent("miui.intent.action.OP_AUTO_START").setPackage("com.miui.securitycenter"),
    activity("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
  )

  private fun xiaomiSecuritySettings(): Array<Intent> = arrayOf(
    Intent("miui.intent.action.APP_PERM_EDITOR").setPackage("com.miui.securitycenter"),
    activity("com.miui.securitycenter", "com.miui.permcenter.permissions.PermissionsEditorActivity")
      .setAction("miui.intent.action.APP_PERM_EDITOR"),
  ).apply { forEach { it.putExtra("extra_pkgname", context.packageName) } }

  private fun packageUri(): Uri = Uri.fromParts("package", context.packageName, null)

  private fun samsungSleepingApps(packageName: String): Intent =
    Intent("com.samsung.android.sm.ACTION_OPEN_CHECKABLE_LISTACTIVITY")
      .setPackage(packageName)
      .putExtra("activity_type", 2)

  private fun activity(packageName: String, className: String): Intent =
    Intent().setComponent(ComponentName.createRelative(packageName, className))

  private fun open(vararg candidates: Intent): Boolean {
    for (intent in candidates) {
      try {
        if (context.packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY) == null) continue
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return true
      } catch (_: SecurityException) {
        // An OEM activity can restrict the caller even when it resolves.
      } catch (_: ActivityNotFoundException) {
        // A component can disappear between resolution and launch.
      }
    }
    return false
  }

  companion object {
    private const val WIFI_DEBUGGING_SETTINGS = "android.settings.WIFI_DEBUGGING_SETTINGS"

    fun detectOemFamily(): String = listOf(Build.MANUFACTURER, Build.BRAND).firstNotNullOfOrNull { name ->
      when (name.trim().lowercase()) {
        "xiaomi", "redmi", "poco" -> "xiaomi"
        "oppo", "oneplus", "realme" -> "oppo"
        "vivo", "iqoo" -> "vivo"
        "samsung" -> "samsung"
        "huawei", "honor" -> "huawei"
        "google" -> "google"
        else -> null
      }
    } ?: "other"
  }
}
