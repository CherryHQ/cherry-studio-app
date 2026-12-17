package expo.modules.phonecontrol

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.app.KeyguardManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Point
import android.graphics.Rect
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayOutputStream
import kotlin.coroutines.resume
import kotlin.math.roundToInt

@Suppress("DEPRECATION") // Node and window recycling is still required on API 30–32.
class PhoneControlAccessibilityService : AccessibilityService() {
  internal data class Window(
    val id: Int,
    val packageName: String?,
    val activityName: String?,
    val bounds: Rect,
    val blockedReason: String? = null,
    val visibleSinceMs: Long = 0,
  )
  internal data class Screen(val window: Window, val nodes: List<Map<String, Any>>, val hasPasswordField: Boolean)

  private val handler = Handler(Looper.getMainLooper())
  private val activities = mutableMapOf<Int, Pair<String, String>>()
  private val observedWindows = mutableMapOf<Int, Window>()
  private var injectedTouchStartedAt = Long.MIN_VALUE
  private var injectedTouchEndsAt = Long.MIN_VALUE
  private var lastTouchAt = Long.MIN_VALUE
  private var suppressUserTouchUntilMs = Long.MIN_VALUE
  private var lastForegroundPackage: String? = null
  private val settingsPackage by lazy {
    Intent(Settings.ACTION_SETTINGS).resolveActivity(packageManager)?.packageName
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    instance = this
  }

  override fun onUnbind(intent: Intent?): Boolean {
    if (instance === this) instance = null
    return super.onUnbind(intent)
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    super.onDestroy()
  }

  override fun onInterrupt() = Unit

