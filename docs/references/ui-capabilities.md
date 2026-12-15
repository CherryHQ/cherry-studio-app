# UI Capabilities

Find the CherryUI export and import path for a product UI task. See [UI Components](./ui-components.md)
for ownership and platform behavior, and the [UI package README](../../packages/ui/README.md) for
props and composition examples.

## Components

Import all entries in this table from `@cherrystudio/ui/components`. Existing material and motion
imports here remain available alongside the dedicated entry points below.

| Use case | Public exports |
| --- | --- |
| Buttons and actions | `Button` |
| Fixed primary action with a disabled hint and safe bottom edge | `PageAction` |
| Responsive entry, mark, preview and virtual list | `Catalog` |
| Draggable, multi-line tiles with safe gutters and empty state | `ShortcutGrid` |
| Custom press surface with shared press scale and recovery | `TactilePressable` |
| Press handlers with an animated style or shared scale value | `useTactilePress`, `useTactilePressScale` |
| In-place content swap keyed by state | `MorphSlot` |
| Background taps and excluded targets | `BackgroundPressArea`, `BackgroundPressExclusion` |
| Tags, removable chips, and selectable chips | `Chip` |
| Check or radio selection marks | `SelectionIndicator` |
| Single selection in cards, custom layouts and compact segmented choices | `RadioGroup` |
| Native-adapted on/off control | `Switch` |
| Adjustable values and bounded discrete steps | `Slider`, `Stepper` |
| Field input, numeric draft entry and field text state | `Input`, `NumericInput`, `useFieldText` |
| Labeled text fields and validation | `TextField` |
| Embedded search field (use the app’s `InlineSearch` for screen-level search) | `SearchField` |
| Labeled option selection | `SelectField` |
| Controlled calendar range | `DateRangePicker` |
| Groups, identity rows, virtualized section slices and dividers | `Section` |
| Compact, wrapped or overview label/value pairs | `ValueRow` |
| Inert annotations, icon marks and positive status labels | `Badge` |
| Scalable body and compact text, descriptions, captions, headings, and titles with semantic tone and fitting | `Typography` |
| Surface shape and tone (also in Materials) | `Surface` |
| Horizontal navigation among peer views | `Tabs` |
| Floating bottom navigation and its geometry | `BottomTabBar`, `BOTTOM_TAB_BAR_PILL_HEIGHT`, `BOTTOM_TAB_BAR_PILL_WIDTH`, `BOTTOM_TAB_BAR_ROW_HEIGHT` |
| Path navigation | `Breadcrumbs` |
| Sheet, host, and bounds for constrained layouts | `BottomSheet`, `BottomSheetProvider`, `BottomSheetBoundsProvider` |
| Search placement, filters, grouped choices, results and edit actions | `Picker`, `IdentityChoice` |
| Overlay focus, dismissal, expansion and interrupted search reset | `useOverlayPickerSheet`, `useSearchablePickerSheet` |
| Scrollable section index with press-and-hold preview and adjustable accessibility actions | `IndexRail` |
| Tool tiles, disclosure actions and read-only metadata in a sheet | `ActionList` |
| Option selection in a sheet | `OptionPickerBottomSheet` |
| Icon selection in a sheet | `IconPickerBottomSheet` |
| Blocking dialog with bounded reading or form content and separate actions | `Dialog` |
| Imperative alerts, confirmation, and prompts | `Alert`, `useAlert` |
| Anchored information with measured trigger or supplied anchor | `InfoPopover`, `AnchoredInfoPopover` |
| Action, popover, and long-press menus | `ActionMenu`, `PopoverMenu`, `ContextMenu`, `ContextMenuExclusion` |
| Overlay host and navigation | `Portal`, `OverlayNavigationProvider`, `useOverlayNavigation` |
| Transient outcome or undo feedback | `Toast`, `useToast` |
| Scroll and tap arbitration | `ScrollInteractionBoundary` |
| Scroll edge fades and blur (also in Materials) | `ScrollShadow`, `ProgressiveBlur`, `useProgressiveBlurRescan` |
| Return-to-bottom action and layout size | `ScrollToBottomButton`, `scrollToBottomButtonSize` |
| Expandable content (unmounts when closed) and chevron | `DisclosureContent`, `DisclosureChevron` |
| Inline anchor drawer (keeps subtree state mounted while closed) with optional bounce pulse | `AnchoredDrawer` |
| Drag-to-confirm control with direct accessible activation | `SlideToConfirm` |
| Directional transitions for changing numbers with tabular digits | `RollingNumber` |
| Drag reordering and scroll integration | `Sortable`, `useSortableScrollController` |
| Sortable geometry and gesture calculations | `computeDropSlotDelta`, `computeRubberBandOffset`, `computeSiblingShift`, `computeSlotMetrics`, `computeTargetIndex`, `exceedsDragSlop`, `computeAutoScrollDelta` |
| Sortable gesture and scroll thresholds | `SORTABLE_DRAG_SLOP`, `SORTABLE_LONG_PRESS_MS`, `SORTABLE_AUTO_SCROLL_EDGE`, `SORTABLE_AUTO_SCROLL_MAX_SPEED` |
| Sortable visual feedback | `SORTABLE_LIFT_SCALE`, `SORTABLE_RUBBER_BAND_OVERSHOOT`, `SORTABLE_CHROME_DIM_OPACITY`, `SORTABLE_SIBLING_DIM_OPACITY` |
| Composer, clearance above an expanding editor and presentation hooks | `Composer`, `useComposerDockLayout`, `useComposerExpansion`, `useComposerMenu` |
| Composer layout and keyboard clearance | `COMPOSER_MAX_TEXT_HEIGHT`, `composerContentGap`, `getComposerActionCenterOffset`, `getComposerBottomPadding`, `getComposerKeyboardStickyOffset` |
| Markdown and code rendering | `MarkdownText`, `MarkdownStyleProvider`, `CodeBlock` |
| Message parts, pending dots, optional shimmer and value formatting | `MessagePart`, `formatMessagePartValue`, `hasMessagePartValue` |
| Empty, loading, and error states | `ContentState` |
| Loading indicators and placeholders | `Spinner`, `Skeleton`, `ShimmerText`, `TextAnimation` |
| Image generation progress | `ImageGenerationLoader` |
| Identity image, fallback, and badge | `Avatar` |
| Image display with `ImageProps` and `ImageSource`, crop editor, and preview controls | `Image`, `ImageEditor`, `ImagePreviewToolbar` |
| File and folder row | `FileBrowserRow` |
| Inline attachment and file preview, plugins, and native open | `FileAttachmentPreview`, `FilePreview`, `FilePreviewPluginProvider`, `openFilePreview` |
| Small ordered preview stack | `CardStack` |
| Locked control marking, grouping, and appearance | `LockedMark`, `LockedTrigger`, `LockedGroup`, `LockedGroupSlice`, `LockedAppearanceProvider`, `useIsInLockedGroup` |
| Inline, dialog and panel progress with a known value or indeterminate phase, and a compact completed-work track | `ProgressBar`, `ProgressTrack` |
| Resource use with a bounded arc and an independently formatted value | `CapacityMeter` |
| Active, paused and recording indicators | `PlaybackWaveform`, `ActivityDot` |
| Decorative scenes, advisory text and recoverable errors | `EmptyIllustration`, `NoticeLine`, `RecoveryNotice` |
| Read-only zoom, pan, and editable image annotations | `ZoomableImage`, `AnnotatedImage` |
| Reserved dimensions for files, pending images and decoded attachments | `FilePlaceholder`, `GenerationFrame`, `AttachmentImage` |
| Explain an overflow action when an inline preview is unavailable | `OverflowGuide` |
| Zoomable graph of media, captions, edges and selection | `MediaBoard` |
| Framed brand marks, plain round logos and uploaded artwork | `BrandAvatar` |
| Photo, emoji or initial, with a camera badge supplied by Profile when editable | `IdentityAvatar` |
| Decorative rim transitioning to fractional usage | `AvatarRing` |
| Controlled system, light and dark samples | `ThemeChoices` |
| Paired new-chat and reading previews with full-size photo positioning | `ConversationPreview` |
| Light and dark sidebar previews with photo positioning at drawer width | `SidebarPreview` |
| Measured toolbar text with a masked tail | `ToolbarLabel` |
| Clip a selected or unselected transcript excerpt | `SelectionExcerpt` |
| Scrolling trees, selection, search and drawer actions | `Drawer`, `useDrawerBranchLayoutRefresh`, `useDrawerBranchTransition` |
| Native and inline toolbar actions, titles and batch controls | `Toolbar`, `HeaderIconButton` |
| Bottom, trailing and permanent navigation with drag previews, status, module badges, pin actions and gesture cancellation | `NavigationDock`, `useDockDragGesture`, `sameDockDragMetrics` |
| Pending actions, step navigation, numbered choices, compact answers and lazy details | `InteractionCard`, `TextChange` |
| Position empty or unavailable content over a resting or expanding editor | `getComposerExtraBottomOffset` |
| Offer labeled stops above an editor with a gauge trigger, gesture preview, keyboard overlay and reversible dismissal | `EffortPicker` |
| Render a deep-imported app icon with a semantic size and foreground tone, including the message toolbar and button slots | `Glyph` |
| Display removable attachment previews and pending imports with native drag feedback | `AttachmentTray` |
| Switch the primary action between send and recording, including live level, status and cancellation | `RecordingControl` |
| Live audio voice visualizer and full-screen dictation overlay | `VoiceVisualizer` |
| Full-screen realtime voice call stage, draggable minimized call pill, and post-call transcript card | `RealtimeVoice` |
| Display pending input order, preview and mutually exclusive submit and removal states | `InputQueue` |
| Browse a collection, select attachments or choose folders | `FileCollection`, `FileTree` |
| Jump within paginated history from a scroll-linked index | `TurnDirectory`, `useTurnDirectory` |
| Drag a task and file handle along the viewport edges | `DockedPanel`, `useDockedPanel` |
| Folded answer previews, swipe selection and compact navigation | `AnswerCarousel` |
| Transcript loading cover, history banners and a linked source divider | `Transcript` |
| Virtualized conversation, semantic restore, live-edge following and keyboard arbitration | `TranscriptList` |
| User messages, author identity, reply actions, settlement and quoted context | `MessageBubble`, `MessageAuthor`, `MessageFooter`, `MessageActions`, `MessageQuote` |
| Previous and next buttons with a spoken position | `PageControls` |
| Drag or tap to select transcript rows, keep the editor mounted, and measure the action bar | `TranscriptSelection` |
| Preview documents and attachments with floating formats, measured clearance and export actions | `ExportPreview` |
| Measure multi-select actions and pick images in a two-column gallery | `SelectionActions`, `ImageSelectionGrid` |
| Feature a recent mosaic above a virtualized grid and open a snapping stage from a measured thumbnail | `Gallery` |
| Open parameters from a form or a measured action row with an invalid or active marker | `ParameterTrigger` |
| Measure a primary choice and an optional settings summary in a constrained editor toolbar | `useParameterToolbar` |
| Present a grouped, keyboard-aware configuration form and one reversible detail page | `ParameterSheet` |
| Choose a dimension from measured cards or quick presets | `RatioPicker` |
| Set platform status bar contrast from the active surface | `SurfaceStatusBar` |
| Compose an image viewport with keyboard-aware progress, version preview and a measured editor | `MediaWorkspace` |
| Navigate between a media overview and a focused item, including full-screen controls | `MediaToolbar` |
| Show selectable source text, a copy action and grouped media properties | `MediaDetails` |
| Show playback state, a speed menu and optional return to the source | `PlaybackBar` |
| Present a welcome screen and measured setup steps with a shared brand mark | `FirstUse` |
| Frame a scanner, display a selectable verification code and summarize step progress | `Verification` |
| Display an offer with optional consent, an order summary and comparative usage | `Offer`, `Order`, `Usage` |
| Render nonnegative series, including stacks, gaps and controlled selection | `BarChart` |
| Show the trend of one ordered series with accessible values | `LineChart` |
| Present coordinated trends, composition, ranked shares, sample metrics and selectable measurements | `Analytics` |
| Docked query and paginated search results | `SearchPanel` |
| Identity rows with a separate secondary action, reordering or locked selection | `IdentityList` |
| Profile photo, title, editable or protected name and detail sheet | `Profile` |
| Preview text in a section and edit a full-height draft | `LongText` |
| Virtualized choices with a group index, selection restoration and compact rows | `IndexedPicker` |
| Edit pinned and overflow toolbar actions with a live preview and accessible reordering | `ActionEditor` |
| Scroll focused fields into view, pin actions or reorder fields without losing the native scroll host | `FormPage` |
| Scroll sheet sections, long descriptions, option rows or forms under the existing header | `SheetContent` |
| Frame an embedded native document or an offscreen rendering surface | `WebSurface` |
| Size and zoom image pages or hand a single oversized page to the host viewer | `ImagePages` |
| Open a numbered web result, group site marks and fall back to initials | `Citation` |
| Render a named text attachment in message copy | `InlineMention` |
| Announce an inline or full-width activity boundary in a conversation | `TranscriptMarker` |
| Present live task status, a saved result or wrapped progress heading | `TaskCard` |
| Read formatted, plain or horizontally scrolling source files and bounded inline previews | `DocumentReader` |
| Announce a read-only composer, size limit, failed run or retry | `ComposerNotice` |
| Group expandable session links and preserve route selection | `SessionHistory` |
| Browse retained files with a consistent menu and screen-reader actions | `ArchiveList` |
| Avatar menu targets, separate profile and account actions and cycling measurement rings | `AvatarTrigger` |
| Collapsible header, busy subtitle and height-bounded sortable fields | `DisclosurePanel` |
| Dense selectable or ordered collections with optional review actions | `CompactList` |
| Grouped directories with keyboard search, ordering, locked sections or catalog browsing | `DirectoryList` |
| Adaptive sign-in, setup identities and startup progress | `SignInPage`, `ProgressPage` |
| Root gestures, wide navigation rail and sheet bounds | `NavigationFrame` |
| Synchronize a navigation dock, drag coordinates and measured column widths | `useNavigationDockLayout` |
| Feed live microphone samples to the recording control | `useRecordingLevel` |

