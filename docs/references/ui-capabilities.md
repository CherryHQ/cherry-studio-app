# UI Capabilities

Find the CherryUI export and import path for a product UI task. See [UI Components](./ui-components.md)
for ownership and platform behavior, and the [UI package README](../../packages/ui/README.md) for
props and composition examples.

- Start with a shared control. Keep its role, localized label, state, and touch target usable when
  adding custom content or gestures.
- Use `TactilePressable` for a custom press surface, and `MorphSlot` to swap content in a stable
  slot. Keep the accessible action or state current when the visual content changes.
- Keep an equivalent static state under Reduce Motion. Haptics supplement visible and accessible
  feedback on committed actions and detents.

## Components

Import all entries in this table from `@cherrystudio/ui/components`.

| Use case | Public exports |
| --- | --- |
| Buttons and actions | `Button` |
| Custom press surface with shared press scale and recovery | `TactilePressable` |
| Press handlers with an animated style or shared scale value | `useTactilePress`, `useTactilePressScale` |
| In-place content swap keyed by state | `MorphSlot` |
| Background taps and excluded targets | `BackgroundPressArea`, `BackgroundPressExclusion` |
| Tags, removable chips, and selectable chips | `Chip` |
| Check or radio selection marks | `SelectionIndicator` |
| Native-adapted on/off control | `Switch` |
| Adjustable values | `Slider` |
| Field input and field text state | `Input`, `useFieldText` |
| Labeled text fields and validation | `TextField` |
| Search input | `SearchField` |
| Labeled option selection | `SelectField` |
| Controlled calendar range | `DateRangePicker` |
| Groups and settings rows | `Section` |
| Surface shape and tone | `Surface` |
| Horizontal navigation among peer views | `Tabs` |
| Floating bottom navigation and its geometry | `BottomTabBar`, `BOTTOM_TAB_BAR_PILL_HEIGHT`, `BOTTOM_TAB_BAR_PILL_WIDTH`, `BOTTOM_TAB_BAR_ROW_HEIGHT` |
| Path navigation | `Breadcrumbs` |
| Sheet, host, and bounds for constrained layouts | `BottomSheet`, `BottomSheetProvider`, `BottomSheetBoundsProvider` |
| Option selection in a sheet | `OptionPickerBottomSheet` |
| Icon selection in a sheet | `IconPickerBottomSheet` |
| Declarative blocking dialog | `Dialog` |
| Imperative alerts, confirmation, and prompts | `Alert`, `useAlert` |
| Anchored information with measured trigger or supplied anchor | `InfoPopover`, `AnchoredInfoPopover` |
| Action, popover, and long-press menus | `ActionMenu`, `PopoverMenu`, `ContextMenu`, `ContextMenuExclusion` |
| Overlay host and navigation | `Portal`, `OverlayNavigationProvider`, `useOverlayNavigation` |
| Transient outcome or undo feedback | `Toast`, `useToast` |
| Scroll and tap arbitration | `ScrollInteractionBoundary` |
| Scroll edge fades and blur | `ScrollShadow`, `ProgressiveBlur` |
| Return-to-bottom action and layout size | `ScrollToBottomButton`, `scrollToBottomButtonSize` |
| Expandable content and disclosure indicator | `DisclosureContent`, `DisclosureChevron` |
| Drag reordering and scroll integration | `Sortable`, `useSortableScrollController` |
| Sortable geometry and gesture calculations | `computeDropSlotDelta`, `computeRubberBandOffset`, `computeSiblingShift`, `computeSlotMetrics`, `computeTargetIndex`, `exceedsDragSlop`, `computeAutoScrollDelta` |
| Sortable gesture and scroll thresholds | `SORTABLE_DRAG_SLOP`, `SORTABLE_LONG_PRESS_MS`, `SORTABLE_AUTO_SCROLL_EDGE`, `SORTABLE_AUTO_SCROLL_MAX_SPEED` |
| Sortable visual feedback | `SORTABLE_LIFT_SCALE`, `SORTABLE_RUBBER_BAND_OVERSHOOT`, `SORTABLE_CHROME_DIM_OPACITY`, `SORTABLE_SIBLING_DIM_OPACITY` |
| Composer and presentation hooks | `Composer`, `useComposerDockLayout`, `useComposerExpansion`, `useComposerMenu` |
| Composer layout and keyboard clearance | `COMPOSER_MAX_TEXT_HEIGHT`, `composerContentGap`, `getComposerActionCenterOffset`, `getComposerBottomPadding`, `getComposerKeyboardStickyOffset` |
| Markdown and code rendering | `MarkdownText`, `MarkdownStyleProvider`, `CodeBlock` |
| Message part presentation and value formatting | `MessagePart`, `formatMessagePartValue`, `hasMessagePartValue` |
| Empty, loading, and error states | `ContentState` |
| Loading indicators and placeholders | `Spinner`, `Skeleton`, `ShimmerText`, `TextAnimation` |
| Activity and generation visuals | `DotMatrixSquare2`, `DotMatrixSquare6`, `DotMatrixSquare19`, `DotMatrixSquare20`, `ImageGenerationLoader`, `PrismSweep` |
| Identity image, fallback, and badge | `Avatar` |
| Image display, crop editor, and preview controls | `Image`, `ImageEditor`, `ImagePreviewToolbar` |
| File and folder row | `FileBrowserRow` |
| Inline attachment and file preview, plugins, and native open | `FileAttachmentPreview`, `FilePreview`, `FilePreviewPluginProvider`, `openFilePreview` |
| Small ordered preview stack | `CardStack` |
| Locked control marking, grouping, and appearance | `LockedMark`, `LockedTrigger`, `LockedGroup`, `LockedGroupSlice`, `LockedAppearanceProvider`, `useIsInLockedGroup` |

