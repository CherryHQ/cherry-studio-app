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
import android.view.KeyEvent
import android.view.inputmethod.EditorInfo
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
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
  internal data class Screen(
    val window: Window,
    val nodes: List<Map<String, Any>>,
    val hasPasswordField: Boolean,
    val fingerprint: String = "",
    val keyboardVisible: Boolean = false,
  )

  private val handler = Handler(Looper.getMainLooper())
  private val activities = mutableMapOf<Int, Pair<String, String>>()
  private val observedWindows = mutableMapOf<Int, Window>()
  private val lastDisplayEventAt = ConcurrentHashMap<Int, Long>()
  private val refBoundsByDisplay = ConcurrentHashMap<Int, Map<Int, Pair<Rect, String?>>>()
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
    updateImeTop()
  }

  override fun onUnbind(intent: Intent?): Boolean {
    if (instance === this) instance = null
    imeTopListener?.invoke(null)
    unbindListener?.invoke()
    return super.onUnbind(intent)
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    imeTopListener?.invoke(null)
    unbindListener?.invoke()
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
    val displayId = eventDisplayId(event)
    if (displayId != null) {
      lastDisplayEventAt[displayId] = SystemClock.uptimeMillis()
      if (displayId == Display.DEFAULT_DISPLAY &&
        event.packageName?.toString() != packageName &&
        MainScreenSpill.isUserMainEvent(event.eventType)
      ) {
        mainScreenInteractionCount.incrementAndGet()
      }
    }
    if (event.eventType == AccessibilityEvent.TYPE_WINDOWS_CHANGED ||
      event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
    ) {
      updateImeTop()
    }
    if (event.eventType == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) return
    val emit = eventListener ?: return
    if (displayId == null) return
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
          event.windowChanges and AccessibilityEvent.WINDOWS_CHANGE_REMOVED != 0
        ) activities.remove(event.windowId)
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
          foregroundPackage == watchedVirtualPackage
        ) {
          emit("onUserTouchInterrupt", mapOf("displayId" to displayId, "reason" to "app_conflict"))
        }
        lastForegroundPackage = foregroundPackage
      }
      AccessibilityEvent.TYPE_TOUCH_INTERACTION_START, AccessibilityEvent.TYPE_VIEW_CLICKED -> {
        if (displayId != Display.DEFAULT_DISPLAY || event.packageName?.toString() == packageName) return
        val time = event.eventTime
        if (event.eventType == AccessibilityEvent.TYPE_TOUCH_INTERACTION_START) {
          handler.postDelayed({ reportUserTouch(time, emit) }, CHERRY_TOUCH_GRACE_MS)
        } else {
          reportUserTouch(time, emit)
        }
      }
    }
  }

  private fun updateImeTop() {
    val listener = imeTopListener ?: return
    val top = readImeTop()
    if (top != lastImeTop) {
      lastImeTop = top
      listener(top)
    }
  }

  internal fun readImeTop(): Int? {
    if (Build.VERSION.SDK_INT < 30) return null
    return runCatching {
      val allDisplays = windowsOnAllDisplays
      val defaultWindows = allDisplays[Display.DEFAULT_DISPLAY].orEmpty()
      try {
        defaultWindows.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }
          ?.let { window -> Rect().also(window::getBoundsInScreen) }
          ?.takeIf { !it.isEmpty }
          ?.top
      } finally {
        for (i in 0 until allDisplays.size()) {
          allDisplays.valueAt(i)?.forEach { it.recycle() }
        }
      }
    }.getOrNull()
  }

  internal fun quietForMs(displayId: Int): Long {
    val last = lastDisplayEventAt[displayId] ?: return Long.MAX_VALUE
    return (SystemClock.uptimeMillis() - last).coerceAtLeast(0L)
  }

  private fun reportUserTouch(time: Long, emit: (String, Map<String, Any>) -> Unit) {
    if (instance !== this || eventListener !== emit ||
      time <= suppressUserTouchUntilMs ||
      time in injectedTouchStartedAt..injectedTouchEndsAt ||
      (lastCherryOverlayTouchAt != Long.MIN_VALUE &&
        time in (lastCherryOverlayTouchAt - CHERRY_TOUCH_GRACE_MS)..(lastCherryOverlayTouchAt + CHERRY_TOUCH_GRACE_MS)) ||
      currentWindow(Display.DEFAULT_DISPLAY)?.packageName == packageName ||
      (lastTouchAt != Long.MIN_VALUE && time - lastTouchAt < 450)
    ) return
    lastTouchAt = time
    emit("onUserTouchInterrupt", mapOf("displayId" to Display.DEFAULT_DISPLAY, "reason" to "user_interrupt"))
  }

  internal fun suppressLaunchTouch() {
    suppressUserTouchUntilMs = SystemClock.uptimeMillis() + 800L
  }

  internal fun forgetDisplay(displayId: Int) {
    observedWindows.remove(displayId)?.let { activities.remove(it.id) }
    refBoundsByDisplay.remove(displayId)
    lastDisplayEventAt.remove(displayId)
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
    return result ?: if (event.eventType == AccessibilityEvent.TYPE_TOUCH_INTERACTION_START &&
      watchedVirtualPackage == null
    ) Display.DEFAULT_DISPLAY else null
  }

  internal fun currentWindow(displayId: Int): Window? {
    if (Build.VERSION.SDK_INT < 30) return null
    return withCurrentRoot(displayId) { window, _, _ -> window }
  }

  internal fun treeFingerprint(displayId: Int): String = withCurrentRoot(displayId) { window, root, _ ->
    if (root == null) return@withCurrentRoot "${window.packageName}:${window.activityName}:empty"
    val sb = StringBuilder(256)
    sb.append(window.packageName).append('|').append(window.activityName).append('|')
    var count = 0
    visit(root, maxVisited = 600, maxDepth = 50) { node ->
      if (count < 80 && node.isVisibleToUser && !isSensitiveNode(node)) {
        val text = node.text?.take(32)?.toString() ?: node.contentDescription?.take(32)?.toString()
        if (!text.isNullOrBlank() || node.isClickable || node.isEditable) {
          val r = Rect().also(node::getBoundsInScreen)
          sb.append(text.orEmpty()).append('@').append(r.left).append(',').append(r.top).append(';')
          count++
        }
      }
    }
    sb.toString()
  } ?: ""

  private fun coveringWindows(windows: List<AccessibilityWindowInfo>, window: Window): List<AccessibilityWindowInfo> {
    val layer = windows.first { it.id == window.id }.layer
    return windows.filter { it.layer > layer && it.type != AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY }
  }

  internal fun hasKeyboard(displayId: Int, expected: Window): Boolean =
    withCurrentRoot(displayId) { window, root, windows ->
      root != null && window == expected &&
        coveringWindows(windows, window).any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }
    } == true

  internal fun canTouch(displayId: Int, expected: Window, from: Pair<Float, Float>, to: Pair<Float, Float>): Boolean =
    withCurrentRoot(displayId) { window, root, windows ->
      root != null && window == expected && coveringWindows(windows, window).none {
        val rect = Rect().also(it::getBoundsInScreen)
        rect.contains(from.first.toInt(), from.second.toInt()) || rect.contains(to.first.toInt(), to.second.toInt())
      }
    } == true

  internal fun readScreen(displayId: Int): Screen? = withCurrentRoot(displayId) { window, root, windows ->
    if (root == null) return@withCurrentRoot Screen(window, emptyList(), false, "")
    val above = coveringWindows(windows, window)
    val keyboardVisible = above.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }
    val covers = above.map { Rect().also(it::getBoundsInScreen) }
    val nodes = mutableListOf<Map<String, Any>>()
    val refs = HashMap<Int, Pair<Rect, String?>>()
    val fingerprint = StringBuilder(256)
    fingerprint.append(window.packageName).append('|').append(window.activityName).append('|')
    var hasPasswordField = false
    visit(root) { node ->
      if (isSensitiveNode(node)) {
        hasPasswordField = true
      } else if (node.isVisibleToUser) {
        val bounds = Rect().also(node::getBoundsInScreen)
        if (covers.any { it.contains(bounds.centerX(), bounds.centerY()) }) return@visit
        if (!bounds.isEmpty && nodes.size < MAX_NODES) {
          val ownText = node.text?.toString()?.take(MAX_NODE_TEXT)?.takeIf { it.isNotBlank() }
          val desc = node.contentDescription?.toString()?.take(MAX_NODE_TEXT)?.takeIf { it.isNotBlank() }
          val hint = node.hintText?.toString()?.take(MAX_NODE_TEXT)?.takeIf { it.isNotBlank() }
          val interactive = node.isClickable || node.isLongClickable || node.isEditable || node.isScrollable || node.isCheckable
          // Filter empty non-interactive wrapper layouts before consuming node budget.
          if (!interactive && ownText == null && desc == null && hint == null) return@visit
          val aggregated = if (ownText == null && desc == null && (node.isClickable || node.isLongClickable)) {
            collectDescendantLabel(node)
          } else null
          val index = nodes.size
          val refIndex = index + 1
          refs[refIndex] = Rect(bounds) to node.viewIdResourceName
          if (index < 64) {
            fingerprint.append(ownText ?: desc ?: aggregated ?: "").append('@').append(bounds.left).append(',').append(bounds.top).append(';')
          }
          nodes += buildMap {
            put("index", index)
            put("ref", "@e$refIndex")
            node.className?.let { put("className", it.toString()) }
            (ownText ?: aggregated)?.let { put("text", it) }
            desc?.let { put("contentDescription", it) }
            hint?.let { put("hintText", it) }
            if (node.isShowingHintText) put("isShowingHintText", true)
            node.viewIdResourceName?.let { put("resourceId", it) }
            put("bounds", mapOf(
              "left" to bounds.left, "top" to bounds.top, "right" to bounds.right, "bottom" to bounds.bottom,
            ))
            put("center", mapOf("x" to bounds.centerX(), "y" to bounds.centerY()))
            put("clickable", node.isClickable)
            if (node.isLongClickable) put("longClickable", true)
            put("editable", node.isEditable)
            put("scrollable", node.isScrollable)
            if (!node.isEnabled) put("enabled", false)
            if (node.isCheckable) put("checked", node.isChecked)
            if (node.isFocusable || node.isFocused) put("focused", node.isFocused)
            if (node.isFocused && node.isEditable && isSearchEditor(displayId, node)) put("searchAction", true)
          }
        }
      }
    }
    refBoundsByDisplay[displayId] = refs
    Screen(window, nodes, hasPasswordField, fingerprint.toString(), keyboardVisible)
  }

  private fun collectDescendantLabel(container: AccessibilityNodeInfo): String? {
    val parts = ArrayList<String>(4)
    val queue = ArrayDeque<AccessibilityNodeInfo>()
    for (i in 0 until container.childCount.coerceAtMost(8)) {
      container.getChild(i)?.let { queue.addLast(it) }
    }
    var visited = 0
    try {
      while (queue.isNotEmpty() && visited < 24 && parts.size < 3) {
        val child = queue.removeFirst()
        visited++
        try {
          if (isSensitiveNode(child)) continue
          val label = child.text?.toString()?.trim()?.takeIf { it.isNotEmpty() }
            ?: child.contentDescription?.toString()?.trim()?.takeIf { it.isNotEmpty() }
          if (label != null && label !in parts) parts += label.take(64)
          for (i in 0 until child.childCount.coerceAtMost(6)) {
            if (visited + queue.size >= 24) break
            child.getChild(i)?.let { queue.addLast(it) }
          }
        } finally {
          child.recycle()
        }
      }
    } finally {
      while (queue.isNotEmpty()) queue.removeFirst().recycle()
    }
    return parts.joinToString(" ").take(MAX_NODE_TEXT).takeIf { it.isNotBlank() }
  }

  internal fun refCenter(displayId: Int, refIndex: Int): Point? =
    refBoundsByDisplay[displayId]?.get(refIndex)?.first?.let { Point(it.centerX(), it.centerY()) }

  /** Performs ACTION_CLICK / ACTION_LONG_CLICK / ACTION_SCROLL on the node matching refIndex (returns center fallback if action rejected). */
  internal fun performRefAction(
    displayId: Int,
    refIndex: Int,
    action: String,
  ): Pair<Boolean, Point?> {
    val target = refBoundsByDisplay[displayId]?.get(refIndex) ?: return false to null
    val (targetBounds, targetResId) = target
    val center = Point(targetBounds.centerX(), targetBounds.centerY())
    val a11yAction = when (action) {
      "long_click" -> AccessibilityNodeInfo.ACTION_LONG_CLICK
      "scroll_forward" -> AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
      "scroll_backward" -> AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
      else -> AccessibilityNodeInfo.ACTION_CLICK
    }
    var foundNode = false
    val performed = withCurrentRoot(displayId) { window, root, windows ->
      if (root == null || coveringWindows(windows, window).any {
          Rect().also(it::getBoundsInScreen).contains(center.x, center.y)
        }) return@withCurrentRoot false
      var matched = false
      visit(root) { node ->
        if (matched || !node.isVisibleToUser || isSensitiveNode(node)) return@visit
        val bounds = Rect().also(node::getBoundsInScreen)
        val sameRes = targetResId == null || node.viewIdResourceName == targetResId
        if (sameRes && bounds == targetBounds) {
          foundNode = true
          // A semantic click can also generate TYPE_VIEW_CLICKED. Direct shield touches
          // still interrupt immediately, independently of this accessibility event filter.
          if (displayId == Display.DEFAULT_DISPLAY) {
            injectedTouchStartedAt = SystemClock.uptimeMillis()
            injectedTouchEndsAt = injectedTouchStartedAt + 200L
          }
          matched = performActionOrAncestor(node, a11yAction)
        }
      }
      matched
    } == true
    // Only return coordinate fallback if the ref node was confirmed present in the live tree.
    return performed to (if (foundNode) center else null)
  }

  private fun performActionOrAncestor(node: AccessibilityNodeInfo, action: Int): Boolean {
    if (node.performAction(action)) return true
    var parent = node.parent
    var hops = 0
    while (parent != null && hops < 4) {
      val current = parent
      parent = current.parent
      try {
        if (!isSensitiveNode(current) && current.performAction(action)) {
          parent?.recycle()
          return true
        }
      } finally {
        current.recycle()
      }
      hops++
    }
    parent?.recycle()
    return false
  }

  /** Fast splash-screen skip detector using targeted findAccessibilityNodeInfosByText/ByViewId. */
  internal fun findSplashSkipTarget(displayId: Int): Pair<Boolean, Point?> {
    return withCurrentRoot(displayId) { window, root, _ ->
      if (root == null || window.blockedReason != null) return@withCurrentRoot false to null
      val pkg = window.packageName ?: return@withCurrentRoot false to null
      val displayBounds = Rect().also(root::getBoundsInScreen)
      val screenW = displayBounds.width().coerceAtLeast(1)
      val screenH = displayBounds.height().coerceAtLeast(1)
      val candidates = mutableListOf<AccessibilityNodeInfo>()
      val seenKeys = HashSet<String>()
      fun collect(list: List<AccessibilityNodeInfo>?) {
        list.orEmpty().forEach { node ->
          val r = Rect().also(node::getBoundsInScreen)
          val key = "${node.viewIdResourceName}|${r.left},${r.top},${r.right},${r.bottom}"
          if (seenKeys.add(key)) candidates += node else node.recycle()
        }
      }
      try {
        for (term in SPLASH_SKIP_TEXTS) {
          collect(root.findAccessibilityNodeInfosByText(term))
        }
        if (candidates.isEmpty()) {
          for (id in SPLASH_SKIP_IDS) {
            collect(root.findAccessibilityNodeInfosByViewId("$pkg:id/$id"))
          }
        }
        for (node in candidates) {
          if (!node.isVisibleToUser || isSensitiveNode(node)) continue
          val text = (node.text ?: node.contentDescription)?.toString()?.trim().orEmpty()
          if (text.length > 12) continue
          val rect = Rect().also(node::getBoundsInScreen)
          if (rect.isEmpty || rect.width() > (screenW * 0.45f) || rect.height() > (screenH * 0.15f)) continue
          // Restrict to typical splash-skip placements (top 30% or bottom-right corner).
          val inTopBand = rect.centerY() <= displayBounds.top + (screenH * 0.30f)
          val inBottomRight =
            rect.centerY() >= displayBounds.top + (screenH * 0.72f) &&
              rect.centerX() >= displayBounds.left + (screenW * 0.55f)
          if (!inTopBand && !inBottomRight) continue
          val center = Point(rect.centerX(), rect.centerY())
          val clicked = performActionOrAncestor(node, AccessibilityNodeInfo.ACTION_CLICK)
          return@withCurrentRoot clicked to center
        }
        false to null
      } finally {
        candidates.forEach { it.recycle() }
      }
    } ?: (false to null)
  }

  private inline fun <T> withFocusedEditableNode(displayId: Int, read: (AccessibilityNodeInfo) -> T): T? =
    withCurrentRoot(displayId) { window, root, _ ->
      val node = root?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return@withCurrentRoot null
      try {
        if (node.windowId != window.id || !node.isFocused || !node.isEditable || !node.isEnabled ||
          !node.isVisibleToUser || isSensitiveNode(node)
        ) return@withCurrentRoot null
        read(node)
      } finally {
        node.recycle()
      }
    }

  private fun isSearchEditor(displayId: Int, node: AccessibilityNodeInfo): Boolean {
    if (displayId != Display.DEFAULT_DISPLAY || Build.VERSION.SDK_INT < 33) return false
    val info = inputMethod?.currentInputEditorInfo ?: return false
    return info.packageName == node.packageName?.toString() &&
      (info.imeOptions and EditorInfo.IME_MASK_ACTION) == EditorInfo.IME_ACTION_SEARCH &&
      info.actionLabel == null
  }

  internal fun commitFocusedText(window: Window, text: String): Boolean {
    if (Build.VERSION.SDK_INT < 33 || text.length > MAX_INPUT_TEXT ||
      currentWindow(Display.DEFAULT_DISPLAY) != window) return false
    return withFocusedEditableNode(Display.DEFAULT_DISPLAY) { node ->
      val method = inputMethod ?: return@withFocusedEditableNode false
      if (method.currentInputEditorInfo?.packageName != window.packageName || node.windowId != window.id)
        return@withFocusedEditableNode false
      val connection = method.currentInputConnection ?: return@withFocusedEditableNode false
      connection.setSelection(0, if (node.isShowingHintText) 0 else node.text?.length ?: 0)
      connection.commitText(text, 1, null)
      true
    } == true
  }

  internal fun submitEditor(displayId: Int, window: Window, requireSearch: Boolean): Boolean =
    withFocusedEditableNode(displayId) { node ->
      if (node.windowId != window.id || node.packageName?.toString() != window.packageName) return@withFocusedEditableNode false
      if (requireSearch && !isSearchEditor(displayId, node)) return@withFocusedEditableNode false
      if (displayId == Display.DEFAULT_DISPLAY && Build.VERSION.SDK_INT >= 33) {
        val method = inputMethod
        val connection = method?.currentInputConnection
        if (connection != null && method?.currentInputEditorInfo?.packageName == window.packageName) {
          if (requireSearch) connection.performEditorAction(EditorInfo.IME_ACTION_SEARCH)
          else if (!node.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)) {
            connection.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
            connection.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER))
          }
          return@withFocusedEditableNode true
        }
      }
      !requireSearch && node.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
    } == true

  internal fun hasFocusedEditableNode(displayId: Int): Boolean =
    withFocusedEditableNode(displayId) { true } ?: false

  internal fun focusedInputSignature(displayId: Int): Pair<String?, Int?> =
    withFocusedEditableNode(displayId) { node ->
      val text = if (node.isShowingHintText) "" else node.text?.toString()
      text to text?.length
    } ?: (null to null)

  internal fun setText(displayId: Int, expectedWindow: Window, text: String): Boolean =
    withCurrentRoot(displayId) { window, root, _ ->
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

  internal fun clearFocusedText(displayId: Int, expectedWindow: Window): Boolean =
    setText(displayId, expectedWindow, "")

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

  internal fun hasSensitiveWindowContent(displayId: Int): Boolean =
    withCurrentRoot(displayId) { window, root, _ ->
      window.blockedReason != null || (root != null && hasSensitiveContent(root))
    } ?: false

  internal fun mayExposeScreenshot(
    displayId: Int,
    expectedWindow: Window,
    fullDisplay: Boolean = Build.VERSION.SDK_INT < 34,
  ): Boolean =
    withCurrentRoot(displayId, fullDisplay) { window, root, _ ->
      window == expectedWindow && root != null && !hasSensitiveContent(root)
    } ?: false

  private fun isSensitiveNode(node: AccessibilityNodeInfo): Boolean =
    node.isPassword || (Build.VERSION.SDK_INT >= 34 && node.isAccessibilityDataSensitive)

  /** Only returns true when an actual password or API 34+ sensitive node is present (never fail-closes on large trees!). */
  private fun hasSensitiveContent(root: AccessibilityNodeInfo): Boolean {
    var sensitive = false
    visit(root) { node ->
      if (isSensitiveNode(node)) sensitive = true
    }
    return sensitive
  }

  private fun isBlockedOwner(owner: String): Boolean =
    owner in blockedPackages || owner == settingsPackage || owner == packageName || isProtectedPhoneControlPackage(owner)

  private fun isEdgeBar(window: AccessibilityWindowInfo, size: Point): Boolean {
    val bounds = Rect().also(window::getBoundsInScreen)
    if (bounds.isEmpty || size.x <= 0 || size.y <= 0) return false
    if (bounds.height() > size.y / 4 && bounds.width() > size.x / 4) return false
    val horizontal = (bounds.top == 0 || bounds.bottom == size.y) &&
      bounds.width() >= size.x * 0.8 && bounds.height() <= maxOf(size.y * 0.15, 220.0)
    val vertical = (bounds.left == 0 || bounds.right == size.x) &&
      bounds.height() >= size.y * 0.8 && bounds.width() <= maxOf(size.x * 0.15, 160.0)
    return horizontal || vertical
  }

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
        AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY -> {
          // Allow our own accessibility overlay (e.g. FloatingCapsuleOverlay); reject unknown third-party overlays.
          val root = window.root
          if (root != null) {
            val owner = try { root.packageName?.toString() } finally { root.recycle() }
            if (owner == packageName) continue
          }
          return false
        }
        AccessibilityWindowInfo.TYPE_APPLICATION, AccessibilityWindowInfo.TYPE_INPUT_METHOD -> Unit
        else -> continue
      }
      val root = window.root ?: return false
      try {
        val owner = root.packageName?.toString() ?: return false
        val ownOverlay = owner == packageName &&
          (window.type == AccessibilityWindowInfo.TYPE_SYSTEM || window.type == AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY)
        if ((!ownOverlay && isBlockedOwner(owner)) || hasSensitiveContent(root)) return false
      } finally {
        root.recycle()
      }
    }
    return true
  }

  internal fun matchesTarget(displayId: Int, expectedWindow: Window, target: Rect, focusedEditor: Boolean): Boolean =
    withCurrentRoot(displayId) { window, root, _ ->
      if (root == null || window != expectedWindow) return@withCurrentRoot false
      var matched = false
      visit(root) { node ->
        if (!matched && node.isVisibleToUser && !node.isPassword &&
          (!focusedEditor || (node.isEditable && node.isFocused)) &&
          (Build.VERSION.SDK_INT < 34 || !node.isAccessibilityDataSensitive)
        ) {
          val bounds = Rect().also(node::getBoundsInScreen)
          val overlap = Rect(bounds)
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
    read: (Window, AccessibilityNodeInfo?, List<AccessibilityWindowInfo>) -> T,
  ): T? {
    if (Build.VERSION.SDK_INT < 30) return null
    if (getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true) {
      return read(observe(displayId, Window(-1, null, null, Rect(), "keyguard")), null, emptyList())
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
            return read(observe(displayId, Window(blocker.id, owner, null, Rect(), "system_dialog")), null, displayWindows)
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
        return read(window, root.takeIf { blocked == null }, displayWindows)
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

  private fun visit(
    root: AccessibilityNodeInfo,
    maxVisited: Int = MAX_VISITED_NODES,
    maxDepth: Int = MAX_DEPTH,
    accept: (AccessibilityNodeInfo) -> Unit,
  ): Boolean {
    var visited = 0
    var complete = true
    fun descend(node: AccessibilityNodeInfo, depth: Int) {
      visited++
      accept(node)
      for (index in 0 until node.childCount) {
        if (depth >= maxDepth || visited >= maxVisited) {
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
    private const val MAX_NODES = 400
    private const val MAX_NODE_TEXT = 320
    private const val MAX_INPUT_TEXT = 16_384
    private const val MAX_VISITED_NODES = 3_500
    private const val MAX_DEPTH = 80
    private const val MAX_TRACKED_WINDOWS = 64
    private const val MAX_PAIRING_NODES = 400
    private const val CHERRY_TOUCH_GRACE_MS = 140L
    private val SPLASH_SKIP_TEXTS = listOf("跳过", "skip", "跳過", "关闭广告")
    private val SPLASH_SKIP_IDS = listOf(
      "tt_splash_skip_btn", "skip", "skip_view", "skip_btn", "btn_skip", "tv_skip", "splash_skip", "ksad_splash_skip_view",
    )

    internal var instance: PhoneControlAccessibilityService? = null
      private set
    @Volatile internal var blockedPackages: Set<String> = emptySet()
    internal var eventListener: ((String, Map<String, Any>) -> Unit)? = null
    @Volatile internal var pairingWindowListener: (() -> Unit)? = null
    @Volatile internal var imeTopListener: ((Int?) -> Unit)? = null
    @Volatile internal var unbindListener: (() -> Unit)? = null
    @Volatile internal var lastImeTop: Int? = null
    internal var watchedVirtualPackage: String? = null
    @Volatile internal var lastCherryOverlayTouchAt = Long.MIN_VALUE
    internal val mainScreenInteractionCount = AtomicLong(0L)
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

internal fun isProtectedPhoneControlPackage(packageName: String): Boolean =
  packageName in PROTECTED_PACKAGES || isSystemDialogPackage(packageName)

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
