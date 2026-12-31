package expo.modules.liquidmaterial

import android.content.Context
import android.graphics.Canvas
import android.graphics.Rect
import android.graphics.RenderNode
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.widget.ScrollView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import java.lang.ref.WeakReference
import kotlin.math.abs

internal interface LiquidBackdropConsumer {
  val consumerView: View
  val currentBackdropHost: LiquidBackdropHostView?
  fun onBackdropHostChanged(host: LiquidBackdropHostView?)
  fun onBackdropContentDirty()
  fun isConsumerVisibleOnScreen(): Boolean
  fun getConsumerSampleBoundsInWindow(out: Rect): Boolean
}

/**
 * Weak registry pairing one [LiquidBackdropHostView] with any number of sibling GPU material
 * consumers ([LiquidEdgeBlurView], [LiquidGlassSurfaceView]) by a React `backdropId`.
 *
 * Also supports [ACTIVE_BACKDROP_ID] for floating overlays mounted in separate Portal / Modal /
 * OverKeyboardView windows or sibling shell docks above the active screen, resolving each consumer
 * to the topmost visible non-ancestor host so a descendant view can never sample its own ancestor
 * `RenderNode`.
 */
internal object LiquidBackdropRegistry {
  const val ACTIVE_BACKDROP_ID = "__active__"

  private val hosts = HashMap<String, WeakReference<LiquidBackdropHostView>>()
  private val hostStack = ArrayList<WeakReference<LiquidBackdropHostView>>(8)
  private val consumers = HashMap<String, MutableList<WeakReference<LiquidBackdropConsumer>>>()

  /**
   * Returns `true` when [ancestor] is [view] itself or sits above [view] in the View hierarchy.
   * Sampling an ancestor [LiquidBackdropHostView] embeds a retained child `RenderNode` cycle
   * (`host.contentNode -> child.mRenderNode -> glassNode -> host.contentNode`) that overflows
   * HWUI's `RenderThread` stack on subsequent frames.
   */
  fun isAncestorOf(ancestor: View, view: View): Boolean {
    var cur: View? = view
    while (cur != null) {
      if (cur === ancestor) return true
      cur = cur.parent as? View
    }
    return false
  }

  private fun resolveActiveHostFor(consumer: LiquidBackdropConsumer): LiquidBackdropHostView? {
    val view = consumer.consumerView
    val explicitRoot = hosts[ACTIVE_BACKDROP_ID]?.get()
    if (
      explicitRoot != null &&
      explicitRoot.hostEnabled &&
      explicitRoot.isActuallyVisibleOnScreen() &&
      !isAncestorOf(explicitRoot, view)
    ) {
      return explicitRoot
    }

    var active: LiquidBackdropHostView? = null
    var i = hostStack.lastIndex
    while (i >= 0) {
      val candidate = hostStack[i].get()
      if (candidate == null) {
        hostStack.removeAt(i)
      } else if (
        active == null &&
        candidate.hostEnabled &&
        candidate.isActuallyVisibleOnScreen() &&
        !isAncestorOf(candidate, view)
      ) {
        active = candidate
      }
      i -= 1
    }
    return active
  }

  private fun resolveHostForConsumer(
    id: String,
    consumer: LiquidBackdropConsumer,
  ): LiquidBackdropHostView? {
    if (id == ACTIVE_BACKDROP_ID) {
      return resolveActiveHostFor(consumer)
    }
    val host = hosts[id]?.get() ?: return null
    return if (isAncestorOf(host, consumer.consumerView)) null else host
  }

  internal fun refreshActiveConsumers() {
    var affectedHosts: LinkedHashSet<LiquidBackdropHostView>? = null
    forEachConsumer(ACTIVE_BACKDROP_ID) { consumer ->
      val previous = consumer.currentBackdropHost
      val next = resolveActiveHostFor(consumer)
      if (previous !== next) {
        consumer.onBackdropHostChanged(next)
        if (previous != null && previous.isAttachedToWindow) {
          if (affectedHosts == null) affectedHosts = LinkedHashSet(2)
          affectedHosts!!.add(previous)
        }
        if (next != null && next.isAttachedToWindow) {
          if (affectedHosts == null) affectedHosts = LinkedHashSet(2)
          affectedHosts!!.add(next)
        }
      }
    }
    affectedHosts?.forEach { it.onConsumerCountChanged() }
  }

