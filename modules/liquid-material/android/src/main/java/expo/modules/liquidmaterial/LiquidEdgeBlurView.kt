package expo.modules.liquidmaterial

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.os.Build
import androidx.annotation.RequiresApi
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs
import kotlin.math.ceil

/**
 * Android GPU progressive edge blur view.
 *
 * - **API 33+ (Android 13+)**: Samples the shared [LiquidBackdropHostView] hardware [RenderNode]
 *   into two downsampled GPU proxy nodes (`weak @ 0.5x` wide tail + `strong @ 0.25x` edge core),
 *   cutting GPU blur pixel bandwidth by ~85% while keeping true dual-radius optical progression.
 *   Each proxy is clipped tightly to the edge strip, cached by `(backdropGeneration, dx, dy)`,
 *   and masked directly on Android's RenderThread by AGSL `smoothstep` ([LiquidMaterialShaders]).
 * - **API 31–32 (Android 12)**: Samples the shared [RenderNode] at `0.35x` scale with hardware
 *   `BlurEffect` and a smooth eased `DST_IN` linear gradient mask.
 * - **API < 31 / disabled / shader fallback**: Renders a six-stop eased semantic surface gradient.
 */
class LiquidEdgeBlurView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext), LiquidBackdropConsumer {
  companion object {
    private const val WEAK_SCALE = 0.5f
    private const val STRONG_SCALE = 0.25f
    private const val API31_SCALE = 0.35f
  }

  private val density = resources.displayMetrics.density
  private var registeredId: String? = null
  private var hostRef: LiquidBackdropHostView? = null

