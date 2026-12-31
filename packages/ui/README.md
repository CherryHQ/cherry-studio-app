# UI Package

Shared Cherry Studio UI for the mobile app. This package owns product interaction
components and the mobile WebP runtime for the desktop UI icon set.

## Public UI entry points

Feature code supplies data, actions, ordered content and constraints measured by native hosts.
Choose the entry point that owns the presentation. The package implements the variants, gesture
arbitration, visual feedback and accessible fallbacks. Examples using native views, style props
or material tuning below describe implementation inside the package. Product screens compose
the exported controls and layouts. See [UI Development](../../docs/guides/ui-development.md).

| Under `packages/ui/src/` | Import path | Responsibility |
| --- | --- | --- |
| `components/` | `@cherrystudio/ui/components` | Controls, product primitives, and media including `Image`, `ImageProps`, and `ImageSource` |
| `materials/` | `@cherrystudio/ui/materials` | Glass capability, surfaces, blur, and edge fades |
| `layout/` | `@cherrystudio/ui/layout` | Page gutters, card padding, numeric spacing, and keyboard clearance |
| `motion/` | `@cherrystudio/ui/motion` | Shared motion tokens, presets, hooks, and transitions |
| `motion-preferences.ts` | `@cherrystudio/ui/motion-preferences` | Live system motion settings and foreground activity |
| `utils/` | `@cherrystudio/ui/utils` | Typed `useThemeColor` lookups, `useCommittedCallback` for stable handlers, `useNextFrame` and `useAfterNextFrame`, `useTransientValue`, `feedbackDuration`, `useLoadingFeedback`, text and scale helpers |
| `haptics.ts` | `@cherrystudio/ui/haptics` | Semantic feedback for committed actions |

Existing material and motion components remain available through `@cherrystudio/ui/components`.
The app shell retains its dedicated `@cherrystudio/ui/shell` entry point.

## Materials

Use `Surface` for shaped chrome, `ScrollShadow` for scroll indicators, and `ProgressiveBlur` for
edge-anchored blur. `Surface` keeps native clipping and fallback radii aligned across `rounded`
(`rounded-2xl`), `card` (`rounded-3xl`), and `pill` or `circle` (`rounded-full`).
`supportsLiquidGlass()` checks both system and effect API availability. `useGlassCapabilities()`
combines those hardware/OS checks with `useLiveReducedTransparency()` (the live iOS Reduce
Transparency preference; `false` on platforms without that OS API) and exposes
`canUseGlassMaterial`. Android GPU support also qualifies for that flag. Only native iOS glass needs
an opaque ancestor on mount.

`EdgeScrim` fades from `color` toward `transparentColor` in the specified direction. It defaults to
a top-to-bottom background fade. Pass `colors` for explicit stops, with optional `locations`.
Explicit `start` and `end` coordinates override the corresponding direction endpoints.

```tsx
import { BlurBackdrop, BlurTargetView, EdgeScrim } from '@cherrystudio/ui/materials';

<View>
  <BlurTargetView ref={target}>{content}</BlurTargetView>
  <BlurBackdrop
    blurTarget={target}
    className="absolute inset-x-0 bottom-0 h-12"
    intensity={30}
  />
  <EdgeScrim className="absolute inset-x-0 bottom-0 h-12" direction="bottom-to-top" />
</View>;
```

The Android blur target wraps the sampled content. Keep the backdrop outside that target.
Both overlays default to `pointerEvents="none"`. Use `pointerEvents="box-none"` when children
need to receive touches.

`EdgeGuard.Toolbar` covers a translucent header on systems without shared toolbar glass.
`EdgeGuard.Sidebar` pairs moving edges with `getSidebarSurface`. Use `EdgeGuard.Media`
for immersive media, `EdgeGuard.Controls` over a preview blur target, and
`EdgeGuard.FoldedCard` at a clipped card edge. `TranscriptEdges` tracks measured
header and accessory heights. It yields to the native iOS scroll edge when available.

## Layout

Use `ReadingFrame` as a stable screen layout. `useReadingWidthConstrained` compares the same
limit with the window minus the two horizontal safe areas. `ScrollPage` applies bottom safe area on
Android (yielding to iOS automatic insets), plus optional `bottomClearance` and `topClearance` for
overlaid chrome. Wrap empty, loading, or error states in `StateRegion` instead of stretching the
scroll container.

`KeyboardForm` places its header above keyboard avoidance. Pass the measured `headerHeight`.
Use `layout="column"` for an independent column or the default in a constrained parent. The
bottom safe area belongs to its fixed footer when present and to the scrolling content otherwise.
Use `PageAction` for a standalone fixed button outside such a footer. `ActionRow` places two
buttons in equally wide columns.

`Catalog.Browse` keeps the library, notices and previews together in one scroll view.
`Catalog.Preview` and `Catalog.List` share a width breakpoint, stable item keys and an entry
renderer. The latter recycles its rows. `Catalog.Library` groups the user’s existing items in a short
row of `Catalog.LibraryItem` actions. Use `Catalog.Entry` and `Catalog.Mark` for title, detail,
icon, emoji or initial. Supply translated text, domain keys, pagination and navigation from the host.
`ShortcutGrid` measures its host width (accounting for `trailingClearance`, `fontScale`, and
`maxColumns`) to resolve 2 or 3 columns, and `ShortcutGrid.Tile` keeps its press target directly
under the drag gesture with title over a bare bottom-left icon. The host supplies the gesture, drag
state and scroll handlers to `ShortcutGrid`. Both grids preserve incomplete rows.

Use `ContentStack` for vertical groups and `Inline` for horizontal rows. Each renders one native
view. Both leave the gap unset unless requested. `Inline` centers its children on the cross axis
by default. Use `align="stretch"` for equal-height columns or `wrap` for a row of tags.
Use `size="remaining"` for a shrinking text column beside fixed actions, `size="viewport"` for
a vertically constrained scrolling region and `size="fill"` for unconstrained flex space.
Leave gutters and card insets on the outer container.

Use `ContentList` for short lists inside the current scroll view. Each child becomes one row.
Choose `marker="number"`, `"bullet"` or the default `"none"`. Pass
`preview={{ count, expandLabel, collapseLabel }}` for local expansion. Collapsing unmounts the
extra rows. Keep any edits that should survive in their owner outside those rows.
`ContentList.Item` takes a title, optional description, leading visual and formatted value.
Bullets and numbers replace decorative leading visuals. Both align with the first line of the title.
Place a badge or action in its children. Trailing content wraps below the title on narrow screens.

| `gap` | `detail` | `tight` | `snug` | `compact` | `control` | `item` | `group` | `panel` | `section` | `page` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Points | 2 | 4 | 6 | 8 | 10 | 12 | 16 | 20 | 24 | 32 |

```tsx
import { Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';

<Inline gap="item">
  {avatar}
  <ContentStack gap="detail" size="remaining">
    <Typography.Body emphasis="medium" numberOfLines={1}>{name}</Typography.Body>
    <Typography.Caption>{description}</Typography.Caption>
  </ContentStack>
  {action}
</Inline>;
```

`PageContainer` owns the horizontal gutter and adds `flex-1` when `flex` is set. `CardContainer`
owns its inner padding and uses `bg-card rounded-2xl`. Set `bordered` to add a subtle border.
Both accept `className`, `style`, `testID`, and children.

| Prop | Default | Scale | Class map |
| --- | --- | --- | --- |
| `gutter` | `default` | `none` removes the gutter, `compact` uses `px-3`, `default` uses `px-4`, `wide` uses `px-6` | `PAGE_GUTTER_CLASSES` |
| `maxWidth` | Unbounded | `compact`, `sheet`, `reading`, `wide`, or `gallery` centers the page and caps its width at the matching `layoutWidths` value | `CONTENT_WIDTH_CLASSES` |
| `padding` | `md` | `none` removes padding, `sm` uses `p-3`, `md` uses `p-4`, `lg` uses `p-5` | `CARD_PADDING_CLASSES` |

```tsx
import { CardContainer, PageContainer } from '@cherrystudio/ui/layout';

<PageContainer flex gutter="compact" maxWidth="reading">
  <CardContainer padding="lg">{content}</CardContainer>
</PageContainer>;
```

For native style props and inset calculations, import `layoutSpacing` from the same entry point.
It supplies `pageGutter`, `sheetGutter`, `compactGap`, `itemGap`, `sectionGap`, `listTopPadding`, and
`listBottomPadding`. For example, a sheet list can use `paddingHorizontal: layoutSpacing.sheetGutter`
and `paddingBottom: insets.bottom + layoutSpacing.listBottomPadding` without a second container.

For sheets and docks, call `computeKeyboardLift(keyboardHeight, progress, bottomInset, gap?)`
inside `useAnimatedStyle`. Pass the negative keyboard height and the bottom inset already applied
by the container. The lift replaces that inset with `KEYBOARD_CLEARANCE_GAP` (12 points by default)
as the keyboard opens.

