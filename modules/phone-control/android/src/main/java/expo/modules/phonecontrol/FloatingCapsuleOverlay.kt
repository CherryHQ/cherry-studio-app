package expo.modules.phonecontrol

import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.hardware.display.DisplayManager
import android.os.Build
import android.provider.Settings
import android.text.TextUtils
import android.view.Display
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import kotlin.math.abs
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
  private var root: CapsuleView? = null
  private var params: WindowManager.LayoutParams? = null
  private var dockOnRight = true
  private var dockY = 0.38f
  private var current: Update? = null

  private data class Update(
    val state: String,
    val detail: String?,
    val busy: Boolean,
    val needUser: Boolean,
    val confirming: Boolean,
  )
  private data class Palette(val surface: Int, val text: Int, val warning: Int, val ripple: Int)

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
      state, (values["detail"] as? String)?.take(240),
      values["busy"] == true, values["needUser"] == true, values["confirming"] == true,
    )
    val existing = root
    if (update == current && existing?.isAttachedToWindow == true) return true
    current = update
    val view = existing ?: CapsuleView()
    val bounds = safeBounds()
    val width = when (state) {
      "edge" -> dp(20)
      "ball" -> dp(40)
      "pill" -> dp(208).coerceAtMost(bounds.width())
      else -> dp(360).coerceAtMost(bounds.width())
    }
    val height = dp(if (state == "card") 48 else 40)
    val layout = params ?: WindowManager.LayoutParams(
      width, height, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.LEFT
      title = "Cherry Phone Control"
      if (Build.VERSION.SDK_INT >= 30) fitInsetsTypes = 0
    }
    layout.width = width
    layout.height = height
    position(layout, bounds, state)
    render(view, update)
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

  fun hide() {
    root?.let { view -> runCatching { windowManager.removeViewImmediate(view) } }
    root = null
    params = null
    current = null
  }

  private fun position(layout: WindowManager.LayoutParams, bounds: Rect, state: String) {
    val margin = if (state == "edge") 0 else dp(8)
    layout.x = if (dockOnRight) {
      (bounds.right - layout.width - margin).coerceAtLeast(bounds.left)
    } else {
      (bounds.left + margin).coerceAtMost((bounds.right - layout.width).coerceAtLeast(bounds.left))
    }
    val availableHeight = (bounds.height() - layout.height).coerceAtLeast(0)
    layout.y = bounds.top + (availableHeight * dockY).roundToInt()
  }

  private fun render(view: CapsuleView, update: Update) {
    val palette = palette()
    view.removeAllViews()
    view.contentDescription = if (update.state == "card") null
      else windowContext.getString(R.string.phone_control_capsule_label)
    view.isClickable = update.state != "card"
    view.setOnClickListener(if (view.isClickable) View.OnClickListener { onAction("open") } else null)
    applyBackground(view, update, palette)
    when (update.state) {
      "edge" -> Unit
      "ball" -> view.addView(indicator(update.busy, palette), FrameLayout.LayoutParams(
        dp(if (update.busy) 18 else 8), dp(if (update.busy) 18 else 8), Gravity.CENTER,
      ))
      "pill", "card" -> {
        val isCard = update.state == "card"
        val row = LinearLayout(windowContext).apply {
          gravity = Gravity.CENTER_VERTICAL
          setPadding(dp(12), 0, dp(8), 0)
        }
        if (isCard) {
          row.addView(label("Cherry", 12f, palette).apply { setTypeface(typeface, android.graphics.Typeface.BOLD) })
        } else {
          row.addView(indicator(update.busy, palette), LinearLayout.LayoutParams(dp(16), dp(16)))
        }
        val detail = update.detail?.takeUnless(String::isBlank) ?: windowContext.getString(
          if (isCard) R.string.phone_control_takeover_label else R.string.phone_control_capsule_label,
        )
        row.addView(label(detail, 13f, palette).apply {
          setPadding(dp(8), 0, dp(8), 0)
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        if (isCard) {
          row.addView(actionButton(R.string.phone_control_stop, "stop", palette),
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.MATCH_PARENT))
          val primary = if (update.confirming) {
            actionButton(R.string.phone_control_review_confirm, "review_confirm", palette)
          } else actionButton(R.string.phone_control_user_done, "user_done", palette)
          row.addView(primary,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.MATCH_PARENT))
        }
        view.addView(row, FrameLayout.LayoutParams(-1, -1))
      }
    }
  }

  private fun indicator(busy: Boolean, palette: Palette): View {
    if (!busy) return FrameLayout(windowContext).apply {
      val dot = View(windowContext).apply {
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(palette.text)
        }
      }
      addView(dot, FrameLayout.LayoutParams(dp(8), dp(8), Gravity.CENTER))
    }
    return ProgressBar(windowContext).apply {
      isIndeterminate = true
      indeterminateTintList = ColorStateList.valueOf(palette.text)
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
  }

  private fun label(textValue: String, size: Float, palette: Palette): TextView = TextView(windowContext).apply {
    text = textValue
    textSize = size
    setTextColor(palette.text)
    isSingleLine = true
    ellipsize = TextUtils.TruncateAt.END
    gravity = Gravity.CENTER_VERTICAL
  }

  private fun actionButton(textId: Int, action: String, palette: Palette): TextView =
    label(windowContext.getString(textId), 13f, palette).apply {
      gravity = Gravity.CENTER
      minimumWidth = dp(48)
      setPadding(dp(6), 0, dp(6), 0)
      background = RippleDrawable(ColorStateList.valueOf(palette.ripple), null, GradientDrawable().apply {
        setColor(Color.WHITE)
        cornerRadius = dp(12).toFloat()
      })
      setOnClickListener { onAction(action) }
      accessibilityDelegate = object : View.AccessibilityDelegate() {
        override fun onInitializeAccessibilityNodeInfo(view: View, info: android.view.accessibility.AccessibilityNodeInfo) {
          super.onInitializeAccessibilityNodeInfo(view, info)
          info.className = android.widget.Button::class.java.name
        }
      }
    }

  private fun applyBackground(view: View, update: Update, palette: Palette) {
    val surface = GradientDrawable().apply {
      setColor(palette.surface)
      if (update.needUser) setStroke(dp(1), palette.warning)
      if (update.state == "edge") {
        val radius = dp(20).toFloat()
        val left = if (dockOnRight) radius else 0f
        val right = if (dockOnRight) 0f else radius
        cornerRadii = floatArrayOf(left, left, right, right, right, right, left, left)
      } else {
        cornerRadius = dp(24).toFloat()
      }
    }
    view.background = RippleDrawable(ColorStateList.valueOf(palette.ripple), surface, null)
  }

  private fun palette(): Palette {
    val dark = windowContext.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
      Configuration.UI_MODE_NIGHT_YES
    return if (dark) Palette(0xFF252525.toInt(), Color.WHITE, 0xFFF3B353.toInt(), 0x26FFFFFF)
    else Palette(0xFFFAFAFA.toInt(), 0xFF212121.toInt(), 0xFF9B5D11.toInt(), 0x1F000000)
  }

  @Suppress("DEPRECATION")
  private fun safeBounds(): Rect {
    if (Build.VERSION.SDK_INT >= 30) {
      val metrics = windowManager.currentWindowMetrics
      val insets = metrics.windowInsets.getInsetsIgnoringVisibility(
        WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
      )
      return Rect(insets.left, insets.top, metrics.bounds.width() - insets.right, metrics.bounds.height() - insets.bottom)
    }
    val size = android.graphics.Point().also(windowManager.defaultDisplay::getSize)
    return Rect(0, 0, size.x, size.y)
  }

  private fun dp(value: Int): Int = (value * windowContext.resources.displayMetrics.density).roundToInt()

  private inner class CapsuleView : FrameLayout(windowContext) {
    private val slop = ViewConfiguration.get(context).scaledTouchSlop
    private var startX = 0f
    private var startY = 0f
    private var originX = 0
    private var originY = 0
    private var dragging = false

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
      PhoneControlAccessibilityService.lastCherryOverlayTouchAt = event.eventTime
      return super.dispatchTouchEvent(event)
    }

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
      if (event.actionMasked == MotionEvent.ACTION_DOWN) {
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
          dockOnRight = layout.x + layout.width / 2 >= bounds.centerX()
          val travel = (bounds.height() - layout.height).coerceAtLeast(1)
          dockY = ((layout.y - bounds.top).toFloat() / travel).coerceIn(0f, 1f)
          current?.let {
            position(layout, bounds, it.state)
            applyBackground(this, it, palette())
          }
          dragging = false
          reposition(layout)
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
  }
}
