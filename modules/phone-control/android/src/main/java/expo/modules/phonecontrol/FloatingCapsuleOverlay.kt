package expo.modules.phonecontrol

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.ComponentCallbacks
import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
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
import android.view.accessibility.AccessibilityNodeInfo
import android.view.animation.DecelerateInterpolator
import android.view.animation.LinearInterpolator
import android.view.animation.PathInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Native system-level floating capsule & takeover bar for Phone Control.
 *
 * Key guarantees:
 * - Prefers TYPE_ACCESSIBILITY_OVERLAY when AccessibilityService is bound (no SYSTEM_ALERT_WINDOW needed),
 *   falling back to TYPE_APPLICATION_OVERLAY if granted.
 * - Running pill (`pill`): NO stop button — only Cherry circular icon + rotating progress ring + concise text,
 *   mirrored cleanly when docked on the right edge, with 1500ms text throttle, monotonic width, and 3000ms idle fade
 *   (surface fades to 50%, progress ring stays 100% opaque).
 * - Tucked edge (`edge`): half-circle tab with chevron using FLAG_LAYOUT_NO_LIMITS; tapping reveals the pill
 *   rather than yanking Cherry to the foreground.
 * - Takeover/confirm bar (`card`): compact 48dp centered top bar with vertical-only drag, clickable body,
 *   breathing amber ring, secondary Stop, and primary Done/Review button.
 * - Supports gesture passthrough (FLAG_NOT_TOUCHABLE) during Display-0 touch injection and conceal/awaitFrames
 *   for API 30-33 full-display screenshots.
 */