  fun registerHost(id: String, host: LiquidBackdropHostView) {
    hosts[id] = WeakReference(host)
    hostStack.removeAll { it.get() == null || it.get() === host }
    if (id != ACTIVE_BACKDROP_ID) {
      hostStack.add(WeakReference(host))
      forEachConsumer(id) { consumer ->
        val resolved = if (isAncestorOf(host, consumer.consumerView)) null else host
        if (consumer.currentBackdropHost !== resolved) {
          consumer.onBackdropHostChanged(resolved)
        }
      }
    }
    refreshActiveConsumers()
  }

  fun unregisterHost(id: String, host: LiquidBackdropHostView) {
    if (hosts[id]?.get() === host) {
      hosts.remove(id)
      if (id != ACTIVE_BACKDROP_ID) {
        forEachConsumer(id) { consumer ->
          if (consumer.currentBackdropHost === host) {
            consumer.onBackdropHostChanged(null)
          }
        }
      }
    }
    hostStack.removeAll { it.get() == null || it.get() === host }
    refreshActiveConsumers()
  }

  fun registerConsumer(id: String, consumer: LiquidBackdropConsumer) {
    val list = consumers.getOrPut(id) { ArrayList(4) }
    list.removeAll { it.get() == null || it.get() === consumer }
    list.add(WeakReference(consumer))
    val host = resolveHostForConsumer(id, consumer)
    consumer.onBackdropHostChanged(host)
    host?.onConsumerCountChanged()
  }

  fun unregisterConsumer(id: String, consumer: LiquidBackdropConsumer) {
    val previousHost = consumer.currentBackdropHost
    val list = consumers[id] ?: return
    list.removeAll { it.get() == null || it.get() === consumer }
    if (list.isEmpty()) {
      consumers.remove(id)
    }
    if (previousHost != null && previousHost.isAttachedToWindow) {
      previousHost.onConsumerCountChanged()
    }
  }

  fun hasConsumers(id: String): Boolean {
    val list = consumers[id] ?: return false
    list.removeAll { it.get() == null }
    if (list.isEmpty()) {
      consumers.remove(id)
      return false
    }
    return true
  }

  private inline fun forEachBoundConsumer(
    id: String,
    host: LiquidBackdropHostView,
    block: (LiquidBackdropConsumer) -> Unit,
  ) {
    forEachConsumer(id) { consumer ->
      if (consumer.currentBackdropHost === host) {
        block(consumer)
      }
    }
    if (id != ACTIVE_BACKDROP_ID) {
      forEachConsumer(ACTIVE_BACKDROP_ID) { consumer ->
        if (consumer.currentBackdropHost === host) {
          block(consumer)
        }
      }
    }
  }

  fun hasConsumersForHost(id: String, host: LiquidBackdropHostView): Boolean {
    var found = false
    forEachBoundConsumer(id, host) { found = true }
    return found
  }

  fun hasVisibleConsumersForHost(id: String, host: LiquidBackdropHostView): Boolean {
    var visible = false
    forEachBoundConsumer(id, host) { consumer ->
      if (!visible && consumer.isConsumerVisibleOnScreen()) {
        visible = true
      }
    }
    return visible
  }

  fun notifyVisibleConsumersForHost(id: String, host: LiquidBackdropHostView) {
    forEachBoundConsumer(id, host) { consumer ->
      if (consumer.isConsumerVisibleOnScreen()) {
        consumer.onBackdropContentDirty()
      }
    }
  }

  fun hasIntersectingConsumersForHost(
    id: String,
    host: LiquidBackdropHostView,
    dirtyRectInScreen: Rect,
    scratch: Rect,
  ): Boolean {
    var hit = false
    forEachBoundConsumer(id, host) { consumer ->
      if (
        !hit &&
        consumer.getConsumerSampleBoundsInWindow(scratch) &&
        Rect.intersects(scratch, dirtyRectInScreen)
      ) {
        hit = true
      }
    }
    return hit
  }

  /**
   * Notifies only visible consumers bound to [host] whose blur/sampling bounds intersect
   * [dirtyRectInScreen]. Returns `true` if at least one visible consumer was affected.
   */
  fun notifyIntersectingConsumersForHost(
    id: String,
    host: LiquidBackdropHostView,
    dirtyRectInScreen: Rect,
    scratch: Rect,
  ): Boolean {
    var hit = false
    forEachBoundConsumer(id, host) { consumer ->
      if (
        consumer.getConsumerSampleBoundsInWindow(scratch) &&
        Rect.intersects(scratch, dirtyRectInScreen)
      ) {
        consumer.onBackdropContentDirty()
        hit = true
      }
    }
    return hit
  }

