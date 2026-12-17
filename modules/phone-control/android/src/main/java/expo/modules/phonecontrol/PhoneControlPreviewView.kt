package expo.modules.phonecontrol

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.RectF
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewOutlineProvider
import android.view.ViewTreeObserver
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * Native Android PiP preview surface backed directly by [AgentDisplay] upright Bitmaps
 * (zero base64/JSI frame bridge) with [StreamTouchTracker] multi-touch injection.
 */
@SuppressLint("ViewConstructor")
class PhoneControlPreviewView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext) {
  private val onFrameMetrics by EventDispatcher()
  private val onTapToTakeOver by EventDispatcher()
  private val onInteractionChange by EventDispatcher()

  private val mainHandler = Handler(Looper.getMainLooper())
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  private val shieldPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(235, 24, 24, 27) }
  private val drawRect = RectF()
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()

  @Volatile private var boundDisplay: AgentDisplay? = null
  @Volatile private var requestedDisplayId: Int? = null
  private var currentBitmap: Bitmap? = null
  private var fallbackBitmap: Bitmap? = null
  private var lastFallbackBase64: String? = null
  private var logicalWidth: Int = 0
  private var logicalHeight: Int = 0
  @Volatile private var displayRedacted: Boolean = false
  @Volatile private var propRedacted: Boolean = false
  private var interactiveEnabled: Boolean = false
  private var expandedEnabled: Boolean = false
  private var retainLastFrameEnabled: Boolean = false
  private var tapToTakeOverEnabled: Boolean = false
  private var cornerRadiusDp: Float = 0f
  private var lastReportedMetrics: Triple<Int, Int, Boolean>? = null

  private val controlVersion = AtomicLong(1L)
  private val lastHostFocusGainUptimeMs = AtomicLong(0L)
  private var scope: CoroutineScope? = null
  private var touchChannel: Channel<TouchEventPacket>? = null
  private var touchWorker: Job? = null
  private var tracker: StreamTouchTracker? = null
  private var holdFlushRunnable: Runnable? = null
  private var focusListenerAttached = false
  private var tapDownX = 0f
  private var tapDownY = 0f
  private var tapTracking = false

  private val isShielded: Boolean get() = propRedacted || displayRedacted

  private val focusListener = ViewTreeObserver.OnWindowFocusChangeListener { hasFocus ->
    if (hasFocus) lastHostFocusGainUptimeMs.set(SystemClock.uptimeMillis())
  }

  private val displayAttachListener: (Int) -> Unit = { attachedId ->
    if (requestedDisplayId == attachedId) {
      mainHandler.post { rebindDisplay() }
    }
  }

  private var activeFrameListener: AgentDisplay.PreviewListener? = null

  init {
    setWillNotDraw(false)
    outlineProvider = object : ViewOutlineProvider() {
      override fun getOutline(view: View, outline: Outline) {
        val radiusPx = cornerRadiusDp * resources.displayMetrics.density
        outline.setRoundRect(0, 0, view.width, view.height, radiusPx.coerceAtLeast(0f))
      }
    }
    clipToOutline = true
  }

  fun setDisplayId(value: Int?) {
    if (requestedDisplayId == value) return
    if (value == null) cancelActiveGesture()
    requestedDisplayId = value
    rebindDisplay()
  }

  fun setInteractive(value: Boolean) {
    if (interactiveEnabled == value) return
    interactiveEnabled = value
    boundDisplay?.setInteractiveClient(value)
    if (value) {
      controlVersion.incrementAndGet()
      startTouchPipeline()
    } else {
      // Emit ACTION_CANCEL with the active version BEFORE incrementing controlVersion or closing.
      cancelActiveGesture()
      controlVersion.incrementAndGet()
      stopTouchPipeline()
    }
  }

  fun setExpanded(value: Boolean) {
    if (expandedEnabled == value) return
    expandedEnabled = value
    boundDisplay?.setExpandedClient(value)
  }

  fun setRetainLastFrame(value: Boolean) {
    if (retainLastFrameEnabled == value) return
    retainLastFrameEnabled = value
    if (!value && boundDisplay == null) {
      currentBitmap = null
      logicalWidth = 0
      logicalHeight = 0
      reportMetricsIfChanged()
      invalidate()
    }
  }

  fun setTapToTakeOver(value: Boolean) {
    tapToTakeOverEnabled = value
  }

  fun setRedacted(value: Boolean) {
    if (propRedacted == value) return
    propRedacted = value
    if (value) {
      tapTracking = false
      cancelActiveGesture()
      currentBitmap = null
    }
    reportMetricsIfChanged()
    invalidate()
  }

  fun setCornerRadius(value: Float) {
    val clamped = value.coerceAtLeast(0f)
    if (cornerRadiusDp == clamped) return
    cornerRadiusDp = clamped
    invalidateOutline()
  }

  fun setFallbackBase64(value: String?) {
    if (lastFallbackBase64 == value) return
    lastFallbackBase64 = value
    if (value.isNullOrBlank()) {
      fallbackBitmap = null
      reportMetricsIfChanged()
      invalidate()
      return
    }
    val decodeScope = ensureScope()
    decodeScope.launch(Dispatchers.Default) {
      val decoded = runCatching {
        val bytes = Base64.decode(value, Base64.DEFAULT)
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
      }.getOrNull()
      withContext(Dispatchers.Main.immediate) {
        if (lastFallbackBase64 == value) {
          fallbackBitmap = decoded
          reportMetricsIfChanged()
          invalidate()
        }
      }
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    PhoneControlDisplayRegistry.addAttachListener(displayAttachListener)
    if (!focusListenerAttached) {
      viewTreeObserver.addOnWindowFocusChangeListener(focusListener)
      focusListenerAttached = true
    }
    rebindDisplay()
    reportMetricsIfChanged()
    if (interactiveEnabled) startTouchPipeline()
  }

  override fun onDetachedFromWindow() {
    PhoneControlDisplayRegistry.removeAttachListener(displayAttachListener)
    if (focusListenerAttached && viewTreeObserver.isAlive) {
      viewTreeObserver.removeOnWindowFocusChangeListener(focusListener)
    }
    focusListenerAttached = false
    cancelActiveGesture()
    stopTouchPipeline()
    unbindDisplay()
    scope?.cancel()
    scope = null
    super.onDetachedFromWindow()
  }

  private fun ensureScope(): CoroutineScope =
    scope ?: CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate).also { scope = it }

  private fun rebindDisplay() {
    val targetId = requestedDisplayId
    val target = targetId?.let { PhoneControlDisplayRegistry.get(it) }
    if (boundDisplay === target) return
    unbindDisplay()
    if (target != null && isAttachedToWindow) {
      boundDisplay = target
      if (interactiveEnabled) target.setInteractiveClient(true)
      if (expandedEnabled) target.setExpandedClient(true)
      val sourceDisplay = target
      val listener = object : AgentDisplay.PreviewListener {
        override fun onFrame(bitmap: Bitmap?, logicalWidth: Int, logicalHeight: Int, redacted: Boolean) {
          mainHandler.post {
            if (boundDisplay !== sourceDisplay) return@post
            val effectiveRedacted = redacted || sourceDisplay.isRedacted
            if (effectiveRedacted && !displayRedacted) {
              tapTracking = false
              cancelActiveGesture()
            }
            if (effectiveRedacted) {
              currentBitmap = null
            } else if (bitmap != null || !retainLastFrameEnabled) {
              currentBitmap = bitmap
            }
            if (logicalWidth > 0) this@PhoneControlPreviewView.logicalWidth = logicalWidth
            if (logicalHeight > 0) this@PhoneControlPreviewView.logicalHeight = logicalHeight
            this@PhoneControlPreviewView.displayRedacted = effectiveRedacted
            reportMetricsIfChanged()
            invalidate()
          }
        }
      }
      activeFrameListener = listener
      target.addPreviewListener(listener)
    } else if (!retainLastFrameEnabled || isShielded) {
      currentBitmap = null
      logicalWidth = 0
      logicalHeight = 0
      displayRedacted = false
      reportMetricsIfChanged()
      invalidate()
    }
  }

  private fun unbindDisplay() {
    val existing = boundDisplay ?: return
    boundDisplay = null
    val listener = activeFrameListener
    activeFrameListener = null
    if (interactiveEnabled) existing.setInteractiveClient(false)
    if (expandedEnabled) existing.setExpandedClient(false)
    if (listener != null) existing.removePreviewListener(listener)
  }

  private fun activeBitmap(): Bitmap? =
    if (isShielded) null else (currentBitmap ?: fallbackBitmap)

  private fun reportMetricsIfChanged() {
    val bmp = activeBitmap()
    val w = if (logicalWidth > 0) logicalWidth else bmp?.width ?: 0
    val h = if (logicalHeight > 0) logicalHeight else bmp?.height ?: 0
    val hasFrame = bmp != null && !bmp.isRecycled
    val metrics = Triple(w, h, hasFrame)
    if (!isAttachedToWindow || metrics == lastReportedMetrics) return
    lastReportedMetrics = metrics
    runCatching {
      onFrameMetrics(mapOf("width" to w, "height" to h, "hasFrame" to hasFrame))
    }
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val vw = width.toFloat()
    val vh = height.toFloat()
    if (vw <= 0f || vh <= 0f) return
    if (isShielded) {
      canvas.drawRect(0f, 0f, vw, vh, shieldPaint)
      return
    }
    val bmp = activeBitmap()
    if (bmp == null || bmp.isRecycled || bmp.width <= 0 || bmp.height <= 0) {
      drawRect.set(0f, 0f, vw, vh)
      return
    }
    // ContentScale.Fit centered inside the view — zero cropping, exact coordinate mapping.
    val scale = minOf(vw / bmp.width.toFloat(), vh / bmp.height.toFloat())
    val outW = bmp.width * scale
    val outH = bmp.height * scale
    val left = (vw - outW) / 2f
    val top = (vh - outH) / 2f
    drawRect.set(left, top, left + outW, top + outH)
    canvas.drawBitmap(bmp, null, drawRect, paint)
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    // Never accept blind touches or takeover taps through a redacted privacy shield.
    if (isShielded) return false
    val displayId = requestedDisplayId ?: return false
    if (boundDisplay == null) return false
    if (interactiveEnabled) {
      return handleDirectTouch(event, displayId)
    }
    if (tapToTakeOverEnabled) {
      return handleTakeOverTap(event)
    }
    return false
  }

  private fun handleTakeOverTap(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        tapDownX = event.x
        tapDownY = event.y
        tapTracking = true
        return true
      }
      MotionEvent.ACTION_MOVE -> {
        if (tapTracking && hypot(event.x - tapDownX, event.y - tapDownY) > touchSlop) {
          tapTracking = false
        }
        return tapTracking
      }
      MotionEvent.ACTION_UP -> {
        if (tapTracking) {
          tapTracking = false
          runCatching { onTapToTakeOver(emptyMap()) }
          return true
        }
        return false
      }
      MotionEvent.ACTION_CANCEL -> {
        tapTracking = false
        return false
      }
      else -> return false
    }
  }

  private fun handleDirectTouch(event: MotionEvent, displayId: Int): Boolean {
    if (drawRect.width() <= 0f || drawRect.height() <= 0f) return false
    val channel = touchChannel ?: run {
      startTouchPipeline()
      touchChannel ?: return false
    }
    val masked = event.actionMasked
    if (masked == MotionEvent.ACTION_DOWN) {
      parent?.requestDisallowInterceptTouchEvent(true)
      cancelHoldFlush()
      val version = controlVersion.get()
      val t = StreamTouchTracker(touchSlop, version, displayId)
      val localX = (event.getX(0) - drawRect.left).coerceIn(0f, drawRect.width())
      val localY = (event.getY(0) - drawRect.top).coerceIn(0f, drawRect.height())
      t.onDown(
        id = event.getPointerId(0).toLong(),
        x = localX,
        y = localY,
        width = drawRect.width().roundToInt().coerceAtLeast(1),
        height = drawRect.height().roundToInt().coerceAtLeast(1),
        downTimeMs = event.eventTime,
      )
      tracker = t
      runCatching { onInteractionChange(mapOf("active" to true)) }
      val flush = Runnable {
        if (tracker === t && !t.isDownFlushed && !isShielded) {
          t.flushPendingDown(SystemClock.uptimeMillis())?.let { channel.trySend(it) }
        }
      }
      holdFlushRunnable = flush
      mainHandler.postDelayed(flush, HOLD_FLUSH_MS)
      return true
    }

    val currentTracker = tracker ?: return false
    if (masked == MotionEvent.ACTION_CANCEL) {
      cancelHoldFlush()
      currentTracker.cancelRemaining(event.eventTime)?.let { channel.trySend(it) }
      tracker = null
      parent?.requestDisallowInterceptTouchEvent(false)
      runCatching { onInteractionChange(mapOf("active" to false)) }
      return true
    }

    val upIndex = if (masked == MotionEvent.ACTION_UP || masked == MotionEvent.ACTION_POINTER_UP) event.actionIndex else -1
    val samples = ArrayList<PointerSample>(event.pointerCount)
    for (i in 0 until event.pointerCount) {
      val localX = (event.getX(i) - drawRect.left).coerceIn(0f, drawRect.width())
      val localY = (event.getY(i) - drawRect.top).coerceIn(0f, drawRect.height())
      samples.add(
        PointerSample(
          id = event.getPointerId(i).toLong(),
          x = localX,
          y = localY,
          pressed = i != upIndex,
          canceled = false,
        ),
      )
    }
    val packets = currentTracker.onPointerEvent(
      changes = samples,
      width = drawRect.width().roundToInt().coerceAtLeast(1),
      height = drawRect.height().roundToInt().coerceAtLeast(1),
      eventTimeMs = event.eventTime,
    )
    if (currentTracker.isDownFlushed) cancelHoldFlush()
    for (pkt in packets) channel.trySend(pkt)
    if (!currentTracker.hasActivePointers) {
      cancelHoldFlush()
      tracker = null
      parent?.requestDisallowInterceptTouchEvent(false)
      runCatching { onInteractionChange(mapOf("active" to false)) }
    }
    return true
  }

  private fun cancelHoldFlush() {
    holdFlushRunnable?.let { mainHandler.removeCallbacks(it) }
    holdFlushRunnable = null
  }

  private fun cancelActiveGesture() {
    cancelHoldFlush()
    val currentTracker = tracker ?: return
    tracker = null
    currentTracker.cancelRemaining(SystemClock.uptimeMillis())?.let { touchChannel?.trySend(it) }
    parent?.requestDisallowInterceptTouchEvent(false)
    if (isAttachedToWindow) runCatching { onInteractionChange(mapOf("active" to false)) }
  }

  private fun startTouchPipeline() {
    if (touchWorker?.isActive == true) return
    val ch = Channel<TouchEventPacket>(Channel.UNLIMITED)
    touchChannel = ch
    touchWorker = ensureScope().launch(Dispatchers.IO) {
      consumeTouchChannel(ch)
    }
  }

  private fun stopTouchPipeline() {
    touchChannel?.close()
    touchChannel = null
    touchWorker?.cancel()
    touchWorker = null
  }

  private suspend fun consumeTouchChannel(channel: Channel<TouchEventPacket>) {
    var pending: TouchEventPacket? = null
    var streaming = false
    var gestureActive = false
    var activeDisplayId: Int? = null
    var activeVersion = 0L
    var activeDownTime = 0L
    var lastInjectedUpTime = 0L
    var fallbackMoved = false
    val fallbackPoints = ArrayList<Pair<Float, Float>>(32)

    fun currentDisplayDims(displayId: Int): Pair<Int, Int>? {
      val display = boundDisplay?.takeIf { it.id == displayId } ?: PhoneControlDisplayRegistry.get(displayId) ?: return null
      val (w, h) = display.logicalSize()
      return if (w > 0 && h > 0) w to h else null
    }

    suspend fun inject(packet: TouchEventPacket, action: Int, eventTime: Long): Boolean {
      if (isShielded && action != MotionEvent.ACTION_CANCEL) return false
      val target = PhoneControlDisplayRegistry.getInputTarget() ?: return false
      val (dw, dh) = currentDisplayDims(packet.displayId) ?: return false
      val xs = FloatArray(packet.normXs.size) { scaleTouchToDisplay(packet.normXs[it], dw) }
      val ys = FloatArray(packet.normYs.size) { scaleTouchToDisplay(packet.normYs[it], dh) }
      return target.injectTouchEvent(packet.displayId, action, activeDownTime, eventTime, packet.pointerIds, xs, ys)
    }

    suspend fun sendCancel(cancelDisplayId: Int?) {
      val targetDisplay = cancelDisplayId ?: activeDisplayId ?: requestedDisplayId ?: return
      val target = PhoneControlDisplayRegistry.getInputTarget() ?: return
      val now = maxOf(SystemClock.uptimeMillis(), activeDownTime)
      target.injectTouchEvent(targetDisplay, MotionEvent.ACTION_CANCEL, activeDownTime, now, intArrayOf(0), floatArrayOf(0f), floatArrayOf(0f))
    }

    fun addFallbackPoint(packet: TouchEventPacket) {
      fallbackPoints += packet.normXs[0] to packet.normYs[0]
      fallbackMoved = fallbackMoved || packet.movedBeyondSlop
    }

    try {
      while (true) {
        var packet = pending ?: channel.receiveCatching().getOrNull() ?: break
        pending = null
        val action = packet.action and MotionEvent.ACTION_MASK
        // Coalesce back-to-back MOVE packets within the same gesture while preserving DOWN/UP/POINTER edges.
        if (action == MotionEvent.ACTION_MOVE) {
          while (true) {
            val next = channel.tryReceive().getOrNull() ?: break
            if (next.action != MotionEvent.ACTION_MOVE ||
              next.controlVersion != packet.controlVersion ||
              next.downTime != packet.downTime
            ) {
              pending = next
              break
            }
            packet = next
          }
        }
        // Always honor ACTION_CANCEL matching the active gesture even if controlVersion bumped.
        if (action == MotionEvent.ACTION_CANCEL) {
          if (gestureActive && packet.controlVersion == activeVersion) {
            if (streaming) {
              sendCancel(packet.displayId)
              lastInjectedUpTime = SystemClock.uptimeMillis()
            }
            gestureActive = false
            activeDisplayId = null
          }
          continue
        }
        if (packet.controlVersion != controlVersion.get() || isShielded) continue

        if (packet.isDeferredTap) {
          repeat(2) {
            val focusGain = lastHostFocusGainUptimeMs.get()
            val focusTarget = if (focusGain >= packet.downTime) {
              (focusGain + POST_FOCUS_GAIN_MARGIN_MS).coerceAtMost(packet.downTime + FOCUS_SETTLE_MAX_MS)
            } else 0L
            val gapTarget = if (lastInjectedUpTime > 0L) lastInjectedUpTime + MIN_INTER_GESTURE_GAP_MS else 0L
            val targetTime = maxOf(packet.downTime + FOCUS_SETTLE_MIN_MS, focusTarget, gapTarget)
            val wait = (targetTime - SystemClock.uptimeMillis()).coerceAtMost(FOCUS_SETTLE_MAX_MS)
            if (wait > 0L) delay(wait)
          }
          if (packet.controlVersion != controlVersion.get() || isShielded) continue
          activeVersion = packet.controlVersion
          activeDisplayId = packet.displayId
          activeDownTime = SystemClock.uptimeMillis()
          gestureActive = true
          if (inject(packet, MotionEvent.ACTION_DOWN, activeDownTime)) {
            delay(TAP_HOLD_MS)
            val upTime = maxOf(SystemClock.uptimeMillis(), activeDownTime + TAP_HOLD_MS)
            if (inject(packet, MotionEvent.ACTION_UP, upTime)) lastInjectedUpTime = upTime
          } else if (!isShielded) {
            val target = PhoneControlDisplayRegistry.getInputTarget()
            val dims = currentDisplayDims(packet.displayId)
            if (target != null && dims != null) {
              target.sendTap(
                packet.displayId,
                scaleTouchToDisplay(packet.normXs[0], dims.first).roundToInt(),
                scaleTouchToDisplay(packet.normYs[0], dims.second).roundToInt(),
              )
            }
          }
          gestureActive = false
          activeDisplayId = null
          continue
        }

        if (action != MotionEvent.ACTION_DOWN && (!gestureActive || activeVersion != packet.controlVersion)) continue
        when (action) {
          MotionEvent.ACTION_DOWN -> {
            activeVersion = packet.controlVersion
            activeDisplayId = packet.displayId
            activeDownTime = if (lastInjectedUpTime > 0L && packet.downTime <= lastInjectedUpTime) {
              maxOf(SystemClock.uptimeMillis(), lastInjectedUpTime)
            } else packet.downTime
            gestureActive = true
            streaming = inject(packet, packet.action, activeDownTime)
            fallbackPoints.clear()
            fallbackMoved = false
            if (!streaming) addFallbackPoint(packet)
          }
          MotionEvent.ACTION_UP -> {
            if (streaming) {
              var upTime = maxOf(packet.eventTime, activeDownTime)
              if (!packet.movedBeyondSlop) {
                upTime = maxOf(upTime, activeDownTime + MIN_TAP_DURATION_MS)
                val wait = (upTime - SystemClock.uptimeMillis()).coerceAtMost(MIN_TAP_DURATION_MS)
                if (wait > 0L) {
                  delay(wait)
                  upTime = maxOf(upTime, SystemClock.uptimeMillis())
                }
              }
              if (inject(packet, packet.action, upTime)) lastInjectedUpTime = upTime
            } else if (!isShielded) {
              addFallbackPoint(packet)
              val target = PhoneControlDisplayRegistry.getInputTarget()
              val dims = currentDisplayDims(packet.displayId)
              if (target != null && dims != null && fallbackPoints.isNotEmpty()) {
                if (fallbackMoved && fallbackPoints.size >= 2) {
                  val first = fallbackPoints.first()
                  val last = fallbackPoints.last()
                  val duration = (packet.eventTime - packet.downTime).coerceIn(80L, 600L).toInt()
                  target.sendSwipe(
                    packet.displayId,
                    scaleTouchToDisplay(first.first, dims.first).roundToInt(),
                    scaleTouchToDisplay(first.second, dims.second).roundToInt(),
                    scaleTouchToDisplay(last.first, dims.first).roundToInt(),
                    scaleTouchToDisplay(last.second, dims.second).roundToInt(),
                    duration,
                  )
                } else {
                  val first = fallbackPoints.first()
                  target.sendTap(
                    packet.displayId,
                    scaleTouchToDisplay(first.first, dims.first).roundToInt(),
                    scaleTouchToDisplay(first.second, dims.second).roundToInt(),
                  )
                }
              }
            }
            gestureActive = false
            activeDisplayId = null
          }
          else -> {
            if (streaming) inject(packet, packet.action, maxOf(packet.eventTime, activeDownTime))
            else if (action == MotionEvent.ACTION_MOVE) addFallbackPoint(packet)
          }
        }
      }
    } finally {
      if (gestureActive) {
        withContext(NonCancellable) { sendCancel(activeDisplayId) }
      }
    }
  }

  private class TouchEventPacket(
    val displayId: Int,
    val controlVersion: Long,
    val action: Int,
    val downTime: Long,
    val eventTime: Long,
    val pointerIds: IntArray,
    val normXs: FloatArray,
    val normYs: FloatArray,
    val movedBeyondSlop: Boolean = false,
    val isDeferredTap: Boolean = false,
  )

  private data class PointerSample(
    val id: Long,
    val x: Float,
    val y: Float,
    val pressed: Boolean,
    val canceled: Boolean = false,
  )

  private class ActiveSlot(val slot: Int, var normX: Float, var normY: Float)

  /** Focus-safe deferred-down + touch-slop deadzone multi-touch tracker for virtual screen input. */
  private class StreamTouchTracker(
    private val touchSlop: Float,
    private val controlVersion: Long,
    private val displayId: Int,
  ) {
    private val active = LinkedHashMap<Long, ActiveSlot>()
    private var downTime = 0L
    private var primaryId = 0L
    private var startX = 0f
    private var startY = 0f
    private var slopUnlocked = false
    private var downFlushed = false

    val hasActivePointers: Boolean get() = active.isNotEmpty()
    val isDownFlushed: Boolean get() = downFlushed

    private fun allocSlot(): Int? {
      val used = active.values.mapTo(HashSet()) { it.slot }
      return (0 until MAX_STREAM_POINTERS).firstOrNull { it !in used }
    }

    private fun snapshotArrays(): Triple<IntArray, FloatArray, FloatArray> {
      val ordered = active.values.sortedBy { it.slot }
      val n = ordered.size
      return Triple(
        IntArray(n) { ordered[it].slot },
        FloatArray(n) { ordered[it].normX },
        FloatArray(n) { ordered[it].normY },
      )
    }

    private fun indexOfSlot(slot: Int): Int =
      active.values.sortedBy { it.slot }.indexOfFirst { it.slot == slot }

    fun onDown(id: Long, x: Float, y: Float, width: Int, height: Int, downTimeMs: Long) {
      active.clear()
      downTime = downTimeMs
      primaryId = id
      startX = x
      startY = y
      slopUnlocked = false
      downFlushed = false
      active[id] = ActiveSlot(0, normalizeTouchCoord(x, width), normalizeTouchCoord(y, height))
    }

    fun flushPendingDown(flushTimeMs: Long): TouchEventPacket? {
      if (active.isEmpty() || downFlushed) return null
      downFlushed = true
      downTime = maxOf(downTime, flushTimeMs)
      val (ids, xs, ys) = snapshotArrays()
      return TouchEventPacket(displayId, controlVersion, MotionEvent.ACTION_DOWN, downTime, downTime, ids, xs, ys, slopUnlocked)
    }

    fun onPointerEvent(
      changes: List<PointerSample>,
      width: Int,
      height: Int,
      eventTimeMs: Long,
    ): List<TouchEventPacket> {
      if (active.isEmpty()) return emptyList()
      if (changes.any { it.canceled }) return listOfNotNull(cancelRemaining(eventTimeMs))
      val out = ArrayList<TouchEventPacket>(4)

      if (!slopUnlocked) {
        if (changes.any { it.pressed && it.id !in active }) {
          slopUnlocked = true
        } else {
          val primary = changes.firstOrNull { it.id == primaryId }
          if (primary != null && primary.pressed && hypot(primary.x - startX, primary.y - startY) > touchSlop) {
            slopUnlocked = true
          }
        }
      }

      if (!downFlushed && slopUnlocked) {
        downFlushed = true
        val (dIds, dXs, dYs) = snapshotArrays()
        out += TouchEventPacket(displayId, controlVersion, MotionEvent.ACTION_DOWN, downTime, downTime, dIds, dXs, dYs, movedBeyondSlop = true)
      }

      var anyPressedPositionChanged = false
      if (slopUnlocked) {
        for (c in changes) {
          val existing = active[c.id] ?: continue
          val nx = normalizeTouchCoord(c.x, width)
          val ny = normalizeTouchCoord(c.y, height)
          if (nx != existing.normX || ny != existing.normY) {
            existing.normX = nx
            existing.normY = ny
            if (c.pressed) anyPressedPositionChanged = true
          }
        }
      }

      var emittedPointerDown = false
      for (c in changes) {
        if (c.pressed && c.id !in active) {
          val slot = allocSlot() ?: continue
          active[c.id] = ActiveSlot(slot, normalizeTouchCoord(c.x, width), normalizeTouchCoord(c.y, height))
          val idx = indexOfSlot(slot)
          if (idx >= 0 && active.size > 1) {
            val (ids, xs, ys) = snapshotArrays()
            val act = MotionEvent.ACTION_POINTER_DOWN or (idx shl MotionEvent.ACTION_POINTER_INDEX_SHIFT)
            out += TouchEventPacket(displayId, controlVersion, act, downTime, maxOf(eventTimeMs, downTime), ids, xs, ys, slopUnlocked)
            emittedPointerDown = true
          }
        }
      }

      val presentPressedIds = changes.filter { it.pressed }.mapTo(HashSet()) { it.id }
      if (downFlushed && slopUnlocked && anyPressedPositionChanged && !emittedPointerDown &&
        presentPressedIds.isNotEmpty() && active.isNotEmpty()
      ) {
        val (ids, xs, ys) = snapshotArrays()
        out += TouchEventPacket(
          displayId, controlVersion, MotionEvent.ACTION_MOVE, downTime, maxOf(eventTimeMs, downTime), ids, xs, ys, movedBeyondSlop = true,
        )
      }

      val releasedIds = active.keys.filter { it !in presentPressedIds }
      for (rid in releasedIds) {
        val slotObj = active[rid] ?: continue
        if (active.size > 1) {
          val idx = indexOfSlot(slotObj.slot)
          val (ids, xs, ys) = snapshotArrays()
          active.remove(rid)
          if (idx >= 0 && downFlushed) {
            val act = MotionEvent.ACTION_POINTER_UP or (idx shl MotionEvent.ACTION_POINTER_INDEX_SHIFT)
            out += TouchEventPacket(displayId, controlVersion, act, downTime, maxOf(eventTimeMs, downTime), ids, xs, ys, slopUnlocked)
          }
        } else {
          val (ids, xs, ys) = snapshotArrays()
          active.remove(rid)
          out += if (!downFlushed) {
            TouchEventPacket(
              displayId, controlVersion, MotionEvent.ACTION_UP, downTime, maxOf(eventTimeMs, downTime),
              ids, xs, ys, movedBeyondSlop = false, isDeferredTap = true,
            )
          } else {
            TouchEventPacket(
              displayId, controlVersion, MotionEvent.ACTION_UP, downTime, maxOf(eventTimeMs, downTime),
              ids, xs, ys, movedBeyondSlop = slopUnlocked,
            )
          }
        }
      }
      return out
    }

    fun cancelRemaining(cancelTimeMs: Long): TouchEventPacket? {
      if (active.isEmpty()) return null
      val shouldSendCancel = downFlushed
      val (ids, xs, ys) = snapshotArrays()
      active.clear()
      downFlushed = false
      if (!shouldSendCancel) return null
      return TouchEventPacket(
        displayId, controlVersion, MotionEvent.ACTION_CANCEL, downTime, maxOf(cancelTimeMs, downTime), ids, xs, ys, slopUnlocked,
      )
    }
  }

  companion object {
    private const val MAX_STREAM_POINTERS = 5
    private const val HOLD_FLUSH_MS = 95L
    private const val FOCUS_SETTLE_MIN_MS = 65L
    private const val FOCUS_SETTLE_MAX_MS = 110L
    private const val POST_FOCUS_GAIN_MARGIN_MS = 25L
    private const val TAP_HOLD_MS = 45L
    private const val MIN_INTER_GESTURE_GAP_MS = 42L
    private const val MIN_TAP_DURATION_MS = 45L

    private fun normalizeTouchCoord(pos: Float, size: Int): Float =
      if (size <= 1) 0f else (pos / size.toFloat()).coerceIn(0f, 1f)

    private fun scaleTouchToDisplay(norm: Float, displaySize: Int): Float =
      if (displaySize <= 1) 0f else (norm.coerceIn(0f, 1f) * (displaySize - 1).toFloat())
  }
}