Use `Button` for standard actions. Choose `destructive-outline` for a lower-emphasis destructive
action with an error-colored label and a neutral outline, or `destructive` for a filled action.

`RadioGroup` requires `options` when `value` can be `null` or `undefined`, or when `allowDeselect`
is enabled. The options define the allowed values and the callback type. Without `options`, supply
a non-null string or number and render items directly. Pressing the selected item is a no-op by
default. With `allowDeselect`, it triggers selection feedback and calls `onValueChange(undefined)`.

For a product list, import from `@cherrystudio/ui/components`. Use
[`Catalog.List`](../../src/frontend/features/marketplace/components/MarketplaceList.tsx) for a
virtualized catalog, [`DirectoryList`](../../src/frontend/features/settings/provider/ProviderListScreen.tsx)
for grouped entries, or `Gallery` for media. CherryUI chooses the underlying list renderer.

For custom rows, cards and tiles, pass content, accessibility, `testID`, `disabled` and handlers
to `TactilePressable`, as in [FileEntryImage](../../src/frontend/components/FileEntryPreview/FileEntryImage.tsx).
Inside CherryUI, the outer target owns `hitSlop` and pressed classes. Use `contentClassName` for
the scaled surface [inside the package](../../packages/ui/src/components/voice-visualizer/voice-dictation-overlay.tsx).
Keep gesture-specific targets where cancellation depends on the
[gesture recognizer](./interaction-and-gesture-arbitration.md).

