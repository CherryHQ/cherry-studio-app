# Performance Guardrails

Cherry Mobile targets **120Hz (`8.33ms`/frame)** on flagship Android and iOS devices. Once a page or
overlay finishes its initial mount, interactions (keyboard open/close, drawer drag, tab switch,
list scroll) must never trigger full-tree React re-renders, per-frame Fabric Yoga relayouts, or
redundant GPU shader re-evaluations.

## 1. Frame Budget & Animation Rules

- **GPU-only hot paths**: Keyboard open/close, drawer slide, scroll-linked chrome, and overlay
  transitions may animate only `transform` and `opacity` inside `useAnimatedStyle`.
- **Zero layout properties on keyboard/drawer signals**: Never return dynamic `height`, `width`,
  `minHeight`, `maxHeight`, `top`, `bottom`, `left`, `right`, `margin*`, `padding*`, `gap`,
  `display`, `position`, `flex`, `flexGrow`, or `flexShrink` from a `useAnimatedStyle` that reads
  `keyboardHeight`, `keyboardProgress`, `dockLift`, `bottomClearance`, `bottomY`, `maxY`,
  `drawerProgress`, `liveDockHeight`, or `sheetOffset`.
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
- **Pin `Composer.Editor` field height**: Never animate `bottom` per frame on the text field frame;
  pin `height` to the measured draft height and snap target width (`left`/`right`) once. On Android,
  snap `morphFrame` height to avoid ~14 frames of full-tree Yoga relayout and `LiquidGlassSurfaceView`
  resizing while keeping GPU `translateY`/`scale`/`opacity` transitions smooth.

## 2. Page & Component Keep-Alive Contract

- **Visited root tabs stay mounted**: `MainTabsNavigator` must keep
  `detachInactiveScreens={false}` alongside lazy mounting so switching between visited tabs never
  detaches/re-attaches native Fragments or re-uploads textures.
- **Overlay sidebar warms up once and stays mounted**: `Sidebar` uses `DeferredOverlaySidebar` to
  mount after startup cover dismissal and keeps the tree alive across open/close transitions.
- **No clipping teardown on overlay drawer**: The `react-native-drawer-layout` patch must keep
  `removeClippedSubviews={false}` and `collapsable={false}` on the native content wrapper so
  horizontal drawer slides never flatten/unflatten views or drop textures.
- **Fine-grained subscriptions and memoized rows**:
  - Subscribe to drawer presence (`useSidebarPresence`), selection, and chat focus at leaf
    boundaries rather than wrapping whole lists or navigators.
  - Wrap catalog containers and rows (`SidebarRecents`, `SidebarConversationList`,
    `SidebarAgentGroup`) in `React.memo`.
  - Memoize header/footer/disclosure JSX elements passed into memoized list components so parent
    state flips (like drawer visibility) do not allocate fresh element references and cascade
    re-renders through every `<Svg>` avatar row.

## 3. Android `LiquidMaterial` GPU Contract

- **Double-node HWUI hardware layer caching (API 31+)**: Both `LiquidGlassSurfaceView` and
  `LiquidEdgeBlurView` must render their `RenderEffect`/AGSL `RenderNode` into a dedicated
  `cachedLayerNode` with `setUseCompositingLayer(true, null)`. Re-record `cachedLayerNode` only
  when `needsSampleRecord`, `effectsWereDirty`, scale changes, or `!layer.hasDisplayList()`. On
  settled frames (including horizontal drawer slides and idle chrome), HWUI blits the cached texture
  as a single GPU quad with zero blur/AGSL execution.
- **Lifecycle cleanup**: Disable `setUseCompositingLayer(false, null)` and call
  `discardDisplayList()` on `cachedLayerNode` and effect nodes in `onDetachedFromWindow()` and when
  `effectEnabled` becomes `false`.