## Motion

Import all entries in this table from `@cherrystudio/ui/motion`. Pair a shared curve and duration for
the gesture, or choose a spring for physics-based settling. The [Design Spec](../../DESIGN.md#motion)
defines the tactile, morph, spatial, and ambient tiers.

| Use case | Public exports |
| --- | --- |
| Timing curves for progress, arrivals, morphs, and sheets | `easing` |
| Springs for presses, morphs, snap targets, and gentle entrances | `spring` |
| Timing presets for micro-state swaps, fades, and transitions | `duration` |
| Press-in scale, timing, and spring recovery | `pressMotion` |
| Pulse and shimmer timing for active progress | `ambientMotion` |
| Timing and easing for continuous glyph highlights | `shimmerTextMotion` |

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

## Do / Don't Enforcement Table

The [ESLint rules](../../scripts/eslint/cherryUiPlugin.cjs) and [scope configuration](../../scripts/eslint/cherryUiConfig.cjs)
cover production app and CherryUI TypeScript with explicit legacy exceptions. The main app import
rules are in [ESLint config](../../eslint.config.js). Run the [boundary checker](../../packages/ui/src/scripts/check-platform-boundaries.ts)
with `pnpm ui:check-boundaries`.

| Do | Don't | Enforcement |
| --- | --- | --- |
| Use shared spring and duration tokens | Inline literal spring physics or nonzero timing duration in `withSpring` / `withTiming` config objects | `cherry-motion/no-inline-motion-config` |
| Include Reduce Motion handling and provide a static state | Use `withSpring`, `withTiming`, or `withRepeat` without consuming a Reduce Motion hook, `ReduceMotion`, or caller-passed `reducedMotion` | `cherry-motion/require-reduce-motion` |
| Animate `transform`/`opacity` (or use `DisclosureContent` for collapsible height) | Return dynamic layout properties such as `width`, `top`, or `gap` from `useAnimatedStyle` | `cherry-motion/no-layout-animated-style` |
| Leave native worklet dependencies implicit | Pass a dependency argument other than `undefined` to `useAnimatedStyle`, `useAnimatedReaction`, or `useDerivedValue` | `cherry-reanimated/no-native-deps-array` |
| Trigger semantic haptics on commit or detent | Call `triggerHaptic` or `haptics.*` inside JSX `onPressIn`, or import `expo-haptics` in product code | `cherry-haptics/no-press-in-trigger`, restricted imports |
| Use the CherryUI toast host and controller | Import `heroui-native/toast` directly in product code | Restricted imports |
| Use token radius classes (or `useResolveClassNames(...)` for style-object APIs) and font weight utilities | Hardcode numeric radius (the rule exempts `0` and `9999`) or literal `fontWeight` in the checked 400–900 range | `cherry-ui/no-numeric-border-radius`, `cherry-ui/no-numeric-font-weight` |
| Use one static value or give states distinct strings | Keep a ternary with identical string literals | `cherry-ui/no-identical-ternary-style` |
| Use `Button` for standard actions or `TactilePressable` for custom surfaces | Import `Animated`, `TouchableOpacity`, `TouchableHighlight`, or `PanResponder` from React Native | Restricted imports |
| Use shared easing and `scheduleOnRN` from `react-native-worklets` | Import Reanimated `Easing` outside the token owner or use `runOnJS` | Restricted imports |
| Import an explicit CherryUI package subpath | Import the package root, a private subpath, or a relative path into `packages/ui/src` | Boundary checker |
| Keep platform providers behind CherryUI or a documented semantic gateway | Import `@expo/ui`, `@shopify/react-native-skia`, `expo-glass-effect`, or `heroui-native` in product source outside the exempted owner | Boundary checker |
| Use named re-exports and explicit HeroUI subpaths within CherryUI | Use `export *` or load the `heroui-native` root from the UI package | ESLint, boundary checker |
| Keep the platform `*-control` and `*-frame` adapters private with a fallback and shared props | Re-export those adapters from a barrel or omit their extensionless fallback or `.types.ts` | Boundary checker |

Update the **Public exports** cells in Components, Motion, Motion Preferences, and Haptics when their
entry points change. The boundary checker reports absent and obsolete names in those tables.