## Materials

Import from `@cherrystudio/ui/materials`. The caller owns placement and the surface colors for
custom gradients. CherryUI owns glass availability, material rendering, and fallback geometry.

| Use case | Public exports |
| --- | --- |
| Token-backed surface with optional iOS glass | `Surface` |
| Progressive edge blur and scroll shadows | `ProgressiveBlur`, `useProgressiveBlurRescan`, `ScrollShadow` |
| Directional fade or explicit gradient stops, with touches passing through by default | `EdgeScrim` |
| Backdrop blur and the Android target that wraps the sampled content | `BlurBackdrop`, `BlurTargetView` |
| Check both system support and effect API availability | `supportsLiquidGlass` |
| Query system glass support alone | `isLiquidGlassAvailable` |
| Material guards for a toolbar, preview controls, drawer, media and folded cards | `EdgeGuard` |
| Color role and transparent endpoint of a drawer | `getSidebarSurface` |
| Inset and keyboard-aware conversation guards with a native glass handoff | `TranscriptEdges` |

## Layout

Import from `@cherrystudio/ui/layout`. Page gutters and card padding are independent. Use the
class maps when a container already owns its view. For numeric styles, `layoutSpacing` provides
`pageGutter`, `sheetGutter`, `compactGap`, `itemGap`, `sectionGap`, `listTopPadding`, and `listBottomPadding`.