  override fun onAccessibilityEvent(event: AccessibilityEvent) {
    if (Build.VERSION.SDK_INT < 30) return
    val pairingListener = pairingWindowListener
    if (pairingListener != null &&
      (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED ||
        event.eventType == AccessibilityEvent.TYPE_WINDOWS_CHANGED ||
        event.eventType == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) &&
      (event.packageName == null || event.packageName?.toString() == settingsPackage)
    ) {
      pairingListener()
    }
    if (event.eventType == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) return
    val emit = eventListener ?: return
    val displayId = eventDisplayId(event) ?: return
    when (event.eventType) {
      AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED, AccessibilityEvent.TYPE_WINDOWS_CHANGED -> {
        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
          val pkg = event.packageName?.toString()
          val activity = event.className?.toString()
          if (pkg != null && activity != null && event.windowId >= 0 && isActivity(pkg, activity)) {
            if (activities.size >= MAX_TRACKED_WINDOWS) activities.remove(activities.keys.first())
            activities[event.windowId] = pkg to activity
          }
        }
        if (event.eventType == AccessibilityEvent.TYPE_WINDOWS_CHANGED &&
          event.windowChanges and AccessibilityEvent.WINDOWS_CHANGE_REMOVED != 0) activities.remove(event.windowId)
        // Expire in-flight display captures even when only a neighboring window changed.
        observedWindows.remove(displayId)
        val window = currentWindow(displayId)
        val payload = mutableMapOf<String, Any>("displayId" to displayId)
        window?.packageName?.let { payload["packageName"] = it }
        window?.activityName?.let { payload["activityName"] = it }
        window?.blockedReason?.let { payload["blockedReason"] = it }
        emit("onWindowStateEvent", payload)
        if (displayId != Display.DEFAULT_DISPLAY) return
        val foregroundPackage = window?.packageName
        if (lastForegroundPackage != foregroundPackage && foregroundPackage != null &&
          foregroundPackage == watchedVirtualPackage) {
          emit("onUserTouchInterrupt", mapOf("displayId" to displayId, "reason" to "app_conflict"))
        }
        lastForegroundPackage = foregroundPackage
      }
      AccessibilityEvent.TYPE_TOUCH_INTERACTION_START, AccessibilityEvent.TYPE_VIEW_CLICKED -> {
        if (displayId != Display.DEFAULT_DISPLAY || event.packageName?.toString() == packageName) return
        val time = event.eventTime
        if (event.eventType == AccessibilityEvent.TYPE_TOUCH_INTERACTION_START) {
          // On some releases touch-start precedes delivery to the overlay and carries no package.
          handler.postDelayed({ reportUserTouch(time, emit) }, CHERRY_TOUCH_GRACE_MS)
        } else {
          reportUserTouch(time, emit)
        }
      }
    }
  }

  private fun reportUserTouch(time: Long, emit: (String, Map<String, Any>) -> Unit) {
    if (instance !== this || eventListener !== emit ||
      time <= suppressUserTouchUntilMs ||
      time in injectedTouchStartedAt..injectedTouchEndsAt ||
      (lastCherryOverlayTouchAt != Long.MIN_VALUE &&
        time in (lastCherryOverlayTouchAt - CHERRY_TOUCH_GRACE_MS)..(lastCherryOverlayTouchAt + CHERRY_TOUCH_GRACE_MS)) ||
      currentWindow(Display.DEFAULT_DISPLAY)?.packageName == packageName ||
      (lastTouchAt != Long.MIN_VALUE && time - lastTouchAt < 450)) return
    lastTouchAt = time
    emit("onUserTouchInterrupt", mapOf("displayId" to Display.DEFAULT_DISPLAY, "reason" to "user_interrupt"))
  }

  internal fun suppressLaunchTouch() {
    suppressUserTouchUntilMs = SystemClock.uptimeMillis() + 800L
  }

  internal fun forgetDisplay(displayId: Int) {
    observedWindows.remove(displayId)?.let { activities.remove(it.id) }
  }

  internal fun readSettingsWindowTexts(): List<List<String>> {
    if (Build.VERSION.SDK_INT < 30) return emptyList()
    if (getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true) return emptyList()
    val target = settingsPackage ?: return emptyList()
    val displays = windowsOnAllDisplays
    val results = mutableListOf<List<String>>()
    try {
      for (window in displays[Display.DEFAULT_DISPLAY].orEmpty()) {
        val root = runCatching { window.root }.getOrNull() ?: continue
        try {
          if (root.packageName?.toString() != target) continue
          val texts = collectSettingsTexts(root)
          if (texts.isNotEmpty()) results += texts
        } finally {
          root.recycle()
        }
      }
      return results
    } finally {
      for (index in 0 until displays.size()) displays.valueAt(index).forEach { it.recycle() }
    }
  }

  private fun collectSettingsTexts(root: AccessibilityNodeInfo): List<String> {
    val texts = mutableListOf<String>()
    val queue = ArrayDeque<AccessibilityNodeInfo>()
    queue.addLast(root)
    var visited = 0
    try {
      while (queue.isNotEmpty() && visited < MAX_PAIRING_NODES) {
        val node = queue.removeFirst()
        visited++
        try {
          if (isSensitiveNode(node)) continue
          node.text?.toString()?.takeIf { it.isNotBlank() }?.let { texts += it }
          for (index in 0 until node.childCount) {
            if (visited + queue.size >= MAX_PAIRING_NODES) break
            node.getChild(index)?.let { queue.addLast(it) }
          }
        } finally {
          if (node !== root) node.recycle()
        }
      }
    } finally {
      while (queue.isNotEmpty()) {
        val remaining = queue.removeFirst()
        if (remaining !== root) remaining.recycle()
      }
    }
    return texts
  }

  internal fun isSettingsInForeground(): Boolean {
    if (Build.VERSION.SDK_INT < 30) return false
    val target = settingsPackage ?: return false
    val displays = windowsOnAllDisplays
    try {
      val apps = displays[Display.DEFAULT_DISPLAY].orEmpty()
        .filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }
        .sortedByDescending { it.layer }
      val selected = apps.firstOrNull { it.isActive } ?: apps.firstOrNull { it.isFocused } ?: apps.firstOrNull()
      val root = runCatching { selected?.root }.getOrNull() ?: return false
      return try {
        root.packageName?.toString() == target
      } finally {
        root.recycle()
      }
    } finally {
      for (index in 0 until displays.size()) displays.valueAt(index).forEach { it.recycle() }
    }
  }

  internal fun returnToCherry(): Boolean {
    if (Build.VERSION.SDK_INT < 30) return false
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return false
    launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
    suppressLaunchTouch()
    return runCatching {
      startActivity(launch)
      true
    }.getOrDefault(false)
  }

  private fun isActivity(packageName: String, className: String): Boolean = try {
    packageManager.getActivityInfo(ComponentName(packageName, className), 0)
    true
  } catch (_: PackageManager.NameNotFoundException) {
    false
  }

  private fun eventDisplayId(event: AccessibilityEvent): Int? {
    if (Build.VERSION.SDK_INT < 30) return null
    if (Build.VERSION.SDK_INT >= 33 && event.displayId >= 0) return event.displayId
    val displays = windowsOnAllDisplays
    var result: Int? = null
    for (index in 0 until displays.size()) {
      for (window in displays.valueAt(index)) {
        if (window.id == event.windowId) result = displays.keyAt(index)
        window.recycle()
      }
    }
    // Some Android releases report touch-start without a window or display ID.
    return result ?: if (event.eventType == AccessibilityEvent.TYPE_TOUCH_INTERACTION_START &&
      watchedVirtualPackage == null) Display.DEFAULT_DISPLAY else null
  }

  internal fun currentWindow(displayId: Int): Window? {
    if (Build.VERSION.SDK_INT < 30) return null
    return withCurrentRoot(displayId) { window, _ -> window }
  }

  internal fun readScreen(displayId: Int): Screen? = withCurrentRoot(displayId) { window, root ->
    if (root == null) return@withCurrentRoot Screen(window, emptyList(), false)
    val nodes = mutableListOf<Map<String, Any>>()
    var hasPasswordField = false
    visit(root) { node ->
      if (isSensitiveNode(node)) {
        hasPasswordField = true
      } else if (node.isVisibleToUser) {
        val bounds = Rect().also(node::getBoundsInScreen)
        if (!bounds.isEmpty && nodes.size < MAX_NODES) {
          nodes += buildMap {
            put("index", nodes.size)
            node.className?.let { put("className", it.toString()) }
            node.text?.let { put("text", it.take(MAX_NODE_TEXT).toString()) }
            node.contentDescription?.let { put("contentDescription", it.take(MAX_NODE_TEXT).toString()) }
            node.viewIdResourceName?.let { put("resourceId", it) }
            put("bounds", mapOf(
              "left" to bounds.left, "top" to bounds.top, "right" to bounds.right, "bottom" to bounds.bottom,
            ))
            put("center", mapOf("x" to bounds.centerX(), "y" to bounds.centerY()))
            put("clickable", node.isClickable)
            put("editable", node.isEditable)
            put("scrollable", node.isScrollable)
            if (node.isCheckable) put("checked", node.isChecked)
            if (node.isFocusable) put("focused", node.isFocused)
          }
        }
      }
    }
    Screen(window, nodes, hasPasswordField)
  }

  private inline fun <T> withFocusedEditableNode(displayId: Int, read: (AccessibilityNodeInfo) -> T): T? =
    withCurrentRoot(displayId) { window, root ->
      val node = root?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return@withCurrentRoot null
      try {
        if (node.windowId != window.id || !node.isFocused || !node.isEditable || !node.isEnabled ||
          !node.isVisibleToUser || isSensitiveNode(node)) return@withCurrentRoot null
        read(node)
      } finally {
        node.recycle()
      }
    }

  internal fun hasFocusedEditableNode(displayId: Int): Boolean =
    withFocusedEditableNode(displayId) { true } ?: false

  internal fun focusedInputSignature(displayId: Int): Pair<String?, Int?> =
    withFocusedEditableNode(displayId) { node ->
      val text = if (node.isShowingHintText) "" else node.text?.toString()
      text to text?.length
    } ?: (null to null)

  internal fun setText(displayId: Int, expectedWindow: Window, text: String): Boolean =
    withCurrentRoot(displayId) { window, root ->
      if (root == null || window != expectedWindow || text.length > MAX_INPUT_TEXT) return@withCurrentRoot false
      val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
      if (focused != null) {
        try {
          if (focused.isEditable) return@withCurrentRoot setNodeText(focused, text)
        } finally {
          focused.recycle()
        }
      }
      var count = 0
      visit(root) { node ->
        if (node.isVisibleToUser && node.isEditable) count++
      }
      if (count != 1) return@withCurrentRoot false
      var applied = false
      visit(root) { node ->
        if (node.isVisibleToUser && node.isEditable) applied = setNodeText(node, text)
      }
      applied
    } ?: false

  private fun setNodeText(node: AccessibilityNodeInfo, text: String): Boolean {
    if (!node.isEnabled || isSensitiveNode(node)) return false
    val args = Bundle().apply {
      putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
    }
    if (node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return true
    if (node.isFocused || !node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)) return false
    return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
  }

  internal suspend fun dispatchTouch(displayId: Int, path: Path, durationMs: Long): Boolean =
    withTimeoutOrNull(durationMs + 2_000) {
      if (Build.VERSION.SDK_INT < 30) return@withTimeoutOrNull false
      suspendCancellableCoroutine { continuation ->
        val gesture = GestureDescription.Builder()
          .setDisplayId(displayId)
          .addStroke(GestureDescription.StrokeDescription(path, 0, durationMs))
          .build()
        if (displayId == Display.DEFAULT_DISPLAY) {
          injectedTouchStartedAt = SystemClock.uptimeMillis()
          injectedTouchEndsAt = injectedTouchStartedAt + durationMs + 200
        }
        val dispatched = dispatchGesture(gesture, object : GestureResultCallback() {
          override fun onCompleted(description: GestureDescription) {
            if (continuation.isActive) continuation.resume(true)
          }
          override fun onCancelled(description: GestureDescription) {
            if (displayId == Display.DEFAULT_DISPLAY) {
              injectedTouchEndsAt = Long.MIN_VALUE
              eventListener?.invoke("onUserTouchInterrupt", mapOf(
                "displayId" to displayId, "reason" to "user_interrupt",
              ))
            }
            if (continuation.isActive) continuation.resume(false)
          }
        }, null)
        if (!dispatched) {
          if (displayId == Display.DEFAULT_DISPLAY) injectedTouchEndsAt = Long.MIN_VALUE
          continuation.resume(false)
        }
      }
    } ?: false

  internal suspend fun screenshot(displayId: Int, window: Window, size: Point): PhoneControlScreenshot? = withTimeoutOrNull(2_000) {
    if (Build.VERSION.SDK_INT < 30) return@withTimeoutOrNull null
    if (Build.VERSION.SDK_INT < 34 && !mayExposeScreenshot(displayId, window)) return@withTimeoutOrNull null
    suspendCancellableCoroutine { continuation ->
      val executor = Dispatchers.Default.asExecutor()
      val callback = object : TakeScreenshotCallback {
        override fun onSuccess(result: ScreenshotResult) {
          val buffer = result.hardwareBuffer
          val screenshot = try {
            if (continuation.isActive) {
              Bitmap.wrapHardwareBuffer(buffer, result.colorSpace)?.let { hardwareBitmap ->
                try {
                  hardwareBitmap.copy(Bitmap.Config.ARGB_8888, false)?.let { bitmap ->
                    try {
                      if (Build.VERSION.SDK_INT >= 34 && window.bounds != Rect(0, 0, size.x, size.y)) {
                        val displayBitmap = Bitmap.createBitmap(size.x, size.y, Bitmap.Config.ARGB_8888)
                        try {
                          Canvas(displayBitmap).drawBitmap(bitmap, null, window.bounds, Paint(Paint.FILTER_BITMAP_FLAG))
                          encodePhoneControlJpeg(displayBitmap)
                        } finally {
                          displayBitmap.recycle()
                        }
                      } else encodePhoneControlJpeg(bitmap)
                    } finally {
                      bitmap.recycle()
                    }
                  }
                } finally {
                  hardwareBitmap.recycle()
                }
              }
            } else null
          } catch (_: RuntimeException) {
            null
          } finally {
            buffer.close()
          }
          if (continuation.isActive) continuation.resume(screenshot)
        }

        override fun onFailure(errorCode: Int) {
          if (continuation.isActive) continuation.resume(null)
        }
      }
      try {
        if (Build.VERSION.SDK_INT >= 34) takeScreenshotOfWindow(window.id, executor, callback)
        else takeScreenshot(displayId, executor, callback)
      } catch (_: SecurityException) {
        if (continuation.isActive) continuation.resume(null)
      }
    }
  }

  internal fun mayExposeScreenshot(
    displayId: Int,
    expectedWindow: Window,
    fullDisplay: Boolean = Build.VERSION.SDK_INT < 34,
  ): Boolean =
    withCurrentRoot(displayId, fullDisplay) { window, root ->
      window == expectedWindow && root != null && !hasSensitiveContent(root)
    } ?: false

  private fun isSensitiveNode(node: AccessibilityNodeInfo): Boolean =
    node.isPassword || (Build.VERSION.SDK_INT >= 34 && node.isAccessibilityDataSensitive)

  private fun hasSensitiveContent(root: AccessibilityNodeInfo): Boolean {
    var sensitive = false
    val complete = visit(root) { node -> if (isSensitiveNode(node)) sensitive = true }
    return sensitive || !complete
  }

  private fun isBlockedOwner(owner: String): Boolean =
    owner in blockedPackages || owner == settingsPackage || owner == packageName || isProtectedPhoneControlPackage(owner)

  private fun isEdgeBar(window: AccessibilityWindowInfo, size: Point): Boolean {
    val bounds = Rect().also(window::getBoundsInScreen)
    if (bounds.isEmpty || size.x <= 0 || size.y <= 0) return false
    // Absolute pixel allowances must never exempt a full overlay on a small virtual display.
    if (bounds.height() > size.y / 4 && bounds.width() > size.x / 4) return false
    val horizontal = (bounds.top == 0 || bounds.bottom == size.y) &&
      bounds.width() >= size.x * 0.8 && bounds.height() <= maxOf(size.y * 0.15, 220.0)
    val vertical = (bounds.left == 0 || bounds.right == size.x) &&
      bounds.height() >= size.y * 0.8 && bounds.width() <= maxOf(size.x * 0.15, 160.0)
    return horizontal || vertical
  }

  // Only passive system bars may lack an inspectable root. Always check neighboring apps and IMEs.
  private fun mayCaptureDisplay(windows: List<AccessibilityWindowInfo>, selectedId: Int): Boolean {
    if (Build.VERSION.SDK_INT < 30) return false
    val displayId = windows.firstOrNull { it.id == selectedId }?.displayId ?: return false
    val size = Point()
    getSystemService(DisplayManager::class.java)?.getDisplay(displayId)?.getRealSize(size)
    for (window in windows) {
      if (window.id == selectedId) continue
      when (window.type) {
        AccessibilityWindowInfo.TYPE_SYSTEM -> {
          if (window.isActive || window.isFocused) return false
          if (isEdgeBar(window, size)) continue
        }
        AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY -> return false
        AccessibilityWindowInfo.TYPE_APPLICATION, AccessibilityWindowInfo.TYPE_INPUT_METHOD -> Unit
        else -> continue
      }
      val root = window.root ?: return false
      try {
        val owner = root.packageName?.toString() ?: return false
        val ownOverlay = owner == packageName && window.type == AccessibilityWindowInfo.TYPE_SYSTEM
        if ((!ownOverlay && isBlockedOwner(owner)) || hasSensitiveContent(root)) return false
      } finally {
        root.recycle()
      }
    }
    return true
  }

  internal fun matchesTarget(displayId: Int, expectedWindow: Window, target: Rect, focusedEditor: Boolean): Boolean =
    withCurrentRoot(displayId) { window, root ->
      if (root == null || window != expectedWindow) return@withCurrentRoot false
      var matched = false
      visit(root) { node ->
        if (!matched && node.isVisibleToUser && !node.isPassword &&
          (!focusedEditor || (node.isEditable && node.isFocused)) &&
          (Build.VERSION.SDK_INT < 34 || !node.isAccessibilityDataSensitive)) {
          val bounds = Rect().also(node::getBoundsInScreen)
          val overlap = Rect(bounds)
          // A full-screen ancestor should not match a small control that has disappeared.
          if (overlap.intersect(target)) {
            val area = overlap.width().toLong() * overlap.height()
            val larger = maxOf(bounds.width().toLong() * bounds.height(), target.width().toLong() * target.height())
            matched = area >= (larger + 1) / 2
          }
        }
      }
      matched
    } ?: false

  private inline fun <T> withCurrentRoot(
    displayId: Int,
    fullDisplay: Boolean = false,
    read: (Window, AccessibilityNodeInfo?) -> T,
  ): T? {
    if (Build.VERSION.SDK_INT < 30) return null
    if (getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true) {
      return read(observe(displayId, Window(-1, null, null, Rect(), "keyguard")), null)
    }
    val displays = windowsOnAllDisplays
    try {
      val displayWindows = displays[displayId].orEmpty()
      for (blocker in displayWindows) {
        if (blocker.type != AccessibilityWindowInfo.TYPE_SYSTEM || !(blocker.isActive || blocker.isFocused)) continue
        val root = blocker.root
        try {
          val owner = root?.packageName?.toString() ?: continue
          if (isSystemDialogPackage(owner) || (owner == "android" && isAlertDialog(root))) {
            return read(observe(displayId, Window(blocker.id, owner, null, Rect(), "system_dialog")), null)
          }
        } finally {
          root?.recycle()
        }
      }
      val apps = displayWindows.filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }.sortedByDescending { it.layer }
      val selected = if (displayId == Display.DEFAULT_DISPLAY) {
        apps.firstOrNull { it.isActive } ?: apps.firstOrNull { it.isFocused } ?: apps.firstOrNull()
      } else apps.firstOrNull()
      val root = selected?.root
      if (selected == null || root == null) {
        observedWindows.remove(displayId)
        return null
      }
      try {
        val owner = root.packageName?.toString() ?: return null
        val blocked = when {
          isSystemDialogPackage(owner) -> "system_dialog"
          isBlockedOwner(owner) -> "protected_app"
          else -> null
        }
        val activity = activities[selected.id]?.takeIf { it.first == owner }?.second
        val bounds = Rect().also(selected::getBoundsInScreen)
        val window = observe(displayId, Window(selected.id, owner, activity, bounds, blocked))
        if (fullDisplay && !mayCaptureDisplay(displayWindows, selected.id)) return null
        return read(window, root.takeIf { blocked == null })
      } finally {
        root.recycle()
      }
    } finally {
      for (index in 0 until displays.size()) displays.valueAt(index).forEach { it.recycle() }
    }
  }

  private fun isAlertDialog(root: AccessibilityNodeInfo): Boolean {
    if (root.className?.toString()?.endsWith("Dialog") == true) return true
    val panels = root.findAccessibilityNodeInfosByViewId("android:id/parentPanel").orEmpty()
    return try { panels.any { it.isVisibleToUser } } finally { panels.forEach { it.recycle() } }
  }

  private fun observe(displayId: Int, window: Window): Window {
    val previous = observedWindows[displayId]
    if (previous != null && window == previous.copy(visibleSinceMs = 0)) return previous
    return window.copy(visibleSinceMs = SystemClock.elapsedRealtime()).also { observedWindows[displayId] = it }
  }

  private fun visit(root: AccessibilityNodeInfo, accept: (AccessibilityNodeInfo) -> Unit): Boolean {
    var visited = 0
    var complete = true
    fun descend(node: AccessibilityNodeInfo, depth: Int) {
      visited++
      accept(node)
      for (index in 0 until node.childCount) {
        if (depth >= MAX_DEPTH || visited >= MAX_VISITED_NODES) {
          complete = false
          break
        }
        val child = node.getChild(index)
        if (child == null) {
          complete = false
          continue
        }
        try { descend(child, depth + 1) } finally { child.recycle() }
      }
    }
    descend(root, 0)
    return complete
  }

  companion object {
    private const val MAX_NODES = 250
    private const val MAX_NODE_TEXT = 320
    private const val MAX_INPUT_TEXT = 16_384
    private const val MAX_VISITED_NODES = 1_500
    private const val MAX_DEPTH = 35
    private const val MAX_TRACKED_WINDOWS = 64
    private const val MAX_PAIRING_NODES = 400
    private const val CHERRY_TOUCH_GRACE_MS = 140L

    internal var instance: PhoneControlAccessibilityService? = null
      private set
    @Volatile internal var blockedPackages: Set<String> = emptySet()
    internal var eventListener: ((String, Map<String, Any>) -> Unit)? = null
    @Volatile internal var pairingWindowListener: (() -> Unit)? = null
    internal var watchedVirtualPackage: String? = null
    internal var lastCherryOverlayTouchAt = Long.MIN_VALUE
  }
}

