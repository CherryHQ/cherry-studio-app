package expo.modules.liquidmaterial

import android.content.Context
import android.graphics.Canvas
import android.graphics.Rect
import android.graphics.RenderNode
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.widget.ScrollView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import java.lang.ref.WeakReference

internal interface LiquidBackdropConsumer {
  fun onBackdropHostChanged(host: LiquidBackdropHostView?)
  fun onBackdropContentDirty()
  fun isConsumerVisibleOnScreen(): Boolean
  fun getConsumerSampleBoundsInWindow(out: Rect): Boolean
}

/**
 * Weak registry pairing one [LiquidBackdropHostView] with any number of sibling GPU material
 * consumers ([LiquidEdgeBlurView], [LiquidGlassSurfaceView]) by a React `backdropId`.
 */
internal object LiquidBackdropRegistry {
  private val hosts = HashMap<String, WeakReference<LiquidBackdropHostView>>()
  private val consumers = HashMap<String, MutableList<WeakReference<LiquidBackdropConsumer>>>()

  fun registerHost(id: String, host: LiquidBackdropHostView) {
    hosts[id] = WeakReference(host)
    forEachConsumer(id) { it.onBackdropHostChanged(host) }
  }

  fun unregisterHost(id: String, host: LiquidBackdropHostView) {
    if (hosts[id]?.get() === host) {
      hosts.remove(id)
      forEachConsumer(id) { it.onBackdropHostChanged(null) }
    }
  }

  fun registerConsumer(id: String, consumer: LiquidBackdropConsumer) {
    val list = consumers.getOrPut(id) { ArrayList(4) }
    list.removeAll { it.get() == null || it.get() === consumer }
    list.add(WeakReference(consumer))
    val host = hosts[id]?.get()
    consumer.onBackdropHostChanged(host)
    host?.onConsumerCountChanged()
  }

  fun unregisterConsumer(id: String, consumer: LiquidBackdropConsumer) {
    val list = consumers[id] ?: return
    list.removeAll { it.get() == null || it.get() === consumer }
    if (list.isEmpty()) {
      consumers.remove(id)
    }
    hosts[id]?.get()?.onConsumerCountChanged()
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

  fun hasVisibleConsumers(id: String): Boolean {
    var visible = false
    forEachConsumer(id) { consumer ->
      if (!visible && consumer.isConsumerVisibleOnScreen()) {
        visible = true
      }
    }
    return visible
  }

  fun notifyVisibleConsumers(id: String) {
    forEachConsumer(id) { consumer ->
      if (consumer.isConsumerVisibleOnScreen()) {
        consumer.onBackdropContentDirty()
      }
    }
  }

  /**
   * Notifies only visible consumers whose blur/sampling bounds intersect [dirtyRectInWindow].
   * Returns `true` if at least one visible consumer was affected.
   */
  fun notifyIntersectingConsumers(id: String, dirtyRectInWindow: Rect, scratch: Rect): Boolean {
    var hit = false
    forEachConsumer(id) { consumer ->
      if (
        consumer.getConsumerSampleBoundsInWindow(scratch) &&
        Rect.intersects(scratch, dirtyRectInWindow)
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
  ) {
    val hostAncestors = ArrayList<View>(12)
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

    consumer.getLocationInWindow(myLoc)
    host.getLocationInWindow(hostLoc)
    out[0] = (myLoc[0] - hostLoc[0]).toFloat()
    out[1] = (myLoc[1] - hostLoc[1]).toFloat()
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
  private var registeredId: String? = null
  private var contentDirty = true
  private var isRecording = false
  private var scrollObserverAttached = false

  private var trackedScrollView: WeakReference<View>? = null
  private var lastScrollX = Int.MIN_VALUE
  private var lastScrollY = Int.MIN_VALUE

  private val visibleRect = Rect()
  private val dirtyRect = Rect()
  private val consumerRect = Rect()
  private val bfsQueue = ArrayDeque<View>(16)

  internal val isRecordingBackdrop: Boolean
    get() = isRecording

  /** Monotonically incremented each time [contentNode] records fresh drawing commands. */
  internal var backdropGeneration: Long = 0L
    private set

  private val scrollChangedListener = ViewTreeObserver.OnScrollChangedListener {
    val id = registeredId ?: return@OnScrollChangedListener
    if (!hostEnabled || !isActuallyVisibleOnScreen() || !LiquidBackdropRegistry.hasVisibleConsumers(id)) {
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
    lastScrollX = sx
    lastScrollY = sy
    contentDirty = true
    invalidate()
    LiquidBackdropRegistry.notifyVisibleConsumers(id)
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
        LiquidBackdropRegistry.unregisterHost(oldId, this)
        registeredId = null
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
      registeredId?.let { LiquidBackdropRegistry.notifyVisibleConsumers(it) }
    }

  internal fun onConsumerCountChanged() {
    updateScrollObserver()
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
        LiquidBackdropRegistry.hasConsumers(id)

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
    registeredId?.let { LiquidBackdropRegistry.notifyVisibleConsumers(it) }
  }

  override fun onDescendantInvalidated(child: View, target: View) {
    super.onDescendantInvalidated(child, target)
    val id = registeredId ?: return
    if (!hostEnabled || !isActuallyVisibleOnScreen()) return
    if (!LiquidBackdropRegistry.hasVisibleConsumers(id)) return

    // Only wake GPU blur / glass overlays if the invalidated descendant actually overlaps a
    // visible consumer's sample area (prevents bottom composer cursor blinks or bottom streaming
    // text tokens from triggering full-header GPU re-blurs every frame).
    val intersects =
      if (target.getGlobalVisibleRect(dirtyRect) && !dirtyRect.isEmpty) {
        LiquidBackdropRegistry.notifyIntersectingConsumers(id, dirtyRect, consumerRect)
      } else {
        false
      }

    if (intersects) {
      contentDirty = true
      invalidate()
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
        LiquidBackdropRegistry.hasVisibleConsumers(id)

    if (!shouldRecord || node == null) {
      super.draw(canvas)
      return
    }

    if (contentDirty || !node.hasDisplayList()) {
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
    }

    canvas.drawRenderNode(node)
  }
}
