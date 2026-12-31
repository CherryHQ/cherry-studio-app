import Maximize2Icon from '@cherrystudio/app-icons/icons/maximize-2';
import Minimize2Icon from '@cherrystudio/app-icons/icons/minimize-2';
import type { ComposerInputProps } from '@ui/components/composer/composer.types';
import {
  type ComposerFieldFocusRect,
  ComposerFocusContext,
  ComposerMorphContext,
  ComposerSeparateStopContext,
} from '@ui/components/composer/hooks/use-composer-context';
import {
  compactPlaceholderBoxStyle,
  compactTextInputBoxStyle,
  composerActionSize,
  COMPOSER_MAX_TEXT_HEIGHT,
  surfacePaddingBottom,
  surfacePaddingHorizontal,
  surfacePaddingTop,
} from '@ui/components/composer/utils/composer-layout';
import { ConversationReadingContext, readingInset } from '@ui/layout/reading-dock';
import { duration, easing } from '@ui/motion';
import { useCommittedCallback } from '@ui/utils/use-committed-callback';
import {
  createContext,
  type PropsWithChildren,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  I18nManager,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  View,
  type ViewInstance,
} from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  measure,
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { composerExpansionAccessorySlot, useComposerExpansion } from '../composer-expansion';

const restingInputHeight = composerActionSize;
const fieldContentStyle = { minHeight: restingInputHeight };
const restingActionSlotWidth = composerExpansionAccessorySlot;
const activeToolbarGap = 10;
const editingExtraHeight = restingInputHeight + activeToolbarGap;
const secondarySlideDistance = 12;
const expandedFooterMaskStyle = { height: 1200, top: -activeToolbarGap } as const;
// Slightly shorter than the keyboard (~250ms) so the composer unfolds smoothly alongside the
// keyboard's travel and lands cleanly as it docks, without feeling like an abrupt twitch.
// Interruptions reverse cleanly; Reduce Motion lands directly.
const activeTransitionMotion = {
  duration: duration.fast,
  easing: easing.sheet,
  reduceMotion: ReduceMotion.System,
} as const;

function computeEditorFieldFocusRect(
  topY: number,
  height: number,
  isActive: boolean,
  hasCompactAccessory: boolean,
  restingTrailingActionCount: number,
): ComposerFieldFocusRect {
  const topInset = topY <= surfacePaddingTop ? topY : 0;
  const bottomInset = isActive ? 0 : surfacePaddingBottom;
  return {
    height: height + topInset + bottomInset,
    left:
      surfacePaddingHorizontal +
      (isActive ? 0 : restingActionSlotWidth * (hasCompactAccessory ? 2 : 1)),
    right:
      surfacePaddingHorizontal +
      (isActive ? 0 : restingActionSlotWidth * restingTrailingActionCount),
    top: topY - topInset,
  };
}

type EditorContextValue = {
  state: { active: boolean; layoutActive: boolean; isExpanded: boolean };
  meta: { progress: SharedValue<number> };
};

const EditorContext = createContext<EditorContextValue | null>(null);

function ComposerExpansionSpacer({ extraHeight }: { extraHeight: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({
    height: extraHeight.get(),
  }));
  return <Animated.View pointerEvents="none" style={style} testID="composer-expansion-spacer" />;
}

/**
 * The compact-to-editing layout shared by input contexts. The caller supplies
 * its native field and composes the toolbar as children.
 * The same field stays mounted through editing and manual expansion.
 */
