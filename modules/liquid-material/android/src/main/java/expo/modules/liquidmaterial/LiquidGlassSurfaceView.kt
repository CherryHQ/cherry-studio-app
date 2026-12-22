package expo.modules.liquidmaterial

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
import android.view.View
import android.view.ViewOutlineProvider
import androidx.annotation.RequiresApi
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs
import kotlin.math.ceil

/**
 * Reusable Android GPU Liquid Glass surface container for floating pills, buttons, docks,
 * composers, and popovers.
 *
 * Samples the shared [LiquidBackdropHostView] hardware [RenderNode], clips tightly to its own
 * expanded pill bounds so Skia culls off-pill draw commands, caches by `(backdropGeneration, dx,
 * dy)` so idle surfaces reuse HWUI's blurred texture, and skips all GPU work when off-screen.
 */
class LiquidGlassSurfaceView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext), LiquidBackdropConsumer {
  private val density = resources.displayMetrics.density
  private var registeredId: String? = null
  private var hostRef: LiquidBackdropHostView? = null

  private val glassNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) RenderNode("LiquidGlassSurface") else null

  private var glassShader: RuntimeShader? = null
  private var effectsDirty = true

  private var lastRecordedGen = -1L
  private var lastDx = Float.NaN
  private var lastDy = Float.NaN
  private var lastW = -1
  private var lastH = -1

  private val myLoc = IntArray(2)
  private val hostLoc = IntArray(2)
  private val relOffset = FloatArray(2)
  private val visibleRect = Rect()
  private val tintPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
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
      effectsDirty = true
      invalidate()
    }

  var effectEnabled: Boolean = true
    set(value) {
      if (field == value) return
      field = value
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
  }

  override fun isConsumerVisibleOnScreen(): Boolean {
    if (!effectEnabled || !isAttachedToWindow || !isShown || width <= 0 || height <= 0) return false
    if (!LiquidBackdropRegistry.hasVisibleAlpha(this)) return false
    return getGlobalVisibleRect(visibleRect) && !visibleRect.isEmpty
  }

  override fun getConsumerSampleBoundsInWindow(out: Rect): Boolean {
    if (!effectEnabled || !isAttachedToWindow || !isShown || width <= 0 || height <= 0) return false
    if (!getGlobalVisibleRect(out) || out.isEmpty) return false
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
  }

  override fun onDetachedFromWindow() {
    registeredId?.let { LiquidBackdropRegistry.unregisterConsumer(it, this) }
    registeredId = null
    hostRef = null
    invalidateSampleCache()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      glassNode?.discardDisplayList()
    }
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
    invalidateSampleCache()
    invalidate()
  }

  override fun onBackdropContentDirty() {
    if (isConsumerVisibleOnScreen()) {
      invalidate()
    }
  }

  override fun dispatchDraw(canvas: Canvas) {
    drawGlassBackdrop(canvas)
    super.dispatchDraw(canvas)
  }

  private fun drawGlassBackdrop(canvas: Canvas) {
    if (!isConsumerVisibleOnScreen()) return

    val host = hostRef ?: return
    if (host.isRecordingBackdrop) return
    val sourceNode = host.contentNode ?: return
    if (
      Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
      !canvas.isHardwareAccelerated ||
      !sourceNode.hasDisplayList()
    ) {
      return
    }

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
    if (glassShader == null) glassShader = LiquidMaterialShaders.createGlassSurfaceShader()
    val shader = glassShader ?: return false

    val w = width
    val h = height
    val blurPx = (blurRadiusDp * density).coerceAtLeast(1f)
    val radiusPx = (cornerRadiusDp * density).coerceAtMost(minOf(w, h) * 0.5f)
    val margin = ceil(blurPx).toInt().coerceIn(4, 48)

    if (effectsDirty) {
      val opaqueTint = LiquidMaterialShaders.opaqueColorInt(tintColor)
      val opaqueSpec = LiquidMaterialShaders.opaqueColorInt(specularColor)
      val effectiveTintOpacity = if (Color.alpha(tintColor) == 0) 0f else tintOpacity
      val minDim = minOf(w, h).toFloat()
      val refrHeight = (minDim * 0.28f).coerceIn(4f * density, 16f * density)
      val refrAmount = -(refractionStrength * 10f * density)

      shader.setFloatUniform("size", w.toFloat(), h.toFloat())
      shader.setFloatUniform("offset", margin.toFloat(), margin.toFloat())
      shader.setFloatUniform("cornerRadius", radiusPx)
      shader.setFloatUniform("refractionHeight", refrHeight)
      shader.setFloatUniform("refractionAmount", refrAmount)
      shader.setFloatUniform("dispersion", refractionStrength * 0.14f)
      shader.setColorUniform("tintColor", opaqueTint)
      shader.setFloatUniform("tintAlpha", effectiveTintOpacity)
      shader.setColorUniform("specularColor", opaqueSpec)
      shader.setFloatUniform("specularAlpha", specularOpacity)

      val blurEffect = RenderEffect.createBlurEffect(blurPx, blurPx, Shader.TileMode.CLAMP)
      val vibrancy = LiquidMaterialShaders.createVibrancyEffect(if (isDark) 1.12f else 1.18f, blurEffect)
      val glassEffect = RenderEffect.createRuntimeShaderEffect(shader, "content")
      node.setRenderEffect(RenderEffect.createChainEffect(glassEffect, vibrancy))
      effectsDirty = false
    }

    LiquidBackdropRegistry.computeRelativeOffset(this, host, relOffset, myLoc, hostLoc)
    val dx = relOffset[0]
    val dy = relOffset[1]
    val gen = host.backdropGeneration

    if (
      gen != lastRecordedGen ||
      lastDx.isNaN() ||
      lastDy.isNaN() ||
      abs(dx - lastDx) > 0.5f ||
      abs(dy - lastDy) > 0.5f ||
      w != lastW ||
      h != lastH ||
      !node.hasDisplayList()
    ) {
      node.setPosition(-margin, -margin, w + margin, h + margin)
      val rec = node.beginRecording(w + margin * 2, h + margin * 2)
      try {
        rec.translate(margin - dx, margin - dy)
        // Clip tightly to the pill's expanded blur region so Skia skips off-pill draw ops.
        rec.clipRect(dx - margin, dy - margin, dx + w + margin, dy + h + margin)
        rec.drawRenderNode(sourceNode)
      } finally {
        node.endRecording()
      }
      lastRecordedGen = gen
      lastDx = dx
      lastDy = dy
      lastW = w
      lastH = h
    }

    canvas.drawRenderNode(node)
    return true
  }

  @RequiresApi(Build.VERSION_CODES.S)
  private fun drawApi31Glass(
    canvas: Canvas,
    host: LiquidBackdropHostView,
    sourceNode: RenderNode,
  ) {
    val node = glassNode ?: return
    val w = width
    val h = height
    val blurPx = (blurRadiusDp * density).coerceAtLeast(1f)
    val margin = ceil(blurPx).toInt().coerceIn(4, 48)

    if (effectsDirty) {
      val blurEffect = RenderEffect.createBlurEffect(blurPx, blurPx, Shader.TileMode.CLAMP)
      val vibrancy = LiquidMaterialShaders.createVibrancyEffect(if (isDark) 1.1f else 1.15f, blurEffect)
      node.setRenderEffect(vibrancy)
      effectsDirty = false
    }

    LiquidBackdropRegistry.computeRelativeOffset(this, host, relOffset, myLoc, hostLoc)
    val dx = relOffset[0]
    val dy = relOffset[1]
    val gen = host.backdropGeneration

    if (
      gen != lastRecordedGen ||
      lastDx.isNaN() ||
      lastDy.isNaN() ||
      abs(dx - lastDx) > 0.5f ||
      abs(dy - lastDy) > 0.5f ||
      w != lastW ||
      h != lastH ||
      !node.hasDisplayList()
    ) {
      node.setPosition(-margin, -margin, w + margin, h + margin)
      val rec = node.beginRecording(w + margin * 2, h + margin * 2)
      try {
        rec.translate(margin - dx, margin - dy)
        rec.clipRect(dx - margin, dy - margin, dx + w + margin, dy + h + margin)
        rec.drawRenderNode(sourceNode)
      } finally {
        node.endRecording()
      }
      lastRecordedGen = gen
      lastDx = dx
      lastDy = dy
      lastW = w
      lastH = h
    }

    canvas.drawRenderNode(node)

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