  private val weakNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) RenderNode("LiquidEdgeWeak") else null
  private val strongNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) RenderNode("LiquidEdgeStrong") else null
  private val cachedLayerNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) RenderNode("LiquidEdgeBlurLayer") else null
  private var compositingLayerEnabled = false
  private var lastLayerScale = -1f
  private var lastDrawMode = 0

  private var weakShader: RuntimeShader? = null
  private var strongShader: RuntimeShader? = null
  private var effectsDirty = true
  private var fallbackDirty = true

  private var lastRecordedGen = -1L
  private var lastDx = Float.NaN
  private var lastDy = Float.NaN
  private var lastW = -1
  private var lastH = -1

  private val myLoc = IntArray(2)
  private val hostLoc = IntArray(2)
  private val relOffset = FloatArray(2)
  private val visibleRect = Rect()
  private val boundsRect = RectF()
  private val fallbackPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val api31MaskPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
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
      invalidate()
    }

  var edge: String = "top"
    set(value) {
      val normalized = if (value == "bottom") "bottom" else "top"
      if (field == normalized) return
      field = normalized
      effectsDirty = true
      fallbackDirty = true
      invalidateSampleCache()
      invalidate()
    }

  var blurRadiusDp: Float = 24f
    set(value) {
      val clamped = value.coerceIn(0f, 64f)
      if (field == clamped) return
      field = clamped
      effectsDirty = true
      invalidateSampleCache()
      invalidate()
    }

  var solidFraction: Float = 0.48f
    set(value) {
      val clamped = value.coerceIn(0f, 0.85f)
      if (field == clamped) return
      field = clamped
      effectsDirty = true
      fallbackDirty = true
      invalidate()
    }

  /** Semantic surface tint color (ARGB Int from React Native `processColor`). */
  var tintColor: Int = Color.TRANSPARENT
    set(value) {
      if (field == value) return
      field = value
      effectsDirty = true
      fallbackDirty = true
      invalidate()
    }

  /** Subtle edge tint blend weight in `[0, 0.95]`. Defaults to `0.32` for translucent frosted glass. */
  var tintOpacity: Float = 0.32f
    set(value) {
      val clamped = value.coerceIn(0f, 0.95f)
      if (field == clamped) return
      field = clamped
      effectsDirty = true
      invalidate()
    }

  var effectEnabled: Boolean = true
    set(value) {
      if (field == value) return
      field = value
      if (!value && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        ensureCachedLayer(false)
        cachedLayerNode?.discardDisplayList()
        weakNode?.discardDisplayList()
        strongNode?.discardDisplayList()
      }
      if (!value) {
        lastDrawMode = 0
      }
      invalidateSampleCache()
      invalidate()
    }

  init {
    setWillNotDraw(false)
    isClickable = false
    isFocusable = false
  }

  @RequiresApi(Build.VERSION_CODES.S)
  private fun ensureCachedLayer(enable: Boolean) {
    if (compositingLayerEnabled == enable) return
    cachedLayerNode?.setUseCompositingLayer(enable, null)
    compositingLayerEnabled = enable
  }

  private fun invalidateSampleCache() {
    lastRecordedGen = -1L
  }

  override fun isConsumerVisibleOnScreen(): Boolean {
    if (!effectEnabled || !isAttachedToWindow || !isShown || width <= 0 || height <= 0) return false
    if (!LiquidBackdropRegistry.hasVisibleAlpha(this)) return false
    return getGlobalVisibleRect(visibleRect) && !visibleRect.isEmpty
  }

  override fun getConsumerSampleBoundsInWindow(out: Rect): Boolean {
    if (!effectEnabled || !isAttachedToWindow || !isShown || width <= 0 || height <= 0) return false
    if (!getGlobalVisibleRect(out) || out.isEmpty) return false
    getLocationOnScreen(myLoc)
    out.set(myLoc[0], myLoc[1], myLoc[0] + width, myLoc[1] + height)
    val margin = ceil(blurRadiusDp * density).toInt().coerceIn(4, 96)
    if (edge == "top") {
      out.bottom += margin
    } else {
      out.top -= margin
    }
    return true
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    val id = backdropId
    if (!id.isNullOrEmpty()) {
      registeredId = id
      LiquidBackdropRegistry.registerConsumer(id, this)
    }
  }

  override fun onDetachedFromWindow() {
    registeredId?.let { LiquidBackdropRegistry.unregisterConsumer(it, this) }
    registeredId = null
    hostRef = null
    invalidateSampleCache()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      ensureCachedLayer(false)
      cachedLayerNode?.discardDisplayList()
      weakNode?.discardDisplayList()
      strongNode?.discardDisplayList()
    }
    lastDrawMode = 0
    super.onDetachedFromWindow()
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    effectsDirty = true
    fallbackDirty = true
    invalidateSampleCache()
  }

  override fun onBackdropHostChanged(host: LiquidBackdropHostView?) {
    hostRef = host
    invalidateSampleCache()
    invalidate()
  }

  override fun onBackdropContentDirty() {
    if (isConsumerVisibleOnScreen()) {
      invalidate()
    }
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    if (!isConsumerVisibleOnScreen()) return

    val host = hostRef
    val sourceNode = host?.contentNode
    val maxRadiusPx = blurRadiusDp * density

    if (
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
      canvas.isHardwareAccelerated &&
      host != null &&
      !host.isRecordingBackdrop &&
      sourceNode != null &&
      sourceNode.hasDisplayList() &&
      maxRadiusPx > 0.5f
    ) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && LiquidMaterialShaders.isAgslSupported) {
        if (drawAgslProgressiveBlur(canvas, host, sourceNode, maxRadiusPx)) {
          return
        }
      }
      if (drawApi31Blur(canvas, host, sourceNode, maxRadiusPx)) {
        return
      }
    }

    drawFallbackGradient(canvas)
  }

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  private fun drawAgslProgressiveBlur(
    canvas: Canvas,
    host: LiquidBackdropHostView,
    sourceNode: RenderNode,
    maxRadiusPx: Float,
  ): Boolean {
    val weak = weakNode ?: return false
    val strong = strongNode ?: return false
    val layer = cachedLayerNode ?: return false
    if (lastDrawMode != 1) {
      effectsDirty = true
      invalidateSampleCache()
      lastDrawMode = 1
    }

    if (weakShader == null) weakShader = LiquidMaterialShaders.createEdgeMaskShader()
    if (strongShader == null) strongShader = LiquidMaterialShaders.createEdgeMaskShader()
    val wShader = weakShader ?: return false
    val sShader = strongShader ?: return false

    val w = width
    val h = height
    val isTop = edge == "top"
    val margin = ceil(maxRadiusPx).toInt().coerceIn(4, 96)
    val padTop = if (isTop) 0 else margin
    val padBottom = if (isTop) margin else 0

    val weakPadTop = ceil(padTop * WEAK_SCALE).toInt()
    val strongPadTop = ceil(padTop * STRONG_SCALE).toInt()

    val effectsWereDirty = effectsDirty
    if (effectsWereDirty) {
      val weakRadius = (maxRadiusPx * 0.36f * WEAK_SCALE).coerceAtLeast(1f)
      val strongRadius = (maxRadiusPx * STRONG_SCALE).coerceAtLeast(1f)
      val opaqueTint = LiquidMaterialShaders.opaqueColorInt(tintColor)
      val effectiveTintOpacity = if (Color.alpha(tintColor) == 0) 0f else tintOpacity

      val weakHold = (solidFraction * 0.28f).coerceIn(0f, 0.35f)
      wShader.setFloatUniform("size", w * WEAK_SCALE, h * WEAK_SCALE)
      wShader.setFloatUniform("padTop", weakPadTop.toFloat())
      wShader.setFloatUniform("isTop", if (isTop) 1f else 0f)
      wShader.setFloatUniform("holdRatio", weakHold)
      wShader.setFloatUniform("fadeEndRatio", 1f)
      wShader.setColorUniform("tintColor", opaqueTint)
      wShader.setFloatUniform("tintWeight", effectiveTintOpacity * 0.4f)

      val strongHold = (solidFraction * 0.78f).coerceIn(0f, 0.68f)
      val strongFadeEnd = (solidFraction + (1f - solidFraction) * 0.74f).coerceIn(strongHold + 0.14f, 0.96f)
      sShader.setFloatUniform("size", w * STRONG_SCALE, h * STRONG_SCALE)
      sShader.setFloatUniform("padTop", strongPadTop.toFloat())
      sShader.setFloatUniform("isTop", if (isTop) 1f else 0f)
      sShader.setFloatUniform("holdRatio", strongHold)
      sShader.setFloatUniform("fadeEndRatio", strongFadeEnd)
      sShader.setColorUniform("tintColor", opaqueTint)
      sShader.setFloatUniform("tintWeight", effectiveTintOpacity)

      val weakBlur = RenderEffect.createBlurEffect(weakRadius, weakRadius, Shader.TileMode.CLAMP)
      val weakMask = RenderEffect.createRuntimeShaderEffect(wShader, "content")
      weak.setRenderEffect(RenderEffect.createChainEffect(weakMask, weakBlur))

      val strongBlur = RenderEffect.createBlurEffect(strongRadius, strongRadius, Shader.TileMode.CLAMP)
      val vibrancy = LiquidMaterialShaders.createVibrancyEffect(1.08f, strongBlur)
      val strongMask = RenderEffect.createRuntimeShaderEffect(sShader, "content")
      strong.setRenderEffect(RenderEffect.createChainEffect(strongMask, vibrancy))

      effectsDirty = false
    }

    LiquidBackdropRegistry.computeRelativeOffset(this, host, relOffset, myLoc, hostLoc)
    val dx = relOffset[0]
    val dy = relOffset[1]
    val gen = host.backdropGeneration

    val needsRecord =
      gen != lastRecordedGen ||
        lastDx.isNaN() ||
        lastDy.isNaN() ||
        abs(dx - lastDx) > 0.5f ||
        abs(dy - lastDy) > 0.5f ||
        w != lastW ||
        h != lastH ||
        !weak.hasDisplayList() ||
        !strong.hasDisplayList()

    if (needsRecord) {
      recordSampleNodeScaled(weak, sourceNode, w, h, padTop, padBottom, dx, dy, WEAK_SCALE)
      recordSampleNodeScaled(strong, sourceNode, w, h, padTop, padBottom, dx, dy, STRONG_SCALE)
      lastRecordedGen = gen
      lastDx = dx
      lastDy = dy
      lastW = w
      lastH = h
    }

    val lw = ceil(w * WEAK_SCALE).toInt().coerceAtLeast(1)
    val lh = ceil(h * WEAK_SCALE).toInt().coerceAtLeast(1)
    val layerNeedsRecord =
      needsRecord || effectsWereDirty || lastLayerScale != WEAK_SCALE || !layer.hasDisplayList()
    if (layerNeedsRecord) {
      ensureCachedLayer(true)
      layer.setPosition(0, 0, lw, lh)
      val lrec = layer.beginRecording(lw, lh)
      try {
        lrec.clipRect(0, 0, lw, lh)
        lrec.drawRenderNode(weak)
        val strongSave = lrec.save()
        lrec.scale(WEAK_SCALE / STRONG_SCALE, WEAK_SCALE / STRONG_SCALE)
        lrec.drawRenderNode(strong)
        lrec.restoreToCount(strongSave)
      } finally {
        layer.endRecording()
      }
      lastLayerScale = WEAK_SCALE
    }

    val outerSave = canvas.save()
    canvas.clipRect(0, 0, w, h)
    canvas.scale(1f / WEAK_SCALE, 1f / WEAK_SCALE)
    canvas.drawRenderNode(layer)
    canvas.restoreToCount(outerSave)
    return true
  }

  @RequiresApi(Build.VERSION_CODES.S)
  private fun drawApi31Blur(
    canvas: Canvas,
    host: LiquidBackdropHostView,
    sourceNode: RenderNode,
    maxRadiusPx: Float,
  ): Boolean {
    val node = strongNode ?: return false
    val layer = cachedLayerNode ?: return false
    if (lastDrawMode != 2) {
      effectsDirty = true
      invalidateSampleCache()
      lastDrawMode = 2
    }
    val w = width
    val h = height
    val isTop = edge == "top"
    val margin = ceil(maxRadiusPx).toInt().coerceIn(4, 96)

    val effectsWereDirty = effectsDirty
    if (effectsWereDirty) {
      val scaledRadius = (maxRadiusPx * API31_SCALE).coerceAtLeast(1f)
      val blur = RenderEffect.createBlurEffect(scaledRadius, scaledRadius, Shader.TileMode.CLAMP)
      node.setRenderEffect(blur)
      val hold = solidFraction.coerceIn(0f, 0.8f)
      val tail = 1f - hold
      api31MaskPaint.shader = LinearGradient(
        0f,
        if (isTop) 0f else h.toFloat(),
        0f,
        if (isTop) h.toFloat() else 0f,
        intArrayOf(
          Color.WHITE,
          Color.argb(230, 255, 255, 255),
          Color.argb(140, 255, 255, 255),
          Color.argb(55, 255, 255, 255),
          Color.TRANSPARENT,
        ),
        floatArrayOf(0f, hold, hold + tail * 0.35f, hold + tail * 0.7f, 1f),
        Shader.TileMode.CLAMP,
      )
      effectsDirty = false
    }

    LiquidBackdropRegistry.computeRelativeOffset(this, host, relOffset, myLoc, hostLoc)
    val dx = relOffset[0]
    val dy = relOffset[1]
    val padTop = if (isTop) 0 else margin
    val padBottom = if (isTop) margin else 0
    val gen = host.backdropGeneration

    val needsRecord =
      gen != lastRecordedGen ||
        lastDx.isNaN() ||
        lastDy.isNaN() ||
        abs(dx - lastDx) > 0.5f ||
        abs(dy - lastDy) > 0.5f ||
        w != lastW ||
        h != lastH ||
        !node.hasDisplayList()

    if (needsRecord) {
      recordSampleNodeScaled(node, sourceNode, w, h, padTop, padBottom, dx, dy, API31_SCALE)
      lastRecordedGen = gen
      lastDx = dx
      lastDy = dy
      lastW = w
      lastH = h
    }

    val lw = ceil(w * API31_SCALE).toInt().coerceAtLeast(1)
    val lh = ceil(h * API31_SCALE).toInt().coerceAtLeast(1)
    val layerNeedsRecord =
      needsRecord || effectsWereDirty || lastLayerScale != API31_SCALE || !layer.hasDisplayList()
    if (layerNeedsRecord) {
      ensureCachedLayer(true)
      layer.setPosition(0, 0, lw, lh)
      val lrec = layer.beginRecording(lw, lh)
      try {
        lrec.clipRect(0, 0, lw, lh)
        boundsRect.set(0f, 0f, lw.toFloat(), lh.toFloat())
        val save = lrec.saveLayer(boundsRect, null)
        lrec.drawRenderNode(node)
        lrec.scale(API31_SCALE, API31_SCALE)
        lrec.drawRect(0f, 0f, w.toFloat(), h.toFloat(), api31MaskPaint)
        lrec.restoreToCount(save)
      } finally {
        layer.endRecording()
      }
      lastLayerScale = API31_SCALE
    }

    val outerSave = canvas.save()
    canvas.clipRect(0, 0, w, h)
    canvas.scale(1f / API31_SCALE, 1f / API31_SCALE)
    canvas.drawRenderNode(layer)
    canvas.restoreToCount(outerSave)
    return true
  }

  @RequiresApi(Build.VERSION_CODES.Q)
  private fun recordSampleNodeScaled(
    proxy: RenderNode,
    source: RenderNode,
    w: Int,
    h: Int,
    padTop: Int,
    padBottom: Int,
    dx: Float,
    dy: Float,
    scale: Float,
  ) {
    val sw = ceil(w * scale).toInt().coerceAtLeast(1)
    val sh = ceil(h * scale).toInt().coerceAtLeast(1)
    val spTop = ceil(padTop * scale).toInt()
    val spBot = ceil(padBottom * scale).toInt()
    proxy.setPosition(0, -spTop, sw, sh + spBot)
    val rec = proxy.beginRecording(sw, sh + spTop + spBot)
    try {
      rec.scale(scale, scale)
      val unscaledPadTop = spTop / scale
      val unscaledPadBot = spBot / scale
      rec.translate(-dx, unscaledPadTop - dy)
      // Clip tightly to the sampled edge strip so Skia culls off-strip DisplayList draw calls.
      rec.clipRect(dx, dy - unscaledPadTop, dx + (sw / scale), dy + (sh / scale) + unscaledPadBot)
      rec.drawRenderNode(source)
    } finally {
      proxy.endRecording()
    }
  }

  private fun drawFallbackGradient(canvas: Canvas) {
    if (Color.alpha(tintColor) == 0) return
    val w = width.toFloat()
    val h = height.toFloat()
    if (fallbackDirty) {
      val r = Color.red(tintColor)
      val g = Color.green(tintColor)
      val b = Color.blue(tintColor)
      val isTop = edge == "top"
      val hold = solidFraction.coerceIn(0f, 0.8f)
      val tail = 1f - hold
      fallbackPaint.shader = LinearGradient(
        0f,
        if (isTop) 0f else h,
        0f,
        if (isTop) h else 0f,
        intArrayOf(
          Color.argb(255, r, g, b),
          Color.argb(242, r, g, b),
          Color.argb(190, r, g, b),
          Color.argb(115, r, g, b),
          Color.argb(38, r, g, b),
          Color.argb(0, r, g, b),
        ),
        floatArrayOf(
          0f,
          hold,
          hold + tail * 0.25f,
          hold + tail * 0.5f,
          hold + tail * 0.75f,
          1f,
        ),
        Shader.TileMode.CLAMP,
      )
      fallbackDirty = false
    }
    canvas.drawRect(0f, 0f, w, h, fallbackPaint)
  }
}