export function ComposerEditor({
  active,
  activeSignal,
  children,
  compactAccessory,
  expandLabel,
  field,
  restingTrailingActionCount: trailingOverride,
  testID,
}: PropsWithChildren<{
  active: boolean;
  /**
   * UI-thread source of the same state as `active`. When supplied, it drives both
   * directions while React uses `active` for controls and accessibility.
   */
  activeSignal?: SharedValue<boolean>;
  /** One action-sized preview beside the resting field; its presence never activates editing. */
  compactAccessory?: ReactNode;
  expandLabel: string;
  field: ReactNode;
  /** Override the default Send/Stop slot count for a custom resting toolbar. */
  restingTrailingActionCount?: number;
  testID?: string;
}>) {
  const expansion = useComposerExpansion();
  const readingProgress = use(ConversationReadingContext)?.progress;
  const direction = I18nManager.isRTL ? -1 : 1;
  const composerFocus = use(ComposerFocusContext);
  const composerMorph = use(ComposerMorphContext);
  const restingTrailingActionCount = trailingOverride ?? (use(ComposerSeparateStopContext) ? 2 : 1);
  const focusOwnerRef = useRef({});
  const isPresented = expansion?.state.isPresented ?? false;
  const isPresentedSignal = expansion?.meta.isPresentedSignal;
  const pendingEditorGrowth = expansion?.meta.pendingEditorGrowth;
  const isAndroid = Platform.OS === 'android';
  const isInputActive = active || isPresented;
  const [localMorphHeld, setLocalMorphHeld] = useState(isInputActive);
  const localMorphHeldSignal = useSharedValue(isInputActive);
  const isMorphHeld = composerMorph ? composerMorph.isMorphHeld : localMorphHeld;
  const isMorphHeldSignal = composerMorph ? composerMorph.isMorphHeldSignal : localMorphHeldSignal;
  const setMorphHeld = composerMorph ? composerMorph.setMorphHeld : setLocalMorphHeld;
  const isWideLayout = isPresented || isInputActive || isMorphHeld;
  const snapsOnKeyboardOpen = isAndroid && !!activeSignal && !isWideLayout;
  const editingTargetRef = useRef(isInputActive);
  const isMorphHeldRef = useRef(isMorphHeld);
  const lastMeasuredHeight = useRef(restingInputHeight);
  const editorTopRef = useRef(surfacePaddingTop);
  const editorHeightRef = useRef(restingInputHeight);
  const naturalFieldHeight = useSharedValue(restingInputHeight);
  const editorMorphing = expansion?.meta.editorMorphing;
  const expansionMorphShift = expansion?.meta.editorMorphShift;
  const rootMorphShift = composerMorph?.morphShift;
  const compactDockHeight =
    isAndroid && activeSignal ? expansion?.meta.compactDockHeight : undefined;
  const compactRef = expansion?.meta.compactRef;
  const contentInset = expansion?.meta.contentInset;
  const editorRef = useAnimatedRef<ViewInstance>();
  const measuredEditorHeight = useSharedValue(restingInputHeight);
  const activation = activeSignal ?? active;
  const editingTarget = useDerivedValue(
    () =>
      (isPresentedSignal?.get() ?? false) ||
      (typeof activation === 'boolean' ? activation : activation.get()),
  );
  const lastEditingTarget = useSharedValue(isInputActive);
  const activeProgress = useSharedValue(isInputActive ? 1 : 0);

  const beginMorphOpen = useCommittedCallback(() => {
    editingTargetRef.current = true;
    if (isMorphHeldRef.current) {
      isMorphHeldSignal.set(true);
    }
    setMorphHeld(true);
  });

  const beginMorphClose = useCommittedCallback(() => {
    editingTargetRef.current = false;
  });

  const finishMorphClose = useCommittedCallback(() => {
    if (editingTargetRef.current) return;
    setMorphHeld(false);
  });

  useLayoutEffect(() => {
    isMorphHeldRef.current = isMorphHeld;
  }, [isMorphHeld]);

  useLayoutEffect(() => {
    if (isInputActive) {
      editingTargetRef.current = true;
      setMorphHeld(true);
    } else if (!activeSignal) {
      editingTargetRef.current = false;
      if (activeProgress.get() === 0) {
        isMorphHeldSignal.set(false);
        rootMorphShift?.set(0);
        expansionMorphShift?.set(0);
        setMorphHeld(false);
      }
    }
  }, [
    activeProgress,
    activeSignal,
    expansionMorphShift,
    isInputActive,
    isMorphHeldSignal,
    rootMorphShift,
    setMorphHeld,
  ]);

  // The outer dock can stay the same height when the toolbar replaces a status
  // row. The compact editor reports only its field and the toolbar.
  useAnimatedReaction(
    () => (compactDockHeight ? measuredEditorHeight.get() - naturalFieldHeight.get() : null),
    (extra, previous) => {
      if (extra === null) return;
      if (Math.abs(extra - editingExtraHeight) < 1) {
        pendingEditorGrowth?.set(0);
      } else if (
        extra !== previous &&
        Math.abs(extra) < 1 &&
        compactDockHeight?.get() &&
        editorMorphing?.get() &&
        editingTarget.get() &&
        !isPresentedSignal?.get()
      ) {
        pendingEditorGrowth?.set(editingExtraHeight);
      }
    },
  );

  useAnimatedReaction(
    () => editingTarget.get(),
    (target) => {
      if (target === lastEditingTarget.get()) return;
      lastEditingTarget.set(target);
      const reversing = target && editorMorphing?.get() && !isPresentedSignal?.get();
      // Freeze before clearing a late reservation, even if the new animation finishes immediately.
      editorMorphing?.set(true);
      if (target) {
        if (
          !reversing &&
          snapsOnKeyboardOpen &&
          compactDockHeight?.get() &&
          !isPresentedSignal?.get()
        ) {
          // Read both views before asking React to replace the compact layout.
          const editor = measure(editorRef);
          const measured = editor && editor.height > 0;
          const height = measured ? editor.height : measuredEditorHeight.get();
          const missing = Math.abs(height - naturalFieldHeight.get()) < 1;
          const dock = missing && measured && compactRef ? measure(compactRef) : null;
          if (measured) measuredEditorHeight.set(height);
          pendingEditorGrowth?.set(missing ? editingExtraHeight : 0);
          if (dock && dock.height > 0) {
            contentInset?.set(Math.ceil(dock.height) + editingExtraHeight);
          }
        }
        scheduleOnRN(beginMorphOpen);
      } else {
        pendingEditorGrowth?.set(0);
        scheduleOnRN(beginMorphClose);
      }
      activeProgress.set(
        withTiming(target ? 1 : 0, activeTransitionMotion, (finished) => {
          if (!finished || target !== lastEditingTarget.get()) return;
          if (!target) {
            // Release morph height, horizontal bounds, and GPU counter-shifts together on the UI
            // thread before React clears overflow clipping, preventing a 1-frame post-collapse pop.
            isMorphHeldSignal.set(false);
            rootMorphShift?.set(0);
            expansionMorphShift?.set(0);
            scheduleOnRN(finishMorphClose);
          } else if (
            reversing &&
            compactDockHeight?.get() &&
            Math.abs(measuredEditorHeight.get() - naturalFieldHeight.get()) < 1
          ) {
            // A reversal keeps the same frozen inset. If layout is still pending,
            // restore the wait before the dock unfreezes, without adding it twice.
            pendingEditorGrowth?.set(editingExtraHeight);
          }
          editorMorphing?.set(false);
        }),
      );
    },
  );

  useAnimatedReaction(
    () => {
      if (!isAndroid || (isPresentedSignal?.get() ?? false) || !isMorphHeldSignal.get()) {
        return 0;
      }
      const shift = (1 - activeProgress.get()) * editingExtraHeight;
      return shift === 0 ? 0 : shift;
    },
    (shift) => {
      rootMorphShift?.set(shift);
      expansionMorphShift?.set(shift);
    },
  );

  useLayoutEffect(() => {
    if (isWideLayout && editingTargetRef.current) {
      isMorphHeldSignal.set(true);
    } else if (!isWideLayout) {
      isMorphHeldSignal.set(false);
    }
    if (!isAndroid || isPresented || !isMorphHeldSignal.get()) {
      rootMorphShift?.set(0);
      expansionMorphShift?.set(0);
      return;
    }
    const shift = (1 - activeProgress.get()) * editingExtraHeight;
    const normalized = shift === 0 ? 0 : shift;
    rootMorphShift?.set(normalized);
    expansionMorphShift?.set(normalized);
  }, [
    activeProgress,
    expansionMorphShift,
    isAndroid,
    isMorphHeldSignal,
    isPresented,
    isWideLayout,
    rootMorphShift,
  ]);

  const expansionHeight = expansion?.meta.extraHeight;
  const collapseEditor = expansion?.actions.collapse;
  const wideFieldRight = expansion !== null ? restingActionSlotWidth : 0;
  const hasCompactAccessory = compactAccessory != null;
  const restingFieldLeft = restingActionSlotWidth * (hasCompactAccessory ? 2 : 1);
  const restingFieldRight = restingActionSlotWidth * restingTrailingActionCount;
  const context = useMemo(
    () => ({
      state: {
        active: isInputActive,
        layoutActive: isWideLayout,
        isExpanded: isPresented,
      },
      meta: { progress: activeProgress },
    }),
    [activeProgress, isInputActive, isPresented, isWideLayout],
  );

  useEffect(() => () => collapseEditor?.(), [collapseEditor]);
  useEffect(
    () => () => {
      pendingEditorGrowth?.set(0);
      editorMorphing?.set(false);
      isMorphHeldSignal.set(false);
      rootMorphShift?.set(0);
      expansionMorphShift?.set(0);
      setMorphHeld(false);
    },
    [
      editorMorphing,
      expansionMorphShift,
      isMorphHeldSignal,
      pendingEditorGrowth,
      rootMorphShift,
      setMorphHeld,
    ],
  );

  const publishFieldFocusRect = useCallback(() => {
    if (!composerFocus) return;
    const fieldHeight = isPresented
      ? Math.max(restingInputHeight, editorHeightRef.current - editingExtraHeight)
      : lastMeasuredHeight.current;
    composerFocus.setFieldFocusRect(
      focusOwnerRef.current,
      computeEditorFieldFocusRect(
        editorTopRef.current,
        fieldHeight,
        isInputActive,
        hasCompactAccessory,
        restingTrailingActionCount,
      ),
    );
  }, [composerFocus, hasCompactAccessory, isInputActive, isPresented, restingTrailingActionCount]);

  useLayoutEffect(() => {
    publishFieldFocusRect();
  }, [publishFieldFocusRect]);

  useEffect(
    () => () => {
      composerFocus?.clearFieldFocusRect(focusOwnerRef.current);
    },
    [composerFocus],
  );

  const handleEditorLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { height, y } = event.nativeEvent.layout;
      if (typeof y === 'number' && Number.isFinite(y)) editorTopRef.current = y;
      if (typeof height === 'number' && Number.isFinite(height) && height > 0) {
        if (compactDockHeight && !isPresented) measuredEditorHeight.set(height);
        editorHeightRef.current = height;
      }
      publishFieldFocusRect();
    },
    [compactDockHeight, isPresented, measuredEditorHeight, publishFieldFocusRect],
  );

  const morphFrameStyle = useAnimatedStyle(() => {
    // Expanding mid-transition needs the entire toolbar slot as soon as the field fills the sheet.
    const toolbarProgress = isPresentedSignal?.get()
      ? 1
      : isAndroid
        ? Number(isMorphHeldSignal.get())
        : activeProgress.get();
    return { height: naturalFieldHeight.get() + toolbarProgress * editingExtraHeight };
  });
  const fieldFrameStyle = useAnimatedStyle(() => {
    const presented = isPresentedSignal?.get() ?? false;
    const wide = presented || isMorphHeldSignal.get();
    // Keep an explicit height in both states. Switching to bottom anchoring can leave the
    // compact height on Android. The spacer already excludes the toolbar and keyboard.
    return {
      height: naturalFieldHeight.get() + (presented ? (expansionHeight?.get() ?? 0) : 0),
      left: wide ? 0 : restingFieldLeft,
      right: presented ? 0 : wide ? wideFieldRight : restingFieldRight,
    };
  });
  const compactAccessoryStyle = useAnimatedStyle(() => {
    const p = activeProgress.get();
    const presented = isPresentedSignal?.get() ?? false;
    const shift =
      isAndroid && !presented && isMorphHeldSignal.get() ? -(1 - p) * editingExtraHeight : 0;
    return {
      opacity: interpolate(p, [0, 0.55], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateX: readingProgress ? direction * readingInset(readingProgress.get()) : 0 },
        { translateY: shift === 0 ? 0 : shift },
        { scale: interpolate(p, [0, 0.55], [1, 0.92], Extrapolation.CLAMP) },
      ],
    };
  });
  const accessoryLift = expansion?.meta.accessoryLift;
  const sheetOffset = expansion?.meta.sheetOffset;
  const keyboardFlightDelta = expansion?.meta.keyboardFlightDelta;
  const expansionProgress = expansion?.meta.progress;
  const expandActionStyle = useAnimatedStyle(() => {
    const presented = isPresentedSignal?.get() ?? false;
    const editOpacity = interpolate(activeProgress.get(), [0.25, 1], [0, 1], Extrapolation.CLAMP);
    const expansionFade = presented
      ? interpolate(expansionProgress?.get() ?? 0, [0, 0.25], [1, 0], Extrapolation.CLAMP)
      : 1;
    const opacity = editOpacity * expansionFade;
    const lift = presented ? (accessoryLift?.get() ?? 0) : 0;
    return {
      opacity,
      transform: [{ translateY: lift === 0 ? 0 : lift }, { scale: 0.85 + 0.15 * opacity }],
    };
  });
  const fieldLiftStyle = useAnimatedStyle(() => {
    if (isPresentedSignal?.get() ?? false) {
      const lift = accessoryLift?.get() ?? 0;
      return {
        transform: [{ translateX: 0 }, { translateY: lift === 0 ? 0 : lift }],
      };
    }
    // Keep resting horizontal clearance until the field rises above the leading action (`p >= 0.35`)
    // so text sweeps along a clean arc and never brushes the leading `+` button.
    const horizontalProgress = interpolate(
      activeProgress.get(),
      [0.35, 1],
      [0, 1],
      Extrapolation.CLAMP,
    );
    const readingShift = readingProgress ? direction * readingInset(readingProgress.get()) : 0;
    const offsetX =
      readingShift + (isMorphHeldSignal.get() ? (1 - horizontalProgress) * restingFieldLeft : 0);
    return {
      transform: [{ translateX: offsetX === 0 ? 0 : offsetX }, { translateY: 0 }],
    };
  });
  const toolbarRowStyle = useAnimatedStyle(() => {
    if (isPresentedSignal?.get() ?? false) {
      const offset =
        (expansionProgress?.get() ?? 0) * (keyboardFlightDelta?.get() ?? 0) -
        (sheetOffset?.get() ?? 0);
      return {
        transform: [{ translateY: offset === 0 ? 0 : offset }],
      };
    }
    const shift =
      isAndroid && isMorphHeldSignal.get() ? -(1 - activeProgress.get()) * editingExtraHeight : 0;
    return {
      transform: [{ translateY: shift === 0 ? 0 : shift }],
    };
  });
  const expandedFooterMaskAnimatedStyle = useAnimatedStyle(() => ({
    opacity:
      (isPresentedSignal?.get() ?? false)
        ? interpolate(expansionProgress?.get() ?? 0, [0, 0.25], [0, 1], Extrapolation.CLAMP)
        : 0,
  }));
  const handleFieldLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const measuredHeight = event.nativeEvent.layout.height;
      if (!Number.isFinite(measuredHeight)) return;
      // Preserve Yoga's pixel-grid-aligned height instead of rounding up to whole dp:
      // on non-integer-density Android displays, shifting a bottom-anchored composer by
      // an off-grid integer dp shifts Yoga's absolute-top rounding phase and can oscillate
      // between adjacent physical pixel heights across an integer dp boundary.
      const nextHeight = Math.max(
        restingInputHeight,
        Math.min(COMPOSER_MAX_TEXT_HEIGHT, measuredHeight),
      );
      const previousHeight = lastMeasuredHeight.current;
      if (previousHeight === nextHeight) return;
      lastMeasuredHeight.current = nextHeight;
      naturalFieldHeight.set(nextHeight);
      publishFieldFocusRect();
    },
    [naturalFieldHeight, publishFieldFocusRect],
  );

  return (
    <EditorContext value={context}>
      <View
        ref={compactDockHeight ? editorRef : undefined}
        collapsable={false}
        className={isPresented ? 'relative' : 'relative overflow-hidden'}
        onLayout={composerFocus || compactDockHeight ? handleEditorLayout : undefined}
        pointerEvents="box-none"
      >
        <Animated.View pointerEvents="none" style={morphFrameStyle} />
        <Animated.View
          collapsable={false}
          className={isPresented ? 'absolute top-0' : 'absolute top-0 overflow-hidden'}
          pointerEvents="box-none"
          style={fieldFrameStyle}
        >
          <Animated.View
            className={
              isPresented ? 'absolute inset-0' : 'absolute top-0 right-0 left-0 justify-center'
            }
            onLayout={isPresented ? undefined : handleFieldLayout}
            pointerEvents="box-none"
            style={[fieldContentStyle, fieldLiftStyle]}
          >
            {field}
          </Animated.View>
        </Animated.View>
        {expansionHeight ? <ComposerExpansionSpacer extraHeight={expansionHeight} /> : null}
        {hasCompactAccessory ? (
          <Animated.View
            accessibilityElementsHidden={isInputActive}
            className="absolute bottom-0 size-8"
            importantForAccessibility={isInputActive ? 'no-hide-descendants' : 'auto'}
            pointerEvents={isInputActive ? 'none' : 'auto'}
            style={[{ left: restingActionSlotWidth }, compactAccessoryStyle]}
          >
            {compactAccessory}
          </Animated.View>
        ) : null}
        {expansion && isWideLayout ? (
          <Animated.View
            accessibilityElementsHidden={!isInputActive || isPresented}
            className="absolute top-0 right-0 size-8"
            importantForAccessibility={
              isInputActive && !isPresented ? 'auto' : 'no-hide-descendants'
            }
            pointerEvents={isInputActive && !isPresented ? 'auto' : 'none'}
            style={expandActionStyle}
          >
            <Pressable
              accessibilityLabel={expandLabel}
              accessibilityRole="button"
              accessibilityState={{ expanded: false }}
              className="flex-1 items-center justify-center"
              disabled={!isInputActive || isPresented}
              hitSlop={6}
              onPress={expansion.actions.expand}
              testID={!isPresented ? testID : undefined}
            >
              <Maximize2Icon className="size-4 text-muted-foreground" />
            </Pressable>
          </Animated.View>
        ) : null}
        <Animated.View
          className="absolute right-0 bottom-0 left-0 flex-row items-center gap-2"
          pointerEvents="box-none"
          style={toolbarRowStyle}
        >
          {isPresented ? (
            <Animated.View
              className="absolute -right-4 -left-4 bg-popover"
              pointerEvents="none"
              style={[expandedFooterMaskStyle, expandedFooterMaskAnimatedStyle]}
            />
          ) : null}
          {children}
        </Animated.View>
      </View>
    </EditorContext>
  );
}

