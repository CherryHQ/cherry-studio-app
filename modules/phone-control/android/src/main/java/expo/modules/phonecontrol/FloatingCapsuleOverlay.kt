package expo.modules.phonecontrol

import android.animation.ValueAnimator
import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.text.TextUtils
import android.view.Display
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewOutlineProvider
import android.view.WindowInsets
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.view.animation.LinearInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

internal class FloatingCapsuleOverlay(
  context: Context,
  private val onAction: (String) -> Unit,
) {
  private val windowContext = if (Build.VERSION.SDK_INT >= 30) {
    val defaultDisplay = context.getSystemService(DisplayManager::class.java)?.getDisplay(Display.DEFAULT_DISPLAY)
      ?: error("Default display unavailable")
    context.createDisplayContext(defaultDisplay)
      .createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null)
  } else context
  private val windowManager = windowContext.getSystemService(WindowManager::class.java)
  private val appIcon: Drawable? by lazy {
    runCatching { windowContext.packageManager.getApplicationIcon(windowContext.packageName) }.getOrNull()
  }
  private var root: CapsuleView? = null
  private var cardView: FrameLayout? = null
  private var params: WindowManager.LayoutParams? = null
  private var snapAnimator: ValueAnimator? = null
  private var dockOnRight = true
  private var dockY = 0.36f
  private var cardOffsetY: Int? = null
  private var appInForeground = false
  private var current: Update? = null
  private val ringEpochMs = SystemClock.uptimeMillis()

  private data class Update(
    val state: String,
    val detail: String?,
    val busy: Boolean,
    val needUser: Boolean,
    val confirming: Boolean,
  )

  private data class Palette(
    val surface: Int,
    val warningSurface: Int,
    val border: Int,
    val warningBorder: Int,
    val text: Int,
    val secondaryText: Int,
    val accent: Int,
    val accentTrack: Int,
    val warning: Int,
    val primaryBg: Int,
    val primaryFg: Int,
    val secondaryBg: Int,
    val secondaryFg: Int,
    val ripple: Int,
    val primaryRipple: Int,
    val shadow: Int,
  )

  fun setAppInForeground(inForeground: Boolean) {
    if (appInForeground == inForeground) return
    appInForeground = inForeground
    if (inForeground) {
      detachView()
    } else {
      current?.let { active ->
        if (Settings.canDrawOverlays(windowContext)) renderAndAttach(active)
      }
    }
  }

  fun update(values: Map<String, Any?>): Boolean {
    val state = values["state"] as? String ?: return false
    if (state == "hidden") {
      hide()
      return true
    }
    if (state !in STATES || !Settings.canDrawOverlays(windowContext)) {
      hide()
      return false
    }
    val update = Update(
      state,
      (values["detail"] as? String)?.take(240),
      values["busy"] == true,
      values["needUser"] == true,
      values["confirming"] == true,
    )
    if (update.state != "card") cardOffsetY = null
    if (appInForeground) {
      current = update
      detachView()
      return true
    }
    val existing = root
    if (update == current && existing?.isAttachedToWindow == true) return true
    current = update
    return renderAndAttach(update)
  }

  fun hide() {
    detachView()
    current = null
    cardOffsetY = null
  }

  private fun detachView() {
    cancelSnapAnimation()
    root?.let { view -> runCatching { windowManager.removeViewImmediate(view) } }
    root = null
    cardView = null
    params = null
  }

  private fun renderAndAttach(update: Update): Boolean {
    cancelSnapAnimation()
    val existing = root
    val view = existing ?: CapsuleView()
    val bounds = safeBounds()
    val maxCardWidth = (bounds.width() - dp(24)).coerceAtLeast(dp(120))
    val innerHeight = when (update.state) {
      "edge" -> dp(48)
      "ball" -> dp(44)
      "pill" -> dp(40)
      else -> dp(54)
    }
    val innerMaxWidth = when (update.state) {
      "edge" -> dp(12)
      "ball" -> dp(44)
      "pill" -> dp(220).coerceAtMost(maxCardWidth)
      else -> dp(356).coerceAtMost(maxCardWidth)
    }
    applyOuterPadding(view, update.state)
    render(view, update, innerMaxWidth, innerHeight)

    val horizontalPad = view.paddingLeft + view.paddingRight
    val verticalPad = view.paddingTop + view.paddingBottom
    val windowHeight = innerHeight + verticalPad
    val windowWidth = when (update.state) {
      "pill" -> {
        val maxWindowWidth = innerMaxWidth + horizontalPad
        val minWindowWidth = (dp(88) + horizontalPad).coerceAtMost(maxWindowWidth)
        view.measure(
          View.MeasureSpec.makeMeasureSpec(maxWindowWidth, View.MeasureSpec.AT_MOST),
          View.MeasureSpec.makeMeasureSpec(windowHeight, View.MeasureSpec.EXACTLY),
        )
        view.measuredWidth.coerceIn(minWindowWidth, maxWindowWidth)
      }
      else -> innerMaxWidth + horizontalPad
    }

    val layout = params ?: WindowManager.LayoutParams(
      windowWidth,
      windowHeight,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.LEFT
      title = "Cherry Phone Control"
      if (Build.VERSION.SDK_INT >= 30) fitInsetsTypes = 0
    }
    layout.width = windowWidth
    layout.height = windowHeight
    position(layout, bounds, update.state)
    return try {
      if (existing == null) {
        windowManager.addView(view, layout)
        root = view
        params = layout
      } else {
        windowManager.updateViewLayout(view, layout)
      }
      true
    } catch (_: RuntimeException) {
      hide()
      false
    }
  }

  private fun applyOuterPadding(view: CapsuleView, state: String) {
    val padX = dp(SHADOW_PAD_X_DP)
    val padTop = dp(SHADOW_PAD_TOP_DP)
    val padBottom = dp(SHADOW_PAD_BOTTOM_DP)
    if (state == "edge") {
      val left = if (dockOnRight) padX else 0
      val right = if (dockOnRight) 0 else padX
      view.setPadding(left, padTop, right, padBottom)
    } else {
      view.setPadding(padX, padTop, padX, padBottom)
    }
  }

  private fun targetX(windowWidth: Int, bounds: Rect, state: String): Int {
    val padX = dp(SHADOW_PAD_X_DP)
    if (state == "card") {
      return bounds.left + ((bounds.width() - windowWidth) / 2).coerceAtLeast(0)
    }
    if (state == "edge") {
      return if (dockOnRight) {
        (bounds.right - windowWidth).coerceAtLeast(bounds.left)
      } else {
        bounds.left
      }
    }
    val edgeMargin = dp(10) - padX
    val maxX = (bounds.right - windowWidth).coerceAtLeast(bounds.left)
    return if (dockOnRight) {
      (bounds.right - windowWidth - edgeMargin).coerceIn(bounds.left, maxX)
    } else {
      (bounds.left + edgeMargin).coerceIn(bounds.left, maxX)
    }
  }

  private fun position(layout: WindowManager.LayoutParams, bounds: Rect, state: String) {
    layout.x = targetX(layout.width, bounds, state)
    val availableHeight = (bounds.height() - layout.height).coerceAtLeast(0)
    layout.y = if (state == "card") {
      val defaultOffset = (dp(6) - dp(SHADOW_PAD_TOP_DP)).coerceAtLeast(0)
      bounds.top + (cardOffsetY ?: defaultOffset).coerceIn(0, availableHeight)
    } else {
      bounds.top + (availableHeight * dockY).roundToInt()
    }
  }

  private fun render(view: CapsuleView, update: Update, innerMaxWidth: Int, innerHeight: Int) {
    val palette = palette()
    view.removeAllViews()
    view.contentDescription = if (update.state == "card") null
    else windowContext.getString(R.string.phone_control_capsule_label)
    view.isClickable = update.state != "card"
    view.setOnClickListener(if (view.isClickable) View.OnClickListener { onAction("open") } else null)

    val card = FrameLayout(windowContext).apply {
      isDuplicateParentStateEnabled = update.state != "card"
      elevation = dp(if (update.state == "edge") 4 else if (update.state == "card") 8 else 6).toFloat()
      if (update.state == "pill") minimumWidth = dp(88)
      outlineProvider = ViewOutlineProvider.BACKGROUND
      clipToOutline = true
      if (Build.VERSION.SDK_INT >= 28) {
        outlineAmbientShadowColor = palette.shadow
        outlineSpotShadowColor = palette.shadow
      }
    }
    cardView = card
    applyCardBackground(card, update, palette, innerHeight)

    when (update.state) {
      "edge" -> {
        val bar = View(windowContext).apply {
          background = GradientDrawable().apply {
            setColor(if (update.needUser) palette.warning else palette.accent)
            cornerRadius = dp(2).toFloat()
          }
        }
        card.addView(bar, FrameLayout.LayoutParams(dp(3), dp(20), Gravity.CENTER))
        view.addView(card, FrameLayout.LayoutParams(innerMaxWidth, innerHeight))
      }
      "ball" -> {
        card.addView(
          iconBadge(sizeDp = 32, iconDp = 24, busy = update.busy, warning = update.needUser, palette = palette),
          FrameLayout.LayoutParams(dp(32), dp(32), Gravity.CENTER),
        )
        view.addView(card, FrameLayout.LayoutParams(innerMaxWidth, innerHeight))
      }
      "pill" -> {
        val row = LinearLayout(windowContext).apply {
          orientation = LinearLayout.HORIZONTAL
          gravity = Gravity.CENTER_VERTICAL
          setPadding(dp(6), 0, dp(14), 0)
        }
        row.addView(
          iconBadge(sizeDp = 28, iconDp = 22, busy = update.busy, warning = update.needUser, palette = palette),
          LinearLayout.LayoutParams(dp(28), dp(28)),
        )
        val detail = update.detail?.takeUnless(String::isBlank)
          ?: windowContext.getString(R.string.phone_control_capsule_label)
        val maxTextWidth = (innerMaxWidth - dp(6 + 28 + 8 + 14)).coerceAtLeast(dp(44))
        row.addView(
          label(detail, 13f, palette.text, medium = true).apply {
            maxWidth = maxTextWidth
          },
          LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
          ).apply { marginStart = dp(8) },
        )
        card.addView(
          row,
          FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
          ),
        )
        view.addView(card, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, innerHeight))
      }
      "card" -> {
        val row = LinearLayout(windowContext).apply {
          orientation = LinearLayout.HORIZONTAL
          gravity = Gravity.CENTER_VERTICAL
          setPadding(dp(10), 0, dp(10), 0)
        }
        row.addView(
          iconBadge(sizeDp = 30, iconDp = 24, busy = false, warning = update.needUser, palette = palette),
          LinearLayout.LayoutParams(dp(30), dp(30)),
        )
        val titleText = windowContext.getString(R.string.phone_control_takeover_label)
        val subtitleText = update.detail?.takeUnless { it.isBlank() || it == titleText }
        val textColumn = LinearLayout(windowContext).apply {
          orientation = LinearLayout.VERTICAL
          gravity = Gravity.CENTER_VERTICAL
          setPadding(dp(10), 0, dp(8), 0)
        }
        textColumn.addView(label(titleText, 13.5f, palette.text, medium = true))
        if (subtitleText != null) {
          textColumn.addView(label(subtitleText, 11.5f, palette.secondaryText, medium = false))
        }
        row.addView(
          textColumn,
          LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
        )
        row.addView(
          actionButton(R.string.phone_control_stop, "stop", palette, primary = false),
          LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(36)).apply {
            marginEnd = dp(6)
          },
        )
        val primary = if (update.confirming) {
          actionButton(R.string.phone_control_review_confirm, "review_confirm", palette, primary = true)
        } else {
          actionButton(R.string.phone_control_user_done, "user_done", palette, primary = true)
        }
        row.addView(
          primary,
          LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(36)),
        )
        card.addView(
          row,
          FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
          ),
        )
        view.addView(card, FrameLayout.LayoutParams(innerMaxWidth, innerHeight))
      }
    }
  }

  private fun iconBadge(
    sizeDp: Int,
    iconDp: Int,
    busy: Boolean,
    warning: Boolean,
    palette: Palette,
  ): FrameLayout = FrameLayout(windowContext).apply {
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    val iconSize = dp(iconDp)
    val icon = appIcon
    if (icon != null) {
      addView(
        ImageView(windowContext).apply {
          setImageDrawable(icon)
          scaleType = ImageView.ScaleType.CENTER_CROP
          outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
              outline.setOval(0, 0, view.width, view.height)
            }
          }
          clipToOutline = true
        },
        FrameLayout.LayoutParams(iconSize, iconSize, Gravity.CENTER),
      )
    } else {
      addView(
        View(windowContext).apply {
          background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(if (warning) palette.warning else palette.accent)
          }
        },
        FrameLayout.LayoutParams(dp(10), dp(10), Gravity.CENTER),
      )
    }
    if (busy || warning) {
      addView(
        ProgressRingView(
          context = windowContext,
          animated = busy,
          arcColor = if (warning) palette.warning else palette.accent,
          trackColor = if (warning) palette.warningBorder else palette.accentTrack,
          strokePx = dpFloat(if (warning && !busy) 1.5f else 2f),
          epochMs = ringEpochMs,
        ),
        FrameLayout.LayoutParams(dp(sizeDp), dp(sizeDp), Gravity.CENTER),
      )
    }
  }

  private fun label(textValue: String, sizeSp: Float, color: Int, medium: Boolean): TextView =
    TextView(windowContext).apply {
      text = textValue
      textSize = sizeSp
      setTextColor(color)
      if (medium) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
      isSingleLine = true
      ellipsize = TextUtils.TruncateAt.END
      gravity = Gravity.CENTER_VERTICAL
    }

  private fun actionButton(
    textId: Int,
    action: String,
    palette: Palette,
    primary: Boolean,
  ): TextView =
    label(
      textValue = windowContext.getString(textId),
      sizeSp = 12.5f,
      color = if (primary) palette.primaryFg else palette.secondaryFg,
      medium = true,
    ).apply {
      gravity = Gravity.CENTER
      minWidth = dp(48)
      setPadding(dp(12), 0, dp(12), 0)
      val fill = GradientDrawable().apply {
        setColor(if (primary) palette.primaryBg else palette.secondaryBg)
        cornerRadius = dp(18).toFloat()
      }
      val rippleColor = if (primary) palette.primaryRipple else palette.ripple
      background = RippleDrawable(ColorStateList.valueOf(rippleColor), fill, null)
      setOnClickListener { onAction(action) }
      accessibilityDelegate = object : View.AccessibilityDelegate() {
        override fun onInitializeAccessibilityNodeInfo(
          view: View,
          info: android.view.accessibility.AccessibilityNodeInfo,
        ) {
          super.onInitializeAccessibilityNodeInfo(view, info)
          info.className = android.widget.Button::class.java.name
        }
      }
    }

  private fun applyCardBackground(view: View, update: Update, palette: Palette, innerHeight: Int) {
    val hairline = max(1, dpFloat(0.5f).roundToInt())
    val strokeWidth = if (update.needUser) dp(1) else hairline
    val surface = GradientDrawable().apply {
      setColor(if (update.needUser && update.state == "card") palette.warningSurface else palette.surface)
      setStroke(strokeWidth, if (update.needUser) palette.warningBorder else palette.border)
      if (update.state == "edge") {
        val radius = dp(10).toFloat()
        val left = if (dockOnRight) radius else 0f
        val right = if (dockOnRight) 0f else radius
        cornerRadii = floatArrayOf(left, left, right, right, right, right, left, left)
      } else {
        cornerRadius = innerHeight / 2f
      }
    }
    view.background = if (update.state == "card") {
      surface
    } else {
      RippleDrawable(ColorStateList.valueOf(palette.ripple), surface, null)
    }
  }

  private fun palette(): Palette {
    val dark = windowContext.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
      Configuration.UI_MODE_NIGHT_YES
    return if (dark) {
      Palette(
        surface = 0xF21E1E20.toInt(),
        warningSurface = 0xF5262119.toInt(),
        border = 0x24FFFFFF,
        warningBorder = 0x80F59E0B.toInt(),
        text = 0xFFF2F2F2.toInt(),
        secondaryText = 0xFFA3A3A3.toInt(),
        accent = 0xFF4ADE80.toInt(),
        accentTrack = 0x294ADE80,
        warning = 0xFFF59E0B.toInt(),
        primaryBg = 0xFFF2F2F2.toInt(),
        primaryFg = 0xFF171717.toInt(),
        secondaryBg = 0x1AFFFFFF,
        secondaryFg = 0xFFD4D4D4.toInt(),
        ripple = 0x24FFFFFF,
        primaryRipple = 0x26000000,
        shadow = 0x70000000,
      )
    } else {
      Palette(
        surface = 0xF5FFFFFF.toInt(),
        warningSurface = 0xFAFFFDF8.toInt(),
        border = 0x17000000,
        warningBorder = 0x66D97706,
        text = 0xFF171717.toInt(),
        secondaryText = 0xFF525252.toInt(),
        accent = 0xFF1F7A4D.toInt(),
        accentTrack = 0x1F1F7A4D,
        warning = 0xFFD97706.toInt(),
        primaryBg = 0xFF171717.toInt(),
        primaryFg = Color.WHITE,
        secondaryBg = 0x0F000000,
        secondaryFg = 0xFF525252.toInt(),
        ripple = 0x1A000000,
        primaryRipple = 0x33FFFFFF,
        shadow = 0x38000000,
      )
    }
  }

  private fun cancelSnapAnimation() {
    snapAnimator?.cancel()
    snapAnimator = null
  }

  private fun animateSnapTo(view: CapsuleView, layout: WindowManager.LayoutParams, endX: Int) {
    cancelSnapAnimation()
    val startX = layout.x
    if (startX == endX || !ValueAnimator.areAnimatorsEnabled()) {
      layout.x = endX
      if (view.isAttachedToWindow) runCatching { windowManager.updateViewLayout(view, layout) }
      return
    }
    snapAnimator = ValueAnimator.ofInt(startX, endX).apply {
      duration = SNAP_DURATION_MS
      interpolator = DecelerateInterpolator(2f)
      addUpdateListener { anim ->
        if (!view.isAttachedToWindow) {
          anim.cancel()
          return@addUpdateListener
        }
        layout.x = anim.animatedValue as Int
        runCatching { windowManager.updateViewLayout(view, layout) }
      }
      start()
    }
  }

  @Suppress("DEPRECATION")
  private fun safeBounds(): Rect {
    if (Build.VERSION.SDK_INT >= 30) {
      val metrics = windowManager.currentWindowMetrics
      val insets = metrics.windowInsets.getInsetsIgnoringVisibility(
        WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
      )
      return Rect(
        insets.left,
        insets.top,
        metrics.bounds.width() - insets.right,
        metrics.bounds.height() - insets.bottom,
      )
    }
    val size = android.graphics.Point().also(windowManager.defaultDisplay::getSize)
    return Rect(0, 0, size.x, size.y)
  }

  private fun dp(value: Int): Int = (value * windowContext.resources.displayMetrics.density).roundToInt()

  private fun dpFloat(value: Float): Float = value * windowContext.resources.displayMetrics.density

  private class ProgressRingView(
    context: Context,
    private val animated: Boolean,
    arcColor: Int,
    trackColor: Int,
    strokePx: Float,
    private val epochMs: Long,
  ) : View(context) {
    private val arcPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = strokePx
      strokeCap = Paint.Cap.ROUND
      color = arcColor
    }
    private val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = strokePx
      color = trackColor
    }
    private val oval = RectF()
    private var animator: ValueAnimator? = null

    private fun currentSweepStart(): Float {
      if (!animated || !ValueAnimator.areAnimatorsEnabled()) return -90f
      val elapsed = (SystemClock.uptimeMillis() - epochMs) % RING_ROTATION_MS
      return -90f + (elapsed.toFloat() / RING_ROTATION_MS) * 360f
    }

    override fun onAttachedToWindow() {
      super.onAttachedToWindow()
      if (!animated || !ValueAnimator.areAnimatorsEnabled()) return
      animator?.cancel()
      animator = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = RING_ROTATION_MS
        repeatCount = ValueAnimator.INFINITE
        interpolator = LinearInterpolator()
        addUpdateListener { invalidate() }
        start()
      }
    }

    override fun onDetachedFromWindow() {
      animator?.cancel()
      animator = null
      super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
      val inset = arcPaint.strokeWidth / 2f
      oval.set(inset, inset, width - inset, height - inset)
      canvas.drawOval(oval, trackPaint)
      if (animated) {
        canvas.drawArc(oval, currentSweepStart(), 105f, false, arcPaint)
      }
    }
  }

  private inner class CapsuleView : FrameLayout(windowContext) {
    private val slop = ViewConfiguration.get(context).scaledTouchSlop
    private var startX = 0f
    private var startY = 0f
    private var originX = 0
    private var originY = 0
    private var dragging = false

    init {
      clipChildren = false
      clipToPadding = false
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
      PhoneControlAccessibilityService.lastCherryOverlayTouchAt = event.eventTime
      return super.dispatchTouchEvent(event)
    }

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
      if (event.actionMasked == MotionEvent.ACTION_DOWN) {
        cancelSnapAnimation()
        startX = event.rawX
        startY = event.rawY
        originX = params?.x ?: 0
        originY = params?.y ?: 0
        dragging = false
      }
      return event.actionMasked == MotionEvent.ACTION_MOVE && exceedsSlop(event)
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
      val layout = params ?: return super.onTouchEvent(event)
      when (event.actionMasked) {
        MotionEvent.ACTION_MOVE -> if (dragging || exceedsSlop(event)) {
          dragging = true
          isPressed = false
          val bounds = safeBounds()
          layout.x = (originX + (event.rawX - startX).roundToInt())
            .coerceIn(bounds.left, (bounds.right - layout.width).coerceAtLeast(bounds.left))
          layout.y = (originY + (event.rawY - startY).roundToInt())
            .coerceIn(bounds.top, (bounds.bottom - layout.height).coerceAtLeast(bounds.top))
          reposition(layout)
          return true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (dragging) {
          val bounds = safeBounds()
          val active = current
          dragging = false
          if (active != null) {
            if (active.state == "card") {
              val travel = (bounds.height() - layout.height).coerceAtLeast(0)
              cardOffsetY = (layout.y - bounds.top).coerceIn(0, travel)
            } else {
              dockOnRight = layout.x + layout.width / 2 >= bounds.centerX()
              val travel = (bounds.height() - layout.height).coerceAtLeast(1)
              dockY = ((layout.y - bounds.top).toFloat() / travel).coerceIn(0f, 1f)
              if (active.state == "edge") {
                applyOuterPadding(this, active.state)
                cardView?.let { card -> applyCardBackground(card, active, palette(), dp(48)) }
              }
            }
            animateSnapTo(this, layout, targetX(layout.width, bounds, active.state))
          } else {
            reposition(layout)
          }
          return true
        }
      }
      return super.onTouchEvent(event) || event.actionMasked == MotionEvent.ACTION_DOWN
    }

    private fun exceedsSlop(event: MotionEvent): Boolean =
      abs(event.rawX - startX) > slop || abs(event.rawY - startY) > slop

    private fun reposition(layout: WindowManager.LayoutParams) {
      if (isAttachedToWindow) runCatching { windowManager.updateViewLayout(this, layout) }
    }
  }

  companion object {
    private val STATES = setOf("edge", "ball", "pill", "card")
    private const val SHADOW_PAD_X_DP = 8
    private const val SHADOW_PAD_TOP_DP = 6
    private const val SHADOW_PAD_BOTTOM_DP = 12
    private const val SNAP_DURATION_MS = 220L
    private const val RING_ROTATION_MS = 1150L
  }
}
