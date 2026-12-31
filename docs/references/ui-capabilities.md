# UI Capabilities

Choose a component by the interaction it owns. Each import path links to its complete public
exports. See the [package manifest](../../packages/ui/package.json) for other entry points,
[UI Components](./ui-components.md) for platform decisions and the
[package guide](../../packages/ui/README.md) for composition examples.

## Components

[`@cherrystudio/ui/components`](../../packages/ui/src/components/index.ts)

| Use case | Public exports |
| --- | --- |
| Standard action, stateful action, grouped chrome toolbar, fixed primary action with a hint, or custom press target | `Button`, `ButtonGroup`, `PageAction`, `TactilePressable` |
| Selectable chip or static tag | `Chip`, `Badge` |
| Short lists with optional numbering, rich rows and a local preview | `ContentList` |
| Inline advice and decorative symbols | `NoticeLine`, `Glyph` |
| Text roles, validation and editable input | `Typography`, `TextField`, `Input`, `NumericInput` |
| Grouped settings, compact values and protected actions | `Section`, `ValueRow`, `LockedGroup`, `LockedTrigger` |
| One choice, binary state, bounded value or calendar range | `RadioGroup`, `Switch`, `Slider`, `Stepper`, `DateRangePicker` |
| Search within a picker, a field or a page of grouped results | `Picker`, `SearchField`, `SearchPanel` |
| Short choices, indexed collections or icon selection | `OptionPickerBottomSheet`, `IndexedPicker`, `IconPickerBottomSheet` |
| Controlled emoji search, categories and single selection inside a page or sheet | `EmojiGrid` |
| Reorder by drag or edit toolbar actions accessibly | `Sortable`, `useSortableScrollController`, `ActionEditor` |
| Sheet, scrolling sheet content, or page form with fixed actions | `BottomSheet`, `SheetContent`, `FormPage` |
| Blocking decision, confirmation prompt or anchored explanation | `Dialog`, `useAlert`, `InfoPopover` |
| Interactive spotlight tour or non-blocking contextual feature guide | `FeatureGuideOverlay`, `GuideTarget` |
| Tap menu, popover or long-press menu | `ActionMenu`, `PopoverMenu`, `ContextMenu` |
| Keep the subtree mounted while closed, toggle accordion sections, or release closed content | `Accordion`, `AnchoredDrawer`, `DisclosureContent` |
| Empty screen, recoverable inline problem or transient undo | `ContentState`, `RecoveryNotice`, `useToast` |
| Known progress, compact completion track or unknown duration | `ProgressBar`, `ProgressTrack`, `Spinner` |
| Route, drawer, toolbar and peer navigation | `NavigationFrame`, `Drawer`, `Toolbar`, `NavigationDock`, `ShortcutGrid`, `Tabs` |
| Catalog, grouped directory, dense choices or identities | `Catalog`, `DirectoryList`, `CompactList`, `IdentityList` |
| Theme samples and photo placement at conversation or drawer width | `ThemeChoices`, `ConversationPreview`, `SidebarPreview` |
| Editable identity, animated Cherry IP avatar, glass mirror frame, floating name pill, preset picker, brand mark or status ring | `IdentityAvatar`, `CherryIpAvatar`, `AvatarMirror`, `AvatarNamePill`, `AvatarPresetPickerSheet`, `BrandAvatar`, `AvatarRing` |
| Animated multi-stage Agent creation wizard hero, entry, working, and result views | `AgentCreation` |
| Conversation history, answer branches and selection | `TranscriptList`, `AnswerCarousel`, `TranscriptSelection` |
| Message content and live task status | `MessageBubble`, `MessagePart`, `MarkdownText`, `TaskCard` |
| Draft, attachments, queued sends and failed runs | `Composer`, `AttachmentTray`, `InputQueue`, `ComposerNotice` |
| Dictation, voice feedback and playback | `RecordingControl`, `VoiceVisualizer`, `PlaybackBar` |
| Browse files, select folders or read documents | `FileCollection`, `FileTree`, `DocumentReader`, `FilePreview` |
| Still image, zoom, annotation or crop | `Image`, `AttachmentImage`, `ZoomableImage`, `AnnotatedImage`, `ImageEditor` |
| Interactive answer layouts, controls, charts, status and cited media | `CardContent` |
| Inline answer (`InteractionCard.Inline`) or vector illustration | `InteractionCard`, `Drawing` |
| Media grid, lineage or focused editing | `Gallery`, `MediaBoard`, `MediaWorkspace`, `MediaToolbar`, `VideoPreview` |
| First launch, sign-in, verification and startup | `FirstUse`, `SignInPage`, `Verification`, `ProgressPage` |
| Single metrics with changes, usage trends, composition or a limit | `Analytics`, `RingChart`, `CapacityMeter`, `StorageBreakdownBar` |
| Adaptive tables with rich cells, local sorting, category filtering and row actions | `Analytics` |

