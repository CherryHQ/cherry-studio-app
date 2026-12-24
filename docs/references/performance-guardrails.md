# Performance Guardrails

Cherry Mobile targets **120Hz (`8.33ms`/frame)** on flagship Android and iOS devices. Once a page or
overlay finishes its initial mount, interactions (keyboard open/close, drawer drag, tab switch,
list scroll) must never trigger full-tree React re-renders, unapproved per-frame Fabric Yoga
relayouts, or redundant GPU shader re-evaluations.

## 1. Frame Budget & Animation Rules

- **GPU-only hot paths**: Keyboard open/close, drawer slide, scroll-linked chrome, and overlay
  transitions may animate only `transform` and `opacity` inside `useAnimatedStyle`.
- **Zero layout properties on keyboard/drawer signals**: Never return dynamic `height`, `width`,
  `minHeight`, `maxHeight`, `top`, `bottom`, `left`, `right`, `margin*`, `padding*`, `gap`,
  `display`, `position`, `flex`, `flexGrow`, or `flexShrink` from a `useAnimatedStyle` that reads
  `keyboardHeight`, `keyboardProgress`, `dockLift`, `bottomClearance`, `bottomY`, `maxY`,
  `drawerProgress`, `liveDockHeight`, or `sheetOffset` (including member reads or derived aliases).
- **Dynamic conditional branches are disallowed**: Do not toggle different static layout literals
  across conditional branches inside `useAnimatedStyle` (for example,
  `bottomY.get() > 0 ? { display: 'flex' } : { display: 'none' }`).
- **Split static layout from motion**: Put static or settled padding/size in its own
  `useAnimatedStyle` (or static style), and apply `transform`/`opacity` in a separate animated
  view. For centered content inside a `LiquidBackdropHostView`, shrink-wrap the translated child so
  its motion does not invalidate full-screen bounds and wake top header blur layers.
- **Keep visibility toggles off `display`**: Hide/show animated controls using GPU `opacity` plus a
  threshold `useAnimatedReaction` updating `pointerEvents` and accessibility props only when the
  boolean actually flips.
- **Mount expensive clip hooks conditionally**: Overlay popovers and sheets that measure or clip
  against viewport bounds (such as `usePanelClip`) must live in a child component mounted only while
  visible so closed overlays execute zero worklets during keyboard or scroll frames.
- **Pin `Composer.Editor` field height & keep one animated style mounted**: Keep a single
  `fieldFrameStyle` mounted across resting and expanded states, explicitly clearing `height: undefined`
  when expanded and `bottom: undefined` when resting so Reanimated never retains stale native layout
  props. Pin resting `height` to the measured draft height and hold target width (`left`/`right`)
  through open/close while gliding the field horizontally via GPU `translateX`. On Android, hold
  snapped `morphFrame` height across both open and close (zero per-frame Yoga relayouts and zero
  `LiquidGlassSurfaceView` resizing) while driving smooth GPU `translateY`/`scale`/`opacity` reveal
  and collapse on the surface, content, and counter-shifted toolbar.
- **Keep `ComposerExpansion` layout steady during keyboard flight**: Only commit
  `ComposerExpansionSpacer` height at settled keyboard endpoints (or once at keyboard dismissal
  departure while staying expanded); hold the spacer constant mid-flight and pin the sheet top edge
  plus toolbar on the GPU via `keyboardFlightDelta` and opaque overlay crossfades. Keep
  presentation-gated `useAnimatedStyle` worklets driven by UI-thread `isPresentedSignal` (and keep
  `ComposerExpansionSpacer` mounted at height `0`) so collapse completion never races React unmount
  against GPU `sheetOffset`.
- **Documented layout exception**: `packages/ui/src/components/drawer/use-branch-canvas.ts`
  reflows branch row width only when `branchedRowCount > 0` and scroll crosses depth boundaries.
  It remains an explicit exception until replaced with a pure-transform alternative and must stay
  within the 120Hz drawer scroll budget.

## 2. Page & Component Keep-Alive Contract

- **Visited root tabs preserve JS state and detach native Android Fragments**: `MainTabsNavigator`
  must set `detachInactiveScreens={Platform.OS === 'android'}` alongside lazy mounting so Android
  detaches inactive tab Fragments from `ViewRootImpl` instead of keeping them attached as
  `View.INVISIBLE` (which inflates `dispatchWindowInsetsAnimationProgress` and focus scans), while
  Expo Router keeps visited React trees and state alive.