private val PROTECTED_PACKAGES = setOf(
  "android",
  "com.android.settings",
  "com.android.systemui",
  "com.android.permissioncontroller",
  "com.google.android.permissioncontroller",
  "com.miui.securitycenter",
  "com.miui.securityadd",
  "com.miui.powerkeeper",
  "com.coloros.safecenter",
  "com.oplus.safecenter",
  "com.oneplus.security",
  "com.oplus.battery",
  "com.coloros.oppoguardelf",
  "com.iqoo.secure",
  "com.vivo.permissionmanager",
  "com.vivo.abe",
  "com.hihonor.systemmanager",
  "com.huawei.systemmanager",
  "com.samsung.android.lool",
  "com.samsung.android.sm_cn",
  "com.android.packageinstaller",
  "com.google.android.packageinstaller",
)

private fun isSystemDialogPackage(packageName: String): Boolean =
  packageName.substringAfterLast('.') in setOf("permissioncontroller", "packageinstaller")

internal fun isProtectedPhoneControlPackage(packageName: String): Boolean = packageName in PROTECTED_PACKAGES || isSystemDialogPackage(packageName)

internal data class PhoneControlScreenshot(val base64: String, val visualGrid: String)

private const val GRID_SIZE = 16

private fun visualGrid(bitmap: Bitmap): String {
  val width = bitmap.width
  val height = bitmap.height
  val row = IntArray(width)
  val sums = LongArray(GRID_SIZE * GRID_SIZE)
  val counts = IntArray(sums.size)
  for (y in 0 until height) {
    bitmap.getPixels(row, 0, width, 0, y, width, 1)
    val offset = (y * GRID_SIZE / height) * GRID_SIZE
    for (x in row.indices) {
      val cell = offset + x * GRID_SIZE / width
      val pixel = row[x]
      sums[cell] += 299L * Color.red(pixel) + 587L * Color.green(pixel) + 114L * Color.blue(pixel)
      counts[cell]++
    }
  }
  return buildString(sums.size * 2) {
    for (i in sums.indices) {
      val weight = counts[i].coerceAtLeast(1) * 1000L
      val luma = (sums[i] + weight / 2) / weight
      append(luma.toString(16).padStart(2, '0'))
    }
  }
}

internal fun encodePhoneControlJpeg(bitmap: Bitmap): PhoneControlScreenshot? {
  val grid = visualGrid(bitmap)
  val width = bitmap.width.coerceAtMost(960)
  val height = (bitmap.height * (width.toDouble() / bitmap.width)).roundToInt().coerceAtLeast(1)
  val scaled = Bitmap.createScaledBitmap(bitmap, width, height, true)
  try {
    return ByteArrayOutputStream().use { output ->
      if (scaled.compress(Bitmap.CompressFormat.JPEG, 78, output)) {
        PhoneControlScreenshot(Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP), grid)
      } else null
    }
  } finally {
    if (scaled !== bitmap) scaled.recycle()
  }
}