Set `PageContainer`'s optional `maxWidth` to center a column that fills smaller screens.
The `ContentWidth` type covers `compact` (460 points for sign-in), `sheet` (720 for sheets),
`reading` (720 for forms and conversations), `wide` (800 for file lists), and `gallery` (880 for grids).
Use `CONTENT_WIDTH_CLASSES` on existing containers that own their alignment, and `layoutWidths`
for measurements and native styles.

| Use case | Public exports |
| --- | --- |
| Vertical groups and horizontal rows with shared gaps, alignment, wrapping, and available-space constraints | `ContentStack`, `Inline` |
| Reading column and available-width threshold with horizontal safe areas | `ReadingFrame`, `useReadingWidthConstrained` |
| Scrolling page with optional persistent chrome, gap and fill | `ScrollPage` |
| Keyboard-aware form with optional header and fixed actions | `KeyboardForm` |
| Pair of equally wide actions | `ActionRow` |
| Horizontal page gutters, optional fill and centered content width | `PageContainer`, `PAGE_GUTTER_CLASSES` |
| Full-width columns with semantic maximum widths and matching numeric limits | `CONTENT_WIDTH_CLASSES`, `layoutWidths` |
| Card surface, inner padding, and optional subtle border | `CardContainer`, `CARD_PADDING_CLASSES` |
| Numeric gaps, gutters, and list padding for native styles and safe-area calculations | `layoutSpacing` |
| Shared maximum width and continuous top corners for sheets and docks | `SHEET_GEOMETRY`, `SHEET_SURFACE_STYLE` |
| In-flow space above a moving keyboard, accounting for the host’s existing bottom inset | `KeyboardSpacer` |
| Keyboard lift and default clearance for sheets and docks | `computeKeyboardLift`, `KEYBOARD_CLEARANCE_GAP` |
| Opaque reading-width actions that consume the bottom inset once | `PageFooter` |
| Floating selection actions that report occupied height | `SelectionFooter` |
| Shared rail and drawer action geometry | `drawerMetrics` |
| Toolbar clearance, identity constraints and stable selection insets | `toolbarMetrics`, `useToolbarIdentityWidth`, `getSelectionListInset` |
| Navigation rail widths, bottom padding and overlay clearance | `dockMetrics`, `resolveFloatingDockBottomPadding`, `resolveFloatingDockClearance` |
| Reserve consistent loading, empty and error space in a page, sheet, panel or row | `StateRegion` |
| Align file and inline previews | `fileBrowserMetrics` |
| Measure the available width inside a split pane or window | `useLayoutWidth` |
| Elevate content over a composer and release screen chrome independently | `FullScreenLayerHost`, `FullScreenLayerProvider`, `useFullScreenLayer`, `useFullScreenLayerProgress`, `useIsFullScreenLayerCoveringChrome`, `useIsFullScreenLayerPresented` |
| Keep an overlay header in sync with the reader and input | `ConversationFrame`, `useTranscriptInsets` |
| Suspend off-screen streaming content and keep reading position across disclosures | `MessageListLiveTailProvider`, `useMessageListLiveTailVisible`, `useMessageListDisclosureToggle` |
| Keep a mounted overlay hidden from touch and accessibility, or constrain absolute children to side safe areas | `OverlayLayer`, `SideSafeFrame` |
| Share reserved space below the header with the active playback overlay | `PlaybackInsetProvider`, `usePlaybackInset` |
| Balance an unpaged image beneath a native header or pane toolbar | `useImageBalanceInset` |
| Track the composer keyboard, native field focus and picker handoff | `useComposerPresentation` |
| Layer a route-scoped sheet above active content | `SheetLayer` |
| Keep a screen mounted while hiding its content, interaction and accessibility | `ScreenCover` |
| Track a fold in host and window coordinates and ignore stale measurements | `FoldRegionProvider`, `FoldRegionReporter`, `useFoldRegion`, `useFoldRegionLayout`, `useIsFoldRegionLayoutCurrent`, `useWindowFoldRegion`, `WindowFoldRegion` |
| Resolve readable window, rail and column geometry and apply safe areas once | `isAcross`, `resolveFilePaneWidth`, `windowRegionWidths`, `resolveNavigationShellMode`, `resolveMasterColumnWidth`, `useCanDockSidebar`, `useWindowClass`, `MasterDetail` |
| Present visited native iOS tabs with a leading-edge gesture or a local back preview | `IosTabDeck` |
| Use native route appearance and transitions without a router dependency | `routeOptions`, `useStackAppearance`, `useNavigationTheme` |
| Sidebar columns, fold gaps and native drawer gestures | `useSidebarLayout`, `useDrawerAppearance` |
| Insets, live height and keyboard ownership for conversation composers | `useConversationLayout`, `useDockInsets` |
| Await actual drawer motion before leaving a route | `useDrawerDismissal` |
| Native search styling, header overlays and stable selection clearance | `useNativeSearchAppearance`, `useHeaderInset`, `useSelectionListInset` |
| Provide the resolved scheme and available dimensions to embedded content | `useEmbeddedViewport` |
| Reader variables, export colors, type scale and watermark contrast | `useDocumentAppearance`, `useWatermarkAppearance`, `useExportAppearance` |
| Size identities by their placement, including avatar and ring pairs | `avatarMetrics` |