  fun hasVisibleAlpha(view: View): Boolean {
    var current: View? = view
    while (current != null) {
      if (current.alpha <= 0.01f) return false
      current = current.parent as? View
    }
    return true
  }

  /**
   * Computes `(consumer - host)` translation using the lowest common [View] ancestor so
   * translating a shared parent (such as an overlay drawer slide) keeps the cached offset exact
   * and invariant without re-recording GPU blur / glass textures every frame.
   */
  fun computeRelativeOffset(
    consumer: View,
    host: View,
    out: FloatArray,
    myLoc: IntArray,
    hostLoc: IntArray,
    hostAncestors: ArrayList<View> = ArrayList(12),
  ) {
    hostAncestors.clear()
    try {
      var cur: View? = host
      while (cur != null) {
        hostAncestors.add(cur)
        cur = cur.parent as? View
      }

      var common: View? = null
      var cx = 0f
      var cy = 0f
      cur = consumer
      while (cur != null) {
        if (hostAncestors.contains(cur)) {
          common = cur
          break
        }
        val parent = cur.parent as? View
        cx += cur.x - (parent?.scrollX ?: 0)
        cy += cur.y - (parent?.scrollY ?: 0)
        cur = parent
      }

      if (common != null) {
        var hx = 0f
        var hy = 0f
        cur = host
        while (cur != null && cur !== common) {
          val parent = cur.parent as? View
          hx += cur.x - (parent?.scrollX ?: 0)
          hy += cur.y - (parent?.scrollY ?: 0)
          cur = parent
        }
        out[0] = cx - hx
        out[1] = cy - hy
        return
      }

      // Cross-window Portal/Modal/OverKeyboardView overlays share no ancestor; use screen coordinates.
      consumer.getLocationOnScreen(myLoc)
      host.getLocationOnScreen(hostLoc)
      out[0] = (myLoc[0] - hostLoc[0]).toFloat()
      out[1] = (myLoc[1] - hostLoc[1]).toFloat()
    } finally {
      hostAncestors.clear()
    }
  }

  private inline fun forEachConsumer(id: String, block: (LiquidBackdropConsumer) -> Unit) {
    val list = consumers[id] ?: return
    val iter = list.iterator()
    while (iter.hasNext()) {
      val target = iter.next().get()
      if (target == null) {
        iter.remove()
      } else {
        block(target)
      }
    }
    if (list.isEmpty()) {
      consumers.remove(id)
    }
  }
}

/**
 * Pure-GPU shared backdrop recorder for Android API 31+.
 *
 * Wraps scrollable page content once and records `super.draw` into a single hardware [RenderNode]
 * DisplayList, then draws that node onto the screen canvas — zero CPU Bitmap copies, off-screen
 * visibility culling (e.g. closed drawers skip work completely), subtree-scoped scroll detection,
 * dirty-region intersection filtering so bottom cursor/streaming updates never wake top blur
 * shaders, and monotonic [backdropGeneration] tracking so settled overlays reuse HWUI textures.
 */
class LiquidBackdropHostView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext) {
  companion object {
    private const val BACKDROP_NOTIFY_THROTTLE_MS = 48L
    private const val BACKDROP_SETTLE_DELAY_MS = 64L
  }

  private var registeredId: String? = null
  private var contentDirty = true
  private var isRecording = false
  private var scrollObserverAttached = false
  private var lastBackdropNotifyMs = 0L
  private var backdropSettlePending = false

  private var trackedScrollView: WeakReference<View>? = null
  private var lastScrollX = Int.MIN_VALUE
  private var lastScrollY = Int.MIN_VALUE

  private val visibleRect = Rect()
  private val dirtyRect = Rect()
  private val pendingSettleRect = Rect()
  private val settleDirtyRect = Rect()
  private val consumerRect = Rect()
  private val targetLoc = IntArray(2)
  private val bfsQueue = ArrayDeque<View>(16)
  private var hasPendingSettleRect = false

