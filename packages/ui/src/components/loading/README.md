# Loading

This family owns the standard `Spinner` and the image generation surface `ImageGenerationLoader`.
Use `MessagePart.Pending` while waiting for a response. It shares the three-dot indicator with
`MessagePart.Placeholder` and can display a shimmering reason. Reduced motion keeps the dots
and text still.

## Spinner

The shared `Spinner` contract keeps sizes (16/24/32 points), semantic or explicit colors, and
caller-supplied accessibility labels. Its private Android adapter uses native indeterminate
progress. Reanimated-driven rotation repeatedly triggered Fabric commit exhaustion during remote
history loading on Android; native progress avoids per-frame ShadowTree commits. Reduced Motion
uses a static indicator. iOS and the tooling/web fallback retain the existing HeroUI rendering.
Platform selection stays inside CherryUI; local and remote screens use the same public component.

Use `color="foreground"` for an activity glyph taking the place of a toolbar icon. The token
subscription only mounts with this variant.

## ImageGenerationLoader

`ImageGenerationLoader` is the pending state for generated images, in one treatment at every size:
a holo card whose light sweeps across it. The card carries no text — the moving light already says
the image is on its way. Callers can provide `active`, `height`, `size`, `width`, and standard `View`
props. Product call sites pass a translated `accessibilityLabel`; hosts that already speak for the
loader (a gallery tile, say) pass `accessible={false}`.

- One Skia runtime shader draws three layers in a single GPU pass: a faint pastel pearl sheen over
  the whole card, fine spectral foil lines that only the passing light reveals, and a white glare
  with sparkles. The look follows the shine/glare layering of
  [Pokémon Cards CSS](https://github.com/zhangjiadi225/pokemon-cards-css); the canvas stays still.
- The light indicates ongoing generation, not completion percentage. Every 2.4 seconds it crosses
  diagonally from one off-card corner to the other and fades at both ends of the cycle, so the
  restart never jumps and the card is never blank. Point-based projection keeps the angle consistent
  across preview aspect ratios.
- The spectrum is procedural; it is not a brand or status color. The shader reads the
  `--color-background` token's luminance to dim the pearl and deepen the foil on dark themes, so
  scoped and app-selected themes both work.
- Reanimated drives the shader clock on the UI thread.
- Deactivation, backgrounding, and Reduce Motion stop the clock and show the neutral canvas without
  light; the existing image handoff owns the final result transition.
- A neutral secondary surface and subtle border frame the card.