## Motion

Import all entries in this table from `@cherrystudio/ui/motion`. Pair a shared curve and duration for
the gesture, or choose a spring for physics-based settling. The [Design Spec](../../DESIGN.md#motion)
defines the tactile, morph, spatial, and ambient tiers.

| Use case | Public exports |
| --- | --- |
| Timing curves for progress, arrivals, morphs, and sheets | `easing` |
| Springs for presses, morphs, snap targets, and gentle entrances | `spring` |
| Timing presets for micro-state swaps, fades, and transitions | `duration` |
| Standard and fast entrances, fast exits, and row reflow with system Reduce Motion | `fadeEnter`, `fadeFastEnter`, `fadeExit`, `rowLayoutTransition` |
| Pan and zoom timing and canvas momentum | `gestureMotion` |
| Press-in scale, timing, and spring recovery | `pressMotion` |
| Pulse and shimmer timing for active progress | `ambientMotion` |
| Timing and easing for continuous glyph highlights | `shimmerTextMotion` |
| Mount and unmount with a fade or fade and scale, instantly under Reduce Motion | `Presence` |
| Pulse during active foreground work and return to resting opacity otherwise | `useBreathingOpacity` |
| Press feedback on a wrapped or custom target | `TactilePressable`, `useTactilePress` |
| Keyed content swaps and anchored inline reveals | `MorphSlot`, `AnchoredDrawer` |
| Directional digit changes and drag confirmation | `RollingNumber`, `SlideToConfirm` |
| Synchronized selection controls | `useSelectionProgress` |
| Switch themes under a native fade or immediately with Reduce Motion | `useThemeTransition` |

Use `duration.micro` for early editor transitions, `duration.washIn` and `duration.washOut` for
tab feedback, and `duration.loupeBloom`, `duration.loupeHold`, and `duration.loupeSettle` for the
tab lens. Use `gestureMotion.duration` for programmatic pan or zoom, `gestureMotion.panDeceleration`
for canvas flings, and `gestureMotion.zoomSettle` or `gestureMotion.cameraSettle` to return images or canvases to
their bounds.

Import the [motion presets](../../packages/ui/src/motion/presets.ts) individually. The entry point
has no `motionPresets` object. Pass each preset directly to `entering`, `exiting`, or `layout` because
chaining a modifier mutates the shared builder.

## Motion Preferences

Import from `@cherrystudio/ui/motion-preferences`.

| Use case | Public exports |
| --- | --- |
| Track the system Reduce Motion setting live and stay static during the initial native read | `useLiveReducedMotion` |
| Run ambient motion only while caller activity, app foreground, and system preference allow it | `useAmbientMotion` |

## Haptics

Import from `@cherrystudio/ui/haptics`. Use selection, light, or medium for interaction feedback,
and success, warning, or error for a confirmed outcome.

| Use case | Public exports |
| --- | --- |
| Trigger a haptic from a semantic intent value | `triggerHaptic` |
| Call a named semantic haptic directly, such as `haptics.selection()` | `haptics` |

## Utilities

Import `applyTheme`, `applyThemeMode` and `applyFontSizeStep` from `@cherrystudio/ui/utils`
to apply stored values at startup or restore a failed change. Use `getProductColorScheme`
outside React for integrations that need a snapshot of the resolved scheme.

Use `useProductColorScheme` from `@cherrystudio/ui/utils` to select theme-specific resources.

Use `useResetScrollOnChange` from `@cherrystudio/ui/utils` for a mounted result list.
Pass the query or sort identity, excluding the page cursor, so pagination preserves position.

Import `useThemeColor` and `ThemeColorName` from `@cherrystudio/ui/utils` for native color
inputs such as SVG strokes. Token names come from the design contract. Prefer semantic props
when a component already owns the color.

Import `useCommittedCallback` from `@cherrystudio/ui/utils` when a stable gesture or native
handler must read the latest committed callback without replacing the recognizer.

Use `useNextFrame` from `@cherrystudio/ui/utils` for cancellable layout work or
`useAfterNextFrame` to react once when a condition becomes active. Both cancel pending work
on unmount.

Use `useLoadingFeedback` from `@cherrystudio/ui/utils` to delay a loading indicator when
switching sources. Pass the selected source key on every render. Read the actual loading
state from the request.

Use `useTransientValue` from `@cherrystudio/ui/utils` with `feedbackDuration` for a copy
confirmation, temporary highlight or delivery receipt. Pass the item identity as a reset key
when the component can be reused for different content. Keep a shared selection store in the
caller when multiple rows need to subscribe to the same action.

## Enforcement

`pnpm lint` checks UI, motion, and haptics in product code under `src/`.

- `cherry-ui/no-presentation-props` checks JSX attributes and simple local spreads. Choose
  `Typography` roles, `ContentStack`, `Inline`, layout metrics, named button touch targets and
  controlled component variants. Move new style, motion or sizing decisions into CherryUI.
  Pass measured host constraints through typed props. A native ref type, a line limit and
  an input's valid range can remain with the caller.
- Import native views, lists, WebView, gesture handlers and animation implementations in
  CherryUI. Product code may refer to a host type such as `SharedValue` or `LegendListRef`
  with `import type`. For drawer actions use `Drawer.Button` so a drag can cancel the tap.
  Trigger CherryUI haptics on commit.
- Import `Image`, `ImageProps`, and `ImageSource` from `@cherrystudio/ui/components`. Oxlint blocks
  `Image` from `react-native` and `expo-image`, and both display types from `expo-image`. Only
  `src/backend/services/file/filePreviewStorage.ts` may import Expo's `Image` for bounded decoding
  with `Image.loadAsync`. Canvas code can still use `useImage` and `ImageRef`.
- Use `BlurBackdrop`, `ProgressiveBlur`, or `EdgeScrim` from `@cherrystudio/ui/materials` for blur
  and gradients. Oxlint flags direct imports from `expo-blur` and `expo-linear-gradient`.
- Read live motion preferences through `@cherrystudio/ui/motion-preferences`. Oxlint blocks
  direct imports of Reanimated's startup snapshot `useReducedMotion` in product code and CherryUI
  outside `packages/ui/src/motion-preferences.ts` and tests.
- `cherry-ui/no-input-color-overrides` reserves `selectionColor`, `cursorColor`, and
  `selectionHandleColor` on CherryUI `Input` for its platform defaults in product code.
- `cherry-motion/no-manual-press-scale` blocks manual press-scale animations and
  `active:scale-*` classes in product code. Use `TactilePressable` or `useTactilePress`.
- `cherry-ui/no-arbitrary-spacing-radius` rejects bracket values for padding, margin, gap, and
  radius in static `className` and `cn(...)` text under `src/`. Use the
  [spacing and radius scales](../../DESIGN.md#shape-and-spacing) and [Layout](#layout).
- `cherry-ui/no-arbitrary-pixel-size` checks width, height, size and their minimum and maximum
  variants in `src/` and `packages/ui/src/`. It checks static class props, `cn(...)`, and
  `useResolveClassNames(...)`. Use scale classes such as `size-4.5` or [Layout](#layout).
  Percentage and viewport bounds can use brackets. Fixed `px`, `rem`, and `em` lengths are
  rejected even inside calculations.
- `cherry-ui/no-static-inline-style` checks product layout literals, continuous corners and
  tabular numbers in style props and style sheets. Keep styling in the owning CherryUI component.
- `cherry-ui/no-raw-black-white` checks product and CherryUI color utilities. Prefer semantic
  colors or `constant-black` and `constant-white` over uncontrolled backgrounds.
- Give the owning CherryUI layout the host's safe area once. Product code cannot import
  `SafeAreaView` from either React Native or the safe-area package.
- `cherry-ui/no-numeric-border-radius` checks style literals and local numeric constants in `src/app`, `src/frontend`, and
  `packages/ui/src`. It covers `borderRadius`, all four physical corners (such as
  `borderTopLeftRadius`), and all four logical corners (such as `borderStartEndRadius`).
  The rule permits `0` and `9999`. Use `rounded-*` classes or `useResolveClassNames(...)` for
  style props. Resolve `font-medium` and `font-semibold` the same way for native text weights.
- `cherry-motion/no-inline-motion-config` checks both product code and CherryUI. The
  [layout clip boundary](../../scripts/oxlint/cherryUiConfig.mts) applies only to
  `cherry-motion/no-layout-animated-style` in the listed CherryUI primitives.

`pnpm ui:check-boundaries` keeps `expo-blur`, `expo-linear-gradient`, and `expo-glass-effect` inside
CherryUI and checks the **Public exports** cells above. Update them when an entry point changes.
