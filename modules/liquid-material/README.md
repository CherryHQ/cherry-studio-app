# `@cherrystudio/liquid-material`

Native Expo module providing the shared optical material foundation consumed by CherryUI (`packages/ui`). Product code in `src/` must not import this module directly; use `ProgressiveBlur` and `Surface` from `@cherrystudio/ui/components`.

## Platform Architecture

- **iOS 26+ (100% official UIKit APIs)**:
  - `LiquidBackdropHostView`: locates the primary vertical `UIScrollView` in its subtree (including deeply nested `LegendList` hierarchies that `react-native-screens` misses), registers it by `backdropId`, and optionally binds it to the hosting `UIViewController` via `setContentScrollView(_:for:.top)` + `UIScrollEdgeEffect` (`.soft`).
  - `LiquidScrollEdgeEffectView`: attaches Apple's official `UIScrollEdgeElementContainerInteraction` to floating control containers (such as `SidebarHeader` or `ShareSheet` controls) so UIKit draws its native progressive variable blur directly on the underlying `UIScrollView`.
  - **iOS < 26**: no synthetic stacked `BlurView`s — degrades cleanly to pass-through containers so CherryUI renders semantic eased gradients.
- **Android (pure GPU `RenderNode` + `RenderEffect` + AGSL)**:
  - `LiquidBackdropHostView`: records the scrolling subtree once per dirty frame into a single hardware `RenderNode` DisplayList (`draw(canvas)`), eliminating CPU `Bitmap` readback and idle redraw loops.
  - `LiquidEdgeBlurView`: dual-radius progressive edge blur (`0.36r` wide tail + `1.0r` edge core) chained directly with AGSL `smoothstep` alpha masks and delicate semantic tint on API 33+; hardware `BlurEffect` + `DST_IN` on API 31–32; six-stop eased gradient on API < 31 or after a driver shader compile failure (process-wide circuit breaker).
  - `LiquidGlassSurfaceView`: reusable GPU Liquid Glass surface container (`BlurEffect` + vibrancy `ColorMatrix` + AGSL SDF rounded-rect refraction, `frosted`/`clear`/`tinted` variants, dual-sided specular bevel, rim environment reflection, and non-consuming interactive touch light response) sampling the same `LiquidBackdropHostView` `RenderNode` via screen coordinates (supporting cross-window Portal/Modal/OverKeyboardView overlays via `ACTIVE_LIQUID_BACKDROP_ID`) with automatic `0.5x` downsampling for large surfaces.
