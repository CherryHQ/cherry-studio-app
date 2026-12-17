package expo.modules.phonecontrol

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.app.ActivityManager
import android.app.Application
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Path
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Display
import android.view.View
import android.view.ViewConfiguration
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
import kotlin.math.hypot

class PhoneControlModule : Module() {
  private val handler = Handler(Looper.getMainLooper())
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val actions = Mutex()
  private var displayBridge: VirtualDisplayShellBridge? = null
  private var overlay: FloatingCapsuleOverlay? = null
  private var pairingWatch: Job? = null
  private var lifecycleCallbacks: Application.ActivityLifecycleCallbacks? = null
  private var trackedApplication: Application? = null
  private val startedActivityIds = LinkedHashSet<Int>()
  private var changingConfiguration = false
  private var appInForeground = false
  private val context: Context? get() = appContext.reactContext?.applicationContext
  private val touchSlopPx: Int
    get() = context?.let { app -> ViewConfiguration.get(app).scaledTouchSlop } ?: 32
  private val activityContext: Context? get() = appContext.currentActivity ?: context
  private val service: PhoneControlAccessibilityService?
    get() = PhoneControlAccessibilityService.instance
  private val emitAccessibilityEvent: (String, Map<String, Any>) -> Unit = { name, payload ->
    val displayId = payload["displayId"]
    if (displayId == Display.DEFAULT_DISPLAY || displayId == displayBridge?.displayId) {
      // A split-screen neighbor can change without changing the task's foreground package.
      if (name == "onWindowStateEvent" && displayId is Int && displayId != Display.DEFAULT_DISPLAY) {
        displayBridge?.invalidateFrames(displayId)
      }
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
      "onPairingStatusChanged",
    )
    OnCreate {
      handler.post {
        PhoneControlAccessibilityService.eventListener = emitAccessibilityEvent
        installForegroundTracker()
      }
    }
    OnDestroy {
      handler.post {
        scope.cancel()
        if (PhoneControlAccessibilityService.eventListener === emitAccessibilityEvent) {
          PhoneControlAccessibilityService.eventListener = null
        }
        uninstallForegroundTracker()
        overlay?.hide()
        overlay = null
        displayBridge?.let { bridge ->
          CoroutineScope(Dispatchers.Main.immediate).launch { bridge.close() }
        }
        displayBridge = null
      }
    }

    AsyncFunction("getSelfCheck") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { selfCheck() }
    }
    AsyncFunction("reconnectHelper") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { getBridge()?.reconnectHelperIfPaired() == true }
    }
    AsyncFunction("listInstalledApps") Coroutine { ->
      withContext(Dispatchers.IO) { listInstalledApps() }
    }
    AsyncFunction("setBlockedPackages") { packages: List<String> ->
      PhoneControlAccessibilityService.blockedPackages = packages.toSet()
      displayBridge?.let { bridge -> bridge.displayId?.let(bridge::invalidateFrames) }
      Unit
    }.runOnQueue(Queues.MAIN)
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
        val token = request["confirmationToken"] as? String
        if (token != null && synchronized(consumedTokens) { token in consumedTokens }) {
          actionResult(false, "confirmation_token_reused")
        } else {
          runExclusive(actionResult(false, "action_in_progress")) { performAction(request) }
        }
      }
    }
    AsyncFunction("createVirtualDisplay") Coroutine { options: Map<String, Any?> ->
      withContext(Dispatchers.Main.immediate) { getBridge()?.create(options) ?: inactiveDisplay() }
    }
    AsyncFunction("destroyVirtualDisplay") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { displayBridge?.destroy() }
      Unit
    }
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
          bridge.stopGuidedPairing()
          bridge.pairAndConnect(
            code = options["pairingCode"] as? String,
            requestedPairingPort = requestedPort(options["pairingPort"]),
            requestedConnectPort = requestedPort(options["connectPort"]),
            resetPairing = options["resetPairing"] == true,
          )
        }
      }
    }
    AsyncFunction("startGuidedPairing") Coroutine { ->
      withContext(Dispatchers.Main.immediate) {
        stopPairingWatch()
        getBridge()?.startGuidedPairing() == true
      }
    }
    AsyncFunction("stopGuidedPairing") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { displayBridge?.stopGuidedPairing() }
      Unit
    }
    AsyncFunction("startPairingCodeWatch") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { startPairingWatch() }
    }
    AsyncFunction("stopPairingCodeWatch") {
      stopPairingWatch()
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("updateCapsule") { update: Map<String, Any?> ->
      if (update["state"] == "hidden") {
        overlay?.hide()
        true
      } else {
        installForegroundTracker()
        val app = context
        val updated = runCatching {
          if (app == null || !Settings.canDrawOverlays(app)) return@runCatching false
          val capsule = overlay ?: FloatingCapsuleOverlay(app) { action ->
            if (action == "open" || action == "review_confirm") bringCherryToForeground()
            sendEvent("onPhoneControlCapsuleAction", mapOf("action" to action))
          }.also {
            it.setAppInForeground(appInForeground)
            overlay = it
          }
          capsule.update(update)
        }.getOrDefault(false)
        if (!updated) {
          overlay?.hide()
          overlay = null
        }
        updated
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
    AsyncFunction("openWirelessDebuggingSettings") Coroutine { ->
      withContext(Dispatchers.Main.immediate) {
        displayBridge?.prepareWirelessSettings()
        openSetup(AndroidOemSetup::openWirelessDebugging)
      }
    }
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
        runExclusive(false) { bringAppToForeground(packageName) }
      }
    }
    AsyncFunction("bringCherryToForeground") {
      bringCherryToForeground()
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("getHelperLaunchCommand") {
      getBridge()?.getHelperLaunchCommand()
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("grantRecommendedPermissions") Coroutine { ->
      withContext(Dispatchers.Main.immediate) {
        val unavailable = permissionGrantResult(false, false, "shell_grant_unavailable")
        runExclusive(unavailable) { getBridge()?.grantRecommendedPermissions() ?: unavailable }
      }.let { result ->
        buildMap<String, Any> {
          put("ok", result.getBoolean("ok"))
          put("accessibilityGranted", result.getBoolean("accessibilityGranted"))
          put("batteryWhitelisted", result.getBoolean("batteryWhitelisted"))
          result.getString("message")?.let { put("message", it) }
        }
      }
    }
  }

  private fun getBridge(): VirtualDisplayShellBridge? = displayBridge ?: context?.let {
    VirtualDisplayShellBridge(it, scope) { status ->
      sendEvent("onPairingStatusChanged", status)
    }.also { bridge -> displayBridge = bridge }
  }

  private fun installForegroundTracker() {
    if (lifecycleCallbacks != null) return
    val app = context as? Application ?: return
    val current = appContext.currentActivity
    if (current != null && !current.isFinishing && !current.isDestroyed) {
      val processInfo = ActivityManager.RunningAppProcessInfo()
      ActivityManager.getMyMemoryState(processInfo)
      val visible =
        current.window?.decorView?.windowVisibility == View.VISIBLE ||
          processInfo.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
      if (visible) startedActivityIds.add(System.identityHashCode(current))
    }
    appInForeground = startedActivityIds.isNotEmpty()
    val callbacks = object : Application.ActivityLifecycleCallbacks {
      override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
      override fun onActivityStarted(activity: Activity) = onActivityVisible(activity)
      override fun onActivityResumed(activity: Activity) = onActivityVisible(activity)
      override fun onActivityPaused(activity: Activity) = Unit
      override fun onActivityStopped(activity: Activity) =
        onActivityHidden(activity, activity.isChangingConfigurations)
      override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
      override fun onActivityDestroyed(activity: Activity) =
        onActivityHidden(activity, activity.isChangingConfigurations)
    }
    lifecycleCallbacks = callbacks
    trackedApplication = app
    app.registerActivityLifecycleCallbacks(callbacks)
  }

  private fun uninstallForegroundTracker() {
    val callbacks = lifecycleCallbacks ?: return
    trackedApplication?.unregisterActivityLifecycleCallbacks(callbacks)
    trackedApplication = null
    lifecycleCallbacks = null
    startedActivityIds.clear()
    changingConfiguration = false
    appInForeground = false
  }

  private fun onActivityVisible(activity: Activity) {
    startedActivityIds.add(System.identityHashCode(activity))
    changingConfiguration = false
    if (!appInForeground) {
      appInForeground = true
      overlay?.setAppInForeground(true)
    }
  }

  private fun onActivityHidden(activity: Activity, changingConfig: Boolean) {
    changingConfiguration = changingConfig
    startedActivityIds.remove(System.identityHashCode(activity))
    if (startedActivityIds.isEmpty() && !changingConfiguration && appInForeground) {
      appInForeground = false
      overlay?.setAppInForeground(false)
    }
  }

  private fun bringCherryToForeground(): Boolean {
    val app = context ?: return false
    val intent = app.packageManager.getLaunchIntentForPackage(app.packageName) ?: return false
    return runCatching {
      intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
      service?.suppressLaunchTouch()
      app.startActivity(intent)
      true
    }.getOrDefault(false)
  }

  private suspend fun bringAppToForeground(packageName: String): Boolean {
    val app = context ?: return false
    if (packageName == app.packageName) return bringCherryToForeground()
    if (!canLaunchPackage(app, packageName)) return false
    service?.suppressLaunchTouch()
    val wasVirtualTarget = PhoneControlAccessibilityService.watchedVirtualPackage == packageName
    if (wasVirtualTarget) PhoneControlAccessibilityService.watchedVirtualPackage = null
    var launched = false
    try {
      launched = (wasVirtualTarget && displayBridge?.bringToFront(packageName) == true) ||
        launchApp(packageName, Display.DEFAULT_DISPLAY)
      return launched
    } finally {
      if (!launched && wasVirtualTarget && displayBridge?.displayId != null) {
        PhoneControlAccessibilityService.watchedVirtualPackage = packageName
      }
    }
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
    return integer(value) ?: 0
  }

  private suspend fun startPairingWatch(): Boolean {
    if (Build.VERSION.SDK_INT < 30) return false
    val bridge = getBridge() ?: return false
    bridge.stopGuidedPairing()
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
    val helper = bridge?.helperCapabilities()
    val helperConnected = helper != null
    val accessibility = supported && service != null
    val capabilities = service?.serviceInfo?.capabilities ?: 0
    val canCapture = accessibility && (capabilities and AccessibilityServiceInfo.CAPABILITY_CAN_TAKE_SCREENSHOT) != 0
    val canDispatch = accessibility && (capabilities and AccessibilityServiceInfo.CAPABILITY_CAN_PERFORM_GESTURES) != 0
    val overlayGranted = app?.let(Settings::canDrawOverlays) == true
    val batteryOptimizationIgnored = setup?.isBatteryOptimizationIgnored() == true
    val wirelessDebuggingAvailable = setup?.hasWirelessDebuggingSettings() == true
    val displaySupported = bridge?.supportsVirtualDisplay == true
    val displayReady = displaySupported && helperConnected
    val display = bridge?.status() ?: inactiveDisplay()
    val active = display["displayId"] != null
    val independentFocus = when {
      active && helper?.containsKey("independentFocus") == true -> helper.getBoolean("independentFocus")
      active -> display["independentFocusSupported"] == true
      helper?.getBoolean("supportsTrustedDisplay", true) == false -> false
      else -> null
    }
    val imeIsolation = when {
      active && helper?.containsKey("imeIsolation") == true -> helper.getBoolean("imeIsolation")
      active -> display["imeIsolationSupported"] == true
      helper?.getBoolean("supportsImeIsolation", true) == false -> false
      else -> null
    }
    val needsXiaomiSetting = supported && setup?.oemFamily == "xiaomi"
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
      "helperConnected" to helperConnected,
      "helperStatus" to when {
        helperConnected -> "connected"
        displaySupported -> "disconnected"
        else -> "unavailable"
      },
      "canCreateVirtualDisplay" to displaySupported,
      "canCaptureScreen" to (canCapture || (displayReady && accessibility)),
      "canDispatchTouch" to (canDispatch || displayReady),
      "touchSlopPx" to touchSlopPx,
      "supportsIndependentFocus" to independentFocus,
      "supportsImeIsolation" to imeIsolation,
      "needsXiaomiSecuritySetting" to needsXiaomiSetting,
      "needsOemShellSecuritySetting" to (setup?.needsOemShellSecuritySetting() == true),
      "recommendedMode" to if (displayReady && accessibility) "virtual_display" else "foreground_accessibility",
      "issues" to buildList {
        if (!supported) add("platform_unsupported")
        if (supported && !accessibility) add("accessibility_unavailable")
        if (supported && !overlayGranted) add("overlay_permission_missing")
        if (supported && !batteryOptimizationIgnored) add("battery_optimization_restricted")
        if (supported && !displaySupported) add("virtual_display_unavailable")
        if (displaySupported && !wirelessDebuggingAvailable) add("wireless_debugging_settings_unavailable")
        if (displaySupported && !helperConnected) add("wireless_shell_disconnected")
        if (displayReady && independentFocus == false) add("independent_focus_unavailable")
        if (displayReady && imeIsolation == false) add("ime_isolation_unavailable")
      },
      "checkedAt" to System.currentTimeMillis(),
    )
  }

  @Suppress("DEPRECATION") // The integer overload is supported across the platform floor.
  private fun listInstalledApps(): List<Map<String, Any>> {
    val app = context ?: return emptyList()
    val manager = app.packageManager
    val settingsPackage = Intent(Settings.ACTION_SETTINGS).resolveActivity(manager)?.packageName
    val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    val labels = Collator.getInstance()
    return manager.queryIntentActivities(launcher, 0)
      .map { it.activityInfo.applicationInfo }
      .distinctBy { it.packageName }
      .filterNot {
        it.packageName == app.packageName || it.packageName == settingsPackage ||
          isProtectedPhoneControlPackage(it.packageName)
      }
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
    if (!canLaunchPackage(app, packageName)) return false
    val bridge = getBridge() ?: return false
    val intent = app.packageManager.getLaunchIntentForPackage(packageName) ?: return false
    service?.suppressLaunchTouch()
    if (displayId == Display.DEFAULT_DISPLAY) return bridge.launch(intent, displayId, app)
    if (displayId != bridge.displayId ||
      service?.currentWindow(Display.DEFAULT_DISPLAY)?.packageName == packageName) return false
    val previousTarget = PhoneControlAccessibilityService.watchedVirtualPackage
    PhoneControlAccessibilityService.watchedVirtualPackage = packageName
    var visible = false
    try {
      if (!bridge.launch(intent, displayId, app)) return false
      visible = withTimeoutOrNull(3_000) {
        while (displayId == bridge.displayId && hasUnlockedDevice()) {
          if (service?.currentWindow(Display.DEFAULT_DISPLAY)?.packageName == packageName) break
          val owner = bridge.topPackage(displayId) ?: service?.currentWindow(displayId)?.packageName
          if (owner == packageName) return@withTimeoutOrNull true
          delay(100)
        }
        false
      } == true
      return visible
    } finally {
      if (!visible && displayId == bridge.displayId) {
        PhoneControlAccessibilityService.watchedVirtualPackage = previousTarget
      }
    }
  }

  private fun canLaunchPackage(app: Context, packageName: String): Boolean =
    Build.VERSION.SDK_INT >= 30 && hasUnlockedDevice() && !protectedPackage(packageName, app)

  private suspend fun capture(displayId: Int, includeScreenshot: Boolean): Map<String, Any>? {
    val bridge = getBridge() ?: return null
    if (Build.VERSION.SDK_INT < 30 || !ownsDisplay(displayId)) return null
    if (displayId > Display.DEFAULT_DISPLAY) return captureVirtual(bridge, displayId, includeScreenshot)
    val accessibility = service ?: return null
    val size = bridge.size(displayId) ?: return null
    val screen = accessibility.readScreen(displayId) ?: return null
    val window = screen.window
    var screenshot: PhoneControlScreenshot? = null
    if (window.blockedReason != null || screen.hasPasswordField) bridge.invalidateFrames(displayId)
    if (window.blockedReason == null && includeScreenshot && !screen.hasPasswordField) {
      screenshot = accessibility.screenshot(displayId, window, size)
    }
    if (service !== accessibility || !ownsDisplay(displayId)) return null
    val current = accessibility.currentWindow(displayId) ?: return null
    if (current.blockedReason != null) bridge.invalidateFrames(displayId)
    if (current != window && current.blockedReason == null) return null
    if (screenshot != null && !accessibility.mayExposeScreenshot(displayId, window)) {
      bridge.invalidateFrames(displayId)
      screenshot = null
    }

    return buildMap {
      put("displayId", displayId)
      put("width", size.x)
      put("height", size.y)
      put("touchSlopPx", touchSlopPx)
      current.packageName?.let { owner ->
        put("packageName", owner)
        appLabel(owner)?.let { put("appLabel", it) }
      }
      current.activityName?.let { put("activityName", it) }
      put("capturedAt", System.currentTimeMillis())
      if (current.blockedReason != null) {
        put("blockedReason", current.blockedReason)
      } else {
        put("uiTree", screen.nodes)
        put("hasPasswordField", screen.hasPasswordField)
        screenshot?.let {
          put("screenshotBase64", it.base64)
          put("visualGrid", it.visualGrid)
          put("mimeType", "image/jpeg")
        }
      }
    }
  }

  private fun protectedPackage(owner: String, app: Context? = context): Boolean = owner == app?.packageName ||
    owner in PhoneControlAccessibilityService.blockedPackages ||
    isProtectedPhoneControlPackage(owner) ||
    app?.let { Intent(Settings.ACTION_SETTINGS).resolveActivity(it.packageManager)?.packageName } == owner

  private suspend fun captureVirtual(
    bridge: VirtualDisplayShellBridge, id: Int, includeScreenshot: Boolean,
  ): Map<String, Any>? {
    val size = bridge.size(id) ?: return null
    val snapshot = mutableMapOf<String, Any>(
      "displayId" to id, "width" to size.x, "height" to size.y, "capturedAt" to System.currentTimeMillis(),
      "touchSlopPx" to touchSlopPx,
      "uiTree" to emptyList<Map<String, Any>>(),
    )
    fun blocked(reason: String, owner: String? = null): Map<String, Any> {
      bridge.invalidateFrames(id)
      if (owner != null) snapshot["packageName"] = owner
      snapshot["blockedReason"] = reason
      return snapshot
    }
    if (!hasUnlockedDevice()) return blocked("keyguard")
    val accessibility = service
    val screen = accessibility?.readScreen(id)
    val window = screen?.window
    window?.blockedReason?.let { return blocked(it, window.packageName) }
    val shellPackage = bridge.topPackage(id)
    val owner = shellPackage ?: window?.packageName
    listOfNotNull(shellPackage, window?.packageName).firstOrNull { protectedPackage(it) }
      ?.let { return blocked("protected_app", it) }
    if (owner == null || (window?.packageName != null && window.packageName != owner)) {
      bridge.invalidateFrames(id)
      return snapshot.takeIf { ownsDisplay(id) }
    }
    val activity = window?.activityName ?: bridge.topActivity(id)
    val sensitive = screen?.hasPasswordField == true
    // The helper's top package alone cannot establish what else is in a full-display frame.
    val safeDisplay = accessibility != null && window != null &&
      accessibility.mayExposeScreenshot(id, window, fullDisplay = true)
    if (sensitive || !safeDisplay) bridge.invalidateFrames(id) else bridge.observeFramePackage(id, owner)
    val pixels = if (includeScreenshot && !sensitive && safeDisplay && accessibility != null && window != null) {
      bridge.capture(id, window.visibleSinceMs)
        ?: if (accessibility.currentWindow(id) == window) {
          accessibility.screenshot(id, window, size)
        } else null
    } else null
    // A frame and the task/window queries cross different Binder calls. Revalidate before exposing either.
    val currentOwner = bridge.topPackage(id)
    val currentWindow = service?.currentWindow(id)
    if (!ownsDisplay(id)) return null
    if (!hasUnlockedDevice()) return blocked("keyguard")
    currentWindow?.blockedReason?.let { return blocked(it, currentWindow.packageName) }
    listOfNotNull(currentOwner, currentWindow?.packageName).firstOrNull { protectedPackage(it) }
      ?.let { return blocked("protected_app", it) }
    if (service !== accessibility || currentWindow != window || currentOwner != shellPackage) {
      bridge.invalidateFrames(id)
      return null
    }
    snapshot["packageName"] = owner
    appLabel(owner)?.let { snapshot["appLabel"] = it }
    activity?.let { snapshot["activityName"] = it }
    snapshot["uiTree"] = screen?.nodes ?: emptyList<Map<String, Any>>()
    if (screen != null) snapshot["hasPasswordField"] = sensitive
    if (pixels != null) {
      if (window != null && accessibility?.mayExposeScreenshot(id, window, fullDisplay = true) == true) {
        snapshot["screenshotBase64"] = pixels.base64
        snapshot["visualGrid"] = pixels.visualGrid
        snapshot["mimeType"] = "image/jpeg"
      } else {
        bridge.invalidateFrames(id)
      }
    }
    return snapshot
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
    val id = if (request["displayId"] == null) Display.DEFAULT_DISPLAY
      else integer(request["displayId"]) ?: return actionResult(false, "display_unavailable")
    if (!ownsDisplay(id)) return actionResult(false, "display_unavailable")
    val virtual = id > Display.DEFAULT_DISPLAY
    if (virtual && !hasUnlockedDevice()) return actionResult(false, "keyguard")
    val token = request["confirmationToken"]?.let {
      (it as? String)?.takeIf { value -> value.isNotBlank() && value.length <= 128 }
        ?: return actionResult(false, "invalid_confirmation_token")
    }

    val needsTarget = type != "wait" && type != "launch_app" ||
      token != null || request["expectedPackageName"] != null || request["expectedActivityName"] != null ||
      request["expectedTargetBounds"] != null || request["expectedSwipeEndBounds"] != null
    val accessibility = service
    val window = if (needsTarget) accessibility?.currentWindow(id) else null
    var currentPackage = window?.packageName
    if (needsTarget) {
      if (accessibility == null) return actionResult(false, "accessibility_unavailable")
      if (!virtual && window == null) return actionResult(false, "window_unavailable")
      if (window?.blockedReason != null) return actionResult(false, "app_conflict")
      if (virtual) {
        val shellPackage = displayBridge?.topPackage(id)
        if (currentPackage != null && shellPackage != null && shellPackage != currentPackage) {
          return actionResult(false, "app_conflict")
        }
        currentPackage = currentPackage ?: shellPackage ?: return actionResult(false, "target_changed")
        if (protectedPackage(currentPackage) ||
          accessibility.currentWindow(Display.DEFAULT_DISPLAY)?.packageName == currentPackage) {
          return actionResult(false, "app_conflict")
        }
      }
      if (request["expectedPackageName"]?.let { it != currentPackage } == true) return actionResult(false, "app_conflict")
      request["expectedActivityName"]?.let { expected ->
        val activity = window?.activityName ?: if (virtual) displayBridge?.topActivity(id) else null
        if (expected != activity) return actionResult(false, "app_conflict")
      }
    }
    val target = request["expectedTargetBounds"]?.let {
      val bounds = targetBounds(it) ?: return actionResult(false, "invalid_target_bounds")
      if (window == null || accessibility?.matchesTarget(id, window, bounds, type == "input_text") != true) {
        return actionResult(false, "target_changed")
      }
      bounds
    }
    val swipeEnd = request["expectedSwipeEndBounds"]?.let {
      val bounds = targetBounds(it) ?: return actionResult(false, "invalid_target_bounds")
      if (type != "swipe" || window == null || accessibility?.matchesTarget(id, window, bounds, false) != true) {
        return actionResult(false, "target_changed")
      }
      bounds
    }

    fun beforeDispatch(): String? {
      if (!ownsDisplay(id)) return "display_unavailable"
      if (virtual && !hasUnlockedDevice()) return "keyguard"
      return consumeConfirmation(token)
    }

    val ok = when (type) {
      "wait" -> {
        val millis = duration(request, default = 0, max = 30_000) ?: return actionResult(false, "invalid_duration")
        consumeConfirmation(token)?.let { return actionResult(false, it) }
        delay(millis)
        true
      }
      "launch_app" -> {
        val pkg = request["packageName"] as? String ?: return actionResult(false, "invalid_package")
        beforeDispatch()?.let { return actionResult(false, it) }
        return actionResult(launchApp(pkg, id), "app_launch_failed")
      }
      "tap", "long_press", "swipe" -> {
        val size = getBridge()?.size(id) ?: return actionResult(false, "display_unavailable")
        val bounds = if (virtual) Rect(0, 0, size.x, size.y) else
          window?.bounds?.let(::Rect) ?: return actionResult(false, "window_unavailable")
        if (!bounds.intersect(0, 0, size.x, size.y)) {
          return actionResult(false, "target_changed")
        }
        val from = coordinates(if (type == "swipe") request["from"] as? Map<*, *> else request, bounds)
        val to = if (type == "swipe") coordinates(request["to"] as? Map<*, *>, bounds) else from
        if (from == null || to == null) return actionResult(false, "invalid_coordinates")
        if (type == "swipe" && hypot(to.first - from.first, to.second - from.second) <= touchSlopPx) {
          return actionResult(false, "invalid_swipe_distance")
        }
        if (target?.contains(from.first.toInt(), from.second.toInt()) == false ||
          swipeEnd?.contains(to.first.toInt(), to.second.toInt()) == false) {
          return actionResult(false, "target_changed")
        }
        val defaultDuration = when (type) {
          "tap" -> 60L
          "long_press" -> 650L
          else -> 330L
        }
        val millis = duration(request, defaultDuration, 5_000)?.takeIf { it > 0 }
          ?: return actionResult(false, "invalid_duration")
        beforeDispatch()?.let { return actionResult(false, it) }
        if (id == Display.DEFAULT_DISPLAY) {
          val path = Path().apply {
            moveTo(from.first, from.second)
            if (to != from) lineTo(to.first, to.second)
          }
          accessibility?.dispatchTouch(id, path, millis) == true
        } else if (type == "tap" && request["durationMs"] == null) {
          displayBridge?.sendTap(id, from.first.toInt(), from.second.toInt()) == true
        } else {
          displayBridge?.sendSwipe(id, from.first.toInt(), from.second.toInt(),
            to.first.toInt(), to.second.toInt(), millis.toInt()) == true
        }
      }
      "input_text" -> {
        val text = request["text"] as? String ?: return actionResult(false, "invalid_text")
        if (accessibility == null || window == null) return actionResult(false, "no_focused_input")
        fun safeToType(): Boolean = hasUnlockedDevice() && service === accessibility &&
          accessibility.mayExposeScreenshot(id, window, fullDisplay = false)
        if (!safeToType()) return actionResult(false, "target_changed")
        beforeDispatch()?.let { return actionResult(false, it) }
        val applied = accessibility.setText(id, window, text)
        if (applied) {
          if (virtual) displayBridge?.requestFreshFrame(id)
          return actionResult(true)
        }

        // ACTION_SET_TEXT may have moved focus. Only the helper display supports clipboard fallback.
        if (!accessibility.hasFocusedEditableNode(id)) return actionResult(false, "no_focused_input")
        if (!virtual || currentPackage == null) return actionResult(false, "action_rejected")
        val before = accessibility.focusedInputSignature(id)
        fun canPaste(): Boolean = safeToType() && accessibility.hasFocusedEditableNode(id) &&
          accessibility.focusedInputSignature(id) == before
        val pasted = displayBridge?.inputTextViaClipboard(id, text, currentPackage, ::canPaste) == true
        if (!safeToType()) return actionResult(false, "target_changed")
        if (!accessibility.hasFocusedEditableNode(id)) return actionResult(false, "no_focused_input")
        if (!pasted) return actionResult(false, "action_rejected")
        val after = accessibility.focusedInputSignature(id)
        val value = after.first ?: return actionResult(false, "input_unverified")
        if (after == before || (value != text && (text.isEmpty() || !value.contains(text)))) {
          return actionResult(false, "input_unverified")
        }
        true
      }
      "back", "home", "recents" -> {
        if (type == "recents" && id != Display.DEFAULT_DISPLAY) {
          return actionResult(false, "display_navigation_unavailable")
        }
        beforeDispatch()?.let { return actionResult(false, it) }
        if (id == Display.DEFAULT_DISPLAY) {
          accessibility?.performGlobalAction(when (type) {
            "back" -> AccessibilityService.GLOBAL_ACTION_BACK
            "home" -> AccessibilityService.GLOBAL_ACTION_HOME
            else -> AccessibilityService.GLOBAL_ACTION_RECENTS
          }) == true
        } else if (type == "back") displayBridge?.sendBack(id) == true
        else displayBridge?.sendHome(id) == true
      }
      else -> return actionResult(false, "invalid_action")
    }
    return actionResult(ok, "action_rejected")
  }

  private fun consumeConfirmation(token: String?): String? = synchronized(consumedTokens) {
    when {
      token == null -> null
      token in consumedTokens -> "confirmation_token_reused"
      consumedTokens.size >= MAX_CONSUMED_TOKENS -> "confirmation_token_capacity"
      else -> {
        consumedTokens.add(token)
        null
      }
    }
  }

  private fun targetBounds(value: Any?): Rect? {
    val bounds = value as? Map<*, *> ?: return null
    val left = integer(bounds["left"]) ?: return null
    val top = integer(bounds["top"]) ?: return null
    val right = integer(bounds["right"]) ?: return null
    val bottom = integer(bounds["bottom"]) ?: return null
    if (listOf(left, top, right, bottom).any { it !in -16_384..16_384 }) return null
    return Rect(left, top, right, bottom).takeUnless { it.isEmpty }
  }

  private fun integer(value: Any?): Int? {
    val number = (value as? Number)?.toDouble() ?: return null
    return number.toInt().takeIf { it.toDouble() == number }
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

  companion object {
    internal fun pairingRetryIntent(app: Context): Intent? {
      val launch = app.packageManager.getLaunchIntentForPackage(app.packageName) ?: return null
      // Match app.config.ts for side-by-side development, preview and production installs.
      val scheme = when {
        app.packageName.endsWith(".dev") -> "cherrystudio-dev"
        app.packageName.endsWith(".preview") -> "cherrystudio-preview"
        else -> "cherrystudio"
      }
      return Intent(Intent.ACTION_VIEW, Uri.parse("$scheme:///tools/phone-control?pairing=retry"))
        .setComponent(launch.component)
        .setPackage(app.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }

    // An evicted nonce would become usable again. Fail closed at the process-wide limit.
    private const val MAX_CONSUMED_TOKENS = 16_384
    private val consumedTokens = HashSet<String>()
  }

}
