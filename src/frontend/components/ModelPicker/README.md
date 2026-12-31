# Model Picker

This module owns the model selection surface, model metadata UI, and model setting helpers.

## Public Interface

- `ModelPickerDrawer` is the standard model-selection sheet. Agent editing, painting, provider
  connectivity checks, and model settings all open this bottom sheet. Its search field filters the
  grouped model catalog in place without leaving the sheet. Callers may supply `onAddProvider` so
  the unfiltered empty state can hand off to provider setup without coupling the picker to routing.
  Focusing search expands the sheet from `medium` to `full`. Clearing search, dismissing the keyboard,
  changing filters, and scrolling the model list or fast scroller retain the current height; only
  dragging the top header/search region resizes between `medium` and `full` or dismisses the
  sheet, while the model list and provider index scroll freely at both detents without losing the
  current conditions. `ModelPickerDrawer` renders with `presentation="default"` (keeping its header
  visible even when opened over another sheet), remains lazily mounted until opened and through its
  close settlement, and supplies `bodyInset="none"` so `ModelPickerList` and
  CherryUI `IndexRail` own the bottom safe-area inset without clipping rows above it. A filtered
  empty state offers one action to clear search and filters.
- `ModelPickerList` renders the grouped selectable model rows inside that sheet and the onboarding
  page. Onboarding supplies its own discovered or entitled candidates, including models not yet
  saved or enabled; the list owns row visuals, avatars, capability badges, and selection marks.
  Its `disabled` input prevents selection while a caller is saving. A long visible
  model list adds a right-side fast scroller with one distinct marker per provider. Provider markers
  jump to their group headers without changing provider/order-key order. The contact-style index
  floats in a narrow frosted-glass capsule centered in the model-list viewport, capped at 80% of
  that viewport's current height. It grows with the sheet until all providers fit. Provider rows
  retain 48-point targets and 20-point icons; overflow scrolls vertically without a visible scrollbar.
  A press shows the `IndexRail` preview to the left: a separate glass identity
  surface 152 points wide and at least 144 points tall, with a rounded 48-point provider avatar
  and a two-line name. It reuses provider identity and uploaded-avatar resolution. The preview
  remains next to the index and may temporarily cover list content or selection marks; it fades
  out on release and respects reduced motion. A completed tap jumps to its group. When a long
  press takes over, sliding across the visible markers updates the preview and highlight, and
  releasing closes the preview. Dragging before the long press scrolls the index, clears the
  preview, and cancels the tap. A touch that stops momentum does not navigate. The immediate
  native press keeps the interaction inside the provider index.
  The preview never intercepts touches. Scrolling the model list reveals its current provider in
  the index without interrupting a navigation drag or momentum scroll.
  Model names stay on one line with middle truncation, retaining their identifying prefix and
  suffix. Brand marks align with the name's first line. Chat capability badges and cloud
  subscription/access tags (`Plus`, lock, or activation tags) share a wrapping metadata line
  beneath the model name so rows align consistently and the trailing slot stays reserved for
  selection indicators; provider management retains its default chip style.
  The list wraps its scrollable rows in `ProgressiveBlur.Scope` and `ProgressiveBlur.Target` so
  CherryUI `Surface` renders native Liquid Glass on iOS 26+ and GPU AGSL glass on Android API 31+,
  with a translucent fallback on older systems. Material
  overlays, borders, and foregrounds use the shared light/dark theme tokens.
  Rows span the sheet width, including their touch targets and neutral selected backgrounds,
  without cards or outlines. Dark selection retains a neutral fill against the raised sheet;
  the name weight and selection mark remain the primary cues. The provider index floats above the
  rows. While the index is visible, the list reserves its 48-point touch area plus an 8-point gap
  inside each row's content; short lists keep their existing insets. A fixed trailing slot holds
  the compact selection mark in single and multiple selection clear of the permanent index.
  Tapping the floating index navigates providers rather than selecting the row beneath.
  The diagnostic panel also embeds this public list and `useModelPickerData` so model selection
  stays inside its existing full-height sheet.
  Embedded consumers use `contentInset="none"` when their container already owns the gutter;
  the shared picker keeps its existing inset by default.
  `density="compact"` pairs 24-point model artwork with compact model text and group labels for
  embedded flows; the standard picker retains its default row size.
