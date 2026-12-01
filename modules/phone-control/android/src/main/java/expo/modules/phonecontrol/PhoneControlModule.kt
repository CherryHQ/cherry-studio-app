package expo.modules.phonecontrol

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.Display
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.text.Collator

class PhoneControlModule : Module() {
  private val handler = Handler(Looper.getMainLooper())
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val actions = Mutex()
  private var displayBridge: VirtualDisplayShellBridge? = null
  private var overlay: FloatingCapsuleOverlay? = null
  private var pairingWatch: Job? = null
  private val context: Context? get() = appContext.reactContext?.applicationContext
  private val activityContext: Context? get() = appContext.currentActivity ?: context
  private val service: PhoneControlAccessibilityService?
    get() = PhoneControlAccessibilityService.instance
  private val emitAccessibilityEvent: (String, Map<String, Any>) -> Unit = { name, payload ->
    val displayId = payload["displayId"]
    if (displayId == Display.DEFAULT_DISPLAY || displayId == displayBridge?.displayId) {
      sendEvent(name, payload)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("PhoneControl")
    Events(
      "onPhoneControlCapsuleAction",
      "onUserTouchInterrupt",
      "onWindowStateEvent",
      "onPairingCodeDetected",
    )
    OnCreate {
      handler.post { PhoneControlAccessibilityService.eventListener = emitAccessibilityEvent }
    }
    OnDestroy {
      handler.post {
        scope.cancel()
        if (PhoneControlAccessibilityService.eventListener === emitAccessibilityEvent) {
          PhoneControlAccessibilityService.eventListener = null
        }
        overlay?.hide()
        overlay = null
        displayBridge?.let { bridge ->
          bridge.close()
          CoroutineScope(Dispatchers.IO).launch { bridge.disconnect() }
        }
        displayBridge = null
      }
    }

    AsyncFunction("getSelfCheck") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { selfCheck() }
    }
    AsyncFunction("listInstalledApps") Coroutine { ->
      withContext(Dispatchers.IO) { listInstalledApps() }
    }
    AsyncFunction("launchApp") Coroutine { packageName: String, displayId: Int ->
      withContext(Dispatchers.Main.immediate) {
        runExclusive(false) { launchApp(packageName, displayId) }
      }
    }
    AsyncFunction("captureState") Coroutine { displayId: Int, includeScreenshot: Boolean ->
      withContext(Dispatchers.Main.immediate) { capture(displayId, includeScreenshot) }
    }
    AsyncFunction("performAction") Coroutine { request: Map<String, Any?> ->
      withContext(Dispatchers.Main.immediate) {
        runExclusive(actionResult(false, "action_in_progress")) { performAction(request) }
      }
    }
    AsyncFunction("createVirtualDisplay") { options: Map<String, Any?> ->
      getBridge()?.create(options) ?: inactiveDisplay()
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("destroyVirtualDisplay") {
      displayBridge?.destroy()
      Unit
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("getVirtualDisplayStatus") {
      displayBridge?.status() ?: inactiveDisplay()
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("pairAndConnectWirelessShell") Coroutine { options: Map<String, Any?> ->
      withContext(Dispatchers.Main.immediate) {
        stopPairingWatch()
        val bridge = getBridge()
        if (bridge == null) {
          mapOf("ok" to false, "paired" to false, "connected" to false, "message" to "platform_unavailable")
        } else {
          bridge.pairAndConnect(
            code = options["pairingCode"] as? String,
            requestedPairingPort = requestedPort(options["pairingPort"]),
            requestedConnectPort = requestedPort(options["connectPort"]),
            resetPairing = options["resetPairing"] == true,
          )
        }
      }
    }
    AsyncFunction("startPairingCodeWatch") {
      startPairingWatch()
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("stopPairingCodeWatch") {
      stopPairingWatch()
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("updateCapsule") { update: Map<String, Any?> ->
      if (update["state"] == "hidden") {
        overlay?.hide()
        true
      } else {
        val app = context
        if (app == null || !Settings.canDrawOverlays(app)) {
          overlay?.hide()
          false
        } else {
          val capsule = overlay ?: FloatingCapsuleOverlay(app) { action ->
            sendEvent("onPhoneControlCapsuleAction", mapOf("action" to action))
          }.also { overlay = it }
          capsule.update(update)
        }
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("hideCapsule") {
      overlay?.hide()
      Unit
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openAccessibilitySettings") {
      openSetup(AndroidOemSetup::openAccessibility)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openOverlaySettings") {
      openSetup(AndroidOemSetup::openOverlay)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openWirelessDebuggingSettings") {
      openSetup(AndroidOemSetup::openWirelessDebugging)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openXiaomiAutostartSettings") {
      openSetup(AndroidOemSetup::openXiaomiAutostart)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openXiaomiSecuritySettings") {
      openSetup(AndroidOemSetup::openXiaomiSecurity)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openAppDetailsSettings") {
      openSetup(AndroidOemSetup::openAppDetails)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openBatteryOptimizationSettings") {
      openSetup(AndroidOemSetup::openBatteryOptimization)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openOemBackgroundSettings") {
      openSetup(AndroidOemSetup::openOemBackgroundSettings)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openOemDeveloperSecuritySettings") {
      openSetup(AndroidOemSetup::openOemDeveloperSecuritySettings)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("bringAppToForeground") Coroutine { packageName: String ->
      withContext(Dispatchers.Main.immediate) {
        runExclusive(false) {
          val watched = PhoneControlAccessibilityService.watchedVirtualPackage
          if (watched == packageName) PhoneControlAccessibilityService.watchedVirtualPackage = null
          val launched = launchApp(packageName, Display.DEFAULT_DISPLAY)
          if (!launched && watched == packageName) {
            PhoneControlAccessibilityService.watchedVirtualPackage = watched
          }
          launched
        }
      }
    }
  }

  private fun getBridge(): VirtualDisplayShellBridge? = displayBridge ?: context?.let {
    VirtualDisplayShellBridge(it).also { bridge -> displayBridge = bridge }
  }

  private fun inactiveDisplay(): Map<String, Any?> = mapOf(
    "displayId" to null,
    "independentFocusSupported" to false,
    "imeIsolationSupported" to false,
  )

  private fun openSetup(open: (AndroidOemSetup) -> Boolean): Boolean {
    overlay?.hide()
    return activityContext?.let { open(AndroidOemSetup(it)) } ?: false
  }

  private fun requestedPort(value: Any?): Int? {
    if (value == null) return null
    val port = (value as? Number)?.toDouble() ?: return 0
    return port.toInt().takeIf { it.toDouble() == port } ?: 0
  }

  private fun startPairingWatch(): Boolean {
    if (Build.VERSION.SDK_INT < 30) return false
    val bridge = getBridge() ?: return false
    stopPairingWatch()
    pairingWatch = scope.launch {
      // Discovery identifies the local pairing endpoint. The owner enters the code in Cherry.
      if (bridge.waitForPairingDialog()) {
        sendEvent("onPairingCodeDetected", mapOf("manualEntryRequired" to true))
      }
    }
    return true
  }

  private fun stopPairingWatch() {
    pairingWatch?.cancel()
    pairingWatch = null
  }

  private suspend fun selfCheck(): Map<String, Any?> {
    val app = context
    val setup = app?.let(::AndroidOemSetup)
    val bridge = getBridge()
    val supported = Build.VERSION.SDK_INT >= 30 && app != null
    val shellConnected = bridge?.isShellConnected() == true
    val accessibility = supported && service != null
    val capabilities = service?.serviceInfo?.capabilities ?: 0
    val canCapture = accessibility && (capabilities and AccessibilityServiceInfo.CAPABILITY_CAN_TAKE_SCREENSHOT) != 0
    val canDispatch = accessibility && (capabilities and AccessibilityServiceInfo.CAPABILITY_CAN_PERFORM_GESTURES) != 0
    val overlayGranted = app?.let(Settings::canDrawOverlays) == true
    val batteryOptimizationIgnored = setup?.isBatteryOptimizationIgnored() == true
    val wirelessDebuggingAvailable = setup?.hasWirelessDebuggingSettings() == true
    val canCreateDisplay = bridge?.supportsVirtualDisplay == true
    val display = bridge?.status() ?: inactiveDisplay()
    val independentFocus = display["independentFocusSupported"] == true
    val imeIsolation = display["imeIsolationSupported"] == true
    val needsXiaomiSetting = supported && setup?.oemFamily == "xiaomi" && !shellConnected
    return mapOf(
      "platformSupported" to supported,
      "androidApiLevel" to Build.VERSION.SDK_INT,
      "manufacturer" to Build.MANUFACTURER,
      "model" to Build.MODEL,
      "oemFamily" to (setup?.oemFamily ?: "other"),
      "accessibilityEnabled" to accessibility,
      "overlayPermissionGranted" to overlayGranted,
      "batteryOptimizationIgnored" to batteryOptimizationIgnored,
      "supportsRestrictedSettingsUnlock" to (setup?.supportsRestrictedSettingsUnlock() == true),
      "wirelessDebuggingSettingsAvailable" to wirelessDebuggingAvailable,
      "wirelessShellConnected" to shellConnected,
      "canCreateVirtualDisplay" to canCreateDisplay,
      "canCaptureScreen" to canCapture,
      "canDispatchTouch" to canDispatch,
      "independentFocusSupported" to independentFocus,
      "imeIsolationSupported" to imeIsolation,
      "needsXiaomiSecuritySetting" to needsXiaomiSetting,
      "needsOemShellSecuritySetting" to (setup?.needsOemShellSecuritySetting(shellConnected) == true),
      "recommendedMode" to if (canDispatch && independentFocus) "virtual_display" else "foreground_accessibility",
      "issues" to buildList {
        if (!supported) add("platform_unsupported")
        if (supported && !accessibility) add("accessibility_unavailable")
        if (supported && !overlayGranted) add("overlay_permission_missing")
        if (!batteryOptimizationIgnored) add("battery_optimization_restricted")
        if (supported && !canCreateDisplay) add("virtual_display_unavailable")
        if (canCreateDisplay && !wirelessDebuggingAvailable) add("wireless_debugging_settings_unavailable")
        if (canCreateDisplay && !shellConnected) add("wireless_shell_disconnected")
        if (display["displayId"] != null && !independentFocus) add("independent_focus_unavailable")
        if (display["displayId"] != null && !imeIsolation) add("ime_isolation_unavailable")
      },
      "checkedAt" to System.currentTimeMillis(),
    )
  }

  @Suppress("DEPRECATION") // The integer overload is supported across the platform floor.
  private fun listInstalledApps(): List<Map<String, Any>> {
    val manager = context?.packageManager ?: return emptyList()
    val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    val labels = Collator.getInstance()
    return manager.queryIntentActivities(launcher, 0)
      .map { it.activityInfo.applicationInfo }
      .distinctBy { it.packageName }
      .filterNot { isProtectedPhoneControlPackage(it.packageName) }
      .sortedWith(Comparator { first, second ->
        labels.compare(first.loadLabel(manager).toString(), second.loadLabel(manager).toString())
      })
      .map { application ->
        mapOf(
          "packageName" to application.packageName,
          "label" to application.loadLabel(manager).toString(),
          "isSystemApp" to (application.flags and ApplicationInfo.FLAG_SYSTEM != 0),
        )
      }
  }

  private suspend fun launchApp(packageName: String, displayId: Int): Boolean {
    val app = activityContext ?: return false
    if (Build.VERSION.SDK_INT < 30 || !hasUnlockedDevice() || isProtectedPhoneControlPackage(packageName) ||
      Intent(Settings.ACTION_SETTINGS).resolveActivity(app.packageManager)?.packageName == packageName) return false
    val bridge = getBridge() ?: return false
    val intent = app.packageManager.getLaunchIntentForPackage(packageName) ?: return false
    if (displayId == Display.DEFAULT_DISPLAY) return bridge.launch(intent, displayId, app)
    val accessibility = service ?: return false
    if (displayId != bridge.displayId ||
      accessibility.currentWindow(Display.DEFAULT_DISPLAY)?.packageName == packageName) return false
    val previousTarget = PhoneControlAccessibilityService.watchedVirtualPackage
    PhoneControlAccessibilityService.watchedVirtualPackage = packageName
    var visible = false
    try {
      if (!bridge.launch(intent, displayId, app)) return false
      visible = withTimeoutOrNull(3_000) {
        while (displayId == bridge.displayId && service === accessibility &&
          accessibility.currentWindow(displayId)?.packageName != packageName) {
          if (accessibility.currentWindow(Display.DEFAULT_DISPLAY)?.packageName == packageName) {
            return@withTimeoutOrNull false
          }
          delay(100)
        }
        displayId == bridge.displayId && service === accessibility
      } == true
      return visible
    } finally {
      if (!visible && displayId == bridge.displayId) {
        PhoneControlAccessibilityService.watchedVirtualPackage = previousTarget
      }
    }
  }

  private suspend fun capture(displayId: Int, includeScreenshot: Boolean): Map<String, Any>? {
    val bridge = getBridge() ?: return null
    val accessibility = service ?: return null
    if (Build.VERSION.SDK_INT < 30 || !ownsDisplay(displayId)) return null
    val size = bridge.size(displayId) ?: return null
    val frameThreshold = SystemClock.elapsedRealtime()
    val screen = accessibility.readScreen(displayId) ?: return null
    val screenshot = if (includeScreenshot && !screen.hasPasswordField) {
      val frame = if (displayId != Display.DEFAULT_DISPLAY) bridge.capture(displayId, frameThreshold) else null
      frame ?: accessibility.screenshot(displayId, screen.window, size)
    } else null

    if (service !== accessibility || !ownsDisplay(displayId) ||
      accessibility.currentWindow(displayId) != screen.window) return null
    return buildMap {
      put("displayId", displayId)
      put("width", size.x)
      put("height", size.y)
      put("packageName", screen.window.packageName)
      screen.window.activityName?.let { put("activityName", it) }
      appLabel(screen.window.packageName)?.let { put("appLabel", it) }
      put("uiTree", screen.nodes)
      put("hasPasswordField", screen.hasPasswordField)
      screenshot?.let {
        put("screenshotBase64", it)
        put("mimeType", "image/jpeg")
      }
      put("capturedAt", System.currentTimeMillis())
    }
  }

  @Suppress("DEPRECATION")
  private fun appLabel(packageName: String): String? {
    val manager = context?.packageManager ?: return null
    return try {
      manager.getApplicationLabel(manager.getApplicationInfo(packageName, 0)).toString()
    } catch (_: PackageManager.NameNotFoundException) {
      null
    }
  }

  private suspend fun performAction(request: Map<String, Any?>): Map<String, Any> {
    if (Build.VERSION.SDK_INT < 30) return actionResult(false, "platform_unsupported")
    val type = request["type"] as? String ?: return actionResult(false, "invalid_action")
    val id = (request["displayId"] as? Number)?.toInt() ?: Display.DEFAULT_DISPLAY
    if (!ownsDisplay(id)) return actionResult(false, "display_unavailable")
    if (type == "wait") {
      val duration = duration(request, default = 0, max = 30_000)
        ?: return actionResult(false, "invalid_duration")
      delay(duration)
      return actionResult(true)
    }
    if (type == "launch_app") {
      val target = request["packageName"] as? String ?: return actionResult(false, "invalid_package")
      return actionResult(launchApp(target, id), "app_launch_failed")
    }

    val accessibility = service ?: return actionResult(false, "accessibility_unavailable")
    val window = accessibility.currentWindow(id) ?: return actionResult(false, "window_unavailable")
    val expected = request["expectedPackageName"] as? String
    if (expected != null && expected != window.packageName) return actionResult(false, "app_conflict")
    if (id != Display.DEFAULT_DISPLAY &&
      accessibility.currentWindow(Display.DEFAULT_DISPLAY)?.packageName == window.packageName) {
      return actionResult(false, "app_conflict")
    }
    val ok = when (type) {
      "tap", "long_press", "swipe" -> {
        val size = getBridge()?.size(id) ?: return actionResult(false, "display_unavailable")
        val bounds = Rect(window.bounds)
        if (!bounds.intersect(0, 0, size.x, size.y)) return actionResult(false, "window_unavailable")
        val from = coordinates(if (type == "swipe") request["from"] as? Map<*, *> else request, bounds)
        val to = if (type == "swipe") coordinates(request["to"] as? Map<*, *>, bounds) else from
        if (from == null || to == null) return actionResult(false, "invalid_coordinates")
        val defaultDuration = when (type) {
          "tap" -> 60L
          "long_press" -> 650L
          else -> 330L
        }
        val duration = duration(request, defaultDuration, 5_000)?.takeIf { it > 0 }
          ?: return actionResult(false, "invalid_duration")
        val path = Path().apply {
          moveTo(from.first, from.second)
          if (to != from) lineTo(to.first, to.second)
        }
        if (accessibility.dispatchTouch(id, path, duration)) {
          true
        } else {
          val bridge = displayBridge
          if (id == Display.DEFAULT_DISPLAY || bridge == null || !bridge.isShellConnected() ||
            !ownsDisplay(id) || service !== accessibility || accessibility.currentWindow(id) != window ||
            accessibility.currentWindow(Display.DEFAULT_DISPLAY)?.packageName == window.packageName) {
            false
          } else if (type == "tap") {
            bridge.sendTap(id, from.first.toInt(), from.second.toInt())
          } else {
            bridge.sendSwipe(
              id, from.first.toInt(), from.second.toInt(), to.first.toInt(), to.second.toInt(), duration.toInt(),
            )
          }
        }
      }
      "input_text" -> {
        val text = request["text"] as? String ?: return actionResult(false, "invalid_text")
        accessibility.setText(id, window, text)
      }
      "back" -> if (id == Display.DEFAULT_DISPLAY) {
        accessibility.performGlobalAction(PhoneControlAccessibilityService.GLOBAL_ACTION_BACK)
      } else displayBridge?.sendBack(id) == true
      "home" -> if (id == Display.DEFAULT_DISPLAY) {
        accessibility.performGlobalAction(PhoneControlAccessibilityService.GLOBAL_ACTION_HOME)
      } else displayBridge?.sendHome(id) == true
      "recents" -> {
        if (id != Display.DEFAULT_DISPLAY) return actionResult(false, "display_navigation_unavailable")
        accessibility.performGlobalAction(PhoneControlAccessibilityService.GLOBAL_ACTION_RECENTS)
      }
      else -> return actionResult(false, "invalid_action")
    }
    return actionResult(ok, "action_rejected")
  }

  private fun coordinates(point: Map<*, *>?, bounds: Rect): Pair<Float, Float>? {
    if (point == null) return null
    val x = (point["x"] as? Number)?.toFloat() ?: return null
    val y = (point["y"] as? Number)?.toFloat() ?: return null
    return if (x.isFinite() && y.isFinite() && x >= bounds.left && y >= bounds.top &&
      x < bounds.right && y < bounds.bottom) x to y
    else null
  }

  private fun duration(request: Map<String, Any?>, default: Long, max: Long): Long? {
    val value = request["durationMs"] ?: return default
    val ms = (value as? Number)?.toDouble() ?: return null
    return ms.takeIf { it.isFinite() && it >= 0 && it <= max }?.toLong()
  }

  private fun hasUnlockedDevice(): Boolean =
    context?.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == false

  private fun ownsDisplay(id: Int): Boolean =
    id == Display.DEFAULT_DISPLAY || id == displayBridge?.displayId

  private suspend fun <T> runExclusive(busy: T, call: suspend () -> T): T {
    if (!actions.tryLock()) return busy
    try {
      return call()
    } finally {
      actions.unlock()
    }
  }

  private fun actionResult(ok: Boolean, message: String? = null): Map<String, Any> =
    if (!ok && message != null) mapOf("ok" to false, "message" to message)
    else mapOf("ok" to ok)
}