In product code, `cherry-ui/no-arbitrary-spacing-radius` checks padding, margin, gap, and radius
classes. `cherry-ui/no-arbitrary-pixel-size` checks sizing classes in product code and CherryUI.
`cherry-ui/no-numeric-border-radius` also checks individual physical and logical corners
in styles. See [UI enforcement](../../docs/references/ui-capabilities.md#enforcement) for scope
and exceptions.

`PageFooter` takes bottom actions as children. Use it outside the scrolling viewport only when
the host has not already reserved the bottom safe area. `PageAction` provides a single button and
an optional disabled hint for a narrower use case.

`SelectionFooter` consumes the supplied bottom inset and optional side insets once.
The caller uses the measured height to reserve space in the underlying list.

Use `drawerMetrics` for a drawer’s initial dock height, aligned leading icon size and swipe threshold. The app owns the number of recent items.

Use `toolbarMetrics` for native rows and spacers. `useToolbarIdentityWidth` budgets for adjacent
actions. Keep list padding stable during selection with `getSelectionListInset` and the host dock clearance.

`dockMetrics` shares initial bar heights and rail widths. Use `resolveFloatingDockBottomPadding`
when placing the bar. `resolveFloatingDockClearance` returns additional space above the existing
safe-area inset. Pass the measured row height once it is available.

`StateRegion` reserves the same space when switching between loading, empty or error content.
Choose `flow` in a list, `fill` for an available viewport, `center` to constrain both axes or
`cover` for a temporary opaque overlay. `PageContainer` can paint the page or card surface
without changing the screen gutter.

Use `fileBrowserMetrics` when passing a resolved preview into a file row or its compact workspace counterpart.

`useLayoutWidth` reports positive widths from the receiving view, including side-by-side and resizable panes.

Wrap the screen with `FullScreenLayerProvider` and the content region with `FullScreenLayerHost`.
`useFullScreenLayer` holds elevation and chrome visibility independently until the last active
layer releases them. Read the progress and visibility hooks at the header or dock. The provider
holds transient presentation state only. Route focus and content identity stay with the app.

Use `ConversationFrame` for an inline or overlay header around the reading column. The host
supplies a header renderer and reports the native inset. `useTranscriptInsets` keeps the last
visible header height and derives space for the composer, selection footer and speech overlay.

`TranscriptList` supplies the visible-tail and disclosure contexts. Streaming leaves read
`useMessageListLiveTailVisible`. Disclosure controls call `useMessageListDisclosureToggle`
before resizing a row. Use `MessageListLiveTailProvider` for a separately hosted live preview.

`OverlayLayer` preserves the mounted subtree while hiding it from display, input and accessibility.
`SideSafeFrame` uses margins to keep floating descendants inside the horizontal safe area.

`PlaybackInsetProvider` shares a single measured clearance between a floating player and
the scrolling content below it. Add `usePlaybackInset()` once to the route's existing top
clearance. The overlay releases that space when it disappears or unmounts.

Use `PageContainer` with `clip` to contain a scroll surface, and `safeArea` with
`gutter="none"` where safe edges supply the padding. `useImageBalanceInset` accounts for
the header only when the image has neither a footer nor paged content.

`useComposerPresentation` tracks the current native field, editing state and keyboard.
It handles interrupted drags, background returns and temporary field replacements.
The caller decides whether a workspace retains editing and owns its draft.

`SheetLayer` keeps a sheet above route content without absorbing outside touches.

`ScreenCover` leaves the original subtree mounted and places a fallback over it. The host controls when to cover or restore access.

Use `FoldRegionProvider` with `FoldRegionReporter` for a pane and `WindowFoldRegion` for the entire window. Discard stale snapshots when the current dimensions change. `useWindowClass` accounts for safe areas and text scaling. `resolveNavigationShellMode` selects dock or rail. `MasterDetail` consumes the top inset at both pane boundaries. Route ownership and the selected item stay in the app.

`IosTabDeck` presents already-visited iOS tabs in host-supplied static paint order. Each mounted screen keeps a single permanent `useAnimatedStyle` over its own UI-thread shared values (`opacity`, `translateX`, `scrimOpacity`), initialized cleanly to avoid first-frame flashes and stale transforms. Programmatic `transitionMode` supports peer cross-fade (`140ms` DOM-ordered dissolve, instant under Reduce Motion) and `push`/`pop` horizontal slides (`250ms` `easing.sheet` with underlay parallax/scrim, degrading to `200ms` fade under Reduce Motion), with token-guarded interruption and zero replay after interactive edge-back commits. When native Liquid Glass is active, the deck skips both fades and keeps cached screens opaque so glass renders on reattachment. It tracks the foreground, the revealed layer and their gesture, including right-to-left and live Reduce Motion paths (`pendingValue: 'native'`), while matching route fields (`key`, `state`, `params`, `path`) so recreated Expo Router wrappers still skip inactive renders. The host supplies the history identity, validates pending commits against current navigation state and dispatches the return action.

Use `useStackAppearance` for native header, scene surfaces, and unified route transitions (with automatic live Reduce Motion degradation). `routeOptions` holds static header/chrome constants, semantic frozen helpers (`authLock`, `mediaViewerMode`, `headerVisibility`), and search transition/exit-fallback timings. `useNavigationTheme` applies the semantic palette to a native theme. Keep route declarations, history and destinations with the host.

Use `useSidebarLayout` with the active route, rail visibility and saved collapse preference.
Report its reserved width to the host. Use `useDrawerAppearance` for the native drawer, passing
route eligibility and local back priority. The overlay stays mounted across compact route changes.
The wide column owns the actual list while the native drawer stays off the layout row.

Pass navigation clearance to `useDockInsets` for a dock or an empty region. For a conversation
use `useConversationLayout` and forward its dock props, keyboard offset, feedback height and content
inset together. A sheet owns its own keyboard motion. Pass `useTranscriptInsets` scroll progress to
the list and its turn directory.

Give `useDrawerDismissal` the live progress, visibility and commands from the native drawer.
After `waitForClose` succeeds the caller may continue. Aborting, reopening or superseding the
request cancels the pending continuation. The host remains responsible for the destination.

Give `useHeaderInset` the router's reported height. Use the default for a native title, `overlay` for
a custom toolbar and `selection` for a full-screen grid that always clears its actions. Spread
`useNativeSearchAppearance` onto the router's search bar. `useSelectionListInset` keeps lists in place
across mode changes and the searchable picker passes its origin's bottom inset to its content.

Use `useEmbeddedViewport` to report the initial window dimensions and measured content area.
`useDocumentAppearance` supplies preview CSS variables. `useExportAppearance` and
`useWatermarkAppearance` define capture typography and palettes. The app provides file identity,
locale, output limits, links, artwork and export preferences. Use `useProductColorScheme` from
`@cherrystudio/ui/utils` when selecting a light or dark resource.

Use `avatarMetrics` to size an identity by its role. An attribution sits within a line, an
author leads a message and a record leads a row. Keep an account or menu image paired with its
own ring. For measured slots use the size supplied to the renderer.

`PopoverMenu` accepts `preferredWidth="identity"` for a two-line header. Use
`AnchoredInfoPopover width="compact"` for a short readout above an editor. Both still clamp to
the screen. An empty `Composer.Clearance` without an explicit inset uses the same resting space
as a preview without a composer.

## Components

Use `Button` with `touchTarget="control"` for a compact action that needs extra room around
its visible box. For inline buttons use the label's `body`, `compact` or `caption` role to
match the text height. Keep adjacent targets separate. Drawer header and selection actions
reserve their own touch margins.

`AnchoredDrawer` clips an inline panel while opening or closing from its top or bottom edge.
Settled open content sizes naturally, and a changed `bounceKey` pulses an open drawer.
Drawer content stays mounted on close, so call `blur()` on your own input ref to avoid dismissing another surface's keyboard.

`SlideToConfirm` confirms at 80% of the thumb's measured travel and gives one medium haptic.
Pass localized instructions in `label` and a localized action in `confirmAccessibilityLabel`.
Screen readers activate the button directly and Reduce Motion users can tap it.

`RollingNumber` rolls numbers and plain numeric strings up or down with tabular digits. Other
strings keep their supplied formatting and update immediately.

```tsx
import { AnchoredDrawer, RollingNumber, SlideToConfirm } from '@cherrystudio/ui/components';

<AnchoredDrawer bounceKey={attempt} open={showSummary}>
  <RollingNumber value={itemCount} />
  <SlideToConfirm
    confirmAccessibilityLabel={confirmLabel}
    label={slideLabel}
    onConfirm={confirm}
  />
</AnchoredDrawer>;
```

`FileBrowserRow` shares the library's file/folder presentation: a 40-point preview, single-line
filename with middle truncation, optional secondary metadata, and a caller-composed trailing slot.
It keeps the preview outside touch and accessibility handling so opening, selection and context-menu
actions belong to the row. Callers own file data, translated descriptions, menus and loading.

`BottomTabBar` renders a borderless compact horizontal tab row (`px-6`, `48pt` row height)
with a centered `76×44pt` neutral capsule selection pill at rest and a GPU-accelerated Skia SkSL
loupe (shared across iOS and Android) during tab switches and horizontal scrubbing. The fixed canvas
draws only the moving capsule and its shadow margin. It has no idle redraw loop at rest and unmounts
when the bar is hidden, the indicator is suppressed, or Reduced Motion is enabled. Callers own tab
routes, translated accessibility labels, icons, and optional item gesture wrappers.

`ButtonGroup` arranges sibling actions inside a single continuous `Surface tone="chrome"` capsule
with localized press highlights (`ButtonGroup.Item`) and `1px` dividers (`ButtonGroup.Separator`).

`Button.Status` morphs in place across `idle`, `pending`, `success`, and `error` states via
`MorphSlot` and semantic confirmation/error haptics while keeping `Button`'s native tactile contract.

`Accordion` composes `DisclosureContent` and `DisclosureChevron` into controlled or uncontrolled
single/multiple collapsible sections in either `tiles` or `pills` (collapsed chrome capsule) modes.

`Breadcrumbs` presents a caller-owned path with shared separators, ancestor press targets and
current-location emphasis. It scrolls to the end as the path changes. Each item has a key, a label
and an optional `onPress`; omit the action for the current location. `disabled` blocks ancestor
navigation during operations. Local-library folders and SSH paths keep their own identities.

`CardStack` is a controlled, upright preview carousel for a small ordered collection. It shows
flat previous/current/next cards and page dots, with native horizontal fling recognition and
accessible page adjustment actions. Fixed slots retain the foreground browser across page changes;
vertical movement yields to the sheet, and cancelled flings never change the index. Callers own
items, index, translated labels, content, selection, conversion, file access and delivery. Background
slots must disable irrelevant interactions. The default `fill` layout lets a single item occupy
its whole frame without pagination space; `compact` keeps the bounded media geometry for one item.
`surface` defaults to `'card'` (`bg-card` container and dark-mode hairline border) and accepts `'none'`
when content (such as original photos fitted to their own aspect ratio) owns its frame directly.
Collections use 290-point cards when available, without rotation or overlapping stack layers.


`Sortable` provides unified long-press direct-manipulation reordering and contextual actions without
separate sort buttons or explicit drag handles. Holding a movable row lifts it into a sharp floating
card over a quiet recess while dimming siblings without blur; sliding enters within-group direct
drag with boundary rubber-banding and swap haptics, and releasing in place opens `MenuContent`.
Callers own group slices, translated labels, persistence, and excluded child press targets
(`Sortable.Exclusion`), and accessibility custom actions expose move operations without touch timing.

`OverlayNavigationProvider` wraps the app's overlay hosts. `useOverlayNavigation()` exposes a
read-only `canNavigate()` admission check and an abortable `prepareForNavigation(signal)` handoff:
dismissible sheets and Cherry-rendered menus close
through their existing owners, and navigation waits until they are gone. Alerts, decision dialogs,
non-dismissible sheets, newly appearing overlays, and cancellation return false without approving
or discarding a user decision. The caller owns navigation and any temporary resources; the provider
does not know about feedback or screenshots. Component previews may omit this coordination provider.

Runtime imports use the component-only entry point so Metro does not traverse the icon registries:

```tsx
import { Button } from '@cherrystudio/ui/components';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';

<Button icon={<PlusIcon />} loading={isSaving} onPress={save} size="lg" variant="default">
  Save
</Button>;

<Button accessibilityLabel="Add" icon={<PlusIcon />} onPress={add} />;
```

`Image` wraps `expo-image` with Uniwind `className` support. Product code imports `Image`,
`ImageProps`, and `ImageSource` from `@cherrystudio/ui/components`. Oxlint guards direct display
imports from React Native and Expo. The preview decoder and canvas loaders have
[narrow exceptions](../../docs/references/ui-capabilities.md#enforcement).

`ImagePreviewToolbar` lays out optional `.Action` children on a continuous footer surface. Actions
take caller-owned labels, icons and callbacks, with optional primary emphasis; icons and wrapping
labels sit side by side in accessible press targets. The screen owns placement, safe-area insets and
which actions are available.

`ImageEditor` keeps crop, aspect presets, straightening, horizontal/vertical perspective,
mirroring, quarter turns and bounded undo/redo history local until Done; passing `mode="crop"` shows
only crop aspect controls and submits the active crop on Done even when unchanged. Three compact tools group
crop ratios, rotation/mirroring and perspective sliders in content-sized panels. The tool tabs use
inline icons and labels. Undo, redo, hold-to-compare and restore sit
below the canvas; individual sliders expose zero and fine-step controls.
The caller supplies translated labels and a pure `getGeometry` function shared with its pixel
writer. That function describes the transformed frame, matrix and safe crop bounds. `onSubmit`
reports the transform and normalized crop; the editor never writes files or owns navigation.
The caller controls `isSaving`, persistence, errors, cancellation and screen insets. Locked aspect
ratios survive handle adjustments. Crop edges and sliders expose accessibility adjustment actions;
cancelled pans restore their starting state. A completed slider drag contributes one undo step.

`FilePreview` renders a business-neutral file descriptor and delegates presses to its caller. The caller supplies display
metadata, the file's kind, localized unavailable/opening labels, and an error callback; the
component owns the frame, the press target, unavailable states, and iOS Quick Look
thumbnail caching. Loading placeholders belong to the caller because it owns the loading lifecycle:

```tsx
<FilePreview
  file={{
    displayName: 'brief.pdf',
    extensionLabel: 'PDF',
    id: 'file-1',
    kind: 'pdf',
    revision: 4,
    uri: 'file:///documents/brief.pdf',
  }}
  labels={{ openWith: 'Open with', unavailable: 'Unavailable' }}
  onError={(error, operation) => reportPreviewError(error, operation)}
  onPress={openBrief}
/>;
```

A caller may supply `metadata` before file bytes are available; the tile renders the shared type
card without reading a URI. `disabled` prevents opening unavailable sources. Optional `transfer`
state draws acknowledged progress around the frame or marks a failure, with a caller-localized
accessible label. `uploading` and `processing` (local work such as text recognition) share the
progress stroke and the busy state. Removing that state restores the ordinary preview. Transfer tasks, retries,
and file acquisition remain caller-owned; CherryUI does not start uploads or downloads.

Rendering is plugin-based and `kind` is an open set. CherryUI ships an `image` renderer and falls
back to the platform preview — an iOS Quick Look thumbnail, an Android extension card — for every
kind no plugin claims, so a caller may classify files more finely than any renderer handles.
`FilePreviewPluginProvider` registers renderers for the previews beneath it:

```tsx
// A module constant, because `plugins` is a memo dependency.
const previewPlugins = [{ component: PdfPreview, kind: 'pdf' }];

<FilePreviewPluginProvider plugins={previewPlugins}>
  <AttachmentGrid />
</FilePreviewPluginProvider>;
```

A plugin receives `FilePreviewComponentProps` — the file, the resolved size, and the same `onError`
— and draws the preview only. The frame and press target stay with `FilePreview`,
so a plugin cannot diverge on interaction. Providers nest: an inner one overrides the kinds it
names and inherits the rest, including the platform fallback.

The built-in table stays deliberately small. A renderer ships here only when it needs nothing
beyond `file.uri` and a platform API, as `image` and the iOS Quick Look thumbnail do. Anything that
parses a format or calls a service is product code and registers through the provider; see
`src/frontend/components/FileEntryPreview/README.md` for that path.

`openFilePreview` is the exported platform-opening primitive. The caller chooses when to use it
and handles its rejected promise. `onError` reports thumbnail failures; the shared operation type
also includes `open` for callers that use one error reporter for both operations. CherryUI carries no file database,
logging, or translation dependency.

`FileAttachmentPreview` is the compact horizontal result variant. It requires the same `onPress`
callback while showing the shared file-type icon preset, filename metadata, and a caller-supplied
category label. It accepts metadata without a resolved URI, and `disabled` covers pending transfers
or unavailable sources; square thumbnail callers continue to use `FilePreview`.

`FilePreview` has four explicit visual variants. The default `thumbnail` uses the plugin and
platform rendering described above. `icon` keeps image thumbnails but represents other files with
only their type icon, for rows that already show the filename. `attachment` puts a file-type icon
above a multiline filename on a compact neutral tile; `card` puts the filename first and the icon
at the bottom on a roomier surface. The `icon`, `attachment`, and `card` variants retain image
thumbnails and caller-controlled opening. An
optional `badge` slot sits beside the document icon or over an image; callers own its meaning and
localized content. Library cards show the complete filename so its type remains visible; compact
attachment tiles may omit the extension from the title while retaining the complete accessible
label and type metadata.

Audio cards use a neutral waveform icon. Compact audio attachments show their extension below
the filename; opening and transcription state remain caller-owned.
The `icon` variant accepts `iconSize` for the glyph, independently of the tile's `size`;
omitting it keeps the existing 24-point glyph.

`file-preview/utils/file-presentation.ts` owns extension-to-icon routing and categorical theme
colors. Its icon choices follow desktop's `composer/tokenView/fileTokenPresentation.tsx`. The
file-specific adapters in `@cherrystudio/app-icons` retain the desktop Lucide 0.525.0 vector paths
where the current native Lucide version has renamed or redrawn them. They need no raster assets.

`MarkdownText` is the shared GitHub-flavored Markdown renderer. Static content uses the enriched
native renderer. A part that has streamed keeps the streaming renderer for its full mounted
lifetime, including terminal state, so completion does not remount its native subtree. Both receive
the same theme tokens, syntax palette, LaTeX flags, and typography scale. Native streaming mode ends
with each part, releasing pending tail blocks and requesting a final layout even when the text
itself is unchanged. `normalizeLatexDelimiters` from `@cherrystudio/ui/markdown` rewrites TeX
`\(...\)` and `\[...\]` delimiters to dollar math before either renderer parses them, and the
document exporter runs the same function so previews and exports agree. An inline formula never
crosses a blank line or a code region; a `\[` that owns its line opens a display block that may
span blank lines until a `\]` ends a line. Nested delimiters of the same kind are balanced and
the inner pair dropped. `\[...\]` only counts as math when its body carries a TeX signal such as
a command, `^`, `_`, `=`, or braces, so escaped citations like `\[1\]` stay text. Physical
formula newlines become spaces (after dropping TeX `%` comments and block-quote markers) so
Markdown cannot interpret equation lines as headings or quotes. During streaming, output stays
append-only: a formula whose meaning a later chunk could still change is withheld until its
paragraph closes, and an incomplete final formula retains its source. This only changes
presentation, not stored messages. Product code supplies the active font size step, decides how
links open, and
passes the native copy-menu labels already translated. The renderer presents those menus itself, on
text selections and on Markdown tables, so omitting the labels leaves the library's English
defaults:

```tsx
<MarkdownText
  fontSizeStep={fontSizeStep}
  isStreaming={isStreaming}
  markdown={markdown}
  onLinkPress={openLink}
  selectionMenuLabels={selectionMenuLabels}
/>;
```

`CodeBlock` presents one complete standalone source with a title, optional language, and one copy
action. It shares Markdown's native highlighting, theme, and typography via the CommonMark code
renderer (no duplicate native header or copy menu) inside a 192-point bounded `ScrollView` with
`nestedScrollEnabled` (adding a matching 14-point trailing inset on Android where CommonMark's
`LeadingMarginSpan` pads only the start edge). Short blocks keep their natural height; longer
blocks scroll vertically without clipping. It passes the original `code` to `onCopy`, retaining
trailing newlines and text beyond the visible viewport; callers own clipboard writes, labels, and
feedback. Native scroll recognition owns drags; standalone blocks disable competing text selection
and block context menus so the shared accessible button is the sole whole-code copy owner. Ordinary
Markdown code blocks keep their upstream GFM controls, including line-wrap toggle (localized via
`accessibilityLabels.codeBlock`) and copy actions. Mount large detail content only while its host
is open.

`createCodeBlockMarkdown` from `@cherrystudio/ui/markdown` wraps raw source in a safe fence. It is a
pure helper shared by code presentation, message copying/translation, and Agent input formatting.

`MarkdownText` accepts optional `blockRenderers` keyed by lowercase fence language. Each renderer
receives the source and a native code block as `fallback`. For example, the app registers
`{ mermaid: ({ source, fallback }) => <MermaidBlock source={source} fallback={fallback} /> }`.
Only complete top-level fences with a registered language are promoted. Nested examples, unfinished
closing lines and unknown languages stay in native Markdown. Reference links work across segments.
With no renderers the entire document stays in one native view. The caller owns the block's runtime,
state and failure handling.

Streaming updates use the Desktop cadence at the chat-state owner: 100 ms for small
messages, increasing with accumulated text length to at most 3 seconds. Terminal events
publish immediately. The Streamdown dependency patch allows one repair job and one latest
pending input per mounted renderer and publishes completed results within the same raw-source
generation. Replacement, clear, or repair-option changes start a new generation and remount
the native renderer; ordinary appends and completion retain it. This lets Android accept
repaired snapshots whose temporary closing delimiters change, while old-generation results
cannot return after replacement. It preserves full Markdown parsing; there is no tail-only
parser or persisted-content truncation.

The Android enriched-renderer patch similarly coalesces pending render requests instead of
queuing every full-text snapshot. It stops text/block fades past 64 * 1024 UTF-16 code units
without disabling native streaming filters or completion layout. Inline message disclosures
mount into natural layout immediately and unmount when closed; their visibility never waits
for a Markdown measurement or a height-animation callback.

Android streaming-status changes invalidate in-flight render jobs and schedule another render
even when the text is unchanged. Applying that result also invalidates Fabric/Yoga measurement
so completion or cancellation releases filtered tails and pending code-block presentation.
The native coalescer relies on Streamdown's generation key for source replacement isolation;
streaming callers that bypass Streamdown must key their native renderer by source generation.

The enriched-renderer patch also keeps overflowing tables horizontally scrollable across layout
updates, exposes native scroll indicators, and adds localized cell and tab-separated row copy to
the table context menu alongside whole-table copy. Whole-message copy stays with the message
actions. Before opening its code-block context menu, Android cancels ancestor gesture recognizers.
These behaviors are native and require a development-client rebuild after changing the patch.

When rendering selectable content inside a scroll surface, follow the selection and
scroll-cancellation contract in
[Interaction And Gesture Arbitration](../../docs/references/interaction-and-gesture-arbitration.md)
and verify the native interaction boundary on each supported platform.

`BackgroundPressArea` recognizes background taps without taking the list's JavaScript responder.
Its native view is the only owner of the press decision: movement and long-press thresholds,
scrolling, a touch that stops momentum, extra pointers and nested areas cancel it on the UI thread,
and JavaScript receives only completed presses. Readable content remains a background target.
Wrap controls with their own taps in `BackgroundPressExclusion`, keeping each exclusion bounded to
the press target and carrying the target's outer margins instead of covering a full-screen
overlay. CherryUI press targets that render inside background areas exclude themselves. The native
implementation requires regenerating Nitro bindings and rebuilding the development client when
changed.

`Typography` and `TypographyProps` are exported from `@cherrystudio/ui/components`.
Each role renders a single React Native `Text` and accepts its props, including `ref`, scaling,
selection, truncation, and accessibility. Use `tone` for semantic color, `emphasis` for
medium or strong text, `format` for code or tabular numbers and `fit` for constraints in a row.
`align` allows centered and right-aligned text. Existing `className` overrides continue to work.
Set `accessibilityRole="header"` where a title identifies a heading for screen readers.

| Role | Default classes |
| --- | --- |
| `Typography.Body` | `text-base text-foreground` |
| `Typography.Compact` | `text-sm text-foreground` |
| `Typography.Description` | `text-sm text-muted-foreground` |
| `Typography.Caption` | `text-xs text-muted-foreground` |
| `Typography.Heading` | `text-lg font-semibold text-foreground` |
| `Typography.SubsectionTitle` | `text-xl font-semibold text-foreground` |
| `Typography.SectionTitle` | `text-2xl font-semibold text-foreground` |
| `Typography.Title` | `text-3xl font-semibold text-foreground` |

Typography utilities are exported from `@cherrystudio/ui/utils`: `normalizeFontSizeStep`,
`resolveTypographyScale`, and `createTypographyCSSVariables` keep native style objects, runtime CSS
variables, MessageList geometry, and settings previews on the same three-step scale.

`MessagePart` is the business-neutral visual family for structured chat content. It owns status
rows, reasoning and tool detail sheets, feedback blocks, source links, placeholders, translation
separators, unknown-part warnings, and structured detail sections. Product code supplies resolved
labels, states, content, and actions; CherryUI does not read message schemas, tool metadata,
translations, file identifiers, or application navigation:

```tsx
<MessagePart.Tool
  state="complete"
  statusText="3 results"
  title="Web search"
>
  <MessagePart.Source label="Cherry Studio" onPress={openSource} url="https://cherry-ai.com" />
</MessagePart.Tool>
```

`MessagePart.Process` shows a read-only heading above the open running process and a disclosure
after it settles. The caller supplies localized summary text and can pass a self-updating timer
as `statusText` while it runs. The completed trigger places the status next to the title, followed
by a chevron. `defaultExpanded` sets its initial state.
`MessagePart.ToolGroup` defaults closed regardless of running state. Its optional controlled
`expanded`/`onExpandedChange` pair lets a message retain group state across outer disclosure
unmounts. The caller can supply a category icon and status text.

`MessagePart.Reasoning` opens the existing detail sheet at its default large height;
it never expands content inline. `detailTitle` supplies a stable reader title. Content mounts only
while open. The chat adapter owns one message-level reader above process folding, so committing a
streamed part or completing a reply cannot close a reader already open.
For inline reasoning, the chat adapter instead composes `MessagePart.ToolGroup` with
`MessagePart.TextBody variant="preview"`; tapping the preview opens that message-owned reader.

`MessagePart.Tool` and `MessagePart.Summary` accept `titleAnimation="none"` when adjacent content
already communicates live progress. The running state, status text, and detail action remain intact;
the default title animation is `shimmer`.
`MessagePart.Tool` also accepts an optional Lucide `icon` for a product-specific activity identity.
The shared summary owns its size, tone and placement.

The native Storybook exposes these states under the dedicated top-level `Message Parts` section.
`Message Parts/Playground` collects every public message-part primitive and state on one interactive
page for visual debugging.
`MessagePart.Error` is the inline failure block. With `onPress` it reads as a button and opens a
caller-owned detail surface, typically `MessagePart.Detail` with text and value sections.
`MessagePart.Detail` also accepts the shared sheet's fixed `footer` slot for a caller-owned action.

`MessagePart.Section` composes a quiet heading, an optional action, and content. Its `tone="danger"`
marks the heading with an error indicator while keeping the content readable. `SectionBody` is the
neutral padded reading surface for prose and fact rows; code renderers with their own surface are
composed directly below the section heading. `TextSection` and `ValueSection` use these same
primitives. The app supplies translated copy controls and highlighted code, so the UI package never
reads the clipboard or imports application preferences.

`MessagePart.TextBody` is the complete plain-text reading surface for tool output and diagnostic
details. Short text keeps the ordinary padded surface and natural height. Long text uses a 192-point
inner scroll viewport with at most 1000 characters and 20 source lines per native text block;
LegendList mounts only nearby blocks. Partial selection is local to a block, so native text views
are not recycled between blocks. Native scroll and selection recognizers own cancellation; Android enables
nested scrolling inside the detail sheet. There is no row tap or custom long-press handler. The
section's explicit copy action always uses the original value, including text outside the viewport
and original line endings. Gesture cancellation still requires acceptance on both platforms.
`variant="preview"` always uses the fixed-height viewport and disables partial selection for a
caller-owned tappable preview; wrap it in `BackgroundPressArea` so native scroll cancellation still
owns the tap decision. Other readers keep block selection and natural short-text height by default.

`splitTextBlocks` from `@cherrystudio/ui/utils` owns bounded reader chunks for `TextBody` and the file
reader. It normalizes line endings for display and continues very long lines without splitting
UTF-16 surrogate pairs; callers retain the original string for copying.

`MessagePart.Pending` owns the empty-response loader and its stable text-line height. An optional
`reason` names local work that delays the reply, such as attachment text recognition, while
`MessagePart.Reasoning state="running"` owns the active thinking row. Storybook groups both under
`Message Parts/Loading` for direct animation and theme inspection.

The pending indicator matches Desktop's
[`PlaceholderBlock`](https://github.com/CherryHQ/cherry-studio/blob/c40a14ba138255987f6f5019c77e5f51d80bc8d9/src/renderer/components/chat/messages/blocks/PlaceholderBlock.tsx)
and its `react-spinners` 0.14.1 `BeatLoader`: three 4-point neutral dots with 4-point gaps,
an 875ms linear cycle, and a 437.5ms delay on the middle dot. Each dot reaches 75% scale and 20%
opacity halfway through its cycle. Reanimated CSS animations own the native motion; no web loader
dependency is needed. The indicator exists only while the reply has no visible content, so content
or cancellation removes it immediately. Backgrounding and Reduce Motion remove the animation and
leave static dots; the surrounding status row retains its text-line height.

`Surface` is the semantic material boundary for shared product chrome. Callers choose a token-backed
`tone`, a `shape`, and optional `material` (`'frosted' | 'clear' | 'tinted'`, defaulting to `'tinted'`
for `tone="popover-tinted"` and `'frosted'` otherwise) or `backdropSampling` (`'scoped' | 'active'`
for cross-window Portal/Modal overlays on Android API 31+). CherryUI maps that specification to the
complete non-glass fallback and, where supported, native Liquid Glass (`GlassView` on iOS 26+,
`LiquidGlassSurfaceView` on Android API 31+) with the app's light or dark appearance. `Surface.Group`
wraps sibling floating surfaces in UIKit's `GlassContainer` on iOS 26+ so adjacent pills blend
smoothly. The `default`, `popover`, and `popover-tinted` tones supply neutral card and elevated
popover treatments (with `bg-popover` tint on `popover-tinted` and `dark:bg-secondary` lifted
interior contrast on non-glass fallbacks), while `tone="chrome"` marks floating navigation controls
using untinted Liquid Glass on supported iOS versions and a 95% opaque card fill with a border
elsewhere.

```tsx
<Surface interactive shape="pill" tone="chrome">
  <TactilePressable
    accessibilityLabel={label}
    accessibilityRole="button"
    className="size-11 items-center justify-center"
    onPress={onPress}
  >
    {icon}
  </TactilePressable>
</Surface>
```

Raw fallback classes, numeric radii, tint colors, and styles are private implementation details for
package components that need dynamic or animated geometry.

`ProgressiveBlur` provides edge-anchored (`top` or `bottom`) progressive optical blur backed by
the local `@cherrystudio/liquid-material` native module (`ProgressiveBlur.Scope`,
`ProgressiveBlur.Target`, `ProgressiveBlur.EdgeContainer`, and `useProgressiveBlurRescan`). On
iOS 26+ it uses Apple's official UIKit `UIScrollEdgeEffect` (`.soft`),
`UIViewController.setContentScrollView(_:for:.top)`, and `UIScrollEdgeElementContainerInteraction`
with zero synthetic stacked `BlurView` overlays, falling back to a clean six-stop semantic surface
gradient on iOS < 26. On Android API 31+, `ProgressiveBlur.Target` records the scrolling subtree
into one hardware `RenderNode` DisplayList shared by both `ProgressiveBlur` (`LiquidEdgeBlurView`
with dual-radius GPU `RenderEffect` + AGSL `smoothstep` masking on API 33+) and sibling floating
`Surface` pills/buttons (`LiquidGlassSurfaceView` with SDF refraction and neutral specular rim).

`ScrollToBottomButton` is a localized floating control for scrollable surfaces with a measured
bottom accessory. It owns the CherryUI surface, position, and visibility motion; the caller owns
the at-bottom state and the one-shot scroll action:

```tsx
<ScrollToBottomButton
  accessibilityLabel={t('chat.message.scrollToBottom')}
  bottomAccessoryHeight={composerHeight}
  gap={5}
  isAtBottom={isAtBottom}
  onPress={scrollToBottom}
/>;
```

`Dialog` is the shared centered content dialog for decisions that need custom content, such as
an external link. Pass `open`, `onOpenChange`, and `title`, then compose content and action buttons
as children. Actions do not automatically dismiss it, so callers can wait for a successful save.
Backdrop presses and swipe dismissal are disabled; `onOpenChange` handles system dismissal
requests. Content scrolls when large text or a small viewport requires it.
Mount it inside `Portal.AccessibilityBoundary` so an open dialog hides background content from
screen readers; closing or unmounting the dialog releases that isolation.

`Alert` is the shared native dialog primitive. Mount one provider at the application root and
inject localized default action labels there; feature code can then enqueue informational,
confirmation, and prompt dialogs through `useAlert()` without owning dialog rendering:

```tsx
<Alert.Provider labels={{ cancel: t('common.cancel'), ok: t('common.ok') }}>
  <App />
</Alert.Provider>
```

The provider presents queued dialogs in request order. Confirmation and prompt actions close
without waiting for asynchronous business work, so failures can enqueue their own follow-up alert.
The standalone `<Alert>` primitive remains available for controlled dialog composition.

`Toast` is the shared gateway for temporary global notifications. Mount one provider at the
application root; feature code then shows notifications through `useToast()` without importing the
underlying toast library or mounting another host:

```tsx
<Toast.Provider>
  <App />
</Toast.Provider>

const { toast } = useToast();
toast.show({ label: 'Saved', variant: 'success' });
```

Toasts appear at the top center and size to their content. The viewport is capped at `max-w-sm`
within the screen's safe-area gutters; longer messages wrap instead of overflowing. The gateway
preserves the current four-second default duration and exposes `default`, `success`, `warning`,
and `danger` variants.

`Avatar` composes an image or fallback inside a clipped face while keeping badges outside that
clipping boundary. It accepts numeric sizes so product avatars can follow their surrounding layout,
and supports circular and rounded-square faces:

```tsx
<Avatar accessibilityLabel="OpenAI" shape="rounded" size={26}>
  <Avatar.Image contentFit="contain" scale={0.8125} source={source} />
  <Avatar.Badge placement="bottom-end">
    <StatusDot />
  </Avatar.Badge>
</Avatar>
```

Use `Avatar.Fallback` when no image is available. `Avatar.Image`, `Avatar.Fallback`, and
`Avatar.Badge` read the root size through context and must be nested directly inside `Avatar`.

`Button` keeps React Native's `Pressable` outermost (preserving Android `hitSlop` and accessibility
semantics) around an `Animated.View` visual surface that drives UI-thread press-in scaling
(`pressMotion.scale`, exempting trigger-only buttons without press handlers, inline `link`
variants, and Reduce Motion). It supports 5 converged variants — `default`, `secondary`, `ghost`,
`link` (with optional `underline`), and `destructive` — along with loading and disabled (`opacity-40`)
states. The optional `haptic` prop accepts `selection`, `light`, or `medium` to acknowledge a committed
press. Buttons are silent by default. The operation owner triggers outcome feedback after it confirms
the result. Large/standalone actions (`size="lg"`) default to `shape="pill"` (`rounded-full`, `min-h-12`);
all other sizes (`xs`, `sm`, `default`, `inline`) default to `shape="rounded"` (`rounded-xl`, with `default`
at `min-h-11` for 44pt form parity) unless `shape="pill"` is passed explicitly. `inline` is a compact
zero-horizontal-padding action for headings or prose. Android bottom actions use `Button` directly
within sheet/dialog containers without caller platform branching. The `icon` prop renders an icon before
the label and automatically switches to the matching icon-only padding when no label is provided.
Icon-only buttons must provide an `accessibilityLabel`. `Button.Label` remains available for custom
composed content. Callers do not need an Expo UI `Host`. The visually compact `xs` size supplies an
8-point hit slop by default so its effective touch target remains usable.

`TactilePressable` adds Button's press scale and spring recovery to a custom surface. It keeps
the [product caller](../../src/frontend/components/FileEntryPreview/FileEntryImage/index.tsx) responsible
for the action, accessibility and content. Inside CherryUI, the outer React Native `Pressable`
owns `hitSlop`. Keep placement, `active:`,
and `disabled:` classes on `className`. Put row direction, child alignment, gaps, and the surface
that scales in `contentClassName` or `contentStyle`. Override the pressed scale with `scaleTo`.
Disabled controls and Reduce Motion skip scaling. Plain children get Button's `active:opacity-80`
feedback even under Reduce Motion. Override it with `className` or pass a child function that
uses `pressed` to provide its own feedback. `useTactilePress` and `useTactilePressScale`
are available from the component entry point for controls that own their press target.

`MorphSlot` cross-fades and scales an in-place state swap when the caller changes `slotKey`.
Pass `variant="glass-swap"` for subtle lifted liquid-glass transitions (used by `Button.Status` and
`SlideToConfirm`). `className` and `style` apply to the persistent slot container. Pass
`animated={false}` for instant swaps. The slot also swaps instantly when system Reduce Motion is
enabled.

```tsx
<TactilePressable
  accessibilityLabel={isStreaming ? stopLabel : sendLabel}
  accessibilityRole="button"
  onPress={isStreaming ? stop : send}
>
  <MorphSlot slotKey={isStreaming ? 'stop' : 'send'}>
    {isStreaming ? <StopIcon /> : <SendIcon />}
  </MorphSlot>
</TactilePressable>
```

`EmojiGrid` renders localized emoji sections in a bounded container. Its host controls the
query, matching sections and selected value. The category bar follows the first visible section.
Search flattens the supplied matches into a single grid. The optional `emojiPicker` slot on
`AvatarPresetPickerSheet` adds a secondary action below the character controls. It opens the
grid inside the same sheet, with a back action to return to presets. Closing the sheet resets
the view without changing the caller's selection.

`Picker.Search` places a controlled `SearchField` in the page, a sheet, an embedded slot or a
toolbar (with an optional trailing action). `SearchField` also supports `variant="glass"` for
floating optical capsules over scrolling surfaces alongside its default `surface` and `subtle`
variants. `Picker.List` fits a
sheet with regular body insets. `Picker.InsetList` takes ownership of the bottom safe area
inside a sheet with `bodyInset="none"`. Choose `Picker.Option` for an overlay with first-row
focus, `Picker.Choice` for a simple selection and `Picker.Group` with `Picker.Result` for
indexed or multi-select data. `IdentityChoice` provides a separate edit target.

Pass the props from `useOverlayPickerSheet` or `useSearchablePickerSheet` to `BottomSheet`.
The former owns the focus reference shared with the first option and keeps the keyboard in
place. The latter returns `null` while unmounted. A controlled close retains the sheet until
settlement. Interactive dismissal and navigation unmount it immediately. An interrupted close
resets size and search on reopening. The caller supplies the reset action and owns the query.

`IndexRail` consumes keyed, labeled anchors, their active index, a shared blur target and an
icon renderer. Reserve `IndexRail.width` alongside the list. A completed tap navigates, a held
drag only previews, and scrolling cancels the pending action. Live reduced motion removes the
preview fade. Map the returned index to the corresponding list item in the data owner.

`ActionList.Tiles` groups large `ActionList.Tile` actions above `ActionList.Row` items inside
`ActionList`. Only an actionable row with a value shows a chevron. A row without an action
exposes its value as static text. Route focus, uploads,
permissions, attachment selection and cancellation stay in the host.

Use `Section.IdentityItem` for a single-line title with an optional mark, one-line detail,
leading image and trailing status or action. Include non-textual states in the row's translated
`accessibilityLabel`. A grouped `Section` coordinates separator visibility during a press.
A virtual list owns its item order, identity and boundaries. Render `Section.ListHeader`,
`Section.Slice` and `Section.Separator` within recycled cells so they share the same surface.

`Badge` and `Badge.Icon` are inert marks. The row announces their meaning once. Use a neutral
label for a capability or type. `Badge.Status` pairs a success dot with readable text for a
confirmed result, including outside a row. Use `Chip` for interactive selection.
`ValueRow` takes formatted strings. Use `detail` for wrapping, selectable details, `overview` for
aligned totals, or `compact` within `ValueRow.Summary` for a short confirmation.

`TextField label={label}` places a standard label before its children. Keep the explicit
`TextField.Label` slot for richer content. `NumericInput` uses the number pad and keeps draft
text, including an empty string. The feature validates and commits it. `Stepper` receives a
controlled value, valid bounds, a positive increment and translated action labels. It clamps
intent to the supplied range and emits selection feedback only for a changed value.

`Section.Header` owns its intrinsic row, typography, and minimum height. A header nested directly in
`Section` receives the grouped title inset from the root; a standalone header receives placement
from its immediate parent. `Section.Item` and its semantic row variants use `density="compact"`,
`"default"`, or `"comfortable"` for intrinsic vertical spacing.
Pressable rows omit the right chevron by default. Pass `showChevron` when an editable value
sits beside read-only data or the row leads deeper into a folder. Selectors and disclosure
controls own their directional indicators.
`Section` styles only its own row kinds. A component that always renders exactly one of them, such
as a wrapper choosing between a selectable and a read-only row, sets the static `sectionItem = true`
(typed by `SectionItemComponent`) and passes `onPressedChange` through, so its separators follow
press state like any row.

Locked content belongs to someone else: it shows its value at full contrast, without the means to
change it, and explains why when pressed. `LockedAppearanceProvider` supplies the owner's mark
(`icon`, sized by `className`) and the `reason` shown in an `InfoPopover`; without a reason locks
stay silent. `Switch`, `Tabs`, `Input`, `SelectionIndicator` and the `Section` rows take `locked`:
they drop their edit affordances, and on their own carry the mark in its place. The switch draws a
neutral track on both platforms, with the mark on its thumb when alone, because the iOS system
switch cannot carry one. `LockedGroup` encloses a block in one outlined card headed by the mark and
reason, locks the editable components inside and flattens the sections inside into
its card, where their footers drop out. The header names the owner once, so nothing inside repeats
the mark. A `Section.Item` locks only when it edits
something; a row that only navigates or copies passes `locked={false}`. A virtualized list draws a
group one item at a time with `LockedGroupSlice`; `LockedMark` and `LockedTrigger` serve custom
controls.

Use `inset="none"` when the containing surface already supplies the horizontal gutter; the default
keeps the row's standard inset.

`Tabs` uses one cross-platform React Native + Reanimated implementation across iOS, Android, and Web
with 3 converged variants: `segmented` (default — 40pt capsule track with UI-thread `spring.settle`
sliding indicator, snapping on first layout measurement), `underline` (clean bottom-rule tabs), and
`pill` (loose rounded pills). All three support `fill` and `hug` layouts, disabled items (`opacity-40`),
custom child renderers, and system font scaling.

`DateRangePicker` is a controlled calendar for selecting a start and end day on one surface.
It adapts `react-native-ui-datepicker` with Cherry typography, theme tokens, range highlighting,
month/year navigation, and the caller's resolved `locale`, including both Chinese scripts.
Its `value` and `onValueChange` use `DateRangeValue` (`startDate`/`endDate`, both optional `Date`s);
the end stays absent while a new range is being selected. `minimumDate` and `maximumDate` constrain
selection. The caller owns surrounding insets, presets, incomplete-selection copy, confirmation,
and conversion to application-specific day boundaries. Tapping a completed range starts a new one;
tapping its pending start again selects that single day.
Public `Date` values represent local calendar days. The adapter exchanges date-only values with
the vendor in UTC and reconstructs local dates on selection, avoiding the vendor's timezone
conversion shifting a pressed day. The vendor's UTC-based today decoration is not used; the
calendar uses Monday-first weeks, matching the app's usage calendar.
It adds no native module or platform-specific component API.

`Section.RadioItem` is the controlled single-choice row. It owns the radio accessibility state,
selected checkmark, disclosure behavior, and leading-content inset; the caller owns the selected
value and persistence. The default grouped `Section` supplies its surface and separators. Use
`variant="plain"` for an edge-to-edge list without the grouped surface or separators:

```tsx
<Section>
  {options.map((option) => (
    <Section.RadioItem
      key={option.value}
      label={option.label}
      onPress={() => setValue(option.value)}
      selected={option.value === value}
    />
  ))}
</Section>
```

`RadioGroup` provides single selection for cards and custom layouts. Its items expose the
checked state to assistive technology and play a selection haptic when the choice changes.
For a fixed set of strings or numbers, pass `options` and render one item per value. The
render function receives the value and its index. The group infers the controlled value
and callback from the options. Give `RadioGroup.Item`
the same type to check its value independently. Supply `options` whenever `value` can be
`null` or `undefined` or when using `allowDeselect`. Direct children without `options` require
a non-null string or number and do not support deselection.

```tsx
const modes = ['system', 'light', 'dark'] as const;
type Mode = (typeof modes)[number];

<RadioGroup options={modes} value={mode} onValueChange={setMode}>
  {(value) => (
    <RadioGroup.Item<Mode> key={value} value={value} accessibilityLabel={labels[value]}>
      {({ selected }) => <PreviewCard label={labels[value]} selected={selected} />}
    </RadioGroup.Item>
  )}
</RadioGroup>;
```

`Switch` and `Slider` keep one controlled CherryUI contract. Android and Web use Cherry-owned
controls with circular switch thumbs, thin slider tracks, and mobile touch targets. Their geometry
follows the desktop visual direction while colors use Mobile theme tokens. Switches use
`control-active`, matching the desktop switch's fixed `brand-600` green. The white thumb has a
one-point darkened outline on Android and Web; iOS applies the same green to its native toggle.
iOS retains its private SwiftUI adapters. Feature code never imports a platform UI SDK or branches
on the operating system.

`Section.SwitchItem` is the controlled setting row for one boolean action. The row is the only
press target and switch accessibility node; its trailing switch is a package-private visual
indicator. Use a separate `Switch` when the surrounding row also contains another action:

```tsx
<Section.SwitchItem
  label="Notifications"
  onValueChange={setNotificationsEnabled}
  value={notificationsEnabled}
/>
```

Use `Section.SelectItem` when a grouped settings row opens a picker. It standardizes the current
value, optional value icon, truncation, and down disclosure indicator. Use `SelectField` for the
same interaction in a standalone form, where it shares the border, field surface, height, disabled
state, and pressed feedback of other form controls:

```tsx
<Section.SelectItem label="Language" onPress={openLanguagePicker} value="English" />

<SelectField accessibilityLabel="Select model" onPress={openModelPicker}>
  <SelectField.Label>Model</SelectField.Label>
  <SelectField.Value>
    <ModelIcon />
    <SelectField.ValueText>Claude</SelectField.ValueText>
  </SelectField.Value>
</SelectField>
```

`OptionPickerBottomSheet` is the matching controlled single-choice surface. It renders an
edge-to-edge list of `Section.RadioItem` rows without separators, changes only a newly selected
value, and closes after any selection. The caller owns localized labels, the selected value, and
persistence:

```tsx
<OptionPickerBottomSheet
  onClose={closePicker}
  onValueChange={setLanguage}
  open={isPickerOpen}
  options={languages}
  selectedValue={language}
  size="compact"
  title="Language"
/>
```

`SelectionIndicator` is the decorative selected/unselected mark inside a parent checkbox or radio
row. The parent owns the accessible role, state, and press handling. Use its `overlay` variant when
the unselected ring sits on imagery and needs a dark contrast fill. A form that mixes single and
multiple choice passes `control="radio"` (dot) or `control="checkbox"` (square check) so the shape,
not a caption, tells them apart.

`Chip` is dedicated to interactive selection toggles (`Chip.Selectable` + `Chip.Label`) with a quiet
borderless resting capsule (`bg-secondary border-transparent`), selected border emphasis
(`border-border-selected bg-secondary-active`), tactile press scaling, and `opacity-40` disabled
parity. Static metadata annotations belong to `Badge` (`Badge`, `Badge.Icon`, `Badge.Status`,
`Badge.Action`, `Badge.Slot`), which pairs inline `rounded-md` continuous geometry with `rounded-full`
status and action pills. Use `Badge.Inline` for plain status text beside values or in a dense table.

```tsx
import { Badge, Chip } from '@cherrystudio/ui/components';

<Chip.Selectable selected={isReasoningEnabled} onSelectedChange={setIsReasoningEnabled}>
  Reasoning
</Chip.Selectable>;

<Badge label="128k context" />;
```

`Chip.Selectable` toggles when the whole chip is pressed and remains controlled by the caller.
Read-only status tags use `<Badge label="..." />` with a `neutral`, `info`, `success`, `warning`
or `error` tone. Existing `positive` badges share the success treatment. Set `accessible` for a
standalone label and `truncate` for tight spaces. Use `Badge.Status` for a positive status with a dot.

`ContentState` is the platform-neutral Loading, Empty, and Error family for content surfaces. Its
explicit variants avoid boolean state combinations while sharing the content hierarchy, optional
icon, and up to two actions. Loading uses CherryUI `Spinner`; actions use CherryUI `Button`.
Product code keeps query state, retry behavior, list mounting, and localized copy:

```tsx
<ContentState.Error
  description={error.message}
  primaryAction={{ children: t('common.retry'), onPress: () => void refetch() }}
  title={t('common.loadFailed')}
/>;
```

Keep screen, list, composer, and card insets in the consuming feature and compose the state inside
that layout. Use `layout="centered"`, `layout="leading"`, or `layout="row"` for the state's internal
direction and alignment. `prominence="prominent"` raises the title and action hierarchy without
allocating any surrounding room. `ContentState` deliberately has no query, retry, inset, card, or
compact-mode props.

Shared components with text must be content-driven: avoid fixed width or height, keep React Native's
system font scaling enabled, and allow constrained labels to wrap. `Button` follows this rule by
using padding for its touch target and letting its label shrink and grow the container.

`TextAnimation.Rotating` cycles short, single-line phrases vertically while reserving the width of
the longest phrase, so surrounding content does not move between changes. Use the compound root to
share timing across animated values, or use the variant by itself:

```tsx
import { TextAnimation } from '@cherrystudio/ui/components';
import { Text } from 'react-native';

<TextAnimation duration={2200}>
  <Text>Cherry Studio is </Text>
  <TextAnimation.Rotating
    text={['focused', 'fluid', 'yours']}
    textClassName="font-semibold text-primary"
  />
</TextAnimation>;
```

The variant respects Reduce Motion and `enabled={false}`. Its `className` styles the clipping
container; `textClassName` styles the phrases.
`direction` sets which way each change travels: `up` (the default) brings the next phrase in from
below, and `down` brings it in from above. A string value uses the direction supplied with that
change, so it can follow the direction of a value change such as a level going up or down.
Each change moves a short distance on a critically damped spring while the outgoing phrase fades out
before the incoming one fades in. A phrase called back mid-exit continues from its current position,
and every outgoing phrase stays mounted until it has faded, so rapid or reversed changes stay
continuous. The initial phrase appears settled; only later changes animate.

`TextField` is the provider-neutral field group for labels, descriptions, validation errors, and
shared disabled/invalid/required state. Use its compound members instead of importing loose field
typography primitives:

```tsx
<TextField disabled={isSaving} invalid={Boolean(errorMessage)} required>
  <TextField.Label>{label}</TextField.Label>
  <Input accessibilityLabel={label} onChangeText={setValue} value={value} />
  <TextField.Description>{hint}</TextField.Description>
  <TextField.Error>{errorMessage}</TextField.Error>
</TextField>
```

The component family owns its text presentation and maps neutral Cherry state to the private UI
provider. Product code should pass the same neutral state directly to an `Input` only when that
input needs to override the enclosing field.

`Input` is the shared field for ordinary and sensitive text. Set `type="password"` for passwords,
API keys, and other secrets; the password variant keeps the controlled value with the caller, owns
whether that value is revealed and where blurred content is displayed, and renders the visibility
action inside the field. Callers must provide localized action labels:

```tsx
import { Input } from '@cherrystudio/ui/components';

<Input
  accessibilityLabel={t('settings.provider.apiService.apiKey')}
  onChangeText={setApiKey}
  type="password"
  value={apiKey}
  visibilityAccessibilityLabels={{
    hide: t('settings.provider.apiService.hideApiKeys'),
    show: t('settings.provider.apiService.showApiKeys'),
  }}
/>;
```

Password visibility starts hidden on every mount. Toggling keeps input focus by default; set
`blurOnVisibilityToggle` only when a consumer intentionally relies on blur to dismiss the keyboard
or commit its draft value. Blurred content is positioned at the start; focusing releases selection
control to the native input, including `selectTextOnFocus`. The password variant fixes `multiline`,
`secureTextEntry`, `selection`, `autoCapitalize`, and `autoCorrect`, while forwarding the remaining
compatible `Input` props. Its `style` prop targets the composed field container. Disabling the field
also disables its visibility action. Plain inputs default to `type="text"`, and their `style` prop
continues to target the native field.
Use `variant="bare"` when the caller owns the field’s border, spacing, and typography.
Multiline fields default to a fixed four-line viewport. Use `multilineMode="autoGrow"` for content height or `multilineMode="fill"` with a caller-sized layout for a scrolling editor.

`useFieldText(value, onChangeText)` is exported from `@cherrystudio/ui/components` for
feature-specific native text editors that need their own presentation. Pass its returned
`[text, changeText]` to the native input's `value` and `onChangeText`. Call the hook inside the
component rendered within a sheet's portal, rather than in the component supplying the sheet's
children. It keeps native edits local while the caller's value echoes through the portal, avoiding
stale text writes that disrupt Android composition and move the caret on deletion. The caller still
owns the draft and persistence; update its value synchronously, outside a transition. Changed
external values and rewritten or rejected edits still reconcile to the caller's value. `Input`
and `SearchField` already use this hook internally.

`InfoPopover` presents caller-owned text next to a tap trigger, with bounded scrolling. Its
`children` are presentation-only; the component owns the tap and exposes the caller's
`accessibilityLabel`, which names the action rather than repeating `text`. Callers supply `text`; the panel displays only that content.
It shares menu placement, surface, motion, focus restoration, and the system-modal overlay. Outside
taps, system back, and viewport changes dismiss it without changing the underlying layout.

`AnchoredInfoPopover` accepts a caller-owned `InfoPopoverAnchor` in window coordinates instead of
wrapping a trigger. Native editor links and inline transcript text use it when they measure their
own text ranges. Passing no anchor closes it; it retains the last text and position through exit.
Its keyboard-preserving overlay shares the existing menu surface and bounded text reader. Optional
children compose a visual readout while `text` supplies its accessible description; optional
`footer` renders interactive actions below the readout outside its `accessible` node, `width`
requests a compact panel within the usual safe-area bounds, and `placement="above"` prefers the
space above the anchor. The composed presentation remains stable through dismissal.

`ActionMenu` and `ContextMenu` each accept one trigger element and a flat, stable `items` array.
On Android, `ActionMenu`’s `AnchoredTrigger` owns the press and accessibility target. Give its
child an accessible label and use a ghost button or non-interactive artwork for the visual.

```tsx
import {
  ActionMenu,
  Button,
  ContextMenu,
  ScrollInteractionBoundary,
  type MenuItem,
} from '@cherrystudio/ui/components';

const items = [
  { id: 'rename', label: 'Rename', onPress: rename },
  { destructive: true, id: 'delete', label: 'Delete', onPress: remove },
] satisfies readonly MenuItem[];

<ActionMenu items={items}>
  <Button accessibilityLabel="More actions" variant="ghost">More</Button>
</ActionMenu>;

// A long-press contextual menu that keeps the child's normal tap behavior.
<ContextMenu items={items}>
  <MessageRow />
</ContextMenu>;

// An interactive row: the tap waits for the menu's long press to fail on Android.
<ContextMenu items={items}>
  <ContextMenu.Trigger accessibilityRole="button" onPress={openItem}>
    {({ pressed }) => <RowContent pressed={pressed} />}
  </ContextMenu.Trigger>
</ContextMenu>;

// The scroll owner exposes drag and momentum state to every descendant context menu.
<ScrollInteractionBoundary>
  {(scrollHandlers) => <ScrollView {...scrollHandlers}>{rows}</ScrollView>}
</ScrollInteractionBoundary>;
```

Item IDs must be unique within a menu. `checked` is controlled; omitting it creates a regular
action, while `false` and `true` create off and on check states. An empty `ContextMenu` keeps its
wrapper mounted with no available actions so enabling actions does not remount its content.
Android `ActionMenu` and `ContextMenu` share the composer add menu's surface, rounded rows,
expanding panel, and slide/blur/fade motion. Use these shared components for anchored action
lists throughout the app instead of adding another menu presentation. iOS retains native action
and context menus. Long-press timing is platform-owned: iOS uses `UIContextMenuInteraction`, and
Android reads its timeout and movement tolerance from the system configuration.

Android context menus use the pointer's window coordinates when the long press commits. They open
next to that point, shift inside the horizontal safe area, and open above it when there is more
room there. Tap menus remain aligned to their measured button bounds. iOS menu placement is
UIKit-owned.

Use `ContextMenuExclusion` as the `View` around a region with independent interaction. On Android,
its touch start disables the enclosing menu recognizer and guards queued opening work. On iOS,
it withholds the native menu's items until the next touch starts; the native delegate returns no
menu configuration for an empty list. It preserves child touch handlers and does not claim the
responder or stop bubbling. Android release or cancellation rearms the recognizer, while the
event-time exclusion remains sticky until the next touch start. UIKit owns native recognition,
scroll arbitration, and presentation.

The Android scroll boundary keeps a drag/momentum cancellation sticky until a fresh touch starts.
A touch-cancel event alone is not evidence of scrolling: a successful native long press cancels
React Native touches too, and must still be allowed to open its menu.

Cherry-rendered menus use an opaque `popover` surface with a soft external shadow, keeping the
panel distinct from the composer and page. Dark mode layers a neutral `secondary` fill over that
opaque base for separation from other dark surfaces. Content clipping stays inside the shadow boundary. Leading icons sit in
40-point neutral circles within 56-point minimum rows; labels retain `popover-foreground` contrast,
pressed rows use `secondary-active`, and trailing checkmarks and switches keep their state cues.

Android tap menus own one press target even when their trigger contains a `Button` or `Pressable`.
The child remains presentation-only; `disabled`, accessibility disabled state, and
`pointerEvents="none"` all disable the menu trigger. Long-press menus retain the child's ordinary
tap and accessibility actions.

`ContextMenu.Trigger` supplies a Gesture Handler press target for tappable menu rows. Android
connects it to the enclosing menu's long press with `requireToFail`, so the tap cannot preempt the
menu and a committed long press cancels it. Both recognizers use the Gesture Handler 3 API;
the relation stays attached when menu items are disabled so the press target does not switch
implementations or remount its content. The trigger can sit beneath an `asChild` navigation link,
and it remains an ordinary press target outside a menu (for example, in selection mode). iOS keeps
its native context-menu recognition and the existing Gesture Handler press target. Callers supply
the tap action, accessibility props, and content; pressed styling belongs on that content.
A touch begun during scrolling fails menu recognition before activation and cannot become a row
tap when momentum ends. The next touch can recognize normally.

The Android menus keep a 208-point width cap, wrapping labels, checkmarks, destructive text,
bounded scrolling, and safe-area positioning. They open above or below their anchor according to
available space. All Cherry-rendered menus, including `Composer.Menu`, use the same private
overlay root, `MenuRow`, `MenuPanel`, and lifecycle hooks. Android menus and `Composer.Menu`
use a focus-preserving overlay so opening or closing does not synthesize keyboard transitions
and move an underlying chat list. The overlay preserves the caller's theme/context and handles
Android Back. Opening
focuses the first item; dismissing without a selection restores the trigger's focus. A viewport
change dismisses the measured presentation instead of retaining a stale anchor. Android action
and context menus also dismiss when the keyboard starts showing or hiding, since that can move
their trigger without changing the window dimensions.

Outside taps and system back close them; closing immediately disables item interaction and retains
the overlay until its animation and removal finish. Reduced motion skips the animation.
An enabled selection is accepted once and runs after dismissal, so actions can safely open
a system picker or navigate; it does not restore old focus over the destination. Searchable pickers,
selection sheets, forms, and system media/share interfaces retain their own interaction contracts.
Expo Router page previews remain owned by `Link.Preview` / `Link.Menu`, not these components.

Wrap every scroll component containing a gesture-owned `ContextMenu` in one
`ScrollInteractionBoundary`. The boundary supplies drag, momentum, and touch handlers through its
render callback without rendering another native view. Pass an existing scroll handler to the
boundary itself when it needs to be composed with interaction arbitration. Android menus read
the nearest boundary's state. A touch that only stops momentum stays ineligible until a new touch
begins. The boundary is shared across platforms, while iOS keeps its native context-menu
recognition and UIKit arbitration.
A custom trigger for a gesture-owned menu component must forward `accessibilityActions` and `onAccessibilityAction` to its accessible native
target.

`ContextMenu` recognition follows
[Interaction And Gesture Arbitration](../../docs/references/interaction-and-gesture-arbitration.md):
on iOS the default system `UIContextMenuInteraction` owns the long press and its coordination with
scroll ancestors; on Android and for explicitly timed iOS menus, the long press is a
`react-native-gesture-handler` recognizer in the shared gesture arena, so committed scrolling and
pan gestures cancel it. Its native view is only a system
configuration bridge on Android with no menu items and never presents a popup. Default timing and
touch slop come from Android `ViewConfiguration`, including the user's system long-press timeout.
An explicit duration overrides only timing; iOS retains its native recognizer's movement tolerance.
For gesture-owned menus, the enabled items are also exposed as accessibility custom actions on the
trigger child, so the contextual operations do not depend on long press; default iOS accessibility
stays with the system interaction. Verify changed gesture boundaries on a device — the arbitration
reference is `Status: design` and JavaScript tests cannot prove recognizer timing.

The native implementation is adapted from MIT-licensed Nitro menu projects. See
[third-party-notices.md](third-party-notices.md) for the complete attribution and license text.

`BottomSheet` is the shared height-regulated mobile sheet. Its public API, ownership, dismissal,
height, nested-page, and platform behavior live in the colocated
[Bottom Sheet reference](./src/components/bottom-sheet/README.md).

`Composer` is a shared input surface: a text field that grows with its content and, under it, a
toolbar row. Nothing but the field is built in. It is fully controlled — the caller owns `value` —
and carries no i18n, attachment handling, or picking logic, so the same component backs a chat
screen, an image prompt, or a story.

```tsx
import { Composer } from '@cherrystudio/ui/components';

<Composer
  labels={{ send: t('chat.input.action.sendMessage') }}
  onChangeText={setDraft}
  onSend={send}
  onStop={stop}
  placeholder={t('chat.inputPlaceholder')}
  streaming={isStreaming}
  value={draft}
/>;
```

That renders the default layout — the field, and a toolbar holding nothing but send. Pass `children`
to arrange the parts yourself and to fill the toolbar with your own tools:

```tsx
<Composer onChangeText={setDraft} onSend={send} value={draft}>
  <Composer.Input placeholder={t('chat.inputPlaceholder')} />
  <Composer.Toolbar>
    <Composer.Menu accessibilityLabel={t('chat.media.attach')}>
      <Composer.Menu.Item icon={<CameraIcon />} label={t('chat.media.camera')} onPress={openCamera} />
      <Composer.Menu.Item icon={<ImagesIcon />} label={t('chat.media.photos')} onPress={pickPhotos} />
    </Composer.Menu>
    <Composer.Action accessibilityLabel={t('model.select')} onPress={openModelPicker}>
      <SlidersHorizontalIcon className="size-6 text-foreground" />
    </Composer.Action>
    <Composer.Send />
  </Composer.Toolbar>
</Composer>;
```

Nothing is mandatory, sending included — the root does not check what you composed. Tools sit where
they are written and `Composer.Send` pins itself right, so adding one never moves the send button and
callers never need grouping views. `Composer.Action` is the button shell every tool should use: it
owns the circle, the 44pt slop, and the tint, so the row stays one size and one material no matter
who contributed a button to it.

`Composer.Input` accepts `submitOnReturn` and `onReturnSubmit`. When both are set, the soft
keyboard shows Send and a native submit event supplies the current Markdown without inserting a
newline or blurring the field. The caller connects that snapshot to its normal guarded submission
path. IME composition, paste and `inputRef.current.insertText('\n')` stay on the native editing
path. On iOS and iPadOS, hardware Return follows the same preference, and Shift+Return inserts
a newline. With the preference off, Return keeps its ordinary newline and list-editing behavior.
While Return submits, the native text menu offers an action labelled by `insertNewlineLabel`.
It inserts at the caret or after selected text without replacing that text or submitting.
The native menu retains the system editing actions and works without a nonempty selection.
The native contract is maintained in the enriched-input dependency patch and needs an updated
development client on both platforms.

`Composer.Dock` applies horizontal and safe-area insets and follows the keyboard. It floats above
screen content by default. Use `layoutMode="flow"` when the parent should reserve its space through
normal flex layout; this avoids measuring the dock back into React state. Pair the floating mode
with `useComposerDockLayout()` when content behind the dock needs the reserved inset, keyboard
offset, or shared live height used by another floating control:

```tsx
const dock = useComposerDockLayout();

<MessageList contentBottomInset={dock.contentBottomInset} renderMessage={renderMessage} />;
<Composer.Dock onHeightChange={dock.handleInputHeightChange}>
  <ComposerSurface />
</Composer.Dock>;
```

For a screen that supports manual large-editor presentation, wrap its content and header in
`Composer.Expansion` (supplying `topInset` when a persistent top header stays visible) and use
`Composer.Dock layoutMode="expandable"`. Its flow placeholder reserves
only compact input space; expansion stays in the same native subtree above the transcript.
Chat uses `layoutMode="expandable-overlay"` instead: there is no flow placeholder, and
`useComposerExpansion().meta.contentInset` publishes the dock's measured height for the keyboard
list's `contentInsetEndAdjustment`. Keyboard motion and editor growth then share one inset owner
without resizing the list viewport or rerendering the screen for every height sample. The inset
and `dockLift` stay fixed through manual expansion so background content does not shift, and the
inset clears when the dock unmounts. Select `surface="conversation"` or `surface="page"` for a solid floor with
a short fade below the compact input. The dock omits that floor on native glass and
hides it during expansion. Omit `surface` when the host already supplies the backdrop.
`useComposerExpansion()` exposes separate state/actions/meta for the header and feature controls,
returning `null` outside that screen-local boundary. The dock follows live keyboard geometry,
or only while an optional `keyboardTracking` shared value is true. The dock reads it on the UI
thread, so focus can lift the dock on the keyboard's first frame instead of after a React commit.
Pass the translated `collapseLabel` for its backdrop.
The expanded dock adopts its final full-width opaque layout in one commit below `topInset + 12` and
animates smoothly with GPU `translateY` and `opacity` (`easing.sheet`, 250ms), keeping the footer
and controls anchored inside one opaque surface with only the top corners rounded and avoiding
per-frame layout reflow.
`Composer.Editor` owns the shared compact-to-editing frame, keeping primary actions in one resting
row and moving the caller-composed toolbar below the full-width field during editing. Its `active`
state is caller-owned; an optional action-sized `compactAccessory` previews an attachment without
activating editing. The `field` stays mounted, and `Composer.Input` automatically adapts its
native layout and action inset to the editor frame, including through app-specific field wrappers.
`Composer.Editor` reserves one resting slot by default and two when Stop sits beside Send.
Set `restingTrailingActionCount` to override the total for a custom toolbar, such as a painting
workspace with an extra action. The toolbar children stay mounted
while editing changes. The existing leading `compactAccessory` remains independent.
`Composer.EditorSecondary` reveals secondary toolbar tools, and
`Composer.EditorAccessories` places translated collapse controls beside caller-owned attachments.
The isolated frame changes shape on a 90ms settle, deliberately shorter than the keyboard: it
finishes early in the keyboard's travel, so content behind the dock moves once with a small early
growth instead of following two overlapping motions. An optional `activeSignal` supplies both animation targets on
the UI thread. The `active` prop then mirrors that signal for hit testing and accessibility. The motion stays
interruptible, respects system Reduce Motion, and never fades ancestors of native glass controls.

For custom arrangements, compose `Composer.ExpansionMeasure` around accessories that change height
during expansion, and use `Composer.Input layout="fill"` inside the bounded large editing region.
Its native ref and buffer remain mounted. Feature owners supply translated control labels.

`getComposerActionCenterOffset(bottomInset)` exposes the toolbar action center's distance from the
screen bottom with the keyboard closed, so adjacent controls can align without duplicating composer
padding.

`Composer.Pill` is its wide sibling, for a tool that has to say what it is *set to* rather than only
what it does — the model in use, a mode. Same height and material, but sized to its label, and it is
the one thing in the row that can be arbitrarily wide, so it is also the one thing that gives: it
shrinks before the toolbar does. Its `icon` is held out of that on purpose, so a long model name
squeezes the text and not the logo.

`Composer.Send` uses the root's `streaming` and `onStop` to show Stop in the primary slot.
Set `stopPlacement="beside-send"` on the root to keep Send visible during a stream, even
when `canSend` is false. Without a stop handler the primary action remains Send.
The optional `stopTestID` on `Composer.Send` follows Stop between positions. The primary button
retains `testID` when `stopTestID` is omitted. `renderPrimary` can wrap or replace that slot
for voice input while the separate Stop remains accessible.

The field subscribes to the draft and its edit callback. Only the buttons subscribe to labels,
sendability and send/stop callbacks. The editor only tracks whether Stop takes an extra
slot, unless the toolbar supplies an explicit slot count.
Sendability defaults to nonempty trimmed text. Pass `canSend` for additional requirements
such as an attachment, a selected image model or a mode with an optional prompt.

Only platform-divergent material and text metrics use `.ios` / `.android` files. Layout, state, and
collapse behavior stay shared. `Composer.Input` forwards every paste to `onPaste`; the caller decides
which payloads to use.

The Android enriched-input patch guards the observed framework null pointers during cursor dragging
(`Editor.updateCursorPosition`) and long-press selection (`Editor.performLongClick` and
`Editor.selectCurrentWordAndStartDrag`). Only those top stack frames are handled; other exceptions
still propagate. The failed interaction is consumed without retrying a partially applied selection
change. These native guards require a new installation package; a JavaScript update cannot apply
them. The composer native-patch suite checks the installed sources, while recovery and subsequent
editing still need device acceptance. See [the stability tracker](https://github.com/CherryHQ/cherry-studio-app/issues/1011).

The field's height is measured natively, not in JavaScript: `maxHeight` caps it and the native input
reports its own content height back to Fabric. On Android, `replaceTextInRange` suppresses the text
watcher during edits, so it reports the updated height after formatting is applied. This covers
markdown paste and programmatic inserts without extending measurement to formatting-only commands.

The Android field also clamps scroll offsets outside the content range when its size changes.
Native scroll-to-caret can run before Fabric applies the new height, but Android's pre-draw pass
also adjusts scrolling. The size-change clamp is a defensive measure; its effect on the reported
first-line clipping still needs device acceptance. Record the view height, text layout height, and
`scrollY` before and after resizing, including the pre-draw pass, to establish whether a stale offset
survives. The installed-source guards confirm patch presence, not runtime layout behavior. Both
native changes require a new installation package.

Rows above the field follow composition order rather than named slots. Use `Composer.Collapsible`
only when a conditional row should animate the surface height:

```tsx
<Composer.Collapsible>
  {isSearching ? <StatusPill label={t('chat.search.running')} /> : null}
</Composer.Collapsible>
```

The package deliberately ships no attachment strip; callers compose their own row and pass its
presence through `canSend`. `Composer.Menu` owns the add-button trigger and its morph. Its menu rows,
bounded scrolling, panel material, motion lifecycle, dismissal, and action dispatch are shared with
Android action/context menus. Labels wrap and grow with text size. Toggle rows own one accessible
switch action and render a private decorative indicator. `width` is a floor bounded by the viewport.
Panel radius comes from `rounded-4xl`; padding and row gaps belong to the panel, including when its
content scrolls. `useComposerMenu().close(afterClose)` can defer a composed action until dismissal.

Use `ProgressBar` with a percent or `null` while the total is unknown. A panel has room for a
moving pill and a preparation label. Inline progress preserves the action row below it.
`ProgressTrack` fits a narrow secondary line. The caller determines when progress reaches 100%.
For resource limits, `CapacityMeter` and `CapacityMeter.Arc` accept a ratio and severity. The
drawing stops at the limit while the localized label can still say 110%.

`ActivityDot` only pulses for active work. `ActivityDot.Recording` marks live capture.
`PlaybackWaveform` distinguishes pause from active playback with different static heights.
Animations stop offscreen when unmounted, in the background, and when Reduce Motion is on.
Use `Spinner color="foreground" size="sm"` in place of a toolbar icon.

`EmptyIllustration` selects a decorative scene sized for a page, section or panel. The feature owns
the translated explanation and actions. Use `NoticeLine` for a selectable advisory with an optional
`title` and an `info`, `success`, `warning` or `danger` tone. Use `RecoveryNotice` for a retry
within a row or banner and its `error` variant for a failed field group. Supply a
controlled retry state and keep the command, failure interpretation and navigation in product code.

`ZoomableImage` preserves the whole hit area while subtracting a host-supplied bottom balance
inset from its image. The pan recognizer only activates when zoomed. The enclosing page list
stays locked until the reset animation finishes. `AnnotatedImage` owns hit testing, fixed-size
markers and tap, long press, pinch and swipe arbitration. Pass the original URI, decode mode,
normalized coordinates, labels and callbacks. The feature owns the notes and the active page.

Use `FilePlaceholder` and its `Attachment` and `List` forms while the URI or row is unresolved.
`GenerationFrame` reserves the target ratio before the first measurement. `AttachmentImage` fits
a decoded image into the message width or displays its filename and a translated failure label.
`OverflowGuide` points at the header action without taking touches.

`MediaBoard` consumes ordered nodes and edges. Features identify source nodes and supply
resolved cards, localized labels and actions. A missing card keeps its place in the graph.
The board handles column layout, image measurement, selection outlines, camera bounds and
gesture arbitration. Pan and pinch suppress accidental card actions. Selection and the result
of a second press are controlled by the feature.

Use `MediaBoard.Freeform` for authored positions. Each node supplies a center in board coordinates,
localized title, accessible label and passive preview. The board arbitrates single-tap activation,
double-tap insertion on empty space, pan, pinch, move and directional link gestures. Pinching
cancels the current move or link. Only a committed drag calls `onMove`. A port tap or blank port
drop opens the caller's action menu. Use `onConnect` to validate the proposed edge before storing
it. Supply a node list for accessible navigation and commands. The handle exposes `center`,
`fit`, `focus`, `snapshot` and `zoomBy`. Restore `snapshot()` via `initialViewport` on mount.
Only selected or nearby cards mount their preview content.

`BrandAvatar` supplies a hairline frame with a deterministic initial. Use `BrandAvatar.Icon`
for a resolved light/dark asset, `BrandAvatar.Photo` for a crop, `BrandAvatar.Mark` for a
small unframed round control, and `BrandAvatar.App` for a squircle app icon with cached URI
rendering and initial fallback. The `fitProviderIcon` helper in `@cherrystudio/ui/icons` returns
the optical inset for a resolved provider mark. Supply raw artwork for a full canvas. Component
imports stay independent of the generated icon registries.

`IdentityAvatar` shows a resolved image, emoji or initial. Wrap an editable portrait in
`Profile.EditableAvatar` for a camera badge. Use `compact` for the smaller row layout.
`AvatarRing` takes a decorative image and an optional fraction. A visible rim glints once,
then follows the fraction. Reduced motion switches immediately. Identity lookup, active
entitlements, and the choice of artwork remain with the caller.
`AvatarNamePill` presents a centered single-line Semibold name inside a floating `Surface tone="chrome"`
pill paired beneath `AvatarMirror`. `AvatarNamePill.Stack` seats bare IP/emoji artwork directly
onto the glass pill's upper edge with an alpha-contour contact shadow (and full-bleed circular
clipping for photos) using `avatarMetrics.namePill.mirrorOverlap` and unified spring press scale.

`ThemeChoices` previews scoped themes. The caller owns the saved preference and labels.
Pair `ToolbarLabel.Measure` with `ToolbarLabel.Title` or `ToolbarLabel.Detail` so both
copies use the same text attributes. `SelectionExcerpt` fades only overflowing content,
including its selected background.

### Drawer

Use `Drawer.Body` with a header and optional virtual list. It provides one scroll owner and measures
visible branches in content coordinates. Pass the host header height to `Drawer.Header` and
`Drawer.Body`. Pass the height reported by `Drawer.Footer` to both `Drawer.Body` and `Drawer.Footer`
so plain lists scroll beneath the transparent floating dock with enough bottom padding for the final
row to clear it, while custom photos keep the artwork visible behind the controls. Omit the height
when the dock is absent. The footer aligns its controls to the composer. Use `Drawer.Button` for
taps in the pan gesture arena. Group the dock avatar and its adjacent actions in one
`AvatarTrigger.Capsule` so they share one interactive `chrome` pill surface beside the standalone
new-chat pill. Use `AvatarTrigger variant="dock"` for the menu anchor and
`AvatarTrigger.CapsuleButton` for each direct action so they keep separate touch targets and
accessibility states.
Pair `Drawer.Button variant="dockAction"` with `Drawer.Glyph` and `Drawer.Caption role="dock"`
for the standalone labeled action.

Project an ordered tree into `Drawer.Branch` positions and pass selection and accessible toggle
labels independently. Wrap anchors in the provided canvas so only content moves horizontally.
Notify `useDrawerBranchTransition` during group disclosure and `useDrawerBranchLayoutRefresh`
when a group moves. `Drawer.Panel` keeps the list mounted as search fades, even during a rapid
reopen. The host owns data, actions, route selection, matches and connection status.

`useSelectionProgress` drives a group of selection controls with one shared value and cancels on teardown. Pass the same value to the drawer navigation row and dock.

### Toolbar

Supply actions, identity and selection labels. `Toolbar.Inline` centers titles between even sides.
`Toolbar.Overlay` owns safe-area padding and keeps the same action clearance during selection.
`Toolbar.HangingLabel` centers a floating header stack against the 44pt iOS navigation bar row,
paired with `Toolbar.TitleHitArea` so upper-avatar taps over the transparent bar trigger unified press feedback.
Use `Toolbar.iosOptions` for a transparent native toolbar that follows the window appearance.
`Toolbar.Item` picks the system material or the fallback when mounted in a native toolbar view. The routing adapter still provides native items,
platform availability, action order and template images. `Toolbar.Group` uses non-overlapping
48-point targets. `HeaderIconButton` adds reach only when rendered outside a group.
`Toolbar.Batch` accepts separately enabled actions when a native bottom toolbar is unavailable.
For connection errors with several valid remedies, pass them as `RecoveryNotice` actions with
page or drawer placement; which remedies are available belongs to the caller.

### NavigationDock

Wrap the compact navigation and its screens in `NavigationDock.ReadingProvider`. Enable it for
the visible chat root and supply a localized `expandLabel`. The provider owns scroll intent,
animation timing and reset. Only the focused `ConversationFrame` with `navigationFocused` can
request collapse or expansion from a transcript drag. `Composer.Dock` uses `readingPolicy` and
its measured height to report when the row is available, blocked or needed for editing.
The tabs, reading button and composer follow the same read-only progress. The visual lift is
signed while the measured transcript inset stays fixed.

`NavigationDock.DragHandle` keeps pinned tabs and shortcut tiles attached to their native targets
through release or cancellation. Keep the keyed source mounted during a pending removal.

`NavigationDock.Bottom` and `.Rail` measure visible, root-level destinations. Render one keyed item
per destination, including a detached source until release. `.Wide` holds a permanent column with
`.Action` slots. Supply localized labels, the order, allowed actions and a controlled selection.
`.Badge`, `.Drag` and `.Menu` render a bare tinted 24pt shortcut glyph (without a tile fill), a
finger-following label and anchored actions.
`useDockDragGesture` handles arming, movement thresholds and cancellation. Keep the live coordinates
in shared values. Check `sameDockDragMetrics` before publishing changes to the drop target.
The caller persists confirmed changes.

### Pending interactions

`InteractionCard` owns the keyboard spacer, bounded content, action area and focus tracking.
Use `.ComposerSlot` to hide an editor while keeping its native buffer mounted and `.ComposerStack`
to reintroduce a collapsed banner. Pass the request identity to `.Preview` with a lazy render
function. Only the active request can show its expanded details. `TextChange` takes the original
and replacement values, the reason and localized labels. An absent or empty replacement denotes removal.

Use `RadioGroup.Segments` for a short mutually exclusive choice, including an unanswered yes/no
question. Set `allowDeselect` for an optional choice. A switch represents a known boolean value.
Keep validation, the interpretation of cleared values and submission in the caller.

`Composer.Clearance` reserves the settled dock inset and translates content with the keyboard
and expansion. `getComposerExtraBottomOffset` accounts for any resting navigation clearance beyond
the dock’s own bottom padding.

### Effort picker

Wrap the existing editor in `EffortPicker` and place `EffortPicker.Trigger` in its toolbar.
The app supplies an ordered list of translated options, the committed value, editing scope and a
route-aware `BackHandler` when needed. A drag previews each stop. Only a successful release
commits, and changing scope invalidates an old gesture without replacing the draft.
See [interaction and geometry](src/components/effort-picker/README.md).

### Icons and nested copy

Use `Glyph` with one deep import from `@cherrystudio/app-icons/icons/*`. Use `size="inherit"`
inside a button that provides icon size and tint, and `size="message"` for the fixed message
action strip. A tone overrides only the tint. Brand artwork remains an image.
`Typography.Span` inherits nested text styles. `fit="compress"` lets a text or flow shrink
beside fixed controls without claiming the remaining row.

### Composer accessories

`Composer.IconStack` takes ordered IDs and an icon renderer. It shows the first three positions
and keeps the leading edge flush when a resource is missing. Use `Composer.Clear` inside the
pill for a separate labelled action and pass through the same disabled state.

`AttachmentTray` displays staged items. Supply the actual preview as an `Item` child, keep import
and deletion in the app, and unmount the entire `Group` when the last item leaves. `DropArea`
accepts the platform target as a render function. `RecordingControl` displays the current capture
state and follows a shared level value. It never starts microphone access itself.
`InputQueue` accepts ordered children. The caller supplies turn identity, translated actions,
pending operations and the expanded state.

Use `Composer.EditingBanner` above both text and image modes, `Composer.Note` for a compact
explanation and action, and `Composer.EditorTrailing` for the fixed end of an editor row.
`Composer.ActionDot` and `Composer.IconStack` handle status and overlapping identity marks.
`CapacityMeter.Failure` occupies the same fixed footprint as its arc during recovery.

`FileCollection` keeps filters, recycled results, loading placeholders and contextual actions on the same columns as `FileBrowserRow`.
Use `FileTree.List` for a destination, attachment or workspace sheet. In attachment mode a folder toggles as one target. In workspace mode, `Location` keeps the radio target and expansion button separate, even while selection is saving. The host supplies the flattened rows, selection, preview availability, IDs and paging callbacks. Keep expanded IDs and pending actions above recycled rows.

`TurnDirectory` aligns a progress rail and interruptible popover to the same reading column and live keyboard boundary.
Pair `useTurnDirectory` with the host's focused back handling. Hand `select` the target fraction and a jump callback. Resolve it with `false` to restore the old fraction if a message cannot be reached. The list keeps only actual turns as prepend anchors. The host owns the query, order, counts, translation, stale branch hints and retry policy.

`DockedPanel` keeps a file and activity handle clear of the turn directory and keyboard. Pass the dock loaded for the session and persist the new side and height ratio only from `onDockChange`. A cancelled drag springs back without writing. Use `useDockedPanel` to bind the focused back action and to close before routing into an item. The host decides which tasks are active.

Use `AnswerCarousel` with ordered IDs, an authoritative active ID and a selection callback that
resolves to whether the change was saved. Render `AnswerCarousel.Card` for each ID. Pass
translated labels, identity artwork and preview content. The row owns snapping, the visible peek,
fold measurement, selection rollback and the frame handed to the reader. Use `Navigation` for
previous/next controls above an inline answer. The host owns the preference between these modes.

Use `AnswerCarousel.Transcript` to freeze the resting list under `AnswerCarousel.Reader`.
The reader remeasures the selected card before shrinking, falls back to a fade if it unmounted
and keeps its content at the final size while the outer clip animates. Return a
`AnswerCarousel.Page` for each requested ID. Register the handle's `close` with the focused
route and release the request in `onClosed`. Quote and selection actions stay in the host.

`Transcript` places the first-layout cover above the list and below the floating composer.
It pins an older-message indicator or a retry banner under the reported inset.
Render `Transcript.SourceDivider` with a `SourceTitle` inside the translated fragments
so long titles can truncate without changing the word order.

`TranscriptList` owns row spacing, native scroll events, keyboard lift, following, live visibility
and restoration. Supply immutable messages, stable per-row keys, role classification, a renderer
and a policy for which rows can anchor a reflow. `keyExtractor` may group answers under one row
key. Restoration uses each message's own `id` and a measured offset. Provide a stable
`TranscriptMemory` to store these positions by data window. A null anchor means follow the end.
Use `selection` when a selection gutter surrounds the rows. The host handles pagination,
content errors, data consistency and navigation to unloaded targets.

Use `MessageBubble` for right-aligned input with optional attachments and notices. The
`Group` slot draws a continuation edge without dimming its content. `MessageAuthor` allows
the name to wrap and hides a secondary label before clipping the name. `MessageFooter` keeps
actions and usage on a single non-wrapping row and only fades actions into the same row when it
settles; `MessageFooter.Usage` fits ordered summary candidates into the remaining width and falls
back to an info icon when space is tight or no summary exists. Translation stays mounted through
selection. Use `MessageActions` for a compact toolbar, `MorphSlot centered` for changing glyphs,
`MessageQuote` for a linked excerpt and its `Highlight` at the destination.
`PageControls` takes translated labels, a readable position and available navigation callbacks.

`TranscriptSelection` preserves the transcript instance while its optional controls enable a
leading drag column. `Row` joins adjacent selection surfaces and measures timestamp rows directly.
Use `ComposerGuard` to hide an editor without dropping its draft and `Footer` for selection actions.
The host supplies the selected IDs, eligibility, neighbor boundaries and localized actions.
Only the column claims a pan. Native scrolling and text selection still work on the body.

`ExportPreview.Sheet` mounts an off-screen capture surface, measures the floating `Formats`
bar and passes its clearance to `Pages` or `FilePages`. `Source` can show rendered content or
selectable, virtualized source text. `Viewport` scales a page to available space without
changing its capture geometry. The host owns permitted formats, page data, secure browser
policy, translation, cancellation and delivery.

`SelectionActions` pairs a toggle-all control with a primary selection action. A page may already
consume side safe areas. A full-screen overlay can opt into them and a transcript can exclude
background presses. `ImageSelectionGrid` owns tile sizing and clearance. The host supplies ordered
IDs, selected IDs, accessible labels and a renderer for resolved thumbnails.

`Gallery` lays out an optional `Strip` above a featured entry and a virtualized grid.
It keeps two columns in compact panes and three in wide ones. The host supplies ordered data,
the available width class, navigation actions, localized metadata and selection state. `Strip`
reports a thumbnail's current window rectangle for a transition, without owning a route.
`Gallery.Stage` links that rectangle to the matching active item and provides a category strip,
snapping cards, a detail panel and an interruptible dismissal. Include the `all` category in
the option list. Route the focused host's back event to `back()`. Closing the detail panel first
lets the host release its transient inputs. Reduced motion skips the travel.
Use `Gallery.Form` for the inset keyboard-aware editing card and its footer. Its field rows,
removable photo, expandable preview and trailing choice receive localized content, while
the host owns values and decides when a draft is replaced.

`ParameterTrigger` retains the accessible summary for an icon-only action. The panel treatment
uses a bounded label. A workspace toolbar can measure the label and request the full summary
only when it fits. Invalid state takes priority over the active marker.

`useParameterToolbar` fits the primary label, the optional settings summary and their indicators
into the editor's measured width. It drops the summary before hiding the primary label. Cached
measurements apply only to their current text. `AttachmentTray.Reference` keeps a compact
preview while `AttachmentTray.Choices` leaves horizontal scrolling to native input. Use
`Composer.HeaderAccessory` above an expandable editor to release the measured space in full-screen mode.

`ParameterSheet` keeps the root mounted as one detail page opens. Supply a key, current title
and content with `renderPage`. Return `undefined` when a choice disappears so a previous
selection cannot leave the form stranded on an invalid page. A fresh entry id lets editors
drop unconfirmed input on re-entry. The sheet owns keyboard dismissal, direction, root
accessibility, interrupted back transitions and the opacity-only reduced motion fallback.
`ParameterSheet.Range` selects fixed output, a discrete stepper or a slider from the bounds.

`RatioPicker` measures labels and reveals the selected option, including physical Android
offsets in right-to-left layouts. Omit the shape for automatic and custom options. Use
`RatioPicker.Shortcuts` when the choice applies directly to the next action. Callers supply
the allowed dimensions, optional pixel captions, selected values and intent callbacks.

`VideoPreview` plays one resolved local file with the native controls from
[Expo Video](https://docs.expo.dev/versions/v58.0.0/sdk/video/). Mount a `segment` with an
instance ID, nonempty millisecond range, mute flag and completion callback to play a cut once.
The next clip, time display, missing-file actions and localized fallback belong to the caller.
Only mount the active preview. Grids and boards show still images. Unmounting releases the player.

`MediaWorkspace` keeps the canvas mounted under the editor and selection controls. Render the
editor through `MediaWorkspace.Dock` and forward its measured height. The image viewport and
the progress or recovery scroll area resize above the keyboard. The control strip translates
without resizing. Pass the requested aspect ratio directly to `Pending` and `Failure`. Keep
generation jobs, active versions and draft recovery in the caller. `Versions` distinguishes a
press to navigate from holding to preview a neighbor. `SurfaceStatusBar` follows the local
theme, including the immersive surface, without changing the saved appearance preference.
The app root can also use its narrow `@cherrystudio/ui/shell` export.

Use `MediaToolbar.Overview` for a title and count in the route header. The focused view
uses `MediaToolbar.Title` inside that header or `MediaToolbar` over an immersive stage.
The host supplies the actual back destination, available actions and pane mode. Keep menu
items and image data outside the visual controls. `MediaDetails.Excerpt` pairs a text slot
with its action while `Group` and `Value` constrain secondary metadata in a scrolling sheet.

Render `PlaybackBar` inside `PlaybackBar.Overlay` for a floating player or by itself for
an inline one. The overlay owns spacing, entry, exit and reduced motion. It reports its
measured height through `PlaybackInsetProvider`. The host supplies localized controls, the
confirmed speed, available actions and progress. Omit the progress value for a single unit.
An enabled source action is the only interactive title treatment.

Use one mounted `FirstUse` for the transition from `welcome` into `step`.
The host owns the current step, labels, back navigation and startup cover visibility.
The page waits for that cover to leave before drawing its mark. With reduced motion it
uses the static artwork. The `list` and `content` modes let a nested list or an embedded
flow own scrolling, while the footer stays reachable. Use the page's button, choice,
field, link, message and option slots to keep setup controls consistent.

Give `Verification.Scanner` a preview renderer only while the camera is allowed.
Pass the supplied props through to the native preview. Use children for preparation, errors
and permission actions. The setup treatment uses an unbroken frame. Standard pages use four
corner marks and optional guidance. `Verification.Code` reads each digit separately and
`Verification.Steps` presents the supplied progress, with optional descriptions for detailed
status. The host owns permissions, camera activity, validation and the accepted step history.

Use `Offer` to keep the controls visible while plan details scroll. `Tabs variant="segmented"`
presents a choice with equal-width targets. `Offer.Consent` gives the checkbox its own
accessible label and hit area. Only the checkbox toggles consent. Keep linked terms in the
adjacent text so opening a document leaves the decision unchanged.
`Order` owns the checkout `Sheet`, receipt, loading state, confirmation status and policy link. A
new quote, consent, payment capability, store activity, legal links and all amounts remain host
decisions.

`Usage` shares the account mark and remaining-balance tracks between detail and overview.
Use `Usage.Comparison` with a number only when a comparison is available. The host owns
the reference amount. `ProgressTrack` can show an accessible download or a decorative
comparison next to its text equivalent. `Section separators={false}` groups rows cleanly when card rows
need no hairline dividers.

All data-visualization charts live under `packages/ui/src/charts/` and export from
`@cherrystudio/ui/charts` (also re-exported from `@cherrystudio/ui/components`). Every chart in this
module is **strictly pure display** — zero gestures, zero animations, direct key-point value labels,
consistent left Y-axis when shown, and clean empty/edge states.

- `ChartFrame`: lightweight conclusion-first header wrapper (`title`, `value`, `subtitle`, `legend`).
- `BarChart`: single, signed zero-baseline, and stacked `segments` vertical bars capped at `24pt`
  width with peak emphasis and direct value labels (omits redundant Y-axis when values are shown).
  For two or three named series, pass `series` and one `{ key, label, values }` per category.
  Use `mode="grouped"` for signed comparisons on one scale or `mode="stacked"` for
  nonnegative parts. A missing part leaves a gap for the entire stack.
- `LineChart`: one to three series on a shared scale with solid/dashed/dotted strokes, gap breaking
  at `null`, and global key-point value labels across all series.
- `AreaChart`: single-series area chart with a 20%→0% vertical gradient fade to zero, gap breaking,
  and key-point value labels.
- `DonutChart`: 144pt donut with center total, clockwise proportional arcs, chromatic categorical
  palette, legend reflow, and read-only `ValueRow` fallback for zero/negative/missing values.
- `RankingBarChart`: read-only horizontal bars scaled to the largest positive value, with exact
  right-aligned tabular amounts. Pass `signed` to draw gains and losses from one zero line.
  The caller supplies the order.
- `SparklineChart`: inline trend line beside start and end values, centered flat for constant
  series, stacking below values at large font sizes.

Progress rings used by loading/import screens remain in `components/ring-chart` as `RingChart`.

Use `CardContent` inside `InteractionCard.Inline` for generated answers. Supply validated values,
localized labels and callbacks. The package owns the row and page layout, control labels, search,
disclosure, chart summaries, icons, status styling and media presentation. Keep protocol state,
permissions, attachment resolution and submission in the caller. Forward the validated row to
`CardContent.Row` as `flow` and give ordered instructions to `CardContent.Steps`. Pass chart samples,
formatters and a localized `dataLabel` to `CardContent.Chart`. Plots have expandable readings even
when labels do not fit. Rankings already show each value. Invalid plots show the readings directly.

`InteractionCard.Inline` inherits its background and gutters from the message by default. Pass
`surface="panel"` for an explicitly requested separate background and inset. Its busy state
indicates unfinished content. The caller decides which controls are ready. Use `AdaptiveGrid`
for peers or a main view with one supporting detail, and `Accordion` with the inline variant for
optional details. Only mark a step as connected when the next step follows it.

`Drawing` takes a description and typed shapes in a 320 × 180 viewport. The caller validates
shapes and resolves bound values. For an existing image, `AttachmentImage` accepts optional
read-only markers in normalized image coordinates. The host resolves the attachment and opens
the full image viewer.

Use `Analytics.Metric` for a standalone result. Pass `change={{ label: '20%', trend: 'up', tone: 'error' }}`
when a rise is unfavorable. The component displays the direction independently of the tone.
Use `Analytics.Table` for short comparisons. Supply `text` for every cell, optionally paired with
`badge` to display that text as a status. Supply a raw number or an object such as
`sortValue={{ amount: 90, unit: 'min' }}` for measured values. Use `null` for a missing amount.
CherryUI aligns numeric values and only offers sorting within comparable columns. Units,
currencies and periods must agree across all nonmissing measurements, even in filtered rows.
Pass localized `sort.label` and `sort.withFilterLabel` for the disclosure and `ascending`,
`descending` and `reset` for the sort cycle. Use `filter` for one category column.
The table keeps column widths stable across filters and groups each record into label/value
pairs when the full set of columns cannot fit. An optional `action` stays with its row.
Only the action is interactive. Use `CardContent.Action` to inherit the compact size.
Use `Analytics.Trend` with `Analytics.Plot` for synchronized views of the same period.
The host supplies the selected index, display units and labels for assistive technology.
`Analytics.Ranking` promotes the first three items while `Analytics.Samples` compares
every item against one reference value. Pass ratios from zero to one. Use
`Analytics.Composition` for categorical shares and `Analytics.PairTrack` with `Columns`
for selectable two-part details. The former uses the same series palette as `BarChart`.
Always provide readable values alongside decorative tracks.

Use `Analytics.Page` to receive the resolved header inset once. Keep the controls outside
the refreshable content. `Analytics.Records` owns its separators and safe area and keeps
items mounted when the query, scope or sort changes. Internally it resets the offset through
`useResetScrollOnChange` from `@cherrystudio/ui/utils`, which other result lists can use
with their own identity keys.

Use `SearchPanel` for a bottom search field above the keyboard. Keep query resolution,
filters and pagination in the caller. `SearchPanel.Results` retains the list during refresh,
hides stale rows from accessibility and resets its offset only on a new settled identity.
Pass the query that produced those rows to the content renderer and guard the selection
handler while refreshing.

Use `Dialog.Body` to bound long content independently of `Dialog.Actions`. Interactive
bodies keep taps on controls when a keyboard is visible. Short nested notes can scroll
inside the outer dialog. For a transfer in progress, `ProgressBar` with `layout="dialog"`
keeps the label visible while the total is unknown and reserves space for a percentage.
The caller owns cancellation, approval and whether the dialog closes.

Use `IdentityList` for avatar rows where a secondary action must not open the item.
`IdentityList.Ordered` and `IdentityList.Item` share a height estimate and drag boundaries.
Supply a group only while reordering is allowed. The sortable row excludes its secondary
action from the drag menu. During selection, supply the stable item ID and lock state
instead. A split row keeps both actions independently reachable.

Use `Profile` for an editable or read-only identity. `Profile.Name` edits a controlled draft
in place. Use `variant="row"` beside a compact avatar or `variant="prominent"` for a large
centered name. A read-only identity displays text without the input or badge. Keep validation,
permissions, media selection and saving in the caller. When the keyboard appears,
`Profile.Editor` assigns bottom clearance to a single owner. A sheet handles its own
keyboard avoidance.

Use `LongText.Preview` for a bounded summary and `LongText.Editor` inside the mounted sheet.
`Picker.Options` centers empty states and keeps available choices near the top.

Use `IndexedPicker` for an ordered collection with group anchors. Supply the list-index
mapping and real option count without headers or inherited defaults. `IndexedPicker` owns
the threshold, rail clearance, preview target, and once-per-open scroll to the selected row.
Filter and pagination updates must not remount the component.

Use `Picker.OverlayList` when the menu should leave the keyboard alone. The first
`Picker.Option` participates in the overlay focus contract. Use `Picker.Radio` for
mutually exclusive choices and `Picker.Feedback` for status and retry actions.
`InputQueue.Preview` presents read-only parts. Its `Attachment` exposes one accessible
action even if the preview normally supports multiple interactions.

Use `InteractionCard.SheetBody` inside a bottom sheet. Key it by request or question
to reset scrolling. `Answer` renders a radio or checkbox and `Response` stays above the
keyboard. `Path`, `Summary`, `Attachment` and `Details` accept localized review content.
`PageControls` uses compact inline arrows by default and larger buttons in a sheet footer.

`ActionEditor` renders the two ordered groups and preview inside a sheet. Supply localized
labels, allowed actions and callbacks. Keep limits, the locked action and persistence
with the caller. `ContentStack` supports narrow prompts, `Inline` supports wrapped spacing
and `StateRegion` supports a status strip.

Use `FormPage` when focusing a field should scroll it into view. The footer stays
outside the scroller. `FormPage.Sortable` coordinates drag ownership and keeps the
same host while loading. `FormPage.Segments` uses interactive keyboard dismissal
with `LongText.Segment` for separately editable passages. `KeyboardForm` remains
the layout for pages that resize the entire form with the keyboard.

`SheetContent` owns the scrollable body below a sheet header. Use `form` for
interactive fields and `reading` for uninterrupted prose. `Section.Facts` and
`ValueRow` with `variant="detail"` keep selectable values aligned when labels wrap.
`Badge` (`truncate`) offers a short annotation and a truncating row treatment. Use
`BrandAvatar.Logo` for app artwork or `BrandAvatar.Signature` with version details. `Picker.AudioOptions` keeps preview playback
independent from selection, including separate disabled states and accessibility labels.

`WebSurface.Activity` fits a live mobile viewport inside a single read-only target in the running
reply. The site stays visible while a cover protects private or suspended pages. On press, the host
moves the retained native tab into `WebSurface.Stage`. The stage blocks page input until manual
control is granted. Tapping the task label moves the floating controls between the bottom and top
edges. Handback reports the unobscured vertical range of the page. The host owns navigation,
permissions and tab lifetime, and supplies the page to only one surface at a time.

`WebSurface.Renderer` measures a hidden document. `WebSurface.Fragment` fits a supplied HTML
fragment into a short strip and takes the host's content security policy.
`WebSurface` owns native document framing. Pass source, script settings, navigation,
file permissions and events explicitly from the host. `Capture` preserves the native
frame ref and layout callback used to synchronize pixels with the capture request.
`ImagePages` owns page geometry and zoom arbitration. The caller provides the
reader for one oversized image and retains its file access policy.

`Citation` presents a site, title, excerpt and date. Keep result ordering, localized
accessibility labels, candidate icon URLs and the external-open policy in the host.
Key `Citation.Icon` by source. `Citation.Summary` stacks the first three marks.

`InlineMention` and `Composer.Input` share raster artwork and tint semantics. Supply the
editor's URL patterns in `mentions`, using `null` for text-only links. `Composer.Menu.Separator`
divides attachment and tool actions. Use `BrandAvatar.Tile` for a catalog mark or fallback
glyph on a rounded card.

`TranscriptMarker` keeps the spoken label when a completed divider has no visible text.
`TaskCard` presents a compact two-line receipt with optional leading avatar artwork, metadata, and
attention/error notices. Provide `action` only for a reachable destination. Use
`TaskCard.AvatarDock` for floating circular active Agent buttons pinned above the composer without
a horizontal background bar, exiting downward when completed. Use `TaskCard.Result` for a saved
entity with an edit action and optional primary action,
and `TaskCard.Progress` to pair an operation label with its status above the details.
`TaskCard.Operation` lists a selectable operation name, and `TaskCard.Preview` fits an image result
without cropping. The caller resolves live data, approval state and navigation targets. Use
`BackgroundPressExclusion fullWidth` to prevent a tap on a generated file from also activating the
conversation background.

`DocumentReader` keeps plain text and long source files virtualized. Supply formatted
children when a host owns the renderer. `DocumentReader.Preview` shows four stable live
lines, then scrolls complete source without normalizing characters. Dragging an inline
preview detaches live following. The host retains original bytes, names and copy policy.

`ComposerNotice` carries read-only, limit and failure messages. Pass a confirmed
retry action to `ComposerNotice.Retry`. `Composer.SheetBackdrop` fills the safe
edge behind the sheet input without capturing touches.

`SessionHistory.Page` contains a scroll interaction boundary, `SessionHistory.Group` a
controlled disclosure with an optional trailing badge, `SessionHistory.SectionLabel` a
subheading inside an expanded group, and `SessionHistory.Item` an interactive link target
or passive (`interactive={false}`) status row. Plain items keep the title and timestamp on
one line. With a badge or description, the title gets up to two lines above the details,
and the badge and timestamp can wrap together below. `Toolbar.Session`
switches between a named identity with activity and a selection count. Keep routing,
selection keys and formatted timestamps in the host.

`ComposerNotice.Delivery` presents a passive result or separates a details trigger
from recovery controls. `ComposerNotice.Transfer` shows a single retry or an upload
progress label with a cancel action. The caller owns retries and the file transfer.

`ArchiveList` renders a retention notice and virtualized file rows. `ArchiveList.Item`
uses the same named actions for the menu and the screen reader. Supply a thumbnail
recycling key tied to the file version. The host decides availability and confirms
destructive actions.

Use `FileCollection.DirectoryHeader` for the path and transfer progress,
`FileCollection.Directory` for a bounded remote directory, and
`FileCollection.DirectoryFooter` for truncation and diagnostic actions. A destination
picker can reuse `SessionHistory.Page destination` inside its reading frame.

`Catalog.Entry` uses 80% pressed opacity in both single-column lists and two-column cards.
`Catalog.Details` scrolls metadata and long content above a `PageFooter divided`.
`Catalog.Controls`, `Catalog.Heading`, `Catalog.Pagination` and `Catalog.Retry` preserve
the browse list's own spacing. Use `Catalog.Result` for a search match and `Catalog.Issue`
for a diagnostic with an optional selectable subject.

`Section.Block` and `Section.Feedback` react to `LockedGroup` nesting. Its `layout`
distinguishes sections from a document. `Section.Fields` holds form rows and
`Section.Callout` presents a secondary summary. Select `padded` on a section for
standalone status content. `BrandAvatar.InlineMark` picks the light or dark mark
from host-supplied artwork.

Use `AvatarTrigger` to cycle measurements on a visible avatar. The app supplies ordered ratios and the ring artwork. The trigger pauses offscreen and in the background and uses the first measurement for reduced motion. `AvatarTrigger.Action` opens a direct action. `.Row` keeps a secondary action outside the profile button. `.Target` forwards capture and accessibility props to the native menu anchor. `Badge.Action` labels a menu action. `ScrollPage` with `layout="overview"` keeps the group padding separate from top overlay clearance.

`FirstUse.Group` keeps inline setup guidance and recovery controls inside the same inset. `Section.LeadingImage` aligns platform artwork with leading glyphs. `Section.Value` constrains long single-line values next to labels. Leave wrapping descriptions in the label area.

Tree rows turn the disclosure indicator 90°. `DisclosurePanel.Title` and
`Analytics.DisclosureRow` turn it 180° with the same spring. Reduced motion skips the turn.

Use `DisclosurePanel.Title` for a centered toggle. Omit `onToggle` for a static title. Keep `DisclosurePanel` mounted and control `expanded`. `.Fields` estimates initial height from visible sections, then uses measured content and temporarily disables scrolling while sorting. Save and cancellation remain with the host.

`Section.Note` explains a section outside its card. `Section.Fields` groups summaries or prompts while `SheetContent.Fields` uses editor insets in bottom sheets. The `settings` sheet layout coordinates nested scroll and keyboard dismissal. Reserve `Badge.Slot` for alignment when the parent already announces a row marker.

Use `CompactList` for tall collections with compact one- or two-line identities. The list, sortable group and item share the same 60-point estimate. `.Preview` supports reviewing changes. `.Row` supports an optional quiet monospace `identifier` on the second line (middle-truncated alongside `statusLabel`), separates a trailing action onto the second line while browsing so line 1 stays uncluttered, and treats the whole row as one checkbox during selection. `.Warning` shows a compact inline notice with an optional description and trailing action without expanding rows into the list chrome. Keep keys, grouping, protected items and mutations with the caller.

`DirectoryList` renders ordered sections with a shared drag controller and suspends row transitions during drag or reduced motion. `.Catalog` browses non-sticky sections. Use `.Slice` for card boundaries or an organization-wide locked group. The caller supplies membership and allowed moves, never heights or animation parameters.

`SignInPage` arranges the logo, current identity and form vertically or in split panes. The host owns server discovery and sign-in. `ProgressPage` tolerates missing safe-area data, passes the first layout to the host and uses the same panel progress indicator for unknown and measured work.

`NavigationFrame.Root` anchors gestures once. Give `NavigationFrame` a rail only when it is visible. The frame consumes its leading safe area and reserves the current middle column for sheets.

`useNavigationDockLayout` consumes the current window class, fold, ordered IDs and a removal rule.
The shell passes a key for the active column and reports its width. Use the resulting dock clearance
for layout even while the composer temporarily hides the dock. The host persists changes to pins.

`useRecordingLevel` gives the host an update callback and the indicator a live level. Only forward
samples from the active recording and reset the level when it finishes.

For a sortable row with a title and description, use `Section.estimatedDescriptionHeight`
for both the group and its items until the first layout. Pick the same `Analytics.series` role
for each metric in the chart, its legend and the composition view. Transparent diagrams,
renderers, captures and fixed fragments in `WebSurface` keep the document's own scale.
For switching lists, `useLoadingFeedback` delays the loading indicator without delaying data.

## Motion

Import motion tokens and reusable transitions from `@cherrystudio/ui/motion`. Components exported
by this entry point read the internal `motion/tokens.ts` directly to avoid circular imports.

The [motion presets](src/motion/presets.ts) are four named exports. There is no `motionPresets`
export. Use `fadeEnter` or `fadeFastEnter` for `entering`, `fadeExit` for `exiting`, and
`rowLayoutTransition` for `layout`. All use `easing.settle` and `ReduceMotion.System`.
Pass them directly to the animated view. Chaining modifiers mutates the shared builders.

`Presence` mounts its children when `visible` is true (the default) and removes them when false.
Choose `fade` (default), `fade-scale`, or `glass-swap`. All skip transitions while the system
setting is pending or Reduce Motion is on. For keyed replacements in a stable slot, use
`MorphSlot`.

`useBreathingOpacity({ active, minOpacity, maxOpacity, restingOpacity, durationMs })` returns a
shared opacity value. It pulses only during active foreground work with motion enabled. Defaults
are 0.28 to 0.65 over 1300ms per direction and 0.28 at rest.

This entry point also exports `AnchoredDrawer`, `RollingNumber`, `SlideToConfirm`,
`TactilePressable`, and `useTactilePress` with their public types.

```tsx
import { duration, easing, pressMotion, spring } from '@cherrystudio/ui/motion';

translateX.set(withTiming(next, { duration: duration.base, easing: easing.settle }));
```

- **Curves (`easing`)**: `linear`, `overshoot`, `settle`, `inOut` (smooth on-screen morphs), and
  `sheet` (soft deceleration for sheets, drawers, and capsules).
- **Springs (`spring`)**: `tactile` (fast soft-landing press/icon recovery, zeta ~0.91), `morph`
  (warm, gently lively in-place state transitions, zeta ~0.73), `settle` (critically damped snap
  targets with zero overshoot), and `gentle` (unhurried spatial entrance).
- **Glass transitions (`glassMotion`)**: shared `lensStretchMax`, `popupEnter`, `gelWaveX`,
  `gelWaveY`, `gelRelease`, `pullReachY`, and `swapLift` tokens consumed by `BottomTabBar`,
  `GlassLens` controls, `ModalOverlay`, and `glass-swap` transitions.
- **Durations (`duration`)**: `instant` (120ms tactile feedback), `fast` (200ms cross-fades),
  `base` (250ms size/position changes), and `slow` (350ms overshoot arrivals).
- **Tier presets**: `pressMotion` (`scale`, `subtleScale`, `pressIn`, `pressOut`) and
  `ambientMotion` (`pulseDuration`, `shimmerDuration`). `shimmerTextMotion` pairs the shimmer
  duration with linear easing for continuous glyph highlights.

Components name curve and duration pairings after the gesture. This vocabulary covers package
components; app-local easings remain outside it.

`useLiveReducedMotion()` and `useAmbientMotion(active)` are exported from
`@cherrystudio/ui/motion-preferences`. Oxlint blocks direct product imports of Reanimated's
startup snapshot `useReducedMotion` so controls can respond to preference changes while mounted.
The ambient gate combines the live system preference with foreground app state. Callers pass their
own visibility or activity state through `active` and supply a static presentation when it returns false.

The host app must configure Uniwind, scan `packages/ui/src`, and provide the shared semantic color
tokens. This workspace does so in `src/frontend/styles/global.css`.

Use `applyTheme` from `@cherrystudio/ui/utils` to install the initial mode and font step. For
interactive changes, run `applyThemeMode` synchronously inside the callback returned by
`useThemeTransition`. Use `applyFontSizeStep` for live type changes and apply the prior value
directly if the save fails. The caller owns persistence and suppresses stale failures.

## Haptics

`@cherrystudio/ui/haptics` exposes semantic haptic triggers (`triggerHaptic`, `haptics`, and the
`HapticIntent` type covering `'selection' | 'light' | 'medium' | 'success' | 'warning' | 'error'`)
backed by `expo-haptics`. Android uses the system's touch-feedback settings and available effects.
On Android versions below API 30, outcome cues are visual and accessible only. Pair every haptic
with an independent visual and accessible cue.

## Background Activities

`@cherrystudio/ui/background-activity` exposes the platform-neutral presentation model and a
registered icon union. Callers supply title, detail, compact label, optional preview, timing, and
one registered icon. They cannot supply children, render functions, arbitrary components, colors,
spacing, typography, or layout overrides. Feature services keep their phase and state machines and
map those values into this presentation model. `BackgroundActivityNativePresentation` adds the
theme and staged-logo fields used only by the host presenter; feature contracts do not expose them.

`@cherrystudio/ui/background-activity/ios` exposes the serializable `expo-widgets` renderer. It owns
the Lock Screen and Dynamic Island layouts, colors, type, spacing, truncation, compact timer/status, logo
placement, and SF Symbol mapping. Feature activity files only register that renderer under their
typed activity name. Infrastructure injects the resolved theme and staged logo and stamps terminal
time. Compact and banner surfaces show their timer when `compactLabel` is absent and replace the
timer with that short status when present. The banner presents `title` and optional `attribution` on its first
row, then the latest single-line `preview` with elapsed time on its second row. Overflow is truncated
from the head so the newest content remains visible.

The expanded surface repeats the title and attribution header, shows up to three lines of the latest
`preview`, and puts elapsed time at the lower trailing edge. When `compactLabel` is present, banner
and expanded timers both show that short status instead.

## Storybook

Stories are development-only assets outside the runtime source tree. Their ownership, structure,
application adapters, and commands live in the [Stories Guide](./stories/README.md).

## Icon Sync

The source icons are copied from the desktop repository's `packages/ui` package.

Synced source SVGs live in this package under:

```txt
packages/ui/icons/general
packages/ui/icons/providers/light
packages/ui/icons/providers/dark
packages/ui/icons/models/light
packages/ui/icons/models/dark
```

Generated WebP assets are consumed by the mobile app through static Metro
registries:

```txt
packages/ui/src/icons-webp/general/light
packages/ui/src/icons-webp/general/dark
packages/ui/src/icons-webp/models/light
packages/ui/src/icons-webp/models/dark
packages/ui/src/icons-webp/providers/light
packages/ui/src/icons-webp/providers/dark
packages/ui/src/icons-webp/**/index.ts
```

The source SVGs under `packages/ui/icons` are conversion inputs only. Runtime
imports should come from the format-neutral `@cherrystudio/ui/icons` exports,
not from the source SVG or generated WebP directories.

Do not edit generated icons directly. Update the SVG source or the generator,
then run the relevant generator again.

## Generation

Run all icon generation from the app workspace root:

```sh
pnpm ui:icons:generate
```

Scoped generation is also available:

```sh
pnpm ui:icons:generate:general
pnpm ui:provider-icons:generate
pnpm ui:icons:generate:models
```

The WebP generator is:

```txt
packages/ui/src/scripts/generate-icons.ts
```

It renders general, model, and provider SVG sources to transparent 72px lossless
WebPs with `sharp`, writes light and dark assets under `src/icons-webp`, and generates static
`require()` registries for Metro. SVGs using `currentColor` are rendered as
theme foreground WebP pairs.

## WebP Runtime

Icons use static source pairs:

```ts
import { resolveIcon, resolveProviderIcon } from '@cherrystudio/ui/icons';

const icon = resolveIcon(modelId, providerId) ?? resolveProviderIcon(providerId);
const source = icon?.[theme];
```

Choose `light` or `dark` from the returned pair and pass the selected source to `Image` from
`@cherrystudio/ui/components`.

If a dark SVG does not exist, the generated dark WebP entry points to the light
WebP unless the source uses `currentColor`. This keeps the API stable while still
allowing later dark assets to be added without changing call sites.

Provider id aliases live in:

```txt
packages/ui/src/icons-webp/provider-aliases.ts
```

When adding a new provider id that differs from the source SVG name, add an
alias and extend `packages/ui/src/icons-webp/__tests__/providers.test.ts`.

## App Wiring

The app resolves `@cherrystudio/ui` through the workspace package and tsconfig
paths.

Generated icon directories are excluded from lint and format checks in
`oxlint.config.mts` and `.oxfmtrc.json`. Run those against hand-written package
files instead of generated icon output.

## Validation

After syncing or changing icons, run:

```sh
pnpm ui:icons:generate
pnpm typecheck
pnpm test:app --runInBand --runTestsByPath packages/ui/src/icons/__tests__/registry.test.ts packages/ui/src/icons-webp/__tests__/providers.test.ts
pnpm exec oxlint packages/ui
pnpm exec oxfmt --check packages/ui
git diff --check
```

If the root app adds or removes the workspace dependency, also update
`pnpm-lock.yaml` with:

```sh
pnpm install --lockfile-only
```

`MenuItem.group` groups contiguous actions into sections. Android draws the shared panel separator;
iOS maps sections to inline native menus. Omitted groups preserve the existing flat menu.

Toast options accept translated `actions` and an optional `dismissLabel`. Selecting an action
hides that toast before invoking its callback; callers own persistence and outcome feedback.
`show` returns an ID for scoped `hide`, so a workflow can remove its own hint on route or lifecycle
changes without clearing unrelated notices. Bottom placement follows the keyboard and accepts a
screen-measured `bottomOffset` for dock clearance. Default text-only toasts retain top placement.