/** Optional field layout for adapters that add app-specific paste or rich-text behavior. */
export function useComposerEditorInput(
  hasText: boolean,
): Pick<ComposerInputProps, 'layout' | 'style'> | null {
  const context = use(EditorContext);
  if (!context) return null;
  const { layoutActive, isExpanded } = context.state;
  if (!layoutActive) {
    return {
      layout: 'content',
      style: hasText ? compactTextInputBoxStyle : compactPlaceholderBoxStyle,
    };
  }
  return {
    layout: isExpanded ? 'fill' : 'content',
    style: undefined,
  };
}

/** Preserves the leading toolbar slot structure inside `Composer.Editor`. */
export function ComposerEditorLeading({
  children,
  reserveSpace,
}: PropsWithChildren<{ reserveSpace?: boolean }>) {
  const readingProgress = use(ConversationReadingContext)?.progress;
  const direction = I18nManager.isRTL ? -1 : 1;
  const leadingStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: readingProgress ? direction * readingInset(readingProgress.get()) : 0 },
    ],
  }));
  return (
    <Animated.View className="shrink-0" pointerEvents="box-none" style={leadingStyle}>
      {children ?? (reserveSpace ? <View className="w-8 shrink-0" /> : null)}
    </Animated.View>
  );
}

/** Reveal secondary tools cleanly once the field rises out of the bottom row. */
export function ComposerEditorSecondary({ children }: PropsWithChildren) {
  const context = use(EditorContext);
  if (!context) throw new Error('Composer.EditorSecondary requires Composer.Editor');
  const { active } = context.state;
  const { progress } = context.meta;
  const style = useAnimatedStyle(() => {
    const p = progress.get();
    return {
      opacity: interpolate(p, [0.25, 0.95], [0, 1], Extrapolation.CLAMP),
      transform: [
        { translateY: (1 - p) * secondarySlideDistance },
        { scale: interpolate(p, [0, 1], [0.94, 1], Extrapolation.CLAMP) },
      ],
    };
  });
  return (
    <Animated.View
      accessibilityElementsHidden={!active}
      className="min-w-0 shrink"
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      pointerEvents={active ? 'auto' : 'none'}
      style={style}
    >
      {children}
    </Animated.View>
  );
}

