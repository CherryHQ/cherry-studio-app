# Effort picker

The editor stays mounted while the gauge opens a discrete slider. The parent supplies
the available stops and their labels. Two stops use only the endpoints.

## Architecture

- **Interaction** — `react-native-gesture-handler` Pan + Reanimated:
  tap-to-seek, drag magnetism toward stops (`effort-slider-math.ts`, a
  smoothstep pull that bites through the middle of each gap), an ease-out snap to the nearest stop on release, and a light `expo-haptics`
  selection tick and label preview on every crossed stop. A successful release
  commits the final stop. Cancelling restores the committed stop and label.
- **Geometry** — the sampled reference is a 64dp outer capsule with a centered
  44dp progress pill, a 36dp thumb, and 10dp stop dots. Stop
  dots share the thumb's endpoint centers, derived by
  `getEffortSliderTrackGeometry`, so two-stop and six-stop models stay aligned.
  The chat overlay centers its label-and-track panel in the live viewport, so
  keyboard and composer movement do not shift its resting position.
- **Visuals** — the opaque outer capsule and its exposed stop dots use the
  theme's `popover`/`popover-foreground` pair: white in the light theme and a
  raised dark surface in the dark theme. The overlay adds a soft shadow outside
  its animated clip, keeping the capsule distinct from the blurred content.
  Android fades the focus surface into the scrim over 96dp at each edge. iOS blurs
  the backdrop and uses the keyboard appearance when presented in the keyboard window.
  The progress pill uses `primary`; the thumb and translucent dots use its
  paired `primary-foreground`.

## Motion

- **Gauge morph** — tapping the gauge morphs its frame into the slider capsule
  over 150 ms; dismissing reverses it using the remaining fraction of `duration.fast`, both on `easing.settle`. The
  track stays at its resting size inside the morphing clip, so the morph crops
  it instead of re-laying it out each frame, and the track is visible only over
  the second half of the progress: it fades in late on opening and holds its reveal while the whole surface
  fades back to the gauge.
- **Effort label** — the label above the track shows only the effort level and
  appears settled when the overlay opens. Each level change rotates it with
  `TextAnimation.Rotating`: raising the level brings the new label in from
  below, lowering it brings the new label in from above, so the direction
  reports the change. A reversal mid-change continues from the current position.

## Theming & accessibility

Reduced motion skips programmatic thumb animation, the gauge morph, and the
label rotation; the slider and label change in place. The slider remains an
`adjustable` accessibility element with increment/decrement actions and a
localized current-value label.