internal class FloatingCapsuleOverlay(
  private val appContext: Context,
  private val onAction: (String) -> Unit,
) {
  private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
  private val mainHandler = Handler(Looper.getMainLooper())
  private val ringEpochMs = SystemClock.uptimeMillis()

  private var windowType: Int = WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
  private var cachedOverlayContext: Context? = null
  private var cachedOverlayManager: WindowManager? = null
  private var windowContext: Context = appContext
  private var windowManager: WindowManager = appContext.getSystemService(WindowManager::class.java)
  private val appIcon: Drawable? by lazy {
    runCatching { appContext.packageManager.getApplicationIcon(appContext.packageName) }.getOrNull()
  }

  private var root: CapsuleContainerView? = null
  private var surfaceCard: FrameLayout? = null
  private var contentHost: FrameLayout? = null
  private var ringOverlay: ProgressRingView? = null
  private var pillTextView: TextView? = null
  private var barTitleView: TextView? = null
  private var barSubtitleView: TextView? = null
  private var params: WindowManager.LayoutParams? = null
  private var snapAnimator: ValueAnimator? = null
  private var alphaAnimator: ValueAnimator? = null

  private var dockOnRight: Boolean = prefs.getBoolean(KEY_DOCK_RIGHT, true)
  private var dockY: Float = prefs.getFloat(KEY_DOCK_Y, 0.36f).coerceIn(0f, 1f)
  private var barYFraction: Float = prefs.getFloat(KEY_BAR_Y, 0.04f).coerceIn(0f, 1f)
  private var edgeTucked: Boolean = false
  private var dragging: Boolean = false
  private var appInForeground: Boolean = false
  private var concealed: Boolean = false
  private var passthroughDepth: Int = 0
  private var imeTopPx: Int? = PhoneControlAccessibilityService.lastImeTop
  private var current: Update? = null
  private var builtState: String? = null
  private var builtAvatar: String? = null
  private var avatarView: ImageView? = null
  private var builtDockRight: Boolean = dockOnRight
  private var builtDark: Boolean = false
  private var builtCardAction: Int? = null
  private var widestPillWidth: Int = 0
  private var lastTextUpdateAt: Long = 0L
  private var pendingUpdate: Update? = null
  private var idleDimmed: Boolean = false
  private var surfaceAlphaProgress: Float = 1f

  private val throttledApply = Runnable {
    val next = pendingUpdate ?: return@Runnable
    pendingUpdate = null
    if (!dragging && !appInForeground) applyUpdateNow(next)
  }

  private val idleDimRunnable = Runnable {
    val active = current ?: return@Runnable
    if (!dragging && active.state != "card" && !active.needUser) {
      setIdleDimmed(true)
    }
  }

  private val configCallbacks = object : ComponentCallbacks {
    override fun onConfigurationChanged(newConfig: Configuration) {
      val active = current ?: return
      if (appInForeground || root == null) return
      widestPillWidth = 0
      builtState = null
      renderAndAttach(active, animateEnter = false)
    }
    override fun onLowMemory() = Unit
  }

  private val imeListener: (Int?) -> Unit = { top ->
    mainHandler.post {
      val prev = imeTopPx
      if (prev != top) {
        // Hysteresis: ignore small IME shrink (< 120dp) while typing candidate bar toggles.
        val shrink = if (prev != null && top != null) top - prev else 0
        if (prev == null || top == null || top < prev || shrink >= dp(120)) {
          imeTopPx = top
          repositionCurrent()
        }
      }
    }
  }

  private data class Update(
    val state: String,
    val voice: Boolean,
    val avatar: String?,
    val sleepingAvatar: String?,
    val pauseOnTap: Boolean,
    val resumeOnTap: Boolean,
    val detail: String?,
    val busy: Boolean,
    val needUser: Boolean,
    val confirming: Boolean,
    val completed: Boolean = false,
  ) {
    val cardAction: Int?
      get() = when {
        state != "card" -> null
        confirming -> R.string.phone_control_review_confirm
        resumeOnTap -> R.string.phone_control_resume
        else -> R.string.phone_control_user_done
      }
  }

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
    val secondaryFg: Int,
    val ripple: Int,
    val primaryRipple: Int,
    val shadow: Int,
  )

  init {
    appContext.registerComponentCallbacks(configCallbacks)
    PhoneControlAccessibilityService.imeTopListener = imeListener
  }

  fun canDisplayOverlay(): Boolean =
    PhoneControlAccessibilityService.instance != null || Settings.canDrawOverlays(appContext)

  fun setAppInForeground(inForeground: Boolean) {
    if (appInForeground == inForeground) return
    appInForeground = inForeground
    if (inForeground) {
      detachView()
    } else {
      current?.let { active ->
        if (canDisplayOverlay() && renderAndAttach(active, animateEnter = true)) scheduleIdleDim(active)
      }
    }
  }

  suspend fun <T> passInjectedGesturesThrough(block: suspend () -> T): T {
    withContext(kotlinx.coroutines.Dispatchers.Main.immediate) {
      passthroughDepth++
      applyTouchableFlag()
    }
    try {
      return block()
    } finally {
      withContext(kotlinx.coroutines.Dispatchers.Main.immediate + NonCancellable) {
        passthroughDepth = (passthroughDepth - 1).coerceAtLeast(0)
        applyTouchableFlag()
      }
    }
  }

  fun conceal(): View? {
    concealed = true
    root?.invalidate()
    return root
  }

  fun restore() {
    if (!concealed) return
    concealed = false
    root?.invalidate()
  }

  fun update(values: Map<String, Any?>): Boolean {
    val state = values["state"] as? String ?: return false
    if (state == "hidden") {
      hide()
      return true
    }
    if (state !in STATES || !canDisplayOverlay()) {
      hide()
      return false
    }
    val requestedState = state
    if (requestedState == "card" || values["needUser"] == true || values["confirming"] == true) {
      edgeTucked = false
    }
    val effectiveState = when {
      (requestedState == "pill" || requestedState == "ball") && edgeTucked -> "edge"
      requestedState == "pill" && values["pauseOnTap"] == true -> "ball"
      else -> requestedState
    }
    val next = Update(
      state = effectiveState,
      voice = requestedState == "ball",
      avatar = values["avatar"] as? String,
      sleepingAvatar = values["sleepingAvatar"] as? String,
      pauseOnTap = values["pauseOnTap"] == true,
      resumeOnTap = requestedState == "card" && values["resumeOnTap"] == true && values["confirming"] != true,
      detail = (values["detail"] as? String)?.take(240),
      busy = values["busy"] == true,
      needUser = values["needUser"] == true,
      confirming = values["confirming"] == true,
      completed = values["completed"] == true,
    )
    if (appInForeground) {
      current = next
      detachView()
      return true
    }
    val prev = current
    if (next == prev && root?.isAttachedToWindow == true) return true
    if (dragging) {
      pendingUpdate = next
      return true
    }
    // Throttle pill text updates to 1500ms while keeping state/needUser transitions instant.
    val textOnlyChange = prev != null &&
      prev.state == "pill" && next.state == "pill" &&
      prev.busy == next.busy && prev.needUser == next.needUser &&
      prev.confirming == next.confirming && prev.completed == next.completed &&
      prev.avatar == next.avatar && prev.detail != next.detail
    if (textOnlyChange) {
      val elapsed = SystemClock.uptimeMillis() - lastTextUpdateAt
      if (elapsed < TEXT_THROTTLE_MS) {
        pendingUpdate = next
        mainHandler.removeCallbacks(throttledApply)
        mainHandler.postDelayed(throttledApply, TEXT_THROTTLE_MS - elapsed)
        return true
      }
    }
    mainHandler.removeCallbacks(throttledApply)
    pendingUpdate = null
    return applyUpdateNow(next)
  }

  private fun applyUpdateNow(next: Update): Boolean {
    val prev = current
    val stateChanged = prev == null || prev.state != next.state || prev.needUser != next.needUser
    if (stateChanged) widestPillWidth = 0
    current = next
    lastTextUpdateAt = SystemClock.uptimeMillis()
    val ok = renderAndAttach(next, animateEnter = root == null)
    if (ok) scheduleIdleDim(next)
    return ok
  }

  fun hide() {
    mainHandler.removeCallbacks(throttledApply)
    mainHandler.removeCallbacks(idleDimRunnable)
    pendingUpdate = null
    current = null
    edgeTucked = false
    widestPillWidth = 0
    detachView()
  }

  /** Detaches an active TYPE_ACCESSIBILITY_OVERLAY cleanly if Android unbinds AccessibilityService. */
  fun onAccessibilityUnbound() {
    if (windowType != WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY) return
    reattach()
  }

  fun raiseAboveShield() {
    if (root != null) reattach()
  }

  private fun reattach() {
    val active = current
    detachView()
    if (active != null && !appInForeground && canDisplayOverlay()) {
      renderAndAttach(active, animateEnter = false)
    }
  }

  fun dispose() {
    hide()
    cachedOverlayContext = null
    cachedOverlayManager = null
    runCatching { appContext.unregisterComponentCallbacks(configCallbacks) }
    if (PhoneControlAccessibilityService.imeTopListener === imeListener) {
      PhoneControlAccessibilityService.imeTopListener = null
    }
  }

  private fun detachView() {
    cancelSnapAnimation()
    alphaAnimator?.cancel()
    alphaAnimator = null
    mainHandler.removeCallbacks(idleDimRunnable)
    root?.let { view -> runCatching { windowManager.removeViewImmediate(view) } }
    root = null
    surfaceCard = null
    contentHost = null
    ringOverlay = null
    pillTextView = null
    avatarView = null
    barTitleView = null
    barSubtitleView = null
    params = null
    builtState = null
    builtAvatar = null
    builtCardAction = null
    idleDimmed = false
    surfaceAlphaProgress = 1f
  }

  private fun refreshWindowHost() {
    val service = PhoneControlAccessibilityService.instance
    val (ctx, wm, type) = if (service != null) {
      Triple(service as Context, service.getSystemService(WindowManager::class.java), WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY)
    } else {
      val cachedCtx = cachedOverlayContext
      val cachedWm = cachedOverlayManager
      if (cachedCtx != null && cachedWm != null) {
        Triple(cachedCtx, cachedWm, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY)
      } else {
        val created = createApplicationOverlayHost(appContext)
        cachedOverlayContext = created.first
        cachedOverlayManager = created.second
        Triple(created.first, created.second, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY)
      }
    }
    if ((type != windowType || ctx !== windowContext) && root != null) {
      detachView()
    }
    windowContext = ctx
    windowManager = wm
    windowType = type
  }

  private fun renderAndAttach(update: Update, animateEnter: Boolean): Boolean {
    refreshWindowHost()
    cancelSnapAnimation()
    val dark = isDarkMode()
    val palette = palette(dark)
    val bounds = safeBounds(includeIme = true)
    val maxScreenWidth = bounds.width().coerceAtLeast(dp(160))

    val innerHeight = when (update.state) {
      "edge" -> dp(44)
      "pill" -> dp(40)
      else -> dp(48)
    }
    val innerMaxWidth = when (update.state) {
      "ball" -> dp(48)
      "edge" -> dp(20)
      "pill" -> (maxScreenWidth * 0.60f).roundToInt().coerceIn(dp(120), dp(240))
      else -> (maxScreenWidth - dp(28)).coerceIn(dp(220), dp(380))
    }

    val needsRebuild =
      root == null ||
        builtState != update.state ||
        (avatarView == null && builtAvatar != update.avatar) ||
        builtDockRight != dockOnRight ||
        builtDark != dark ||
        builtCardAction != update.cardAction
    val view = root ?: CapsuleContainerView(windowContext)

    if (needsRebuild) {
      buildSkeleton(view, update, palette, innerMaxWidth, innerHeight)
      builtState = update.state
      builtDockRight = dockOnRight
      builtDark = dark
      builtCardAction = update.cardAction
    } else {
      bindContent(view, update, palette, innerMaxWidth, innerHeight)
      if (builtAvatar != update.avatar) setAvatarFrame(update)
    }
    builtAvatar = update.avatar
    updateAccessibility(view, update)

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
        val measured = view.measuredWidth.coerceIn(minWindowWidth, maxWindowWidth)
        if (measured > widestPillWidth) widestPillWidth = measured
        widestPillWidth.coerceIn(minWindowWidth, maxWindowWidth)
      }
      "card" -> {
        val mode = if (update.resumeOnTap) View.MeasureSpec.AT_MOST else View.MeasureSpec.EXACTLY
        view.measure(
          View.MeasureSpec.makeMeasureSpec(innerMaxWidth + horizontalPad, mode),
          View.MeasureSpec.makeMeasureSpec(windowHeight, View.MeasureSpec.EXACTLY),
        )
        view.measuredWidth
      }
      else -> innerMaxWidth + horizontalPad
    }

    val allowOffscreen = update.state == "edge"
    val baseFlags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
      WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
      WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
      (if (allowOffscreen) WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS else 0) or
      (if (passthroughDepth > 0) WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE else 0)

    val existingParams = params
    val layout = existingParams ?: WindowManager.LayoutParams(
      windowWidth,
      windowHeight,
      windowType,
      baseFlags,
      PixelFormat.TRANSLUCENT,
    ).apply {
      title = "Cherry Phone Control"
      if (Build.VERSION.SDK_INT >= 30) {
        fitInsetsTypes = 0
        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
      }
    }
    layout.type = windowType
    layout.flags = baseFlags
    layout.width = windowWidth
    layout.height = windowHeight
    position(layout, bounds, update.state)

    return try {
      if (root == null) {
        windowManager.addView(view, layout)
        root = view
        params = layout
        if (animateEnter && ValueAnimator.areAnimatorsEnabled()) {
          view.alpha = 0f
          view.scaleX = 0.6f
          view.scaleY = 0.6f
          view.animate()
            .alpha(1f)
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(ENTER_MS)
            .setInterpolator(EASE_OUT)
            .start()
        }
      } else {
        windowManager.updateViewLayout(view, layout)
      }
      true
    } catch (_: RuntimeException) {
      detachView()
      false
    }
  }

  private fun buildSkeleton(
    view: CapsuleContainerView,
    update: Update,
    palette: Palette,
    innerMaxWidth: Int,
    innerHeight: Int,
  ) {
    view.removeAllViews()
    avatarView = null
    ringOverlay = null
    pillTextView = null
    barTitleView = null
    barSubtitleView = null
    applyOuterPadding(view, update.state)
    view.isClickable = update.state != "card"
    view.setOnClickListener(
      when (update.state) {
        "edge" -> View.OnClickListener {
          edgeTucked = false
          setIdleDimmed(false)
          current?.let { active -> applyUpdateNow(active.copy(state = if (active.voice || active.pauseOnTap) "ball" else "pill")) }
        }
        "ball" -> View.OnClickListener {
          setIdleDimmed(false)
          onAction(if (current?.pauseOnTap == true) "pause" else "listen")
        }
        "pill" -> View.OnClickListener {
          setIdleDimmed(false)
          onAction(if (current?.pauseOnTap == true) "pause" else "open")
        }
        else -> null
      },
    )

    val outerHolder = FrameLayout(windowContext).apply {
      clipChildren = false
      clipToPadding = false
    }

    val card = FrameLayout(windowContext).apply {
      isDuplicateParentStateEnabled = update.state != "card"
      elevation = dp(if (update.state == "edge") 4 else 8).toFloat()
      if (update.state == "pill") minimumWidth = dp(88)
      outlineProvider = ViewOutlineProvider.BACKGROUND
      clipToOutline = true
      if (Build.VERSION.SDK_INT >= 28) {
        outlineAmbientShadowColor = palette.shadow
        outlineSpotShadowColor = palette.shadow
      }
    }
    surfaceCard = card
    contentHost = outerHolder
    applyCardBackground(card, update, palette, innerHeight)

    when (update.state) {
      "edge" -> {
        card.addView(
          ChevronTabView(windowContext, dockOnRight, if (update.needUser) palette.warning else palette.accent),
          FrameLayout.LayoutParams(dp(12), dp(18), Gravity.CENTER),
        )
        outerHolder.addView(card, FrameLayout.LayoutParams(innerMaxWidth, innerHeight))
      }
      "ball" -> {
        card.addView(cherryLogoView(palette, false), FrameLayout.LayoutParams(dp(42), dp(42), Gravity.CENTER))
        outerHolder.addView(card, FrameLayout.LayoutParams(innerMaxWidth, innerHeight))
      }
      "pill" -> {
        // Running pill: NO stop button! Icon anchored to the docked edge + concise single-line status text.
        val row = LinearLayout(windowContext).apply {
          orientation = LinearLayout.HORIZONTAL
          gravity = Gravity.CENTER_VERTICAL
          val startPad = if (dockOnRight) dp(13) else dp(5)
          val endPad = if (dockOnRight) dp(5) else dp(13)
          setPadding(startPad, 0, endPad, 0)
        }
        val logoSlot = FrameLayout(windowContext).apply {
          addView(cherryLogoView(palette, update.needUser), FrameLayout.LayoutParams(dp(30), dp(30), Gravity.CENTER))
          val ring = createRing(update, palette)
          ringOverlay = ring
          addView(ring, FrameLayout.LayoutParams(dp(34), dp(34), Gravity.CENTER))
        }
        val detail = update.detail?.takeUnless(String::isBlank)
          ?: windowContext.getString(R.string.phone_control_capsule_label)
        val maxTextWidth = (innerMaxWidth - dp(5 + 34 + 8 + 13)).coerceAtLeast(dp(44))
        val textView = label(detail, 13.5f, if (update.needUser) palette.warning else palette.text, medium = true).apply {
          maxWidth = maxTextWidth
        }
        pillTextView = textView

        if (dockOnRight) {
          row.addView(
            textView,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
              .apply { marginEnd = dp(8) },
          )
          row.addView(logoSlot, LinearLayout.LayoutParams(dp(34), dp(34)))
        } else {
          row.addView(logoSlot, LinearLayout.LayoutParams(dp(34), dp(34)))
          row.addView(
            textView,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
              .apply { marginStart = dp(8) },
          )
        }
        card.addView(row, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.MATCH_PARENT))
        outerHolder.addView(card, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, innerHeight))
      }
      "card" -> {
        val row = LinearLayout(windowContext).apply {
          orientation = LinearLayout.HORIZONTAL
          gravity = Gravity.CENTER_VERTICAL
          setPadding(dp(8), 0, dp(8), 0)
        }
        val logoSlot = FrameLayout(windowContext).apply {
          addView(cherryLogoView(palette, update.needUser), FrameLayout.LayoutParams(dp(30), dp(30), Gravity.CENTER))
          val ring = createRing(update, palette)
          ringOverlay = ring
          addView(ring, FrameLayout.LayoutParams(dp(34), dp(34), Gravity.CENTER))
        }
        if (update.resumeOnTap) {
          logoSlot.contentDescription = windowContext.getString(R.string.phone_control_resume)
          logoSlot.setOnClickListener { onAction("user_done") }
          row.addView(logoSlot, LinearLayout.LayoutParams(dp(44), dp(44)))
        } else {
          val body = LinearLayout(windowContext).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            isClickable = true
            setOnClickListener { onAction("open") }
          }
          body.addView(logoSlot, LinearLayout.LayoutParams(dp(34), dp(34)))
          val titleText = windowContext.getString(R.string.phone_control_takeover_label)
          val subtitleText = update.detail?.takeUnless { it.isBlank() || it == titleText }
            ?: windowContext.getString(R.string.phone_control_capsule_label)
          val textColumn = LinearLayout(windowContext).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), 0, dp(8), 0)
          }
          val titleView = label(titleText, 13.5f, palette.text, medium = true)
          val subtitleView = label(subtitleText, 11.5f, palette.secondaryText, medium = false)
          barTitleView = titleView
          barSubtitleView = subtitleView
          textColumn.addView(titleView)
          textColumn.addView(subtitleView)
          body.addView(textColumn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
          row.addView(body, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f))
        }

        row.addView(
          borderlessStopButton(palette),
          LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(34)).apply { marginEnd = dp(4) },
        )
        val primary = primaryActionButton(
          checkNotNull(update.cardAction),
          if (update.confirming) "review_confirm" else "user_done",
          palette,
        )
        row.addView(primary, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(34)))
        val width = if (update.resumeOnTap) FrameLayout.LayoutParams.WRAP_CONTENT else FrameLayout.LayoutParams.MATCH_PARENT
        card.addView(row, FrameLayout.LayoutParams(width, FrameLayout.LayoutParams.MATCH_PARENT))
        outerHolder.addView(card, FrameLayout.LayoutParams(width, innerHeight))
      }
    }

    val outerWidth = if (update.state == "card" && !update.resumeOnTap) innerMaxWidth else FrameLayout.LayoutParams.WRAP_CONTENT
    view.addView(outerHolder, FrameLayout.LayoutParams(outerWidth, innerHeight))
  }

  private fun bindContent(
    view: CapsuleContainerView,
    update: Update,
    palette: Palette,
    innerMaxWidth: Int,
    innerHeight: Int,
  ) {
    surfaceCard?.let { card -> applyCardBackground(card, update, palette, innerHeight) }
    ringOverlay?.configure(
      spinning = update.busy && !update.needUser && !update.completed,
      breathing = update.needUser,
      completed = update.completed,
      arcColor = if (update.needUser) palette.warning else palette.accent,
      trackColor = if (update.needUser) palette.warningBorder else palette.accentTrack,
    )
    if (update.state == "pill") {
      val detail = update.detail?.takeUnless(String::isBlank)
        ?: windowContext.getString(R.string.phone_control_capsule_label)
      pillTextView?.apply {
        text = detail
        setTextColor(if (update.needUser) palette.warning else palette.text)
        maxWidth = (innerMaxWidth - dp(5 + 34 + 8 + 13)).coerceAtLeast(dp(44))
      }
    } else if (update.state == "card") {
      val titleText = windowContext.getString(R.string.phone_control_takeover_label)
      barTitleView?.text = titleText
      barSubtitleView?.text = update.detail?.takeUnless { it.isBlank() || it == titleText }
        ?: windowContext.getString(R.string.phone_control_capsule_label)
    }
    view.requestLayout()
  }

  private fun createRing(update: Update, palette: Palette): ProgressRingView =
    ProgressRingView(windowContext, dpFloat(2f), ringEpochMs).apply {
      configure(
        spinning = update.busy && !update.needUser && !update.completed,
        breathing = update.needUser,
        completed = update.completed,
        arcColor = if (update.needUser) palette.warning else palette.accent,
        trackColor = if (update.needUser) palette.warningBorder else palette.accentTrack,
      )
    }

  private fun setAvatarFrame(update: Update): Boolean {
    val view = avatarView ?: return false
    val data = (if (idleDimmed) update.sleepingAvatar else null) ?: update.avatar ?: return false
    val bitmap = runCatching { phoneAvatar(data, dp(48)) }.getOrNull() ?: return false
    view.setImageBitmap(bitmap)
    if (ValueAnimator.areAnimatorsEnabled()) {
      view.scaleX = 0.88f
      view.scaleY = 0.88f
      view.animate().scaleX(1f).scaleY(1f).setDuration(FADE_MS).start()
    }
    return true
  }

  private fun cherryLogoView(palette: Palette, warning: Boolean): View {
    val image = ImageView(windowContext)
    avatarView = image
    if (current?.let(::setAvatarFrame) == true) return image
    avatarView = null
    val icon = appIcon
    return if (icon != null) {
      ImageView(windowContext).apply {
        setImageDrawable(icon)
        scaleType = ImageView.ScaleType.CENTER_CROP
        outlineProvider = object : ViewOutlineProvider() {
          override fun getOutline(view: View, outline: Outline) {
            outline.setOval(0, 0, view.width, view.height)
          }
        }
        clipToOutline = true
      }
    } else {
      View(windowContext).apply {
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(if (warning) palette.warning else palette.accent)
        }
      }
    }
  }

  private fun updateAccessibility(view: CapsuleContainerView, update: Update) {
    val desc = buildString {
      val label = if (update.state == "ball" && update.pauseOnTap) R.string.phone_control_pause else R.string.phone_control_capsule_label
      append(windowContext.getString(label))
      update.detail?.takeUnless(String::isBlank)?.let { append(": ").append(it) }
    }
    view.contentDescription = if (update.state == "card") null else desc
    view.accessibilityDelegate = if (update.state == "card") null else object : View.AccessibilityDelegate() {
      override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(host, info)
        info.addAction(AccessibilityNodeInfo.AccessibilityAction(ACTION_SWAP_SIDE, "Move to other side"))
      }
      override fun performAccessibilityAction(host: View, action: Int, args: Bundle?): Boolean {
        if (action == ACTION_SWAP_SIDE) {
          dockOnRight = !dockOnRight
          persistDock()
          builtState = null
          current?.let { renderAndAttach(it, animateEnter = false) }
          return true
        }
        return super.performAccessibilityAction(host, action, args)
      }
    }
  }

  private fun scheduleIdleDim(update: Update) {
    mainHandler.removeCallbacks(idleDimRunnable)
    if (update.state == "card" || update.needUser || update.pauseOnTap) {
      setIdleDimmed(false)
      return
    }
    mainHandler.postDelayed(idleDimRunnable, IDLE_DIM_MS)
  }

  private fun setIdleDimmed(dimmed: Boolean) {
    if (idleDimmed == dimmed) return
    idleDimmed = dimmed
    current?.takeIf { it.state == "ball" }?.let(::setAvatarFrame)
    val target = if (dimmed) 0.52f else 1f
    alphaAnimator?.cancel()
    if (!ValueAnimator.areAnimatorsEnabled()) {
      applySurfaceIdleAlpha(target)
      return
    }
    alphaAnimator = ValueAnimator.ofFloat(surfaceAlphaProgress, target).apply {
      duration = FADE_MS
      addUpdateListener { applySurfaceIdleAlpha(it.animatedValue as Float) }
      start()
    }
  }

  /** Dims the pill backdrop and text while keeping the Cherry logo and progress ring at 100% opacity. */
  private fun applySurfaceIdleAlpha(progress: Float) {
    surfaceAlphaProgress = progress
    val bgAlpha = (progress * 255f).roundToInt().coerceIn(0, 255)
    surfaceCard?.background?.mutate()?.alpha = bgAlpha
    pillTextView?.alpha = (0.45f + 0.55f * progress).coerceIn(0f, 1f)
  }

  private fun applyTouchableFlag() {
    val view = root ?: return
    val layout = params ?: return
    val desired = if (passthroughDepth > 0) {
      layout.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
    } else {
      layout.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv()
    }
    if (desired == layout.flags) return
    layout.flags = desired
    if (view.isAttachedToWindow) runCatching { windowManager.updateViewLayout(view, layout) }
  }

  private fun applyOuterPadding(view: CapsuleContainerView, state: String) {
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

  private fun targetX(bounds: Rect, state: String): Int {
    val padX = dp(SHADOW_PAD_X_DP)
    if (state == "card") return 0
    val screenW = fullScreenWidth()
    val insetStart = bounds.left.coerceAtLeast(0)
    val insetEnd = (screenW - bounds.right).coerceAtLeast(0)
    if (state == "edge") {
      return if (dockOnRight) insetEnd else insetStart
    }
    val edgeMargin = (dp(10) - padX).coerceAtLeast(0)
    return if (dockOnRight) insetEnd + edgeMargin else insetStart + edgeMargin
  }

  @Suppress("DEPRECATION")
  private fun fullScreenWidth(): Int = if (Build.VERSION.SDK_INT >= 30) {
    windowManager.currentWindowMetrics.bounds.width()
  } else {
    android.graphics.Point().also(windowManager.defaultDisplay::getSize).x
  }

  private fun position(layout: WindowManager.LayoutParams, bounds: Rect, state: String) {
    val availableHeight = (bounds.height() - layout.height).coerceAtLeast(0)
    if (state == "card") {
      layout.gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
      layout.x = 0
      layout.y = bounds.top + (availableHeight * barYFraction).roundToInt()
      return
    }
    layout.gravity = Gravity.TOP or (if (dockOnRight) Gravity.RIGHT else Gravity.LEFT)
    layout.x = targetX(bounds, state)
    val fraction = if (current?.pauseOnTap == true && !prefs.contains(KEY_DOCK_Y)) barYFraction else dockY
    layout.y = bounds.top + (availableHeight * fraction).roundToInt()
  }

  private fun repositionCurrent() {
    val view = root ?: return
    val layout = params ?: return
    val active = current ?: return
    if (dragging || !view.isAttachedToWindow) return
    position(layout, safeBounds(includeIme = true), active.state)
    runCatching { windowManager.updateViewLayout(view, layout) }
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

  private fun borderlessStopButton(palette: Palette): TextView =
    label(windowContext.getString(R.string.phone_control_stop), 13f, palette.secondaryFg, medium = false).apply {
      gravity = Gravity.CENTER
      minWidth = dp(44)
      setPadding(dp(10), 0, dp(10), 0)
      val mask = GradientDrawable().apply {
        setColor(Color.WHITE)
        cornerRadius = dp(17).toFloat()
      }
      background = RippleDrawable(ColorStateList.valueOf(palette.ripple), null, mask)
      setOnClickListener { onAction("stop") }
    }

  private fun primaryActionButton(textId: Int, action: String, palette: Palette): TextView =
    label(windowContext.getString(textId), 12.5f, palette.primaryFg, medium = true).apply {
      gravity = Gravity.CENTER
      minWidth = dp(52)
      setPadding(dp(12), 0, dp(12), 0)
      val fill = GradientDrawable().apply {
        setColor(palette.primaryBg)
        cornerRadius = dp(17).toFloat()
      }
      background = RippleDrawable(ColorStateList.valueOf(palette.primaryRipple), fill, null)
      setOnClickListener { onAction(action) }
    }

  private fun applyCardBackground(view: View, update: Update, palette: Palette, innerHeight: Int) {
    val hairline = max(1, dpFloat(0.5f).roundToInt())
    val strokeWidth = if (update.needUser) dp(1) else hairline
    val surface = GradientDrawable().apply {
      setColor(if (update.needUser && update.state == "card") palette.warningSurface else palette.surface)
      setStroke(strokeWidth, if (update.needUser) palette.warningBorder else palette.border)
      if (update.state == "edge") {
        val radius = innerHeight / 2f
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
    applySurfaceIdleAlpha(if (idleDimmed && update.state != "card" && !update.needUser) 0.52f else 1f)
  }

  private fun isDarkMode(): Boolean =
    (windowContext.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

  private fun palette(dark: Boolean): Palette = if (dark) {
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
      secondaryFg = 0xFF525252.toInt(),
      ripple = 0x1A000000,
      primaryRipple = 0x33FFFFFF,
      shadow = 0x38000000,
    )
  }

  private fun persistDock() {
    prefs.edit()
      .putBoolean(KEY_DOCK_RIGHT, dockOnRight)
      .putFloat(KEY_DOCK_Y, dockY)
      .putFloat(KEY_BAR_Y, barYFraction)
      .apply()
  }

  private fun cancelSnapAnimation() {
    snapAnimator?.cancel()
    snapAnimator = null
  }

  private fun animateSnapTo(view: CapsuleContainerView, layout: WindowManager.LayoutParams, endX: Int, onDone: () -> Unit) {
    cancelSnapAnimation()
    val startX = layout.x
    if (startX == endX || !ValueAnimator.areAnimatorsEnabled()) {
      layout.x = endX
      if (view.isAttachedToWindow) runCatching { windowManager.updateViewLayout(view, layout) }
      onDone()
      return
    }
    snapAnimator = ValueAnimator.ofInt(startX, endX).apply {
      duration = SNAP_DURATION_MS
      interpolator = DecelerateInterpolator(2f)
      var cancelled = false
      addUpdateListener { anim ->
        if (!view.isAttachedToWindow) {
          anim.cancel()
          return@addUpdateListener
        }
        layout.x = anim.animatedValue as Int
        runCatching { windowManager.updateViewLayout(view, layout) }
      }
      addListener(object : AnimatorListenerAdapter() {
        override fun onAnimationCancel(animation: Animator) {
          cancelled = true
        }

        override fun onAnimationEnd(animation: Animator) {
          if (snapAnimator === animation) snapAnimator = null
          if (cancelled || appInForeground || current == null || root !== view || !view.isAttachedToWindow) return
          onDone()
        }
      })
      start()
    }
  }

  @Suppress("DEPRECATION")
  private fun safeBounds(includeIme: Boolean): Rect {
    val rect = if (Build.VERSION.SDK_INT >= 30) {
      val metrics = windowManager.currentWindowMetrics
      val insets = metrics.windowInsets.getInsetsIgnoringVisibility(
        WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
      )
      Rect(
        insets.left,
        insets.top + dp(6),
        metrics.bounds.width() - insets.right,
        metrics.bounds.height() - insets.bottom - dp(6),
      )
    } else {
      val size = android.graphics.Point().also(windowManager.defaultDisplay::getSize)
      Rect(0, dp(24), size.x, size.y - dp(24))
    }
    if (includeIme) {
      val ime = imeTopPx
      if (ime != null && ime - dp(8) < rect.bottom) {
        rect.bottom = (ime - dp(8)).coerceAtLeast(rect.top + dp(56))
      }
    }
    return rect
  }

  private fun dp(value: Int): Int = (value * windowContext.resources.displayMetrics.density).roundToInt()
  private fun dpFloat(value: Float): Float = value * windowContext.resources.displayMetrics.density

  private class ChevronTabView(
    context: Context,
    private val dockRight: Boolean,
    color: Int,
  ) : View(context) {
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = 2f * context.resources.displayMetrics.density
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
      this.color = color
    }
    private val chevronPath = Path()

    override fun onDraw(canvas: Canvas) {
      val cx = width / 2f
      val cy = height / 2f
      val dx = width * 0.22f
      val dy = height * 0.22f
      chevronPath.reset()
      if (dockRight) {
        chevronPath.moveTo(cx + dx, cy - dy)
        chevronPath.lineTo(cx - dx, cy)
        chevronPath.lineTo(cx + dx, cy + dy)
      } else {
        chevronPath.moveTo(cx - dx, cy - dy)
        chevronPath.lineTo(cx + dx, cy)
        chevronPath.lineTo(cx - dx, cy + dy)
      }
      canvas.drawPath(chevronPath, strokePaint)
    }
  }

  private class ProgressRingView(
    context: Context,
    strokePx: Float,
    private val epochMs: Long,
  ) : View(context) {
    private val arcPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = strokePx
      strokeCap = Paint.Cap.ROUND
    }
    private val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = strokePx
    }
    private val checkBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.FILL
    }
    private val checkPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = strokePx * 0.85f
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
      color = Color.WHITE
    }
    private val oval = RectF()
    private val checkPath = Path()
    private var spinning = false
    private var breathing = false
    private var completed = false
    private var breathAlpha = 255
    private var animator: ValueAnimator? = null

    fun configure(spinning: Boolean, breathing: Boolean, completed: Boolean, arcColor: Int, trackColor: Int) {
      this.spinning = spinning
      this.breathing = breathing
      this.completed = completed
      arcPaint.color = arcColor
      trackPaint.color = trackColor
      checkBgPaint.color = arcColor
      checkPaint.color = Color.WHITE
      visibility = if (spinning || breathing || completed) VISIBLE else INVISIBLE
      updateAnimator()
      invalidate()
    }

    private fun updateAnimator() {
      animator?.cancel()
      animator = null
      if (!isAttachedToWindow || !ValueAnimator.areAnimatorsEnabled()) {
        breathAlpha = 255
        return
      }
      if (spinning) {
        animator = ValueAnimator.ofFloat(0f, 1f).apply {
          duration = RING_ROTATION_MS
          repeatCount = ValueAnimator.INFINITE
          interpolator = LinearInterpolator()
          addUpdateListener { invalidate() }
          start()
        }
      } else if (breathing) {
        animator = ValueAnimator.ofInt(115, 255).apply {
          duration = 700L
          repeatCount = ValueAnimator.INFINITE
          repeatMode = ValueAnimator.REVERSE
          addUpdateListener {
            breathAlpha = it.animatedValue as Int
            invalidate()
          }
          start()
        }
      }
    }

    override fun onAttachedToWindow() {
      super.onAttachedToWindow()
      updateAnimator()
    }

    override fun onDetachedFromWindow() {
      animator?.cancel()
      animator = null
      super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
      val inset = arcPaint.strokeWidth / 2f
      oval.set(inset, inset, width - inset, height - inset)
      when {
        spinning -> {
          canvas.drawOval(oval, trackPaint)
          val startAngle = if (ValueAnimator.areAnimatorsEnabled()) {
            -90f + (((SystemClock.uptimeMillis() - epochMs) % RING_ROTATION_MS).toFloat() / RING_ROTATION_MS) * 360f
          } else -90f
          canvas.drawArc(oval, startAngle, 105f, false, arcPaint)
        }
        breathing -> {
          arcPaint.alpha = breathAlpha
          canvas.drawOval(oval, arcPaint)
          arcPaint.alpha = 255
        }
        completed -> {
          canvas.drawOval(oval, arcPaint)
          // High-contrast solid green badge with crisp white checkmark anchored at bottom-right.
          val badgeR = (minOf(width, height) * 0.22f).coerceAtLeast(4f)
          val bx = width - badgeR - arcPaint.strokeWidth * 0.25f
          val by = height - badgeR - arcPaint.strokeWidth * 0.25f
          canvas.drawCircle(bx, by, badgeR, checkBgPaint)
          checkPath.reset()
          checkPath.moveTo(bx - badgeR * 0.44f, by + badgeR * 0.04f)
          checkPath.lineTo(bx - badgeR * 0.10f, by + badgeR * 0.36f)
          checkPath.lineTo(bx + badgeR * 0.46f, by - badgeR * 0.30f)
          canvas.drawPath(checkPath, checkPaint)
        }
      }
    }
  }

  private inner class CapsuleContainerView(context: Context) : FrameLayout(context) {
    private val slop = ViewConfiguration.get(context).scaledTouchSlop
    private var startRawX = 0f
    private var startRawY = 0f
    private var startLeft = 0
    private var startTop = 0

    init {
      clipChildren = false
      clipToPadding = false
    }

    // Keep the accessibility window stable during a full-display screenshot.
    override fun dispatchDraw(canvas: Canvas) {
      if (!concealed) super.dispatchDraw(canvas)
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
      PhoneControlAccessibilityService.lastCherryOverlayTouchAt = event.eventTime
      if (event.actionMasked == MotionEvent.ACTION_DOWN) {
        setIdleDimmed(false)
        current?.let(::scheduleIdleDim)
      }
      return super.dispatchTouchEvent(event)
    }

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
      if (event.actionMasked == MotionEvent.ACTION_DOWN) {
        cancelSnapAnimation()
        startRawX = event.rawX
        startRawY = event.rawY
        val loc = IntArray(2)
        getLocationOnScreen(loc)
        startLeft = loc[0]
        startTop = params?.y ?: loc[1]
        dragging = false
      }
      return event.actionMasked == MotionEvent.ACTION_MOVE && exceedsSlop(event)
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
      val layout = params ?: return super.onTouchEvent(event)
      val active = current ?: return super.onTouchEvent(event)
      when (event.actionMasked) {
        MotionEvent.ACTION_MOVE -> if (dragging || exceedsSlop(event)) {
          val bounds = safeBounds(includeIme = true)
          if (!dragging) {
            dragging = true
            isPressed = false
            if (active.state != "card") {
              layout.gravity = Gravity.TOP or Gravity.LEFT
              layout.x = startLeft
              layout.y = startTop
            }
          }
          if (active.state == "card") {
            // Vertical-only drag for centered takeover bar.
            layout.gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            layout.x = 0
            layout.y = (startTop + (event.rawY - startRawY).roundToInt())
              .coerceIn(bounds.top, (bounds.bottom - layout.height).coerceAtLeast(bounds.top))
          } else {
            layout.x = (startLeft + (event.rawX - startRawX).roundToInt())
              .coerceIn(bounds.left, (bounds.right - layout.width).coerceAtLeast(bounds.left))
            layout.y = (startTop + (event.rawY - startRawY).roundToInt())
              .coerceIn(bounds.top, (bounds.bottom - layout.height).coerceAtLeast(bounds.top))
          }
          if (isAttachedToWindow) runCatching { windowManager.updateViewLayout(this, layout) }
          return true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (dragging) {
          dragging = false
          val bounds = safeBounds(includeIme = true)
          val travel = (bounds.height() - layout.height).coerceAtLeast(1)
          if (active.state == "card") {
            barYFraction = ((layout.y - bounds.top).toFloat() / travel).coerceIn(0f, 1f)
            persistDock()
            pendingUpdate?.let { queued ->
              pendingUpdate = null
              applyUpdateNow(queued)
            }
          } else {
            val nextRight = (layout.x + layout.width / 2) >= bounds.centerX()
            val sideChanged = nextRight != dockOnRight
            dockOnRight = nextRight
            dockY = ((layout.y - bounds.top).toFloat() / travel).coerceIn(0f, 1f)
            persistDock()
            val effective = pendingUpdate ?: active
            val shouldTuck =
              (effective.state == "pill" || effective.state == "ball") &&
                !effective.needUser &&
                !effective.confirming &&
                (event.rawX <= bounds.left + dp(12) || event.rawX >= bounds.right - dp(12))
            if (shouldTuck) {
              edgeTucked = true
              val tucked = effective.copy(state = "edge")
              pendingUpdate = null
              applyUpdateNow(tucked)
            } else {
              val padX = dp(SHADOW_PAD_X_DP)
              val edgeMargin = (dp(10) - padX).coerceAtLeast(0)
              val targetLeft = if (active.state == "edge") {
                if (dockOnRight) bounds.right - layout.width else bounds.left
              } else {
                if (dockOnRight) bounds.right - layout.width - edgeMargin else bounds.left + edgeMargin
              }
              animateSnapTo(this, layout, targetLeft) {
                val latest = pendingUpdate ?: current
                pendingUpdate = null
                if (latest != null) {
                  if (sideChanged) builtState = null
                  applyUpdateNow(latest)
                }
              }
            }
          }
          return true
        }
      }
      return super.onTouchEvent(event) || event.actionMasked == MotionEvent.ACTION_DOWN
    }

    private fun exceedsSlop(event: MotionEvent): Boolean =
      abs(event.rawX - startRawX) > slop || abs(event.rawY - startRawY) > slop
  }

  companion object {
    private val STATES = setOf("edge", "ball", "pill", "card")
    private const val PREFS_NAME = "phone_control_capsule_dock"
    private const val KEY_DOCK_RIGHT = "dockRight"
    private const val KEY_DOCK_Y = "dockY"
    private const val KEY_BAR_Y = "barY"
    private const val SHADOW_PAD_X_DP = 8
    private const val SHADOW_PAD_TOP_DP = 6
    private const val SHADOW_PAD_BOTTOM_DP = 10
    private const val SNAP_DURATION_MS = 220L
    private const val RING_ROTATION_MS = 1_200L
    private const val TEXT_THROTTLE_MS = 1_500L
    private const val IDLE_DIM_MS = 3_000L
    private const val FADE_MS = 400L
    private const val ENTER_MS = 220L
    private const val ACTION_SWAP_SIDE = 0x504399
    private val EASE_OUT = PathInterpolator(0f, 0f, 0.2f, 1f)

    private fun createApplicationOverlayHost(appContext: Context): Pair<Context, WindowManager> {
      val ctx = if (Build.VERSION.SDK_INT >= 30) {
        val defaultDisplay = appContext.getSystemService(DisplayManager::class.java)?.getDisplay(Display.DEFAULT_DISPLAY)
        if (defaultDisplay != null) {
          appContext.createDisplayContext(defaultDisplay)
            .createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null)
        } else appContext
      } else appContext
      val wm = ctx.getSystemService(WindowManager::class.java)
      return ctx to wm
    }
  }
}
