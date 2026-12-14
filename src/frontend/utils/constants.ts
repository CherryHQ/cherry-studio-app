import { layoutSpacing } from '@cherrystudio/ui/layout';
import { supportsLiquidGlass } from '@cherrystudio/ui/materials';

export const isLiquidGlassAvailable = supportsLiquidGlass();

// Gap kept between the keyboard and the focused input inside scrollable forms.
export const keyboardBottomOffset = layoutSpacing.keyboardClearance;

// Native transition played over a theme switch (react-native-nitro-theme-transition).
// The theme itself is instant — Uniwind commits it to the shadow tree in C++ — so
// what animates is a GPU snapshot of the old screen fading out over the new one.
//
// `fade` is the only kind that needs no "did the resolved theme actually change"
// guard: an opaque snapshot going alpha 1 -> 0 over an identical screen composites
// to that screen at every step, so switching to `system` on a device already in
// that scheme is invisible rather than a flicker. Every reveal-shaped kind would
// draw a visible edge there.
//
// Duration is the only knob: the curve is compiled into the library, which is
// deliberate on its part — `(0.4, 0, 0.2, 1)` is shared by both platforms so they look
// identical, and the author's comment on it explains that he already tried a snappier,
// front-loaded curve and backed it out. Changing it would mean patching two native
// files with nothing tying them to `easing.settle` in @cherrystudio/ui/motion.
//
// 800ms, a shade above the library's 650ms default, picked by eye. Tap-to-settled
// measured on a debug build: 389ms with the transition bypassed entirely, 379ms with it
// but `durationMs: 0`, 735ms at 650ms, 945ms at 1000ms. The snapshot itself is therefore
// free — what it covers is the ~390ms `Uniwind.setTheme` already costs (recomputing every
// CSS variable and committing the shadow tree), which without it is just the screen
// sitting still. Past roughly the default, the duration stops hiding that cost and starts
// adding to it, so this is the slow end of the usable range rather than a free choice.
//
// The floor for `fade` is 200ms, but 350ms bunches most of the luminance travel into the
// middle ~150ms and reads as a flicker rather than as a crossfade.
//
// `settleFrames` is left at the library default of 2. That is calibrated for theme
// systems that apply synchronously, which is exactly what `Uniwind.setTheme` is.
export const themeTransition = { kind: 'fade', durationMs: 800 } as const;

export const appSidebar = {
  recentSessionLimit: 10, // most-recent sessions shown before the "view all" row
} as const;