## Charts

[`@cherrystudio/ui/charts`](../../packages/ui/src/charts/index.ts)

Pure-display mobile chart primitives (no gestures, no animations):

| Use case | Public exports |
| --- | --- |
| Conclusion-first header wrapper | `ChartFrame` |
| Signed vertical bars, grouped comparisons and stacked series | `BarChart` |
| Single or multi-series trend lines on a shared scale with global peak labels | `LineChart` |
| Single-series area trend with gradient fill and gap breaking | `AreaChart` |
| Donut breakdown with center total and legend shares | `DonutChart` |
| Horizontal rankings with an optional signed scale | `RankingBarChart` |
| Compact inline sparkline beside start and end values | `SparklineChart` |
| Shared empty state, single-value state, palette and scale helpers | `ChartEmpty`, `ChartSingleValue`, `sharedScale`, `measureAxis`, `pickBarLabelIndices`, `pickMultiSeriesKeyPoints` |

Use `size="lg"` for a standalone primary button. It defaults to a pill. Smaller buttons default to
rounded corners for compact layouts and forms. Use `variant="destructive"` for destructive actions.

`RadioGroup` needs `options` when the value can be absent or deselected. With
`allowDeselect`, pressing the selected item calls `onValueChange(undefined)`.

For product lists, compare [a catalog](../../src/frontend/features/marketplace/components/MarketplaceList/index.tsx)
and [a directory](../../src/frontend/features/settings/provider/index.tsx).
Use the app's `InlineSearch` for screen-level search. In a drawer use `Drawer.Button` so dragging
can cancel the tap. For [custom rows](../../src/frontend/components/FileEntryPreview/FileEntryImage/index.tsx),
keep hit testing on the outer target and scale the content. Keep gesture-specific targets where
[cancellation depends on the recognizer](./interaction-and-gesture-arbitration.md).

## Materials

[`@cherrystudio/ui/materials`](../../packages/ui/src/materials/index.ts)

| Use case | Public exports |
| --- | --- |
| Token-backed surface with platform glass fallback | `Surface` |
| Progressive edge blur, scroll shadow or directional fade | `ProgressiveBlur`, `ScrollShadow`, `EdgeScrim` |
| Backdrop blur and the Android target wrapping sampled content | `BlurBackdrop`, `BlurTargetView` |
| System support plus effect API availability, live capability hook, or iOS reduce transparency preference | `supportsLiquidGlass`, `useGlassCapabilities`, `useLiveReducedTransparency` |
| Toolbar edge protection or keyboard-aware conversation edges | `EdgeGuard`, `TranscriptEdges` |

## Layout

[`@cherrystudio/ui/layout`](../../packages/ui/src/layout/index.ts)

| Use case | Public exports |
| --- | --- |
| Stack, wrap or adapt columns to available width and text size | `ContentStack`, `Inline`, `AdaptiveGrid` |
| Page gutters, card padding and numeric spacing for a native host | `PageContainer`, `CardContainer`, `layoutSpacing` |
| Centered column or measuring an existing container | `ReadingFrame`, `CONTENT_WIDTH_CLASSES`, `layoutWidths`, `useLayoutWidth` |
| Scrolling page, keyboard-aware form or persistent actions | `ScrollPage`, `KeyboardForm`, `PageFooter`, `SelectionFooter` |
| Keyboard space in flow or lift for a moving dock | `KeyboardSpacer`, `computeKeyboardLift` |
| Stable space for loading, error and empty states | `StateRegion` |
| Protect the transcript and composer from headers and the keyboard | `ConversationFrame`, `useTranscriptInsets`, `useComposerPresentation` |
| Keep mounted content out of touch and accessibility, or constrain side insets | `ScreenCover`, `OverlayLayer`, `SideSafeFrame` |
| Adapt a pane to drawer motion and window folds | `useSidebarLayout`, `useDrawerDismissal`, `useFoldRegionLayout` |
| Share navigation appearance, unified route transitions, screen orientation, and header insets with native routes | `routeOptions`, `useStackAppearance`, `useScreenOrientation`, `IosTabDeck`, `useHeaderInset` |

