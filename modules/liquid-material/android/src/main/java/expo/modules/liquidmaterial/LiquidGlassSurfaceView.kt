package expo.modules.liquidmaterial

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.os.Build
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewOutlineProvider
import android.view.ViewTreeObserver
import android.view.animation.DecelerateInterpolator
import androidx.annotation.RequiresApi
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs
import kotlin.math.ceil

/**
 * Reusable Android GPU Liquid Glass surface container for floating pills, buttons, docks,
 * composers, dialogs, and popovers.
 *
 * Samples the shared [LiquidBackdropHostView] hardware [RenderNode] using screen coordinates
 * (supporting both sibling scopes and separate Modal / OverKeyboardView windows), consistently
 * downsamples blurred surfaces to `0.5x` to protect GPU fill bandwidth, caches directly on a
 * single [RenderNode] keyed by `(backdropGeneration, dx, dy)` with motion/scroll resampling
 * throttling and debounced settle refresh (avoiding double-FBO compositing layers on HWUI), and
 * provides optional non-consuming interactive highlight/refraction response when pressed.
 */
class LiquidGlassSurfaceView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext), LiquidBackdropConsumer {
  companion object {
    private const val DOWNSAMPLED_SCALE = 0.5f
    private const val MIN_DOWNSAMPLE_BLUR_DP = 4f
    private const val MIN_DOWNSAMPLE_DIM_DP = 24f
    private const val RESAMPLE_THROTTLE_MS = 48L
    private const val SETTLE_REFRESH_DELAY_MS = 64L
    private const val PRESS_IN_DURATION_MS = 110L
    private const val PRESS_OUT_DURATION_MS = 220L
  }

  private val density = resources.displayMetrics.density
  private var registeredId: String? = null
  private var hostRef: LiquidBackdropHostView? = null

