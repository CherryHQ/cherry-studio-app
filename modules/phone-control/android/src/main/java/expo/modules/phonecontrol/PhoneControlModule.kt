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
import android.os.SystemClock
import android.provider.Settings
import android.view.Display
import android.view.KeyEvent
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
  private var overlay: FloatingCapsuleOverlay? = null
  private var foregroundRunning = false
  private var foregroundOverlay: ForegroundControlOverlay? = null
  private var pairingWatch: Job? = null
  private var lifecycleCallbacks: Application.ActivityLifecycleCallbacks? = null
  private var trackedApplication: Application? = null
  private val startedActivityIds = LinkedHashSet<Int>()
  private var recreatingCount = 0
  private var appInForeground = false
  private var lastMovedMainTaskId: Int = -1
  private var lastMovedMainPackage: String? = null
  private val context: Context? get() = appContext.reactContext?.applicationContext
  private val touchSlopPx: Int
    get() = context?.let { app -> ViewConfiguration.get(app).scaledTouchSlop } ?: 32
  private val activityContext: Context? get() = appContext.currentActivity ?: context
  private val service: PhoneControlAccessibilityService?
    get() = PhoneControlAccessibilityService.instance

  private val emitPairingStatus: (Map<String, Any>) -> Unit = { payload ->
    sendEvent("onPairingStatusChanged", payload)
  }

  private val onAccessibilityUnbind: () -> Unit = {
    handler.post {
      if (foregroundRunning) interruptForeground("app_conflict")
      overlay?.onAccessibilityUnbound()
    }
  }

  private val emitAccessibilityEvent: (String, Map<String, Any>) -> Unit = { name, payload ->
    if (payload["blockedReason"] == "keyguard") handler.post { PhoneVoiceActivity.cancel() }
    val displayId = payload["displayId"]
    val bridge = getBridge()
    if (displayId == Display.DEFAULT_DISPLAY || displayId == bridge?.displayId) {
      if (foregroundRunning && displayId == Display.DEFAULT_DISPLAY) {
        if (name == "onWindowStateEvent") {
          if (payload["blockedReason"] == "keyguard") foregroundRunning = false
          if (payload["blockedReason"] != null || payload["packageName"] != null) {
            updateForegroundOverlay(payload["blockedReason"] == null)
          }
        } else if (name == "onUserTouchInterrupt") {
          stopForegroundControl()
        }
      }
      if (name == "onWindowStateEvent" && displayId is Int && displayId != Display.DEFAULT_DISPLAY) {
        val sensitive = payload["blockedReason"] != null ||
          (service?.hasSensitiveWindowContent(displayId) == true)
        if (sensitive) {
          bridge?.invalidateFrames(displayId, redact = true)
        } else {
          bridge?.invalidateFrames(displayId, redact = false)
          bridge?.setDisplayRedacted(displayId, false)
        }
      }
      sendEvent(name, payload)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("PhoneControl")
    Events(
      "onPhoneControlCapsuleAction",
      "onPhoneVoiceCommand",
      "onUserTouchInterrupt",
      "onWindowStateEvent",
      "onPairingCodeDetected",
      "onPairingStatusChanged",
    )

    View(PhoneControlPreviewView::class) {
      Name("PhoneControlPreviewView")
      Events("onFrameMetrics", "onTapToTakeOver", "onInteractionChange")

      Prop("displayId") { view: PhoneControlPreviewView, value: Int? ->
        view.setDisplayId(value)
      }
      Prop("interactive") { view: PhoneControlPreviewView, value: Boolean? ->
        view.setInteractive(value == true)
      }
      Prop("expanded") { view: PhoneControlPreviewView, value: Boolean? ->
        view.setExpanded(value == true)
      }
      Prop("retainLastFrame") { view: PhoneControlPreviewView, value: Boolean? ->
        view.setRetainLastFrame(value == true)
      }
      Prop("tapToTakeOver") { view: PhoneControlPreviewView, value: Boolean? ->
        view.setTapToTakeOver(value == true)
      }
      Prop("redacted") { view: PhoneControlPreviewView, value: Boolean? ->
        view.setRedacted(value == true)
      }
      Prop("cornerRadius") { view: PhoneControlPreviewView, value: Float? ->
        view.setCornerRadius(value ?: 0f)
      }
      Prop("fallbackBase64") { view: PhoneControlPreviewView, value: String? ->
        view.setFallbackBase64(value)
      }
    }

    OnCreate {
      handler.post {
        context?.let { HelperHub.init(it) }
        PhoneControlBridgeHost.addPairingListener(emitPairingStatus)
        PhoneControlAccessibilityService.eventListener = emitAccessibilityEvent
        PhoneControlAccessibilityService.unbindListener = onAccessibilityUnbind
        installForegroundTracker()
      }
    }
    OnDestroy {
      handler.post {
        scope.cancel()
        PhoneControlBridgeHost.removePairingListener(emitPairingStatus)
        if (PhoneControlAccessibilityService.eventListener === emitAccessibilityEvent) {
          PhoneControlAccessibilityService.eventListener = null
        }
        if (PhoneControlAccessibilityService.unbindListener === onAccessibilityUnbind) {
          PhoneControlAccessibilityService.unbindListener = null
        }
        PhoneVoiceActivity.cancel()
        stopForegroundControl()
        uninstallForegroundTracker()
        overlay?.dispose()
        overlay = null
      }
    }

    AsyncFunction("getSelfCheck") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { selfCheck() }
    }
    AsyncFunction("setBootRestoreEnabled") { enabled: Boolean ->
      getBridge()?.setBootRestoreEnabled(enabled)
      Unit
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("reconnectHelper") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { getBridge()?.reconnectHelperIfPaired() == true }
    }
    AsyncFunction("repairAccessibility") Coroutine { ->
      withContext(Dispatchers.IO) {
        val app = context ?: return@withContext false
        if (PhoneControlAccessibilityService.instance != null) return@withContext true
        if (hasWriteSecureSettings(app) && repairAccessibilityDirect(app)) {
          return@withContext true
        }
        getBridge()?.grantRecommendedPermissions()?.getBoolean("accessibilityGranted") == true
      }
    }
    AsyncFunction("listInstalledApps") Coroutine { ->
      withContext(Dispatchers.IO) { listInstalledApps() }
    }
    AsyncFunction("setBlockedPackages") { packages: List<String> ->
      PhoneControlAccessibilityService.blockedPackages = packages.toSet()
      getBridge()?.let { bridge -> bridge.displayId?.let { bridge.invalidateFrames(it, redact = false) } }
      Unit
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("launchApp") Coroutine { packageName: String, displayId: Int ->
      withContext(Dispatchers.Main.immediate) {
        runExclusive(false) {
          (displayId != Display.DEFAULT_DISPLAY || foregroundRunning) && launchApp(packageName, displayId)
        }
      }
    }
    AsyncFunction("captureForDecision") Coroutine { displayId: Int ->
      withContext(Dispatchers.Main.immediate) { capture(displayId, null) }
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
      withContext(Dispatchers.Main.immediate) {
        lastMovedMainTaskId = -1
        lastMovedMainPackage = null
        PhoneControlAccessibilityService.watchedVirtualPackage = null
        getBridge()?.destroy()
      }
      Unit
    }
    AsyncFunction("getVirtualDisplayStatus") {
      getBridge()?.status() ?: inactiveDisplay()
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("setAudioMuted") Coroutine { packageName: String, muted: Boolean ->
      withContext(Dispatchers.Main.immediate) { getBridge()?.setAudioMuted(packageName, muted) == true }
    }
    AsyncFunction("moveTaskToMain") Coroutine { displayId: Int ->
      withContext(Dispatchers.Main.immediate) {
        val bridge = getBridge() ?: return@withContext -1
        if (displayId <= Display.DEFAULT_DISPLAY || displayId != bridge.displayId) return@withContext -1
        val taskId = bridge.topTaskId(displayId)
        if (taskId < 0) return@withContext -1
        val pkg = PhoneControlAccessibilityService.watchedVirtualPackage ?: bridge.topPackage(displayId)
        PhoneControlAccessibilityService.watchedVirtualPackage = null
        service?.suppressLaunchTouch()
        if (bridge.moveTask(taskId, Display.DEFAULT_DISPLAY)) {
          lastMovedMainTaskId = taskId
          lastMovedMainPackage = pkg
          taskId
        } else {
          PhoneControlAccessibilityService.watchedVirtualPackage = pkg
          -1
        }
      }
    }
    AsyncFunction("returnTaskToVirtual") Coroutine { taskId: Int, displayId: Int ->
      withContext(Dispatchers.Main.immediate) {
        val bridge = getBridge() ?: return@withContext false
        val effectiveTaskId = if (taskId > 0) taskId else lastMovedMainTaskId
        if (effectiveTaskId <= 0 || displayId <= Display.DEFAULT_DISPLAY || displayId != bridge.displayId) {
          return@withContext false
        }
        val moved = bridge.moveTask(effectiveTaskId, displayId)
        if (moved) {
          val restoredPkg = lastMovedMainPackage ?: bridge.topPackage(displayId)
          if (restoredPkg != null) PhoneControlAccessibilityService.watchedVirtualPackage = restoredPkg
          if (effectiveTaskId == lastMovedMainTaskId) {
            lastMovedMainTaskId = -1
            lastMovedMainPackage = null
          }
        }
        moved
      }
    }
    AsyncFunction("sendKey") Coroutine { displayId: Int, key: String ->
      withContext(Dispatchers.Main.immediate) {
        val keyCode = mapKeyCode(key) ?: return@withContext false
        if (displayId == Display.DEFAULT_DISPLAY) {
          when (keyCode) {
            KeyEvent.KEYCODE_BACK -> service?.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK) == true
            KeyEvent.KEYCODE_HOME -> service?.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME) == true
            else -> false
          }
        } else {
          getBridge()?.sendKey(displayId, keyCode) == true
        }
      }
    }
    AsyncFunction("setPreviewRedacted") { displayId: Int, redacted: Boolean ->
      getBridge()?.setDisplayRedacted(displayId, redacted)
      Unit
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
      withContext(Dispatchers.Main.immediate) { getBridge()?.stopGuidedPairing() }
      Unit
    }
    AsyncFunction("startPairingCodeWatch") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { startPairingWatch() }
    }
    AsyncFunction("stopPairingCodeWatch") {
      stopPairingWatch()
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("setForegroundControl") { active: Boolean, completed: Boolean ->
      if (active) {
        val window = checkNotNull(service).currentWindow(Display.DEFAULT_DISPLAY)
        foregroundRunning = true
        updateForegroundOverlay(window != null && window.blockedReason == null)
      } else {
        stopForegroundControl(completed)
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("updateCapsule") { update: Map<String, Any?> ->
      if (update["state"] != "ball") PhoneVoiceActivity.cancel()
      if (update["state"] == "hidden") {
        overlay?.hide()
        true
      } else {
        installForegroundTracker()
        val app = context
        val updated = runCatching {
          if (app == null) return@runCatching false
          val capsule = overlay ?: FloatingCapsuleOverlay(app) { action ->
            if (action == "listen") {
              if (hasUnlockedDevice()) PhoneVoiceActivity.listen(app) { text ->
                if (hasUnlockedDevice()) sendEvent("onPhoneVoiceCommand", mapOf("text" to text))
              }
            } else {
              if (action == "pause" || action == "stop") stopForegroundControl()
              if (action == "open" || action == "review_confirm") bringCherryToForeground()
              sendEvent("onPhoneControlCapsuleAction", mapOf("action" to action))
            }
          }.also {
            it.setAppInForeground(appInForeground)
            overlay = it
          }
          if (!capsule.canDisplayOverlay()) return@runCatching false
          capsule.update(update)
        }.getOrDefault(false)
        if (!updated) {
          overlay?.hide()
        }
        updated
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("hideCapsule") {
      PhoneVoiceActivity.cancel()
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
        getBridge()?.prepareWirelessSettings()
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
    AsyncFunction("getHelperLaunchCommand") Coroutine { ->
      withContext(Dispatchers.IO) {
        getBridge()?.getHelperLaunchCommand()
      }
    }
    AsyncFunction("grantRecommendedPermissions") Coroutine { ->
      withContext(Dispatchers.Main.immediate) {
        val unavailable = permissionGrantResult(false, false, "shell_grant_unavailable")
        runExclusive(unavailable) { getBridge()?.grantRecommendedPermissions() ?: unavailable }
      }.let { result ->
        buildMap<String, Any> {
          put("ok", result.getBoolean("ok"))
          put("accessibilityGranted", result.getBoolean("accessibilityGranted"))
          put("batteryWhitelisted", result.getBoolean("batteryWhitelisted"))
          put("writeSecureSettingsGranted", result.getBoolean("writeSecureSettingsGranted"))
          result.getString("message")?.let { put("message", it) }
        }
      }
    }
  }

  private fun getBridge(): VirtualDisplayShellBridge? = context?.let(PhoneControlBridgeHost::getOrCreate)

  private fun stopForegroundControl(completed: Boolean = false) {
    foregroundRunning = false
    foregroundOverlay?.close(completed)
    foregroundOverlay = null
  }

  private fun interruptForeground(reason: String) {
    // Invalidate pending native moves synchronously, before crossing the JS bridge.
    stopForegroundControl()
    sendEvent("onUserTouchInterrupt", mapOf("displayId" to Display.DEFAULT_DISPLAY, "reason" to reason))
  }

  private fun updateForegroundOverlay(allowed: Boolean) {
    if (!foregroundRunning || !allowed) {
      foregroundOverlay?.close()
      foregroundOverlay = null
      return
    }
    if (foregroundOverlay != null) return
    val accessibility = service ?: return interruptForeground("app_conflict")
    val shield = ForegroundControlOverlay(accessibility) { interruptForeground("user_interrupt") }
    foregroundOverlay = shield
    try {
      shield.show()
      overlay?.raiseAboveShield()
    } catch (_: RuntimeException) {
      interruptForeground("app_conflict")
    }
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
    recreatingCount = 0
    appInForeground = false
  }

  private fun onActivityVisible(activity: Activity) {
    startedActivityIds.add(System.identityHashCode(activity))
    recreatingCount = 0
    if (!appInForeground) {
      appInForeground = true
      updateForegroundOverlay(false)
      overlay?.setAppInForeground(true)
    }
  }

  private fun onActivityHidden(activity: Activity, changingConfig: Boolean) {
    if (changingConfig) recreatingCount++
    startedActivityIds.remove(System.identityHashCode(activity))
    if (startedActivityIds.isEmpty() && recreatingCount == 0 && appInForeground) {
      appInForeground = false
      if (foregroundRunning && foregroundOverlay == null) {
        val window = service?.currentWindow(Display.DEFAULT_DISPLAY)
        updateForegroundOverlay(window != null && window.blockedReason == null)
      }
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
    val bridge = getBridge()
    val wasVirtualTarget = PhoneControlAccessibilityService.watchedVirtualPackage == packageName
    if (wasVirtualTarget) PhoneControlAccessibilityService.watchedVirtualPackage = null
    var launched = false
    try {
      // Non-destructive moveTask first if the target is alive on the virtual display.
      val activeDisplayId = bridge?.displayId
      if (wasVirtualTarget && activeDisplayId != null) {
        val taskId = bridge.topTaskId(activeDisplayId)
        if (taskId > 0 && bridge.moveTask(taskId, Display.DEFAULT_DISPLAY)) {
          lastMovedMainTaskId = taskId
          launched = true
        }
      }
      if (!launched) {
        launched = (wasVirtualTarget && bridge?.bringToFront(packageName) == true) ||
          launchApp(packageName, Display.DEFAULT_DISPLAY)
      }
      return launched
    } finally {
      if (!launched && wasVirtualTarget && bridge?.displayId != null) {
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
    val a11yStatus = if (supported && app != null) accessibilityBindingStatus(app) else "off"
    val accessibility = a11yStatus == "on"
    val capabilities = service?.serviceInfo?.capabilities ?: 0
    val canCapture = accessibility && (capabilities and AccessibilityServiceInfo.CAPABILITY_CAN_TAKE_SCREENSHOT) != 0
    val canDispatch = accessibility && (capabilities and AccessibilityServiceInfo.CAPABILITY_CAN_PERFORM_GESTURES) != 0
    val systemOverlayGranted = app?.let(Settings::canDrawOverlays) == true
    val overlayAvailable = accessibility || systemOverlayGranted
    val batteryOptimizationIgnored = setup?.isBatteryOptimizationIgnored() == true
    val wirelessDebuggingAvailable = setup?.hasWirelessDebuggingSettings() == true
    val developerOptionsEnabled = setup?.isDeveloperOptionsEnabled() == true
    val usbDebuggingEnabled = setup?.isUsbDebuggingEnabled() == true
    val wirelessDebuggingEnabled = setup?.isWirelessDebuggingEnabled()
    val wifiConnected = setup?.isWifiConnected() == true
    val writeSecureSettingsGranted = app?.let(::hasWriteSecureSettings) == true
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
      "accessibilityStatus" to a11yStatus,
      "overlayPermissionGranted" to overlayAvailable,
      "systemOverlayPermissionGranted" to systemOverlayGranted,
      "batteryOptimizationIgnored" to batteryOptimizationIgnored,
      "supportsRestrictedSettingsUnlock" to (setup?.supportsRestrictedSettingsUnlock() == true),
      "wirelessDebuggingSettingsAvailable" to wirelessDebuggingAvailable,
      "developerOptionsEnabled" to developerOptionsEnabled,
      "usbDebuggingEnabled" to usbDebuggingEnabled,
      "wirelessDebuggingEnabled" to wirelessDebuggingEnabled,
      "wifiConnected" to wifiConnected,
      "writeSecureSettingsGranted" to writeSecureSettingsGranted,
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
        if (supported && !overlayAvailable) add("overlay_permission_missing")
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

  @Suppress("DEPRECATION")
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
    if (displayId == Display.DEFAULT_DISPLAY) {
      val active = service?.currentWindow(displayId)
      if (active?.packageName == packageName && active.blockedReason == null) return true
    }
    val intent = app.packageManager.getLaunchIntentForPackage(packageName) ?: return false
    service?.suppressLaunchTouch()
    if (displayId == Display.DEFAULT_DISPLAY) return bridge.launch(intent, displayId, app)
    if (displayId != bridge.displayId ||
      service?.currentWindow(Display.DEFAULT_DISPLAY)?.packageName == packageName
    ) return false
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
      if (visible) {
        // Fast opportunistic splash-ad skip on newly launched virtual-display apps.
        delay(250)
        val (clicked, center) = service?.findSplashSkipTarget(displayId) ?: (false to null)
        if (!clicked && center != null) {
          bridge.sendTap(displayId, center.x, center.y)
        }
      }
      return visible
    } finally {
      if (!visible && displayId == bridge.displayId) {
        PhoneControlAccessibilityService.watchedVirtualPackage = previousTarget
      }
    }
  }

  private fun canLaunchPackage(app: Context, packageName: String): Boolean =
    Build.VERSION.SDK_INT >= 30 && hasUnlockedDevice() && !protectedPackage(packageName, app)

  // null means tree-first. A UI-less window needs pixels in this same observation.
  private fun needsImage(requested: Boolean?, screen: PhoneControlAccessibilityService.Screen?) =
    requested ?: screen?.nodes.orEmpty().none { node ->
      node["text"] != null || node["contentDescription"] != null || node["hintText"] != null ||
        (node["resourceId"] != null && (node["clickable"] == true || node["editable"] == true))
    }

  private suspend fun capture(displayId: Int, includeScreenshot: Boolean?): Map<String, Any>? {
    val bridge = getBridge() ?: return null
    if (Build.VERSION.SDK_INT < 30 || !ownsDisplay(displayId)) return null
    if (displayId > Display.DEFAULT_DISPLAY) return captureVirtual(bridge, displayId, includeScreenshot)
    val accessibility = service ?: return null
    val size = bridge.size(displayId) ?: return null
    val screen = accessibility.readScreen(displayId) ?: return null
    val window = screen.window
    if (foregroundRunning) updateForegroundOverlay(window.blockedReason == null)
    var screenshot: PhoneControlScreenshot? = null
    if (window.blockedReason != null || screen.hasPasswordField) bridge.invalidateFrames(displayId, redact = true)
    if (window.blockedReason == null && needsImage(includeScreenshot, screen) && !screen.hasPasswordField) {
      val shield = foregroundOverlay
      val needsConceal = Build.VERSION.SDK_INT < 34 && (overlay != null || shield != null)
      try {
        if (needsConceal) {
          shield?.conceal(true)
          val capsule = overlay?.conceal()
          if (!awaitOverlayFrames(shield ?: capsule)) return null
        }
        screenshot = accessibility.screenshot(displayId, window, size)
      } finally {
        if (needsConceal) {
          shield?.conceal(false)
          overlay?.restore()
        }
      }
    }
    if (service !== accessibility || !ownsDisplay(displayId)) return null
    val current = accessibility.currentWindow(displayId) ?: return null
    if (current.blockedReason != null) bridge.invalidateFrames(displayId, redact = true)
    if (current != window && current.blockedReason == null) return null
    if (screenshot != null && !accessibility.mayExposeScreenshot(displayId, window)) {
      bridge.invalidateFrames(displayId, redact = true)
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
        put("keyboardVisible", screen.keyboardVisible)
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
    bridge: VirtualDisplayShellBridge, id: Int, includeScreenshot: Boolean?,
  ): Map<String, Any>? {
    val size = bridge.size(id) ?: return null
    val snapshot = mutableMapOf<String, Any>(
      "displayId" to id, "width" to size.x, "height" to size.y, "capturedAt" to System.currentTimeMillis(),
      "touchSlopPx" to touchSlopPx,
      "uiTree" to emptyList<Map<String, Any>>(),
    )
    fun blocked(reason: String, owner: String? = null): Map<String, Any> {
      bridge.invalidateFrames(id, redact = true)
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
      bridge.invalidateFrames(id, redact = false)
      return snapshot.takeIf { ownsDisplay(id) }
    }
    val activity = window?.activityName ?: bridge.topActivity(id)
    val sensitive = screen?.hasPasswordField == true
    val safeDisplay = accessibility != null && window != null &&
      accessibility.mayExposeScreenshot(id, window, fullDisplay = true)
    if (sensitive || !safeDisplay) bridge.invalidateFrames(id, redact = true) else bridge.observeFramePackage(id, owner)
    val pixels = if (needsImage(includeScreenshot, screen) && !sensitive && safeDisplay && accessibility != null && window != null) {
      bridge.capture(id, window.visibleSinceMs)
        ?: if (accessibility.currentWindow(id) == window) {
          accessibility.screenshot(id, window, size)
        } else null
    } else null
    val currentOwner = bridge.topPackage(id)
    val currentWindow = service?.currentWindow(id)
    if (!ownsDisplay(id)) return null
    if (!hasUnlockedDevice()) return blocked("keyguard")
    currentWindow?.blockedReason?.let { return blocked(it, currentWindow.packageName) }
    listOfNotNull(currentOwner, currentWindow?.packageName).firstOrNull { protectedPackage(it) }
      ?.let { return blocked("protected_app", it) }
    if (service !== accessibility || currentWindow != window || currentOwner != shellPackage) {
      bridge.invalidateFrames(id, redact = false)
      return null
    }
    snapshot["packageName"] = owner
    appLabel(owner)?.let { snapshot["appLabel"] = it }
    activity?.let { snapshot["activityName"] = it }
    snapshot["keyboardVisible"] = screen?.keyboardVisible == true
    snapshot["uiTree"] = screen?.nodes ?: emptyList<Map<String, Any>>()
    if (screen != null) snapshot["hasPasswordField"] = sensitive
    if (pixels != null) {
      if (window != null && accessibility?.mayExposeScreenshot(id, window, fullDisplay = true) == true) {
        snapshot["screenshotBase64"] = pixels.base64
        snapshot["visualGrid"] = pixels.visualGrid
        snapshot["mimeType"] = "image/jpeg"
      } else {
        bridge.invalidateFrames(id, redact = true)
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
    val bridge = getBridge() ?: return actionResult(false, "display_unavailable")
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

    val needsTarget = (type != "wait" && type != "launch_app") ||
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
        val shellPackage = bridge.topPackage(id)
        if (currentPackage != null && shellPackage != null && shellPackage != currentPackage) {
          return actionResult(false, "app_conflict")
        }
        currentPackage = currentPackage ?: shellPackage ?: return actionResult(false, "target_changed")
        if (protectedPackage(currentPackage) ||
          accessibility.currentWindow(Display.DEFAULT_DISPLAY)?.packageName == currentPackage
        ) {
          return actionResult(false, "app_conflict")
        }
      }
      if (request["expectedPackageName"]?.let { it != currentPackage } == true) return actionResult(false, "app_conflict")
      request["expectedActivityName"]?.let { expected ->
        val activity = window?.activityName ?: if (virtual) bridge.topActivity(id) else null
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

    val shield = if (virtual) null else foregroundOverlay
    fun beforeDispatch(): String? {
      if (!ownsDisplay(id)) return "display_unavailable"
      if (!hasUnlockedDevice()) return "keyguard"
      if (!virtual && type != "home" && (!foregroundRunning || shield !== foregroundOverlay)) return "app_conflict"
      return consumeConfirmation(token)
    }

    suspend fun touch(
      from: Pair<Float, Float>,
      to: Pair<Float, Float>,
      millis: Long,
      isTap: Boolean,
    ): Boolean {
      if (virtual) {
        return if (isTap) bridge.sendTap(id, from.first.toInt(), from.second.toInt())
        else bridge.sendSwipe(id, from.first.toInt(), from.second.toInt(), to.first.toInt(), to.second.toInt(), millis.toInt())
      }
      if (shield == null || accessibility == null || window == null) return false
      val path = Path().apply {
        moveTo(from.first, from.second)
        if (from != to) lineTo(to.first, to.second)
      }
      suspend fun inject(): Boolean = shield.dispatchAt(from.first, from.second) {
        // Changing our own touch region can advance the window timestamp. Recheck the
        // actual app, bounds and approved targets after layout and before each DOWN.
        if (shield !== foregroundOverlay || service !== accessibility || !hasUnlockedDevice()) return@dispatchAt false
        val live = accessibility.currentWindow(id) ?: return@dispatchAt false
        if (live != window.copy(visibleSinceMs = live.visibleSinceMs) ||
          !accessibility.canTouch(id, live, from, to) ||
          (target != null && !accessibility.matchesTarget(id, live, target, false)) ||
          (swipeEnd != null && !accessibility.matchesTarget(id, live, swipeEnd, false))
        ) return@dispatchAt false
        shield.press(to.first, to.second, millis)
        accessibility.dispatchTouch(id, path, millis)
      }
      return overlay?.passInjectedGesturesThrough { inject() } ?: inject()
    }

    // Prepare main-screen spill watch & settle baselines for virtual-display interactive actions.
    val trackSpill = virtual && type in setOf("tap", "double_tap", "long_press", "swipe", "tap_ref")
    val beforeFrame = if (virtual && type != "wait") bridge.latestLumaGrid(id) else null
    val beforeTree = if (type != "wait") accessibility?.treeFingerprint(id) else null
    val spillSince = if (trackSpill) SystemClock.uptimeMillis() else 0L
    val mainTopBefore = if (trackSpill) bridge.watchMainScreen(3_500) else -1
    val mainInteractionsBefore = PhoneControlAccessibilityService.mainScreenInteractionCount.get()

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
      "tap_ref" -> {
        val ref = parseRefIndex(request["ref"]) ?: return actionResult(false, "invalid_ref")
        val refAction = (request["refAction"] as? String) ?: "click"
        if (!virtual) {
          val point = accessibility?.refCenter(id, ref) ?: return actionResult(false, "target_changed")
          if (shield == null || target?.contains(point.x, point.y) == false) return actionResult(false, "target_changed")
          shield.approach(point.x.toFloat(), point.y.toFloat())
          if (window == null || accessibility.currentWindow(id) != window || accessibility.refCenter(id, ref) != point ||
            (target != null && !accessibility.matchesTarget(id, window, target, false))
          ) return actionResult(false, "target_changed")
        }
        beforeDispatch()?.let { return actionResult(false, it) }
        val (performed, center) = accessibility?.performRefAction(id, ref, refAction) ?: (false to null)
        if (performed) {
          if (virtual) bridge.requestFreshFrame(id)
          else if (center != null) shield?.press(center.x.toFloat(), center.y.toFloat())
          true
        } else if (center != null && (refAction == "click" || refAction == "long_click")) {
          if (target?.contains(center.x, center.y) == false) {
            return actionResult(false, "target_changed")
          }
          val holdMs = if (refAction == "long_click") 650L else 60L
          val point = center.x.toFloat() to center.y.toFloat()
          touch(point, point, holdMs, isTap = refAction == "click")
        } else {
          false
        }
      }
      "tap", "double_tap", "long_press", "swipe" -> {
        val size = bridge.size(id) ?: return actionResult(false, "display_unavailable")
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
          swipeEnd?.contains(to.first.toInt(), to.second.toInt()) == false
        ) {
          return actionResult(false, "target_changed")
        }
        if (!virtual && shield == null) return actionResult(false, "app_conflict")
        shield?.approach(from.first, from.second)
        if (window != null && accessibility?.canTouch(id, window, from, to) != true) {
          return actionResult(false, "target_covered")
        }
        val defaultDuration = when (type) {
          "tap", "double_tap" -> 60L
          "long_press" -> 650L
          else -> 330L
        }
        val millis = duration(request, defaultDuration, 5_000)?.takeIf { it > 0 }
          ?: return actionResult(false, "invalid_duration")
        beforeDispatch()?.let { return actionResult(false, it) }
        when (type) {
          "double_tap" -> {
            val first = touch(from, from, 50L, isTap = true)
            if (first) {
              delay(80L)
              touch(from, from, 50L, isTap = true)
            } else false
          }
          "tap" -> touch(from, from, millis, isTap = request["durationMs"] == null)
          else -> touch(from, to, millis, isTap = false)
        }
      }
      "input_text" -> {
        val text = request["text"] as? String ?: return actionResult(false, "invalid_text")
        if (accessibility == null || window == null) return actionResult(false, "no_focused_input")
        fun safeToType(): Boolean = hasUnlockedDevice() && service === accessibility &&
          accessibility.mayExposeScreenshot(id, window, fullDisplay = false)
        if (!safeToType()) return actionResult(false, "target_changed")
        beforeDispatch()?.let { return actionResult(false, it) }
        if (!accessibility.hasFocusedEditableNode(id)) return actionResult(false, "no_focused_input")
        val before = accessibility.focusedInputSignature(id)
        // Some accessibility editors expose a label even when empty. Only accept the exact
        // prefix observed before this write, never a substring match on arbitrary user text.
        val prefix = before.first?.takeIf { it == "搜索, " || it == "搜尋, " || it.equals("Search, ", ignoreCase = true) }
        fun unchanged() = safeToType() && accessibility.hasFocusedEditableNode(id) &&
          accessibility.focusedInputSignature(id) == before
        // A dispatched write can settle asynchronously. Never paste over an uncertain write.
        val accepted = when {
          before.first == text -> true
          accessibility.setText(id, window, text) -> true
          !unchanged() -> return actionResult(false, "target_changed")
          virtual && currentPackage != null ->
            bridge.inputTextViaClipboard(id, text, currentPackage, ::unchanged, replaceExisting = true)
          !virtual -> accessibility.commitFocusedText(window, text)
          else -> false
        }
        if (virtual) bridge.requestFreshFrame(id)
        for (attempt in 0..3) {
          if (attempt > 0) delay(100)
          if (!safeToType()) return actionResult(false, "target_changed")
          val actual = accessibility.focusedInputSignature(id).first
          if (actual == text || (accepted && prefix != null && actual == prefix + text)) return actionResult(true)
          if (!accepted) break
        }
        return actionResult(false, "input_unverified")
      }
      "clear_text" -> {
        if (accessibility == null || window == null) return actionResult(false, "no_focused_input")
        beforeDispatch()?.let { return actionResult(false, it) }
        if (accessibility.clearFocusedText(id, window)) {
          if (virtual) bridge.requestFreshFrame(id)
          true
        } else if (virtual) {
          bridge.clearTextOnDisplay(id)
        } else false
      }
      "press_key" -> {
        val keyName = request["key"] as? String ?: return actionResult(false, "invalid_action")
        val keyCode = mapKeyCode(keyName) ?: return actionResult(false, "invalid_action")
        beforeDispatch()?.let { return actionResult(false, it) }
        if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER && token == null) return actionResult(false, "confirmation_required")
        if (keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_SEARCH) {
          if (accessibility == null || window == null) return actionResult(false, "no_focused_input")
          val searchOnly = request["requireSearchAction"] == true
          if (!searchOnly && token == null) return actionResult(false, "confirmation_required")
          accessibility.submitEditor(id, window, searchOnly) ||
            (!searchOnly && virtual && accessibility.hasFocusedEditableNode(id) && bridge.sendKey(id, keyCode))
        } else if (id == Display.DEFAULT_DISPLAY) {
          when (keyCode) {
            KeyEvent.KEYCODE_BACK -> accessibility?.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK) == true
            KeyEvent.KEYCODE_HOME -> accessibility?.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME) == true
            else -> false
          }
        } else {
          bridge.sendKey(id, keyCode)
        }
      }
      "back", "home", "recents" -> {
        if (request["requireKeyboardVisible"] == true &&
          (window == null || accessibility?.hasKeyboard(id, window) != true)
        ) return actionResult(false, "keyboard_changed")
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
        } else if (type == "back") bridge.sendBack(id)
        else bridge.sendHome(id)
      }
      else -> return actionResult(false, "invalid_action")
    }

    if (ok && type != "wait" && request["skipSettle"] != true) {
      if (accessibility != null && beforeTree != null) {
        ChangeWait.awaitStableChange(
          frame = { if (virtual) bridge.latestLumaGrid(id) else null },
          quietForMs = { accessibility.quietForMs(id) },
          treeChanged = { accessibility.treeFingerprint(id) != beforeTree },
          beforeFrame = beforeFrame,
          capMs = if (virtual) 1_400L else 900L,
        )
      }
      if (trackSpill && ownsDisplay(id)) {
        val userTouchedMain = PhoneControlAccessibilityService.mainScreenInteractionCount.get() != mainInteractionsBefore
        val arrivals = MainScreenSpill.parseArrivals(bridge.mainScreenArrivals(spillSince))
        val excluded = buildSet {
          context?.packageName?.let(::add)
          addAll(PhoneControlAccessibilityService.blockedPackages)
          add("com.android.systemui")
          add("com.android.settings")
          add("com.android.permissioncontroller")
          add("com.google.android.permissioncontroller")
        }
        val homePkgs = homePackages(context)
        val toPullBack = MainScreenSpill.pickPullBackTasks(
          arrivals = arrivals,
          since = spillSince,
          windowMs = 3_500L,
          topBefore = mainTopBefore,
          excludedPackages = excluded + homePkgs,
          userTouchedMain = userTouchedMain,
          homePackages = homePkgs,
        )
        for (spilled in toPullBack) {
          val pkg = spilled.packageName ?: continue
          if (protectedPackage(pkg)) continue
          bridge.moveTask(spilled.taskId, id)
        }
      }
    }

    return actionResult(ok, "action_rejected")
  }

  private fun parseRefIndex(value: Any?): Int? = when (value) {
    is Number -> value.toInt().takeIf { it > 0 }
    is String -> value.trim().removePrefix("@e").removePrefix("e").toIntOrNull()?.takeIf { it > 0 }
    else -> null
  }

  private fun mapKeyCode(key: String): Int? = when (key.trim().lowercase()) {
    "back" -> KeyEvent.KEYCODE_BACK
    "home" -> KeyEvent.KEYCODE_HOME
    "enter", "return" -> KeyEvent.KEYCODE_ENTER
    "search" -> KeyEvent.KEYCODE_SEARCH
    "del", "delete", "backspace" -> KeyEvent.KEYCODE_DEL
    "forward_del" -> KeyEvent.KEYCODE_FORWARD_DEL
    "tab" -> KeyEvent.KEYCODE_TAB
    "escape", "esc" -> KeyEvent.KEYCODE_ESCAPE
    "dpad_up", "up" -> KeyEvent.KEYCODE_DPAD_UP
    "dpad_down", "down" -> KeyEvent.KEYCODE_DPAD_DOWN
    "dpad_left", "left" -> KeyEvent.KEYCODE_DPAD_LEFT
    "dpad_right", "right" -> KeyEvent.KEYCODE_DPAD_RIGHT
    "dpad_center", "center" -> KeyEvent.KEYCODE_DPAD_CENTER
    else -> null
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
      x < bounds.right && y < bounds.bottom
    ) x to y
    else null
  }

  private fun duration(request: Map<String, Any?>, default: Long, max: Long): Long? {
    val value = request["durationMs"] ?: return default
    val ms = (value as? Number)?.toDouble() ?: return null
    return ms.takeIf { it.isFinite() && it >= 0 && it <= max }?.toLong()
  }

  private fun hasUnlockedDevice(): Boolean =
    context?.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == false

  private fun homePackages(ctx: Context?): Set<String> {
    val pm = ctx?.packageManager ?: return emptySet()
    val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
    return runCatching {
      @Suppress("DEPRECATION")
      val resolved = if (Build.VERSION.SDK_INT >= 33) {
        pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong()))
      } else {
        pm.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
      }
      resolved.mapNotNull { it.activityInfo?.packageName }.toSet()
    }.getOrDefault(emptySet())
  }

  private fun ownsDisplay(id: Int): Boolean =
    id == Display.DEFAULT_DISPLAY || id == getBridge()?.displayId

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

    private const val MAX_CONSUMED_TOKENS = 16_384
    private val consumedTokens = HashSet<String>()
  }
}