- **Overlay sidebar warms up once and stays mounted**: `Sidebar` uses `DeferredOverlaySidebar` to
  mount after startup cover dismissal and keeps the tree alive across open/close transitions.
- **No clipping teardown on overlay drawer**: The `react-native-drawer-layout` patch must keep
  `removeClippedSubviews={false}` and `collapsable={false}` on the native content wrapper so
  horizontal drawer slides never flatten/unflatten views or drop textures.
- **Fine-grained subscriptions and memoized rows**:
  - Subscribe to drawer presence (`useSidebarPresence`), selection, and chat focus at leaf
    boundaries rather than wrapping whole lists or navigators.
  - Wrap catalog containers and rows (`SidebarRecents`, `SidebarDesktopSource`,
    `SidebarConversationList`, `SidebarAgentGroup`) in `React.memo`.
  - Memoize header/footer/disclosure JSX elements passed into memoized list components (including
    `remoteHeader` in `SidebarDesktopSource` and `RemoteSidebarList` in `SidebarRecents`) so parent
    state flips or unrelated connection updates do not allocate fresh element references and cascade
    re-renders through every `<Svg>` avatar row.

## 3. Android `LiquidMaterial` GPU Contract

- **Single-node HWUI rendering (no double-FBO compositing layers)**: On Android 17 (API 37, Skia
  Vulkan), wrapping a `RenderEffect`/`RuntimeShader` `RenderNode` inside a second
  `setUseCompositingLayer(true, null)` `RenderNode` creates a double offscreen layer pass on every
  dirty frame and causes GPU/swap stalls (`build-370` measured `+10ms` GPU and `8–17ms`
  `queueBuffer` waits on `M610BB`). Both `LiquidGlassSurfaceView` and `LiquidEdgeBlurView` must
  draw their effect `RenderNode` directly onto the canvas.
- **Motion/scroll resampling throttle with debounced settle refresh**: Separate hard re-records
  (size, scale, effect changes, missing DisplayList) from soft re-records (`backdropGeneration`,
  `dx`, `dy`). Throttle soft re-records to `RESAMPLE_THROTTLE_MS` (`48ms`) and schedule a debounced
  settle refresh (`SETTLE_REFRESH_DELAY_MS = 64ms`) so high-frequency 120Hz scroll/keyboard frames
  reuse the previous DisplayList while settled frames snap crisp.
- **Zero chromatic dispersion on frosted/tinted surfaces**: `LiquidGlassSurfaceView` enables
  multi-tap chromatic `dispersion` only for `materialVariant == "clear"` (`0f` for `frosted`/`tinted`).
- **Draw-mode invalidation on AGSL fallback**: Both `LiquidGlassSurfaceView` and
  `LiquidEdgeBlurView` track `lastDrawMode` (`0 = none`, `1 = agsl`, `2 = api31`) and invalidate
  effects and sample caches whenever the active draw mode changes (e.g., if a process-wide AGSL
  shader compile failure triggers API 31 fallback mid-session).
- **Lifecycle cleanup**: Call `cancelSettleRefresh()`, call `discardDisplayList()` on effect
  nodes, and reset `lastDrawMode = 0` in **both** `onDetachedFromWindow()` and when `effectEnabled`
  becomes `false`.
- **Consistent `0.5x` downsampling**: `LiquidGlassSurfaceView` must downsample blurred surfaces
  (`blurRadiusDp >= 4f && minOf(w, h) >= 24f * density`) consistently to `0.5f`. Do not gate
  downsampling on an area threshold such as `200f * 100f` that causes mid-animation `1.0x <-> 0.5x`
  resolution jumps and `RenderEffect` rebuilds on the composer.
- **Edge blur scale**: `LiquidEdgeBlurView` samples its dual-pass nodes at `WEAK_SCALE` (`0.5f`) /
  `STRONG_SCALE` (`0.25f`) on API 33+ and `API31_SCALE` (`0.35f`) on API 31–32 to reduce VRAM.
- **Registry caching & shared throttled invalidation**: `LiquidBackdropRegistry` keeps
  `computeRelativeOffset`, `hasVisibleAlpha`, and zero-allocation reverse-scan active host
  resolution with an intra-frame cache window (`ACTIVE_HOST_CACHE_WINDOW_MS`).
  `LiquidBackdropHostView` throttles both `scrollChangedListener` (with a `2px` deadband) and
  `onDescendantInvalidated` through a shared `BACKDROP_NOTIFY_THROTTLE_MS` (`48ms`) cooldown and
  debounced `backdropSettleRunnable` (`64ms`), notifying only consumers whose sampling bounds
  intersect the dirty region while keeping first-frame recording (`!hasDisplayList()`) unthrottled.