  private val backdropSettleRunnable = Runnable {
    backdropSettlePending = false
    val hadRect = hasPendingSettleRect
    if (hadRect) {
      settleDirtyRect.set(pendingSettleRect)
      hasPendingSettleRect = false
    }
    val id = registeredId ?: return@Runnable
    if (!hadRect || !isAttachedToWindow || !hostEnabled || !isActuallyVisibleOnScreen()) return@Runnable
    if (!LiquidBackdropRegistry.hasVisibleConsumersForHost(id, this)) return@Runnable
    if (LiquidBackdropRegistry.notifyIntersectingConsumersForHost(id, this, settleDirtyRect, consumerRect)) {
      lastBackdropNotifyMs = SystemClock.uptimeMillis()
      contentDirty = true
      invalidate()
    }
  }

  internal val isRecordingBackdrop: Boolean
    get() = isRecording

  /** Monotonically incremented each time [contentNode] records fresh drawing commands. */
  internal var backdropGeneration: Long = 0L
    private set

  /**
   * Preserves [View.getGlobalVisibleRect] (which already applies ancestor scale/translation
   * transforms and clip bounds in window-root coordinates) and offsets by `rootView`'s screen
   * origin rather than overwriting with unscaled layout dimensions.
   */
  private fun computeTargetScreenRect(target: View, out: Rect): Boolean {
    if (!target.getGlobalVisibleRect(out) || out.isEmpty) return false
    val root = target.rootView
    if (root != null) {
      root.getLocationOnScreen(targetLoc)
      out.offset(targetLoc[0], targetLoc[1])
    }
    return true
  }

  private fun recordPendingSettleRect(rect: Rect) {
    if (hasPendingSettleRect) {
      pendingSettleRect.union(rect)
    } else {
      pendingSettleRect.set(rect)
      hasPendingSettleRect = true
    }
  }

  private fun scheduleBackdropSettle() {
    removeCallbacks(backdropSettleRunnable)
    backdropSettlePending = true
    postDelayed(backdropSettleRunnable, BACKDROP_SETTLE_DELAY_MS)
  }

  private fun cancelBackdropSettle() {
    hasPendingSettleRect = false
    if (backdropSettlePending) {
      removeCallbacks(backdropSettleRunnable)
      backdropSettlePending = false
    }
  }

  private val scrollChangedListener = ViewTreeObserver.OnScrollChangedListener {
    val id = registeredId ?: return@OnScrollChangedListener
    if (!hostEnabled || !isActuallyVisibleOnScreen() || !LiquidBackdropRegistry.hasVisibleConsumersForHost(id, this)) {
      return@OnScrollChangedListener
    }

    // Ignore window-wide scroll callbacks originating from another screen or hidden drawer:
    // only mark this host dirty when a scrollable view *inside this host* actually scrolled.
    val scrollable = resolveTrackedScrollable() ?: return@OnScrollChangedListener
    val sx = scrollable.scrollX
    val sy = scrollable.scrollY
    if (sx == lastScrollX && sy == lastScrollY) {
      return@OnScrollChangedListener
    }
    if (lastScrollY != Int.MIN_VALUE && abs(sx - lastScrollX) + abs(sy - lastScrollY) < 2) {
      return@OnScrollChangedListener
    }
    lastScrollX = sx
    lastScrollY = sy
    val now = SystemClock.uptimeMillis()
    val hasDisplayList =
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && contentNode?.hasDisplayList() == true
    if (hasDisplayList && now - lastBackdropNotifyMs < BACKDROP_NOTIFY_THROTTLE_MS) {
      if (
        computeTargetScreenRect(scrollable, dirtyRect) &&
        LiquidBackdropRegistry.hasIntersectingConsumersForHost(id, this, dirtyRect, consumerRect)
      ) {
        recordPendingSettleRect(dirtyRect)
        scheduleBackdropSettle()
      }
      return@OnScrollChangedListener
    }
    val hasScrollRect = computeTargetScreenRect(scrollable, dirtyRect)
    if (hasPendingSettleRect) {
      if (hasScrollRect) dirtyRect.union(pendingSettleRect) else dirtyRect.set(pendingSettleRect)
    } else if (!hasScrollRect) {
      return@OnScrollChangedListener
    }
    val intersects =
      LiquidBackdropRegistry.notifyIntersectingConsumersForHost(id, this, dirtyRect, consumerRect)
    if (intersects) {
      cancelBackdropSettle()
      lastBackdropNotifyMs = now
      contentDirty = true
      invalidate()
    } else if (hasPendingSettleRect) {
      cancelBackdropSettle()
    }
  }

