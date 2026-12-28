# Performance Guardrails

Cherry Mobile targets **120Hz (`8.33ms`/frame)** on flagship Android and iOS devices. Once a page or
overlay finishes its initial mount, interactions (keyboard open/close, drawer drag, tab switch,
list scroll) must never trigger full-tree React re-renders, unapproved per-frame Fabric Yoga
relayouts, or redundant GPU shader re-evaluations.

## 1. Frame Budget & Animation Invariants

Oxlint bans dynamic layout properties and keyboard/drawer layout animations in `useAnimatedStyle`
outside [motionExemptions.ts](../../scripts/oxlint/motionExemptions.ts). Keep these structural
invariants:

- **Single authority for coupled geometry**: Geometry and insets that settle together at interaction
  endpoints (for example, `Composer.Editor`'s `fieldFrameStyle`, resting height, and Android snapped
  `morphFrame`, or `ComposerExpansion`'s `isPresentedSignal` and `ComposerExpansionSpacer`) must be
  driven by one UI-thread signal rather than split across UI-thread styles and JS `style` props.
- **Split static layout from GPU motion**: Place static/settled layout in its own animated style (or
  static style) and `transform`/`opacity` on a separate animated view. Shrink-wrap centered content
  inside `LiquidBackdropHostView` so translation does not wake full-screen header blur layers.
- **Mount clip hooks only while open**: Viewport-measuring overlay hooks (such as `usePanelClip`)
  must mount inside an open-only child so closed overlays run zero worklets.
- **Keep visibility toggles off `display`**: Toggle visibility with GPU `opacity` plus a threshold
  `useAnimatedReaction` updating `pointerEvents` and accessibility props only on boolean flips.
- **Tracked layout exception**: `packages/ui/src/components/drawer/use-branch-canvas.ts` remains
  exempted until replaced by a pure-transform alternative within the 120Hz budget.

## 2. Page & Component Keep-Alive Invariants

- **Visited root tabs**: `MainTabsNavigator` keeps `detachInactiveScreens={Platform.OS === 'android'}`
  so Android detaches inactive Fragments while Expo Router preserves JS state.
- **Overlay sidebar**: `Sidebar` mounts once via `DeferredOverlaySidebar` and keeps
  `removeClippedSubviews={false}` and `collapsable={false}` in the `react-native-drawer-layout`
  patch.
- **Leaf subscriptions & stable identities**: Keep high-frequency subscriptions (drawer presence,
  selection, composer editing state, route state) at leaf/observer boundaries, keep list rows
  memoized, and preserve component identity across same-entity transitions (such as draft-to-session
  handoff).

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

## 4. Automated Enforcement (Mandatory Oxlint & CI Gates)

| Guardrail | Mechanism |
| --- | --- |
| Layout & keyboard-signal `useAnimatedStyle` (including destructured `useReanimatedKeyboardAnimation`) + stale exemption guard | `cherry-motion/no-layout-animated-style`, `cherry-motion/no-keyboard-layout-animated-style` (non-suppressible), [cherryUiPlugin.test.ts](../../scripts/oxlint/__tests__/cherryUiPlugin.test.ts) |
| React render stability (constructed Context values, unstable nested components, inline static components) | `react/jsx-no-constructed-context-values`, `react/no-unstable-nested-components`, `react/static-components` (`error`, non-suppressible in production) |
| Route/feature composer editing-state isolation, app `react-native-keyboard-controller` allowlist & `expo-glass-effect` probe isolation | `cherry-boundaries/frontend-capability-owners`, `no-restricted-imports` (non-suppressible) |
| React Compiler hot-path bailout ratchet | [reactCompilerHotPaths.test.ts](../../scripts/__tests__/reactCompilerHotPaths.test.ts) |
| Ordinary PR contract suites + auto-running changed Jest/Vitest tests + contract path drift guard | [changedChecks.ts](../../scripts/changedChecks.ts), [organization/index.ts](../../scripts/checks/organization/index.ts) |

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