/** Attachments and the large editor's collapse action share the top row. */
export function ComposerEditorAccessories({
  children,
  collapseLabel,
  testID,
}: PropsWithChildren<{ collapseLabel: string; testID?: string }>) {
  const expansion = useComposerExpansion();
  const isExpanded = expansion?.state.isExpanded ?? false;
  const isPresented = expansion?.state.isPresented ?? false;
  const isPresentedSignal = expansion?.meta.isPresentedSignal;
  const isPresentedRef = useRef(isPresented);
  const progress = expansion?.meta.progress;
  const hasAccessoriesRow = expansion?.meta.hasAccessoriesRow;
  const accessoriesCompactHeight = expansion?.meta.accessoriesCompactHeight;
  const accessoriesLiveHeight = expansion?.meta.accessoriesLiveHeight;

  useLayoutEffect(() => {
    isPresentedRef.current = isPresented;
    if (!isPresented && accessoriesCompactHeight && accessoriesLiveHeight) {
      accessoriesCompactHeight.set(accessoriesLiveHeight.get());
    }
  }, [accessoriesCompactHeight, accessoriesLiveHeight, isPresented]);

  useLayoutEffect(() => {
    if (!hasAccessoriesRow) return;
    hasAccessoriesRow.set(true);
    return () => {
      hasAccessoriesRow.set(false);
      accessoriesCompactHeight?.set(0);
      accessoriesLiveHeight?.set(0);
    };
  }, [accessoriesCompactHeight, accessoriesLiveHeight, hasAccessoriesRow]);

  const handleContentLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const measuredHeight = Math.ceil(event.nativeEvent.layout.height);
      accessoriesLiveHeight?.set(measuredHeight);
      if (!isPresentedRef.current) {
        accessoriesCompactHeight?.set(measuredHeight);
      }
    },
    [accessoriesCompactHeight, accessoriesLiveHeight],
  );

  // Drive the expanded accessory slot reservation from `isPresentedSignal` on the UI thread so it
  // flips atomically with `extraHeight`, `sheetOffset`, and `accessoryLift`.
  const accessoriesContainerStyle = useAnimatedStyle(() => {
    const presented = isPresentedSignal?.get() ?? false;
    return {
      minHeight: presented ? composerExpansionAccessorySlot : 0,
      paddingRight: presented ? composerExpansionAccessorySlot : 0,
    };
  });

  const actionStyle = useAnimatedStyle(() => {
    const p = progress?.get() ?? 0;
    return {
      opacity: interpolate(p, [0.25, 0.85], [0, 1], Extrapolation.CLAMP),
      transform: [{ scale: interpolate(p, [0.25, 0.85], [0.85, 1], Extrapolation.CLAMP) }],
    };
  });
  return (
    <Animated.View className="relative" style={expansion ? accessoriesContainerStyle : undefined}>
      <View onLayout={expansion ? handleContentLayout : undefined}>{children}</View>
      {expansion ? (
        <Animated.View
          accessibilityElementsHidden={!isExpanded}
          className="absolute top-0 right-0 size-8"
          importantForAccessibility={isExpanded ? 'auto' : 'no-hide-descendants'}
          pointerEvents={isExpanded ? 'auto' : 'none'}
          style={actionStyle}
        >
          <Pressable
            accessibilityLabel={collapseLabel}
            accessibilityRole="button"
            accessibilityState={{ expanded: isExpanded }}
            className="flex-1 items-center justify-center"
            hitSlop={6}
            onPress={expansion.actions.collapse}
            testID={testID}
          >
            <Minimize2Icon className="size-5 text-muted-foreground" />
          </Pressable>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}
