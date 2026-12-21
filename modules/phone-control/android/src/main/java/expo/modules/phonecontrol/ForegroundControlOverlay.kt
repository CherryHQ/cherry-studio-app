package expo.modules.phonecontrol

import android.animation.ValueAnimator
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Region
import android.graphics.SweepGradient
import android.os.Build
import android.os.SystemClock
import android.view.Choreographer
import android.view.Gravity
import android.view.MotionEvent
import android.view.RoundedCorner
import android.view.View
import android.view.WindowManager
import android.view.WindowManager.LayoutParams
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume
import kotlin.math.roundToInt

/** One main-display run. A paused or interrupted run never reuses this touch window. */
internal class ForegroundControlOverlay(
  service: PhoneControlAccessibilityService,
  private val onTakeover: () -> Unit,
) : View(service) {
  private val manager = service.getSystemService(WindowManager::class.java)
  private val layout = windowParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
  private val legacyPanels = mutableListOf<View>()
  private val dp = resources.displayMetrics.density
  private val frame = RectF()
  private val rimTransform = Matrix()
  private var radius = 24f * dp
  private val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val pointer = Path().apply {
    moveTo(0f, 0f)
    lineTo(3.6f, 20.4f)
    lineTo(8.3f, 15.2f)
    lineTo(12.7f, 23f)
    lineTo(16.6f, 20.8f)
    lineTo(12.1f, 13.2f)
    lineTo(19.4f, 12f)
    close()
  }
  private val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeJoin = Paint.Join.ROUND }
  private var fromX = 0f
  private var fromY = 0f
  private var xTarget = 0f
  private var yTarget = 0f
  private var movingSince = 0L
  private var moveDuration = 0L
  private var dragging = false
  private var pressedAt = -1L
  private var closed = false
  private var concealed = false

  private fun windowParams(w: Int, h: Int) = LayoutParams(
    w, h, LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
    LayoutParams.FLAG_NOT_FOCUSABLE or LayoutParams.FLAG_NOT_TOUCH_MODAL or
      LayoutParams.FLAG_LAYOUT_IN_SCREEN or LayoutParams.FLAG_HARDWARE_ACCELERATED,
    PixelFormat.TRANSLUCENT,
  ).apply {
    title = "Cherry Phone Control"
    gravity = Gravity.TOP or Gravity.LEFT
    if (Build.VERSION.SDK_INT >= 30) {
      fitInsetsTypes = 0
      layoutInDisplayCutoutMode = LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
    }
  }

  fun show() {
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    manager.addView(this, layout)
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (!closed && event.actionMasked == MotionEvent.ACTION_DOWN) {
      PhoneControlAccessibilityService.lastCherryOverlayTouchAt = event.eventTime
      onTakeover()
    }
    return true
  }

  fun close(completed: Boolean = false) {
    if (closed) return
    closed = true
    removePanels()
    fun remove() { runCatching { manager.removeView(this) } }
    if (completed && isAttachedToWindow && !concealed && ValueAnimator.areAnimatorsEnabled()) {
      layout.flags = layout.flags or LayoutParams.FLAG_NOT_TOUCHABLE
      if (runCatching { manager.updateViewLayout(this, layout) }.isSuccess) {
        animate().alpha(0f).setDuration(140L).withEndAction { remove() }.start()
        return
      }
    }
    remove()
  }

  // Clear only the drawing for full-display captures. The window must still consume real touches.
  fun conceal(value: Boolean) {
    concealed = value
    invalidate()
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    frame.set(1.5f * dp, 1.5f * dp, w - 1.5f * dp, h - 1.5f * dp)
    if (Build.VERSION.SDK_INT >= 31) {
      radius = rootWindowInsets?.getRoundedCorner(RoundedCorner.POSITION_TOP_LEFT)?.radius?.toFloat() ?: 16f * dp
    }
    rim.shader = SweepGradient(w / 2f, h / 2f, intArrayOf(
      0xff42c99e.toInt(), 0xff82dfea.toInt(), 0xff8495ef.toInt(),
      0xffd0bdff.toInt(), 0xff42c99e.toInt(),
    ), null)
    xTarget = w * 0.78f
    yTarget = h * 0.16f
    moveDuration = 0L
    pressedAt = -1L
  }

  // The action owns the approach and drag. Keep the pointer parked during model work.
  // Reduced motion snaps to the target, with no ambient rotation, ripple or artificial wait.
  suspend fun approach(x: Float, y: Float) {
    val duration = if (ValueAnimator.areAnimatorsEnabled() && (x != xTarget || y != yTarget)) 120L else 0L
    pressedAt = -1L
    move(x, y, duration, false)
    if (duration > 0) delay(duration)
  }

  fun press(x: Float, y: Float, duration: Long = 0L) {
    pressedAt = SystemClock.uptimeMillis()
    move(x, y, if (ValueAnimator.areAnimatorsEnabled()) duration else 0L, true)
  }

  private fun move(x: Float, y: Float, duration: Long, drag: Boolean) {
    fromX = xTarget
    fromY = yTarget
    xTarget = x
    yTarget = y
    movingSince = SystemClock.uptimeMillis()
    moveDuration = duration
    dragging = drag
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    if (concealed) return
    val now = SystemClock.uptimeMillis()
    val motion = ValueAnimator.areAnimatorsEnabled()
    canvas.drawColor(0x100c1020)
    rimTransform.setRotate(if (motion) now % 8000L * 0.045f else 0f, width / 2f, height / 2f)
    rim.shader?.setLocalMatrix(rimTransform)
    for (layer in 3 downTo 0) {
      rim.strokeWidth = (2f + layer * 6f) * dp
      rim.alpha = if (layer == 0) 226 else 32 / layer
      canvas.drawRoundRect(frame, radius, radius, rim)
    }
    val t = if (moveDuration > 0 && motion) ((now - movingSince).toFloat() / moveDuration).coerceIn(0f, 1f) else 1f
    val fraction = if (dragging) t else 1f - (1f - t) * (1f - t)
    val x = fromX + (xTarget - fromX) * fraction
    val y = fromY + (yTarget - fromY) * fraction
    val ripple = if (motion && pressedAt >= 0) (now - pressedAt) / 300f else 1f
    canvas.save()
    canvas.translate(x, y)
    canvas.scale(dp, dp)
    if (ripple < 1f) {
      ink.style = Paint.Style.STROKE
      ink.strokeWidth = 2f
      ink.color = 0xff38c79e.toInt()
      ink.alpha = (200 * (1f - ripple)).roundToInt()
      canvas.drawCircle(0f, 0f, 5f + 19f * ripple, ink)
    }
    // Mirror around the hot spot near a screen edge so the tip stays on the exact target.
    canvas.scale(if (x > width - 24 * dp) -1f else 1f, if (y > height - 28 * dp) -1f else 1f)
    ink.style = Paint.Style.FILL_AND_STROKE
    ink.strokeWidth = 3.4f
    ink.color = Color.WHITE
    ink.setShadowLayer(3f, 0f, 1.2f, 0x66000000)
    canvas.drawPath(pointer, ink)
    ink.clearShadowLayer()
    ink.strokeWidth = 0.5f
    ink.color = 0xff17191f.toInt()
    canvas.drawPath(pointer, ink)
    canvas.restore()
    if (motion && !closed) {
      if (t < 1f || ripple < 1f) postInvalidateOnAnimation() else postInvalidateDelayed(50L)
    }
  }

  // Android routes dispatchGesture like a finger. Only its initial DOWN needs a hole.
  // All the other pixels continue to intercept touches, including during a long swipe.
  suspend fun dispatchAt(x: Float, y: Float, dispatch: suspend () -> Boolean): Boolean {
    if (closed || !isAttachedToWindow) return false
    val px = x.roundToInt()
    val py = y.roundToInt()
    val hole = Rect(px - 1, py - 1, px + 2, py + 2)
    if (!hole.intersect(0, 0, width, height)) return false
    val startWidth = width
    val startHeight = height
    try {
      if (Build.VERSION.SDK_INT >= 33) {
        val surface = rootSurfaceControl ?: return false
        val shield = Region(0, 0, width, height)
        shield.op(hole, Region.Op.DIFFERENCE)
        surface.setTouchableRegion(shield)
      } else {
        coverAround(hole)
        // The panels must receive input before we release the full-screen window.
        if (!awaitOverlayFrames() || closed || legacyPanels.any { !it.isShown }) return false
        layout.flags = layout.flags or LayoutParams.FLAG_NOT_TOUCHABLE
        manager.updateViewLayout(this, layout)
      }
      return awaitOverlayFrames() && !closed && isAttachedToWindow &&
        width == startWidth && height == startHeight && dispatch()
    } finally {
      if (!closed) {
        runCatching {
          if (Build.VERSION.SDK_INT >= 33) {
            rootSurfaceControl?.setTouchableRegion(null)
          } else {
            layout.flags = layout.flags and LayoutParams.FLAG_NOT_TOUCHABLE.inv()
            manager.updateViewLayout(this, layout)
            // Keep the panels in place until the full window receives touches again.
            if (!withContext(NonCancellable) { awaitOverlayFrames() } && !closed) onTakeover()
            removePanels()
          }
        }.onFailure { onTakeover() }
      }
    }
  }

  // Android 11–12 have no public setTouchableRegion. Cover the same region with four
  // transparent rectangles before releasing the drawing window for the gesture.
  private fun coverAround(hole: Rect) {
    fun cover(left: Int, top: Int, right: Int, bottom: Int) {
      if (right <= left || bottom <= top) return
      val panel = View(context).apply {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        setOnTouchListener { _, event -> this@ForegroundControlOverlay.onTouchEvent(event) }
      }
      manager.addView(panel, windowParams(right - left, bottom - top).apply {
        x = left
        y = top
      })
      legacyPanels.add(panel)
    }
    cover(0, 0, width, hole.top)
    cover(0, hole.bottom, width, height)
    cover(0, hole.top, hole.left, hole.bottom)
    cover(hole.right, hole.top, width, hole.bottom)
  }

  private fun removePanels() {
    legacyPanels.forEach { runCatching { manager.removeView(it) } }
    legacyPanels.clear()
  }
}

// Choreographer can stop delivering frames when the phone locks mid-gesture.
internal suspend fun awaitOverlayFrames(concealedView: View? = null): Boolean =
  withTimeoutOrNull(300L) {
    if (Build.VERSION.SDK_INT >= 29 && concealedView?.isHardwareAccelerated == true) {
      suspendCancellableCoroutine<Unit> { cont ->
        concealedView.viewTreeObserver.registerFrameCommitCallback { if (cont.isActive) cont.resume(Unit) }
        concealedView.invalidate()
      }
    }
    repeat(2) {
      suspendCancellableCoroutine<Unit> { cont ->
        Choreographer.getInstance().postFrameCallback { if (cont.isActive) cont.resume(Unit) }
      }
    }
    true
  } ?: false