- **Platform-split `ScrollViewWithBottomPadding` `animatedProps`**:
  `patches/react-native-keyboard-controller@1.23.1.patch` targets `animatedProps` exclusively to
  `ReanimatedClippingScrollView` on Android (returning only `{ contentInsetBottom, contentInsetTop }`)
  and to `ScrollViewComponent` on iOS, eliminating redundant per-frame Android Fabric scroll prop
  commits during keyboard animation.

## 4. Automated Enforcement (CI & Mandatory Oxlint)

All 5 performance contract suites below are registered in `APP_CONTRACT_RULES` inside
`scripts/changedChecks.ts` so ordinary PR CI (`--contracts-only`) always executes them when their
owning JS/TS or Kotlin sources change.

| Guardrail | Mechanism | Scope / Protection |
| --- | --- | --- |
| Dynamic layout properties in `useAnimatedStyle` (including `display`, `position`, `flex`, `flexGrow`, `flexShrink`, and dynamic conditional branches) | `cherry-motion/no-layout-animated-style` | `error`, cannot be suppressed (`cherry-motion/` prefix in `PRODUCTION_MANDATORY_RULES`) |
| Layout properties paired with keyboard/drawer/dock signals (direct, member access, or derived local alias) in `useAnimatedStyle` | `cherry-motion/no-keyboard-layout-animated-style` | `error`, cannot be suppressed; only 4 explicit sheet/clip primitives exempted |
| `ComposerClearance` padding isolation, shrink-wrapped motion & `-0` normalization; `ComposerEditor` single animated style & Android snap; `ComposerExpansion` settled `extraHeight` | `composer-dock.test.tsx`, `composer-editor.test.tsx`, `composer-expansion.test.tsx` | Jest unit tests wired in `APP_CONTRACT_RULES` |
| `DockedPanel` GPU handle opacity, reaction-synced touch/a11y & conditional `usePanelClip` | `packages/ui/src/components/docked-panel/__tests__/docked-panel.test.tsx` | Jest unit test wired in `APP_CONTRACT_RULES` |
| Android `LiquidMaterial` single-node rendering, resample/scroll throttling, frosted dispersion off, per-method lifecycle cleanup, `lastDrawMode`, `0.5x` scale, zero-alloc host cache, scroll intersection culling | `packages/ui/src/components/surface/surface-frame/__tests__/androidLiquidMaterialContract.test.ts` | Jest contract test wired in `APP_CONTRACT_RULES` |
| Tab/drawer keep-alive (JSX prop check, comment-stripped) & local/remote sidebar memoization | `src/frontend/appShell/sidebar/__tests__/sidebarKeepAliveContract.test.ts`, `drawerNativePatch.test.ts` | Jest contract tests wired in `APP_CONTRACT_RULES` |

## 5. Real-Device Verification Thresholds (120Hz)

For performance-sensitive PRs touching `composer`, `drawer`, `navigationShell`, `docked-panel`, or
`modules/liquid-material`, capture `adb shell dumpsys gfxinfo com.cherryai.cherrystudio_app framestats`
and `atrace -a com.cherryai.cherrystudio_app gfx view wm input sched` on a 120Hz Android release build.
Note that `setUseCompositingLayer(true, null)` requests a hardware layer, but does not by itself
prove zero shader execution — always verify GPU time, `drawLayer` redraw count, and layer/VRAM
overhead on device:

| Scenario | 120Hz Deadline Miss (`> 8.33ms`) | Legacy Jank (`> 16.6ms`) | p90 Frame Time | Key Trace Check |
| --- | --- | --- | --- | --- |
| Empty conversation: open/close input | `< 10%` | `< 5%` | `< 10ms` | Zero `UPDATE_STATE` per-frame Yoga commits during `insets_animation`; zero top-header `drawLayer` wakeups |
| Populated conversation: open/close input | `< 20%` | `< 10%` | `< 14ms` | No `1.0x <-> 0.5x` composer `LiquidGlassSurface` layer switch |
| Left drawer open/close drag | `< 10%` | `< 5%` | `< 10ms` | Minimal/zero `LiquidGlassSurface` / `LiquidEdge*` re-recording during horizontal slide |
| Left drawer scroll | `< 20%` | `< 10%` | `< 12ms` | Bounded `OpsTask` and GPU frame time under continuous scroll |
