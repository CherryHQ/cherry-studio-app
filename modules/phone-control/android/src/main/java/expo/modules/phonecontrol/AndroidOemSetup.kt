package expo.modules.phonecontrol

import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings

internal class AndroidOemSetup(private val context: Context) {
  val oemFamily = detectOemFamily()

  fun isBatteryOptimizationIgnored(): Boolean = runCatching {
    context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) == true
  }.getOrDefault(false)

  fun supportsRestrictedSettingsUnlock(): Boolean = Build.VERSION.SDK_INT >= 33

  /** Check actual Android 11+ wireless debugging settings presence rather than non-existent intent action. */
  fun hasWirelessDebuggingSettings(): Boolean = Build.VERSION.SDK_INT >= 30 && (
    runCatching { Settings.Global.getString(context.contentResolver, "adb_wifi_enabled") != null }.getOrDefault(false) ||
      runCatching {
        Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS).resolveActivity(context.packageManager) != null
      }.getOrDefault(false)
    )

  fun isDeveloperOptionsEnabled(): Boolean = runCatching {
    Settings.Global.getInt(context.contentResolver, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1
  }.getOrDefault(false)

  fun isUsbDebuggingEnabled(): Boolean = runCatching {
    Settings.Global.getInt(context.contentResolver, Settings.Global.ADB_ENABLED, 0) == 1
  }.getOrDefault(false)

  fun isWirelessDebuggingEnabled(): Boolean? = runCatching {
    val raw = Settings.Global.getString(context.contentResolver, "adb_wifi_enabled") ?: return@runCatching null
    raw == "1"
  }.getOrNull()

  fun isWifiConnected(): Boolean = runCatching {
    val cm = context.getSystemService(ConnectivityManager::class.java) ?: return@runCatching false
    val active = cm.activeNetwork
    if (active != null && cm.getNetworkCapabilities(active)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true) {
      return@runCatching true
    }
    @Suppress("DEPRECATION")
    cm.allNetworks.any { cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true }
  }.getOrDefault(false)

  fun needsOemShellSecuritySetting(): Boolean = oemFamily in setOf("xiaomi", "oppo", "vivo")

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

  /** Jump straight to Developer Options highlighting Wireless Debugging (AOSP fragment args standard). */
  fun openWirelessDebugging(): Boolean {
    val highlightArgs = Bundle().apply { putString(":settings:fragment_args_key", "toggle_adb_wireless") }
    val devWithHighlight = Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS).apply {
      putExtra(":settings:fragment_args_key", "toggle_adb_wireless")
      putExtra(":settings:show_fragment_args", highlightArgs)
    }
    return open(
      devWithHighlight,
      Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS),
      Intent(Settings.ACTION_SETTINGS),
    )
  }

  fun openOemDeveloperSecuritySettings(): Boolean =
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
    "honor" -> arrayOf(
      activity("com.hihonor.systemmanager", ".appcontrol.activity.StartupAppControlActivity"),
      activity("com.hihonor.systemmanager", ".startupmgr.ui.StartupNormalAppListActivity"),
    )
    "huawei" -> arrayOf(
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
    "honor" -> arrayOf(
      activity("com.hihonor.systemmanager", ".appcontrol.activity.StartupAppControlActivity"),
    )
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
        // Explicit OEM components often omit CATEGORY_DEFAULT; only require MATCH_DEFAULT_ONLY for implicit intents.
        val flags = if (intent.component != null) 0 else PackageManager.MATCH_DEFAULT_ONLY
        if (context.packageManager.resolveActivity(intent, flags) == null) continue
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
    fun detectOemFamily(): String = listOf(Build.MANUFACTURER, Build.BRAND).firstNotNullOfOrNull { name ->
      when (name.trim().lowercase()) {
        "xiaomi", "redmi", "poco" -> "xiaomi"
        "oppo", "oneplus", "realme" -> "oppo"
        "vivo", "iqoo" -> "vivo"
        "samsung" -> "samsung"
        "honor" -> "honor"
        "huawei" -> "huawei"
        "google" -> "google"
        else -> null
      }
    } ?: "other"
  }
}