- `ModelPickerSheet` adapts translated reset and sizing actions to CherryUI
  `useSearchablePickerSheet`, while picker search rows compose the shared `SearchRow` (`placement="toolbar"`,
  `variant="subtle"`). Every catalog supplies the same display rows to `ModelPickerList`. It reports the
  pressed row key through `onPressRow`; the caller resolves the model or action. A row's optional
  selection ID associates it with the current selection. Account actions have a row key but no
  selection ID, so they remain available at the multi-select limit. The local catalog adapter
  supplies account offers and badges. Remote chat supplies the desktop catalog, including the
  inherited Agent default and additional pages, and uses built-in artwork for remote providers.
- `ModelPickerIcon` renders model identity used by picker consumers.
- The drawer's `chat` and `usage` variants add the two
  high-value model traits (`Free` and `Vision`) as row badges and a compact filter menu inside
  `SearchRow`'s `fieldTrailing` slot, while optional multi-select lives in `SearchRow`'s `trailing`
  slot on the same toolbar row (no redundant default sheet title bar). The default variant keeps
  the picker neutral.
- `useModelSettingSelections` reads model selection preferences and saves partial updates. The
  settings screen persists each selection immediately.
- Model setting helpers are exported from `index.ts`. Selection callers pass a purpose to
  `useModelPickerData` and the picker. Only provider-scoped connection tests include a disabled
  provider, and they still require an enabled, supported chat model.
- Capability badges are public only through `@/frontend/components/ModelPicker/badges`: the
  `ModelPickerBadge` mark, its value type `ModelPickerBadgeValue`, and the pure badge rules. Provider
  settings use this entry so badge rows do not load the picker sheet. Other `components`, `hooks`,
  and `utils` paths remain private; module internals import their own leaves.

## Organization

- `components/` contains the model selection sheet, metadata, and filtering UI. Inside a
  `PolicyScope` the sheet offers only the policy's allowed models (`useModelChoice`).
- `hooks/` owns model picker data and preference-backed model selection state.
- `utils/` contains pure model setting and catalog helpers and tests.

## Community Cloud availability

The community `chat` and `default` drawers show locked offers for compatible models, including
those requiring sign-in, a subscription or activation. The rows come from the catalog and support
search and applicable capability filters. Tapping a locked row opens its account action without
changing the current selection.

When CherryAI is enabled, an empty or unavailable cloud group stays hidden while other providers
are usable so it never disrupts the normal list; it appears with a monochrome dashed empty slot
(`Picker.Empty`) under the `CherryAI` group title when no other providers are available, when the
user explicitly searches for CherryAI, when CherryAI has partial rows alongside a refresh error, or
when a signed-in account issue requires action (reopening the picker automatically refreshes the
cloud catalog without an inline retry button). Disabling the provider also hides its locked offers.
The `usage` filter keeps the trait badges and uses selectable models only.

The picker observes `Backend.cloud` through `useCloud`. Selectable Cloud rows come from local
storage and must still be available in the current snapshot, including when resolving a saved
selection. Pass the same required `purpose` to `ModelPickerDrawer`, `useModelPickerData`
and `useSelectedModelItem`. The shared `MODEL_SELECTIONS` in `src/shared/utils/modelPurpose.ts`
chooses the model family and cloud entitlement together. The `video` purpose requires a supported
video transport on an enabled API-key provider and omits Cloud offers. Video generation alone
does not make a model conversational. Use `chat` for the full conversation list,
`textChat` for text-only conversation modes, the setting kind for a model preference and `miniApp`
for both MiniApp slots. The latter requires text generation and both cloud chat and translation
access. The MiniApp validates explicit selections before saving and resolves stored references
again at execution. Cloud rechecks access before inference and the gateway enforces quota.