  init {
    // Ensure Android routes through draw(canvas) rather than skipping straight to dispatchDraw
    // when no background drawable is set, so own background + children record into contentNode.
    setWillNotDraw(false)
  }

  internal val contentNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) RenderNode("LiquidBackdropHost") else null

  var backdropId: String? = null
    set(value) {
      if (field == value) return
      val oldId = registeredId
      if (oldId != null) {
        registeredId = null
        LiquidBackdropRegistry.unregisterHost(oldId, this)
      }
      field = value
      if (isAttachedToWindow && !value.isNullOrEmpty()) {
        registeredId = value
        LiquidBackdropRegistry.registerHost(value, this)
      }
      updateScrollObserver()
      contentDirty = true
      invalidate()
    }

  var hostEnabled: Boolean = true
    set(value) {
      if (field == value) return
      field = value
      updateScrollObserver()
      contentDirty = true
      invalidate()
      registeredId?.let { LiquidBackdropRegistry.notifyVisibleConsumersForHost(it, this) }
      LiquidBackdropRegistry.refreshActiveConsumers()
    }

  override fun onVisibilityChanged(changedView: View, visibility: Int) {
    super.onVisibilityChanged(changedView, visibility)
    if (isAttachedToWindow) {
      LiquidBackdropRegistry.refreshActiveConsumers()
    }
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (isAttachedToWindow) {
      LiquidBackdropRegistry.refreshActiveConsumers()
    }
  }

  internal fun onConsumerCountChanged() {
    updateScrollObserver()
    val id = registeredId ?: return
    if (
      !LiquidBackdropRegistry.hasConsumersForHost(id, this) &&
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    ) {
      contentNode?.discardDisplayList()
    }
    contentDirty = true
    invalidate()
  }

  internal fun isActuallyVisibleOnScreen(): Boolean {
    if (!isAttachedToWindow || !isShown || width <= 0 || height <= 0) return false
    if (!LiquidBackdropRegistry.hasVisibleAlpha(this)) return false
    return getGlobalVisibleRect(visibleRect) && !visibleRect.isEmpty
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    val id = backdropId
    if (!id.isNullOrEmpty()) {
      registeredId = id
      LiquidBackdropRegistry.registerHost(id, this)
    }
    updateScrollObserver()
    contentDirty = true
  }

  override fun onDetachedFromWindow() {
    cancelBackdropSettle()
    detachScrollObserver()
    trackedScrollView = null
    lastScrollX = Int.MIN_VALUE
    lastScrollY = Int.MIN_VALUE
    val oldId = registeredId
    if (oldId != null) {
      LiquidBackdropRegistry.unregisterHost(oldId, this)
      registeredId = null
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      contentNode?.discardDisplayList()
    }
    super.onDetachedFromWindow()
  }

  override fun onViewAdded(child: View?) {
    super.onViewAdded(child)
    trackedScrollView = null
    contentDirty = true
  }

  override fun onViewRemoved(child: View?) {
    super.onViewRemoved(child)
    trackedScrollView = null
    contentDirty = true
  }

  private fun updateScrollObserver() {
    val id = registeredId
    val shouldObserve =
      isAttachedToWindow &&
        hostEnabled &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        id != null &&
        LiquidBackdropRegistry.hasConsumersForHost(id, this)

    if (shouldObserve && !scrollObserverAttached) {
      val vto = viewTreeObserver
      if (vto.isAlive) {
        vto.addOnScrollChangedListener(scrollChangedListener)
        scrollObserverAttached = true
      }
    } else if (!shouldObserve && scrollObserverAttached) {
      detachScrollObserver()
    }
  }

  private fun detachScrollObserver() {
    cancelBackdropSettle()
    if (!scrollObserverAttached) return
    val vto = viewTreeObserver
    if (vto.isAlive) {
      vto.removeOnScrollChangedListener(scrollChangedListener)
    }
    scrollObserverAttached = false
  }

  private fun resolveTrackedScrollable(): View? {
    val cached = trackedScrollView?.get()
    if (cached != null && cached.isAttachedToWindow && cached.isShown) {
      return cached
    }
    val found = findPrimaryScrollable()
    if (found != null) {
      trackedScrollView = WeakReference(found)
      if (lastScrollY == Int.MIN_VALUE) {
        lastScrollX = found.scrollX
        lastScrollY = found.scrollY
      }
    } else {
      trackedScrollView = null
    }
    return found
  }

  private fun findPrimaryScrollable(): View? {
    bfsQueue.clear()
    for (i in 0 until childCount) {
      bfsQueue.addLast(getChildAt(i))
    }
    var best: View? = null
    var bestArea = -1L
    while (bfsQueue.isNotEmpty()) {
      val current = bfsQueue.removeFirst()
      if (!current.isShown || current.alpha < 0.01f) continue
      val isScrollable =
        current is ScrollView ||
          current.canScrollVertically(1) ||
          current.canScrollVertically(-1)
      if (isScrollable) {
        val area = current.width.toLong() * current.height.toLong()
        if (area > bestArea) {
          bestArea = area
          best = current
        }
      }
      if (current is ViewGroup) {
        for (i in 0 until current.childCount) {
          bfsQueue.addLast(current.getChildAt(i))
        }
      }
    }
    bfsQueue.clear()
    return best
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    contentDirty = true
    // Registration can precede layout, when this host has no visible bounds yet.
    if (LiquidBackdropRegistry.hasConsumers(LiquidBackdropRegistry.ACTIVE_BACKDROP_ID)) {
      LiquidBackdropRegistry.refreshActiveConsumers()
    }
    registeredId?.let { LiquidBackdropRegistry.notifyVisibleConsumersForHost(it, this) }
  }

  override fun onDescendantInvalidated(child: View, target: View) {
    super.onDescendantInvalidated(child, target)
    val id = registeredId ?: return
    if (!hostEnabled || !isActuallyVisibleOnScreen()) return
    if (!LiquidBackdropRegistry.hasVisibleConsumersForHost(id, this)) return

    // Only wake GPU blur / glass overlays if the invalidated descendant actually overlaps a
    // visible consumer's sample area (prevents bottom composer cursor blinks or mid-screen
    // streaming/shimmer/pending updates from triggering full-header GPU re-blurs or scheduling
    // self-sustaining settle loops). Convert to screen coords so overlays living in separate
    // Modal / OverKeyboardView windows compare accurately.
    if (!computeTargetScreenRect(target, dirtyRect)) return

    val hasDisplayList =
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && contentNode?.hasDisplayList() == true
    val now = SystemClock.uptimeMillis()
    if (hasDisplayList && now - lastBackdropNotifyMs < BACKDROP_NOTIFY_THROTTLE_MS) {
      if (LiquidBackdropRegistry.hasIntersectingConsumersForHost(id, this, dirtyRect, consumerRect)) {
        recordPendingSettleRect(dirtyRect)
        scheduleBackdropSettle()
      }
      return
    }

    if (hasPendingSettleRect) {
      dirtyRect.union(pendingSettleRect)
    }
    val intersects =
      LiquidBackdropRegistry.notifyIntersectingConsumersForHost(id, this, dirtyRect, consumerRect)

    if (intersects) {
      cancelBackdropSettle()
      lastBackdropNotifyMs = now
      contentDirty = true
      invalidate()
    } else if (hasPendingSettleRect) {
      cancelBackdropSettle()
    }
  }

  override fun draw(canvas: Canvas) {
    val id = registeredId
    val node = contentNode
    val shouldRecord =
      hostEnabled &&
        id != null &&
        node != null &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        canvas.isHardwareAccelerated &&
        width > 0 &&
        height > 0 &&
        !isRecording &&
        isActuallyVisibleOnScreen() &&
        LiquidBackdropRegistry.hasVisibleConsumersForHost(id, this)

    if (!shouldRecord || node == null || id == null) {
      super.draw(canvas)
      return
    }

    val isFirstRecording = !node.hasDisplayList()
    if (contentDirty || isFirstRecording) {
      node.setPosition(0, 0, width, height)
      isRecording = true
      val recordingCanvas = node.beginRecording(width, height)
      try {
        super.draw(recordingCanvas)
      } finally {
        node.endRecording()
        isRecording = false
      }
      contentDirty = false
      backdropGeneration += 1L
      // Wake overlays that already painted their fallback before this window's first frame.
      if (isFirstRecording) LiquidBackdropRegistry.notifyVisibleConsumersForHost(id, this)
    }

    canvas.drawRenderNode(node)
  }
}