Give the owning layout the safe area once. Use `PageContainer`'s `maxWidth` for a column that
fills narrower screens. Use a class map when an existing view already owns alignment.

## Motion

[`@cherrystudio/ui/motion`](../../packages/ui/src/motion/index.ts)

| Use case | Public exports |
| --- | --- |
| Pair a timing curve and duration or settle with physics | `easing`, `duration`, `spring` |
| Entrances, exits and row reflow respecting Reduce Motion | `fadeEnter`, `fadeFastEnter`, `fadeExit`, `rowLayoutTransition` |
| Gesture momentum, press feedback, glass transitions and continuous activity | `gestureMotion`, `pressMotion`, `glassMotion`, `ambientMotion` |
| Mount or unmount content, swap by key, or reveal in place | `Presence`, `MorphSlot`, `AnchoredDrawer` |
| Directional digits, drag confirmation or theme transitions | `RollingNumber`, `SlideToConfirm`, `useThemeTransition` |

Follow the [motion contract](../../DESIGN.md#motion). Pass [shared presets](../../packages/ui/src/motion/presets.ts)
directly to `entering`, `exiting` or `layout`. Chaining modifiers mutates the shared builder.

## Motion Preferences

[`@cherrystudio/ui/motion-preferences`](../../packages/ui/src/motion-preferences.ts)

| Use case | Public exports |
| --- | --- |
| Track Reduce Motion live and stay static during the initial read | `useLiveReducedMotion` |
| Run ambient motion only while the caller, app state and system preference allow it | `useAmbientMotion` |

## Haptics

[`@cherrystudio/ui/haptics`](../../packages/ui/src/haptics.ts)

| Use case | Public exports |
| --- | --- |
| Trigger a semantic intent, call a named cue directly, or cancel an in-flight rhythm | `triggerHaptic`, `haptics`, `cancelHaptics` |
| Synchronize the user haptic toggle from app shell or inspect resolved actuator capability | `setHapticsEnabled`, `isHapticsEnabled`, `getHapticsHardwareTier` |

Trigger feedback when the action commits. Hardware tiering adapts intents to linear actuators and
rotor motors automatically; see [Hardware-Tiered Interaction Haptics System](./haptics-system.md).

## Utilities

[`@cherrystudio/ui/utils`](../../packages/ui/src/utils/index.ts)

| Use case | Public exports |
| --- | --- |
| Restore stored settings on startup or after a failed write | `applyTheme`, `applyThemeMode`, `applyFontSizeStep` |
| Live scheme, a snapshot outside React, or native color input | `useProductColorScheme`, `getProductColorScheme`, `useThemeColor` |
| Reset scroll on a new query or sort order, excluding the page cursor | `useResetScrollOnChange` |
| Read the latest committed callback from a stable native handler | `useCommittedCallback` |
| Cancel pending layout work on unmount | `useNextFrame`, `useAfterNextFrame` |
| Delay loading feedback on source changes | `useLoadingFeedback` |
| Reset transient feedback when a row is recycled | `useTransientValue`, `feedbackDuration` |

## Enforcement

The generative UI renderer and its chat media and message slots use the CherryUI card components.
`pnpm ui:check-boundaries` rejects native, layout, icon and lower-level component imports, JSX
spreads, presentation attributes and nested style keys in those adapters. Forward validated model
choices unchanged. CherryUI owns their defaults, including row layout, markers and button variants.
The interactive program, shared schemas and text projections cannot render JSX or import UI components.

- [Oxlint configuration](../../scripts/oxlint/cherryUiConfig.mts) defines the product and package
  boundaries for presentation, imports and motion. Keep feature state, content, actions and
  measured host constraints in the caller. CherryUI owns geometry and platform implementations.
- Use [spacing and radius scales](../../DESIGN.md#shape-and-spacing) for fixed lengths. Percentage
  and viewport bounds can use brackets. Numeric radii allow square (`0`) and pill (`9999`) ends.
  Resolve native styles from classes when a host needs numbers.
- Use CherryUI for image display. [Preview storage](../../src/backend/services/file/preview/index.ts)
  uses Expo's `Image.loadAsync` for bounded decoding. Canvas loaders can use `useImage` and `ImageRef`.
- [`pnpm ui:check-boundaries`](../../packages/ui/src/scripts/check-platform-boundaries.ts) checks
  platform adapters, package import paths, entry links and the exports recommended in each table.
  Add a row when the choice needs guidance.