- **Consistent `0.5x` downsampling**: `LiquidGlassSurfaceView` must downsample blurred surfaces
  (`blurRadiusDp >= 4f && minOf(w, h) >= 24f * density`) consistently to `0.5f`. Do not gate
  downsampling on an area threshold such as `200f * 100f` that causes mid-animation `1.0x <-> 0.5x`
  resolution jumps and `RenderEffect` rebuilds on the composer.
- **Edge blur layer size**: `LiquidEdgeBlurView` caches its composited dual-pass layer at
  `WEAK_SCALE` (`0.5f`) on API 33+ and `API31_SCALE` (`0.35f`) on API 31–32 to save 4x VRAM while
  preserving visual sharpness.
- **Registry caching & scroll deadband**: `LiquidBackdropRegistry` must keep `computeRelativeOffset`,
  `hasVisibleAlpha`, and `cachedActiveHost` (never scanning `hostStack` on every draw/invalidation).
  `LiquidBackdropHostView.scrollChangedListener` applies a `2px` deadband to suppress sub-pixel
  scroll jitter.

## 4. Automated Enforcement (CI & Mandatory Oxlint)

| Guardrail | Mechanism | Scope / Protection |
| --- | --- | --- |
| Dynamic layout properties in `useAnimatedStyle` (including `display`, `position`, `flex`, `flexGrow`, `flexShrink`) | `cherry-motion/no-layout-animated-style` | `error`, cannot be suppressed (`cherry-motion/` prefix in `PRODUCTION_MANDATORY_RULES`) |
| Layout properties paired with keyboard/drawer/dock signals in `useAnimatedStyle` | `cherry-motion/no-keyboard-layout-animated-style` | `error`, cannot be suppressed; only 4 explicit sheet/clip primitives exempted |
| `ComposerClearance` padding isolation & shrink-wrapped motion | `packages/ui/src/components/composer/__tests__/composer-dock.test.tsx` | Jest unit test |
| `ComposerEditor` pinned field height & Android `morphFrame` snap | `packages/ui/src/components/composer/__tests__/composer-editor.test.tsx` | Jest unit test |
| `DockedPanel` GPU handle opacity & conditional `usePanelClip` | `packages/ui/src/components/docked-panel/__tests__/docked-panel.test.tsx` | Jest unit test |
| Android `LiquidMaterial` layer caching, `0.5x` scale, cached active host, deadband | `packages/ui/src/components/surface/surface-frame/__tests__/androidLiquidMaterialContract.test.ts` | Jest contract test |
| Tab/drawer keep-alive & sidebar memoization | `src/frontend/appShell/sidebar/__tests__/sidebarKeepAliveContract.test.ts`, `drawerNativePatch.test.ts` | Jest contract tests |

## 5. Real-Device Verification Thresholds

For performance-sensitive PRs touching `composer`, `drawer`, `navigationShell`, `docked-panel`, or
`modules/liquid-material`, capture `adb shell dumpsys gfxinfo com.cherryai.cherrystudio_app framestats`
and `atrace -a com.cherryai.cherrystudio_app gfx view wm input sched` on a 120Hz Android release build:

| Scenario | Legacy Jank (>16.6ms) | p90 Frame Time | Key Trace Check |
| --- | --- | --- | --- |
| Empty conversation: open/close input | `< 5%` | `< 16ms` | Zero `UPDATE_STATE` per-frame Yoga commits during `insets_animation`; zero top-header `drawLayer` wakeups |
| Populated conversation: open/close input | `< 10%` | `< 20ms` | No `1.0x <-> 0.5x` composer `LiquidGlassSurface` layer switch |
| Left drawer open/close drag | `< 5%` | `< 12ms` | Zero `LiquidGlassSurface` / `LiquidEdge*` re-recording during horizontal slide |
| Left drawer scroll | `< 10%` | `< 12ms` | `LiquidGlassSurface` blitted from cached layer; low GPU `OpsTask` cost |