  private val glassNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) RenderNode("LiquidGlassSurface") else null
  private var lastDrawMode = 0
  private var lastRecordTimeMs = 0L
  private var settlePending = false
  private val settleRefreshRunnable = Runnable {
    settlePending = false
    if (isAttachedToWindow && effectEnabled) {
      invalidateSampleCache()
      invalidate()
    }
  }

  private var glassShader: RuntimeShader? = null
  private var cachedBlurVibrancyEffect: RenderEffect? = null
  private var blurDirty = true
  private var effectsDirty = true

  private var lastRecordedGen = -1L
  private var isWaitingForBackdrop = false
  private var lastDx = Float.NaN
  private var lastDy = Float.NaN
  private var lastObservedDx = Float.NaN
  private var lastObservedDy = Float.NaN
  private var lastW = -1
  private var lastH = -1
  private var lastScale = 1f
  private var preDrawObserverAttached = false

  private var pressIntensity = 0f
  private var touchLightX = 0f
  private var touchLightY = 0f
  private var pressAnimator: ValueAnimator? = null
  private val pressInterpolator = DecelerateInterpolator(1.6f)

  private val myLoc = IntArray(2)
  private val hostLoc = IntArray(2)
  private val relOffset = FloatArray(2)
  private val hostAncestorsScratch = ArrayList<View>(16)
  private val visibleRect = Rect()
  private val tintPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
  }

  private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
    if (!effectEnabled || !isAttachedToWindow || !isShown || width <= 0 || height <= 0) {
      return@OnPreDrawListener true
    }
    val host = hostRef ?: return@OnPreDrawListener true
    if (
      !host.hostEnabled ||
      host.isRecordingBackdrop ||
      Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
      host.contentNode?.hasDisplayList() != true ||
      !host.isActuallyVisibleOnScreen()
    ) {
      return@OnPreDrawListener true
    }
    if (lastDx.isNaN() || lastDy.isNaN()) {
      return@OnPreDrawListener true
    }
    if (!LiquidBackdropRegistry.hasVisibleAlpha(this)) {
      return@OnPreDrawListener true
    }
    if (!getGlobalVisibleRect(visibleRect) || visibleRect.isEmpty) {
      return@OnPreDrawListener true
    }

    LiquidBackdropRegistry.computeRelativeOffset(
      this,
      host,
      relOffset,
      myLoc,
      hostLoc,
      hostAncestorsScratch,
    )
    val dx = relOffset[0]
    val dy = relOffset[1]
    val movedFromRecorded = abs(dx - lastDx) > 0.5f || abs(dy - lastDy) > 0.5f
    if (!movedFromRecorded) {
      lastObservedDx = dx
      lastObservedDy = dy
      return@OnPreDrawListener true
    }
    val movedSinceObserved =
      lastObservedDx.isNaN() ||
        lastObservedDy.isNaN() ||
        abs(dx - lastObservedDx) > 0.5f ||
        abs(dy - lastObservedDy) > 0.5f
    if (!movedSinceObserved) {
      return@OnPreDrawListener true
    }
    lastObservedDx = dx
    lastObservedDy = dy

    val now = SystemClock.uptimeMillis()
    if (now - lastRecordTimeMs >= RESAMPLE_THROTTLE_MS) {
      cancelSettleRefresh()
      invalidate()
    } else {
      scheduleSettleRefresh()
    }
    true
  }

  var backdropId: String? = null
    set(value) {
      if (field == value) return
      registeredId?.let { LiquidBackdropRegistry.unregisterConsumer(it, this) }
      registeredId = null
      hostRef = null
      invalidateSampleCache()
      field = value
      if (isAttachedToWindow && !value.isNullOrEmpty()) {
        registeredId = value
        LiquidBackdropRegistry.registerConsumer(value, this)
      }
      updatePreDrawObserver()
      invalidate()
    }

  var cornerRadiusDp: Float = 20f
    set(value) {
      val clamped = value.coerceAtLeast(0f)
      if (field == clamped) return
      field = clamped
      effectsDirty = true
      invalidateOutline()
      invalidate()
    }

  var blurRadiusDp: Float = 12f
    set(value) {
      val clamped = value.coerceIn(0f, 48f)
      if (field == clamped) return
      field = clamped
      blurDirty = true
      effectsDirty = true
      invalidateSampleCache()
      invalidate()
    }

  var refractionStrength: Float = 0.35f
    set(value) {
      val clamped = value.coerceIn(0f, 1f)
      if (field == clamped) return
      field = clamped
      effectsDirty = true
      invalidate()
    }

  var tintColor: Int = Color.TRANSPARENT
    set(value) {
      if (field == value) return
      field = value
      effectsDirty = true
      invalidate()
    }

  var tintOpacity: Float = 0.24f
    set(value) {
      val clamped = value.coerceIn(0f, 0.9f)
      if (field == clamped) return
      field = clamped
      effectsDirty = true
      invalidate()
    }

  var specularColor: Int = Color.WHITE
    set(value) {
      if (field == value) return
      field = value
      effectsDirty = true
      invalidate()
    }

  var specularOpacity: Float = 0.36f
    set(value) {
      val clamped = value.coerceIn(0f, 1f)
      if (field == clamped) return
      field = clamped
      effectsDirty = true
      invalidate()
    }

  var isDark: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      blurDirty = true
      effectsDirty = true
      invalidate()
    }

  var materialVariant: String = "frosted"
    set(value) {
      val normalized = when (value) {
        "clear", "tinted" -> value
        else -> "frosted"
      }
      if (field == normalized) return
      field = normalized
      blurDirty = true
      effectsDirty = true
      invalidate()
    }

  var interactive: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      if (!value) {
        cancelPressAnimation()
        if (pressIntensity != 0f || touchLightX != 0f || touchLightY != 0f) {
          pressIntensity = 0f
          touchLightX = 0f
          touchLightY = 0f
          effectsDirty = true
          invalidate()
        }
      }
    }

  var effectEnabled: Boolean = true
    set(value) {
      if (field == value) return
      field = value
      if (!value) {
        cancelSettleRefresh()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          glassNode?.discardDisplayList()
        }
        lastDrawMode = 0
      }
      updatePreDrawObserver()
      invalidateSampleCache()
      invalidate()
    }

  init {
    setWillNotDraw(false)
    clipToOutline = true
    outlineProvider = object : ViewOutlineProvider() {
      override fun getOutline(view: View, outline: Outline) {
        val radiusPx = (cornerRadiusDp * density).coerceAtMost(minOf(view.width, view.height) * 0.5f)
        outline.setRoundRect(0, 0, view.width, view.height, radiusPx)
      }
    }
  }

  private fun invalidateSampleCache() {
    lastRecordedGen = -1L
    isWaitingForBackdrop = false
    lastObservedDx = Float.NaN
    lastObservedDy = Float.NaN
  }

  private fun updatePreDrawObserver() {
    val shouldObserve =
      isAttachedToWindow &&
        effectEnabled &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        hostRef != null

    if (shouldObserve && !preDrawObserverAttached) {
      val vto = viewTreeObserver
      if (vto.isAlive) {
        vto.addOnPreDrawListener(preDrawListener)
        preDrawObserverAttached = true
      }
    } else if (!shouldObserve && preDrawObserverAttached) {
      detachPreDrawObserver()
    }
  }

  private fun detachPreDrawObserver() {
    if (!preDrawObserverAttached) return
    val vto = viewTreeObserver
    if (vto.isAlive) {
      vto.removeOnPreDrawListener(preDrawListener)
    }
    preDrawObserverAttached = false
  }

  private fun scheduleSettleRefresh() {
    removeCallbacks(settleRefreshRunnable)
    settlePending = true
    postDelayed(settleRefreshRunnable, SETTLE_REFRESH_DELAY_MS)
  }

  private fun cancelSettleRefresh() {
    if (settlePending) {
      removeCallbacks(settleRefreshRunnable)
      settlePending = false
    }
  }

  private fun computeSampleScale(w: Int, h: Int): Float {
    return if (
      blurRadiusDp >= MIN_DOWNSAMPLE_BLUR_DP &&
      minOf(w, h) >= MIN_DOWNSAMPLE_DIM_DP * density
    ) {
      DOWNSAMPLED_SCALE
    } else {
      1f
    }
  }

  private fun cancelPressAnimation() {
    pressAnimator?.cancel()
    pressAnimator = null
  }

  private fun animatePressTo(target: Float, durationMs: Long) {
    if (pressIntensity == target && pressAnimator == null) return
    pressAnimator?.cancel()
    val start = pressIntensity
    val animator = ValueAnimator.ofFloat(start, target).apply {
      duration = durationMs
      interpolator = pressInterpolator
      addUpdateListener { anim ->
        if (!isAttachedToWindow) {
          anim.cancel()
          return@addUpdateListener
        }
        pressIntensity = anim.animatedValue as Float
        effectsDirty = true
        invalidate()
      }
    }
    pressAnimator = animator
    animator.start()
  }

  private fun updateTouchLight(ev: MotionEvent) {
    val w = width.toFloat().coerceAtLeast(1f)
    val h = height.toFloat().coerceAtLeast(1f)
    val nx = ((ev.x / w) * 2f - 1f).coerceIn(-1f, 1f)
    val ny = ((ev.y / h) * 2f - 1f).coerceIn(-1f, 1f)
    if (nx != touchLightX || ny != touchLightY) {
      touchLightX = nx
      touchLightY = ny
      effectsDirty = true
    }
  }

  override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
    super.onWindowFocusChanged(hasWindowFocus)
    if (!hasWindowFocus && (pressIntensity != 0f || pressAnimator != null)) {
      cancelPressAnimation()
      pressIntensity = 0f
      effectsDirty = true
      invalidate()
    }
  }

  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    val canRespond =
      interactive &&
        effectEnabled &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        LiquidMaterialShaders.isAgslSupported
    val handled = super.dispatchTouchEvent(ev)
    if (canRespond) {
      when (ev.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          // Only latch pressed highlight when this subtree actually consumes the gesture stream;
          // otherwise Android will never deliver ACTION_UP/ACTION_CANCEL and pressIntensity sticks.
          if (handled) {
            updateTouchLight(ev)
            animatePressTo(1f, PRESS_IN_DURATION_MS)
          }
        }
        MotionEvent.ACTION_MOVE -> {
          if (pressIntensity > 0.01f || pressAnimator != null) {
            updateTouchLight(ev)
            invalidate()
          }
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          animatePressTo(0f, PRESS_OUT_DURATION_MS)
        }
      }
    }
    return handled
  }

  override val consumerView: View
    get() = this

  override val currentBackdropHost: LiquidBackdropHostView?
    get() = hostRef

  override fun isConsumerVisibleOnScreen(): Boolean {
    if (!effectEnabled || !isAttachedToWindow || !isShown || width <= 0 || height <= 0) return false
    // Only a surface that actually requested its first frame can bypass alpha culling.
    if (!isWaitingForBackdrop && !LiquidBackdropRegistry.hasVisibleAlpha(this)) return false
    return getGlobalVisibleRect(visibleRect) && !visibleRect.isEmpty
  }

  override fun getConsumerSampleBoundsInWindow(out: Rect): Boolean {
    if (!effectEnabled || !isAttachedToWindow || !isShown || width <= 0 || height <= 0) return false
    if (!isWaitingForBackdrop && !LiquidBackdropRegistry.hasVisibleAlpha(this)) return false
    if (!getGlobalVisibleRect(out) || out.isEmpty) return false
    getLocationOnScreen(myLoc)
    out.set(myLoc[0], myLoc[1], myLoc[0] + width, myLoc[1] + height)
    val margin = ceil(blurRadiusDp * density).toInt().coerceIn(4, 48)
    out.inset(-margin, -margin)
    return true
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    val id = backdropId
    if (!id.isNullOrEmpty()) {
      registeredId = id
      LiquidBackdropRegistry.registerConsumer(id, this)
    }
    updatePreDrawObserver()
  }

  override fun onDetachedFromWindow() {
    cancelPressAnimation()
    cancelSettleRefresh()
    detachPreDrawObserver()
    registeredId?.let { LiquidBackdropRegistry.unregisterConsumer(it, this) }
    registeredId = null
    hostRef = null
    invalidateSampleCache()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      glassNode?.discardDisplayList()
    }
    lastDrawMode = 0
    super.onDetachedFromWindow()
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    effectsDirty = true
    invalidateSampleCache()
    invalidateOutline()
  }

  override fun onBackdropHostChanged(host: LiquidBackdropHostView?) {
    hostRef = host
    updatePreDrawObserver()
    invalidateSampleCache()
    invalidate()
  }

  override fun onBackdropContentDirty() {
    if (isConsumerVisibleOnScreen()) {
      if (
        isWaitingForBackdrop &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        hostRef?.contentNode?.hasDisplayList() == true
      ) {
        isWaitingForBackdrop = false
      }
      invalidate()
    }
  }

  override fun dispatchDraw(canvas: Canvas) {
    drawGlassBackdrop(canvas)
    super.dispatchDraw(canvas)
  }

  private fun drawGlassBackdrop(canvas: Canvas) {
    // Visibility gates updates, not the contents of a display list being recorded.
    // An ancestor's opacity can change without another dispatchDraw on this view.
    if (!effectEnabled || width <= 0 || height <= 0) return

    val host = hostRef ?: return
    if (!host.hostEnabled || host.isRecordingBackdrop) return
    if (LiquidBackdropRegistry.isAncestorOf(host, this)) {
      hostRef = null
      updatePreDrawObserver()
      invalidateSampleCache()
      return
    }
    val sourceNode = host.contentNode ?: return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !canvas.isHardwareAccelerated) return
    if (!sourceNode.hasDisplayList()) {
      // A separate menu window can draw before its host has seen a laid-out consumer.
      if (!isWaitingForBackdrop) {
        isWaitingForBackdrop = true
        host.postInvalidateOnAnimation()
      }
      return
    }
    isWaitingForBackdrop = false

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && LiquidMaterialShaders.isAgslSupported) {
      if (drawAgslGlass(canvas, host, sourceNode)) {
        return
      }
    }
    drawApi31Glass(canvas, host, sourceNode)
  }

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  private fun drawAgslGlass(
    canvas: Canvas,
    host: LiquidBackdropHostView,
    sourceNode: RenderNode,
  ): Boolean {
    val node = glassNode ?: return false
    if (lastDrawMode != 1) {
      effectsDirty = true
      blurDirty = true
      invalidateSampleCache()
      lastDrawMode = 1
    }
    if (glassShader == null) glassShader = LiquidMaterialShaders.createGlassSurfaceShader()
    val shader = glassShader ?: return false

    val w = width
    val h = height
    val sampleScale = computeSampleScale(w, h)
    val blurPx = (blurRadiusDp * density).coerceAtLeast(1f)
    val scaledBlurPx = (blurPx * sampleScale).coerceAtLeast(1f)
    val radiusPx = (cornerRadiusDp * density).coerceAtMost(minOf(w, h) * 0.5f)
    val minDim = minOf(w, h).toFloat()
    val refrBand = when (materialVariant) {
      "clear" -> (minDim * 0.42f).coerceIn(6f * density, 22f * density)
      else -> (minDim * 0.32f).coerceIn(5f * density, 18f * density)
    }
    val margin = maxOf(ceil(blurPx).toInt(), ceil(refrBand * 0.6f).toInt()).coerceIn(4, 48)
    val sw = ceil(w * sampleScale).toInt().coerceAtLeast(1)
    val sh = ceil(h * sampleScale).toInt().coerceAtLeast(1)
    val sMargin = ceil(margin * sampleScale).toInt().coerceAtLeast(2)

    val effectsWereDirty = effectsDirty || blurDirty || sampleScale != lastScale
    if (effectsWereDirty) {
      val opaqueTint = LiquidMaterialShaders.opaqueColorInt(tintColor)
      val opaqueSpec = LiquidMaterialShaders.opaqueColorInt(specularColor)
      val effectiveTintOpacity = if (Color.alpha(tintColor) == 0) 0f else tintOpacity
      val refrHeight = (minDim * 0.28f).coerceIn(4f * density, 16f * density)
      val refrAmount = -(refractionStrength * 10f * density)
      val frostWeight = when (materialVariant) {
        "clear" -> 0.12f
        "tinted" -> 0.72f
        else -> 0.88f
      }
      val bevelStrength = when (materialVariant) {
        "clear" -> 1.15f
        "tinted" -> 0.9f
        else -> 0.95f
      }

      shader.setFloatUniform("size", w * sampleScale, h * sampleScale)
      shader.setFloatUniform("offset", sMargin.toFloat(), sMargin.toFloat())
      shader.setFloatUniform("cornerRadius", radiusPx * sampleScale)
      shader.setFloatUniform("refractionHeight", refrHeight * sampleScale)
      shader.setFloatUniform("refractionBand", refrBand * sampleScale)
      shader.setFloatUniform("refractionAmount", refrAmount * sampleScale)
      shader.setFloatUniform(
        "dispersion",
        if (materialVariant == "clear") refractionStrength * 0.22f else 0f,
      )
      shader.setFloatUniform("frostWeight", frostWeight)
      shader.setFloatUniform("bevelStrength", bevelStrength)
      shader.setFloatUniform("pressIntensity", pressIntensity)
      shader.setFloatUniform("lightOffset", touchLightX, touchLightY)
      shader.setColorUniform("tintColor", opaqueTint)
      shader.setFloatUniform("tintAlpha", effectiveTintOpacity)
      shader.setColorUniform("specularColor", opaqueSpec)
      shader.setFloatUniform("specularAlpha", specularOpacity)

      if (blurDirty || sampleScale != lastScale || cachedBlurVibrancyEffect == null) {
        val blurEffect = RenderEffect.createBlurEffect(scaledBlurPx, scaledBlurPx, Shader.TileMode.CLAMP)
        val saturation = when (materialVariant) {
          "clear" -> if (isDark) 1.16f else 1.22f
          else -> if (isDark) 1.12f else 1.18f
        }
        cachedBlurVibrancyEffect = LiquidMaterialShaders.createVibrancyEffect(saturation, blurEffect)
        blurDirty = false
      }
      val vibrancy = cachedBlurVibrancyEffect!!
      val glassEffect = RenderEffect.createRuntimeShaderEffect(shader, "content")
      node.setRenderEffect(RenderEffect.createChainEffect(glassEffect, vibrancy))
      effectsDirty = false
    }

    LiquidBackdropRegistry.computeRelativeOffset(
      this,
      host,
      relOffset,
      myLoc,
      hostLoc,
      hostAncestorsScratch,
    )
    val dx = relOffset[0]
    val dy = relOffset[1]
    val gen = host.backdropGeneration

    val hardRecordNeeded =
      effectsWereDirty ||
        lastDx.isNaN() ||
        lastDy.isNaN() ||
        w != lastW ||
        h != lastH ||
        sampleScale != lastScale ||
        !node.hasDisplayList()
    val softRecordNeeded =
      gen != lastRecordedGen ||
        abs(dx - lastDx) > 0.5f ||
        abs(dy - lastDy) > 0.5f
    val now = SystemClock.uptimeMillis()
    val shouldRecord =
      hardRecordNeeded || (softRecordNeeded && now - lastRecordTimeMs >= RESAMPLE_THROTTLE_MS)

    if (shouldRecord) {
      cancelSettleRefresh()
      node.setPosition(-sMargin, -sMargin, sw + sMargin, sh + sMargin)
      val rec = node.beginRecording(sw + sMargin * 2, sh + sMargin * 2)
      try {
        rec.scale(sampleScale, sampleScale)
        val unscaledMargin = sMargin / sampleScale
        rec.translate(unscaledMargin - dx, unscaledMargin - dy)
        // Clip tightly to the pill's expanded blur region so Skia skips off-pill draw ops.
        rec.clipRect(dx - unscaledMargin, dy - unscaledMargin, dx + (sw / sampleScale) + unscaledMargin, dy + (sh / sampleScale) + unscaledMargin)
        rec.drawRenderNode(sourceNode)
      } finally {
        node.endRecording()
      }
      lastRecordedGen = gen
      lastDx = dx
      lastDy = dy
      lastObservedDx = dx
      lastObservedDy = dy
      lastW = w
      lastH = h
      lastScale = sampleScale
      lastRecordTimeMs = now
    } else if (softRecordNeeded) {
      scheduleSettleRefresh()
    }

    val save = canvas.save()
    if (sampleScale != 1f) {
      canvas.scale(1f / sampleScale, 1f / sampleScale)
    }
    canvas.drawRenderNode(node)
    canvas.restoreToCount(save)
    return true
  }

  @RequiresApi(Build.VERSION_CODES.S)
  private fun drawApi31Glass(
    canvas: Canvas,
    host: LiquidBackdropHostView,
    sourceNode: RenderNode,
  ) {
    val node = glassNode ?: return
    if (lastDrawMode != 2) {
      effectsDirty = true
      blurDirty = true
      invalidateSampleCache()
      lastDrawMode = 2
    }
    val w = width
    val h = height
    val sampleScale = computeSampleScale(w, h)
    val blurPx = (blurRadiusDp * density).coerceAtLeast(1f)
    val scaledBlurPx = (blurPx * sampleScale).coerceAtLeast(1f)
    val margin = ceil(blurPx).toInt().coerceIn(4, 48)
    val sw = ceil(w * sampleScale).toInt().coerceAtLeast(1)
    val sh = ceil(h * sampleScale).toInt().coerceAtLeast(1)
    val sMargin = ceil(margin * sampleScale).toInt().coerceAtLeast(2)

    val effectsWereDirty = effectsDirty || sampleScale != lastScale
    if (effectsWereDirty) {
      val blurEffect = RenderEffect.createBlurEffect(scaledBlurPx, scaledBlurPx, Shader.TileMode.CLAMP)
      val vibrancy = LiquidMaterialShaders.createVibrancyEffect(if (isDark) 1.1f else 1.15f, blurEffect)
      node.setRenderEffect(vibrancy)
      effectsDirty = false
    }

    LiquidBackdropRegistry.computeRelativeOffset(
      this,
      host,
      relOffset,
      myLoc,
      hostLoc,
      hostAncestorsScratch,
    )
    val dx = relOffset[0]
    val dy = relOffset[1]
    val gen = host.backdropGeneration

    val hardRecordNeeded =
      effectsWereDirty ||
        lastDx.isNaN() ||
        lastDy.isNaN() ||
        w != lastW ||
        h != lastH ||
        sampleScale != lastScale ||
        !node.hasDisplayList()
    val softRecordNeeded =
      gen != lastRecordedGen ||
        abs(dx - lastDx) > 0.5f ||
        abs(dy - lastDy) > 0.5f
    val now = SystemClock.uptimeMillis()
    val shouldRecord =
      hardRecordNeeded || (softRecordNeeded && now - lastRecordTimeMs >= RESAMPLE_THROTTLE_MS)

    if (shouldRecord) {
      cancelSettleRefresh()
      node.setPosition(-sMargin, -sMargin, sw + sMargin, sh + sMargin)
      val rec = node.beginRecording(sw + sMargin * 2, sh + sMargin * 2)
      try {
        rec.scale(sampleScale, sampleScale)
        val unscaledMargin = sMargin / sampleScale
        rec.translate(unscaledMargin - dx, unscaledMargin - dy)
        rec.clipRect(dx - unscaledMargin, dy - unscaledMargin, dx + (sw / sampleScale) + unscaledMargin, dy + (sh / sampleScale) + unscaledMargin)
        rec.drawRenderNode(sourceNode)
      } finally {
        node.endRecording()
      }
      lastRecordedGen = gen
      lastDx = dx
      lastDy = dy
      lastObservedDx = dx
      lastObservedDy = dy
      lastW = w
      lastH = h
      lastScale = sampleScale
      lastRecordTimeMs = now
    } else if (softRecordNeeded) {
      scheduleSettleRefresh()
    }

    val save = canvas.save()
    if (sampleScale != 1f) {
      canvas.scale(1f / sampleScale, 1f / sampleScale)
    }
    canvas.drawRenderNode(node)
    canvas.restoreToCount(save)

    if (tintOpacity > 0.001f && Color.alpha(tintColor) > 0) {
      tintPaint.color = Color.argb(
        (tintOpacity * 255f).toInt().coerceIn(0, 255),
        Color.red(tintColor),
        Color.green(tintColor),
        Color.blue(tintColor),
      )
      canvas.drawRect(0f, 0f, w.toFloat(), h.toFloat(), tintPaint)
    }
    if (specularOpacity > 0.001f) {
      val radiusPx = (cornerRadiusDp * density).coerceAtMost(minOf(w, h) * 0.5f)
      rimPaint.strokeWidth = density
      rimPaint.color = Color.argb(
        (specularOpacity * 110f).toInt().coerceIn(0, 255),
        Color.red(specularColor),
        Color.green(specularColor),
        Color.blue(specularColor),
      )
      canvas.drawRoundRect(
        density * 0.5f,
        density * 0.5f,
        w - density * 0.5f,
        h - density * 0.5f,
        radiusPx,
        radiusPx,
        rimPaint,
      )
    }
  }
}
