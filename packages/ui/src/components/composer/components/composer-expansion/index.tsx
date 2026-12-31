import { getComposerKeyboardStickyOffset } from '@ui/components/composer/utils/composer-dock-layout';
import { composerActionSize } from '@ui/components/composer/utils/composer-layout';
import { duration, easing } from '@ui/motion';
import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, type LayoutChangeEvent, View, type ViewInstance } from 'react-native';
import {
  KeyboardController,
  useReanimatedKeyboardAnimation,
} from 'react-native-keyboard-controller';
import Animated, {
  type AnimatedRef,
  Extrapolation,
  interpolate,
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

const EXPANSION_TOP_GAP = 12;
export const composerExpansionAccessorySlot = composerActionSize + 8;

type ComposerExpansionProps = PropsWithChildren<{
  /** Distance from the top of the expansion host to reserve above the expanded sheet. Defaults to top safe-area inset. */
  topInset?: number;
}>;

type ComposerExpansionContextValue = {
  state: { isExpanded: boolean; isPresented: boolean };
  actions: {
    expand: () => void;
    collapse: () => void;
    resizeContent: (delta: number) => void;
  };
  meta: {
    isPresentedSignal: SharedValue<boolean>;
    progress: SharedValue<number>;
    extraHeight: SharedValue<number>;
    /** The compact dock and its editor are measured together before opening. */
    compactRef: AnimatedRef<ViewInstance>;
    /** Live height with the dock compact, including the editor morph. */
    compactDockHeight: SharedValue<number>;
    /** Resting extra bottom clearance owned by the dock (e.g. floating navigation bar). */
    extraBottomOffset: SharedValue<number>;
    /** Signed lift from rest. Negative while reading with navigation beside the field. */
    dockLift: SharedValue<number>;
    editorMorphing: SharedValue<boolean>;
    /** Android toolbar height awaiting the first settled compact layout. */
    pendingEditorGrowth: SharedValue<number>;
    /** Unrevealed GPU height offset while Android holds a snapped editing footprint. */
    editorMorphShift: SharedValue<number>;
    /** Space reserved for the compact dock, held steady during manual expansion. */
    contentInset: SharedValue<number>;
    keyboardTrackingEnabled: SharedValue<boolean>;
    /** Whether `Composer.EditorAccessories` is mounted inside this expansion. */
    hasAccessoriesRow: SharedValue<boolean>;
    /** Accessories height measured while the composer is compact. */
    accessoriesCompactHeight: SharedValue<number>;
    /** Live accessories content height across compact and expanded states. */
    accessoriesLiveHeight: SharedValue<number>;
    /** GPU downward translateY for the expanded dock container (toolbar counters with -sheetOffset). */
    sheetOffset: SharedValue<number>;
    /** Live GPU keyboard offset delta (`liveSticky - settledSticky`) while keyboard animates in expanded mode. */
    keyboardFlightDelta: SharedValue<number>;
    /** GPU upward translateY aligning the text field with its compact start position at progress = 0. */
    accessoryLift: SharedValue<number>;
  };
};

const ComposerExpansionContext = createContext<ComposerExpansionContextValue | null>(null);

function getCompactStickyTranslation(
  tracking: boolean,
  kbHeight: number,
  kbProgress: number,
  kbOffset: number,
  restingExtra: number,
) {
  'worklet';
  if (!tracking) return 0;
  const baseTranslation = kbHeight + kbProgress * kbOffset;
  const collapsedExtraOffset = Math.min(restingExtra, Math.max(0, -baseTranslation));
  return baseTranslation + collapsedExtraOffset;
}

/** One screen-local expansion. Children and the native editor never change hosts. */
export function ComposerExpansion({ children, topInset }: ComposerExpansionProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isPresented, setIsPresented] = useState(false);
  const expandedTarget = useRef(false);
  const viewportHeight = useSharedValue(0);
  const compactRef = useAnimatedRef<ViewInstance>();
  const compactDockHeight = useSharedValue(0);
  const extraBottomOffset = useSharedValue(0);
  const contentInset = useSharedValue(0);
  const dockLift = useSharedValue(0);
  const editorMorphing = useSharedValue(false);
  const pendingEditorGrowth = useSharedValue(0);
  const editorMorphShift = useSharedValue(0);
  const keyboardTrackingEnabled = useSharedValue(false);
  const hasAccessoriesRow = useSharedValue(false);
  const accessoriesCompactHeight = useSharedValue(0);
  const accessoriesLiveHeight = useSharedValue(0);
  const isPresentedSignal = useSharedValue(false);
  const isExpandedSignal = useSharedValue(false);
  const expandedContentDelta = useSharedValue(0);
  const progress = useSharedValue(0);
  const { height: keyboardHeight, progress: keyboardProgress } = useReanimatedKeyboardAnimation();
  const { bottom, top } = useSafeAreaInsets();
  const keyboardOffset = getComposerKeyboardStickyOffset(bottom);
  const resolvedTopBoundary = (topInset ?? top) + EXPANSION_TOP_GAP;
  const topBoundary = useSharedValue(resolvedTopBoundary);
  const keyboardOffsetSignal = useSharedValue(keyboardOffset);
  const settledStickyTranslation = useSharedValue(0);

  useLayoutEffect(() => {
    topBoundary.set(resolvedTopBoundary);
    keyboardOffsetSignal.set(keyboardOffset);
  }, [keyboardOffset, keyboardOffsetSignal, resolvedTopBoundary, topBoundary]);

  // Commit spacer height only at settled keyboard endpoints (or once at keyboard dismissal start
  // while staying expanded) so expanded mode never drives per-frame Yoga relayouts while the
  // keyboard is animating, yet keeps the sheet top edge pinned via GPU `keyboardFlightDelta`.
  useAnimatedReaction(
    () => {
      if (!isPresentedSignal.get()) return null;
      const prog = keyboardProgress.get();
      const tracking = keyboardTrackingEnabled.get();
      if (!tracking || prog <= 0 || prog >= 1) {
        return getCompactStickyTranslation(
          tracking,
          keyboardHeight.get(),
          prog,
          keyboardOffsetSignal.get(),
          extraBottomOffset.get(),
        );
      }
      if (isExpandedSignal.get() && settledStickyTranslation.get() < 0) {
        return 0;
      }
      return null;
    },
    (settled) => {
      if (settled !== null) settledStickyTranslation.set(settled);
    },
  );

  const accessoriesDelta = useDerivedValue(() =>
    hasAccessoriesRow.get()
      ? Math.max(composerExpansionAccessorySlot, accessoriesLiveHeight.get()) -
        accessoriesCompactHeight.get()
      : 0,
  );

  const extraHeight = useDerivedValue(() => {
    if (!isPresentedSignal.get()) return 0;
    const prog = keyboardProgress.get();
    const tracking = keyboardTrackingEnabled.get();
    const stickyTranslation =
      !tracking || prog <= 0 || prog >= 1
        ? getCompactStickyTranslation(
            tracking,
            keyboardHeight.get(),
            prog,
            keyboardOffsetSignal.get(),
            extraBottomOffset.get(),
          )
        : settledStickyTranslation.get();
    const availableHeight = Math.max(
      0,
      viewportHeight.get() - topBoundary.get() + stickyTranslation,
    );
    return Math.max(
      0,
      availableHeight -
        compactDockHeight.get() -
        accessoriesDelta.get() -
        expandedContentDelta.get(),
    );
  });

  const keyboardFlightDelta = useDerivedValue(() => {
    if (!isPresentedSignal.get()) return 0;
    const prog = keyboardProgress.get();
    const tracking = keyboardTrackingEnabled.get();
    if (!tracking || prog <= 0 || prog >= 1) return 0;
    const liveSticky = getCompactStickyTranslation(
      tracking,
      keyboardHeight.get(),
      prog,
      keyboardOffsetSignal.get(),
      extraBottomOffset.get(),
    );
    const delta = liveSticky - settledStickyTranslation.get();
    return delta === 0 ? 0 : delta;
  });

  const sheetOffset = useDerivedValue(() => {
    if (!isPresentedSignal.get()) return 0;
    const slideDistance = Math.max(
      0,
      accessoriesDelta.get() + expandedContentDelta.get() + extraHeight.get(),
    );
    return (1 - progress.get()) * slideDistance;
  });

  const accessoryLift = useDerivedValue(() => {
    if (!isPresentedSignal.get() || !hasAccessoriesRow.get()) return 0;
    const lift = Math.max(0, composerExpansionAccessorySlot - accessoriesCompactHeight.get());
    const offset = -(1 - progress.get()) * lift;
    return offset === 0 ? 0 : offset;
  });

  const expand = useCallback(() => {
    expandedTarget.current = true;
    isExpandedSignal.set(true);
    setIsPresented(true);
    setIsExpanded(true);
  }, [isExpandedSignal]);

  const collapse = useCallback(() => {
    expandedTarget.current = false;
    isExpandedSignal.set(false);
    setIsExpanded(false);
  }, [isExpandedSignal]);

  const finishCollapse = useCallback(() => {
    if (expandedTarget.current) return;
    isExpandedSignal.set(false);
    isPresentedSignal.set(false);
    settledStickyTranslation.set(0);
    expandedContentDelta.set(0);
    setIsPresented(false);
  }, [expandedContentDelta, isExpandedSignal, isPresentedSignal, settledStickyTranslation]);

  const resizeContent = useCallback(
    (delta: number) => {
      if (!isPresentedSignal.get()) return;
      expandedContentDelta.set((current) => current + delta);
    },
    [expandedContentDelta, isPresentedSignal],
  );

  // Start synchronously on the presentation layout commit so there is no frozen first frame.
  // Flip `isPresentedSignal` on this layout commit (after `overflow-hidden` is cleared) on expand,
  // and clear it on the UI thread upon collapse completion before React commits `setIsPresented(false)`
  // so spacer height, accessories minHeight, and GPU sheet/toolbar offsets transition together with
  // zero 1-frame vanish or clipping.
  // Expand unfolds with a full-sheet cadence (`duration.slow` + `easing.sheet`), while collapse
  // glides smoothly to the landing handoff without a long asymptotic tail (`duration.base` +
  // `easing.inOut`). A second action reverses mid-flight and Reduce Motion lands directly.
  useLayoutEffect(() => {
    if (!isPresented) return;
    if (isExpanded && !isPresentedSignal.get()) {
      expandedContentDelta.set(0);
      isPresentedSignal.set(true);
    }
    progress.set(
      withTiming(
        isExpanded ? 1 : 0,
        {
          duration: isExpanded ? duration.slow : duration.base,
          easing: isExpanded ? easing.sheet : easing.inOut,
          reduceMotion: ReduceMotion.System,
        },
        (finished) => {
          if (finished && !isExpandedSignal.get()) {
            isPresentedSignal.set(false);
            settledStickyTranslation.set(0);
            expandedContentDelta.set(0);
            scheduleOnRN(finishCollapse);
          }
        },
      ),
    );
  }, [
    expandedContentDelta,
    finishCollapse,
    isExpanded,
    isExpandedSignal,
    isPresented,
    isPresentedSignal,
    progress,
    settledStickyTranslation,
  ]);

  useEffect(() => {
    if (!isExpanded) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (KeyboardController.isVisible()) void KeyboardController.dismiss();
      else collapse();
      return true;
    });
    return () => back.remove();
  }, [collapse, isExpanded]);

  const value = useMemo(
    () => ({
      state: { isExpanded, isPresented },
      actions: { expand, collapse, resizeContent },
      meta: {
        isPresentedSignal,
        progress,
        extraHeight,
        compactRef,
        compactDockHeight,
        extraBottomOffset,
        contentInset,
        dockLift,
        editorMorphing,
        pendingEditorGrowth,
        editorMorphShift,
        keyboardTrackingEnabled,
        hasAccessoriesRow,
        accessoriesCompactHeight,
        accessoriesLiveHeight,
        sheetOffset,
        keyboardFlightDelta,
        accessoryLift,
      },
    }),
    [
      isExpanded,
      isPresented,
      expand,
      collapse,
      resizeContent,
      isPresentedSignal,
      progress,
      extraHeight,
      compactRef,
      compactDockHeight,
      extraBottomOffset,
      contentInset,
      dockLift,
      editorMorphing,
      pendingEditorGrowth,
      editorMorphShift,
      keyboardTrackingEnabled,
      hasAccessoriesRow,
      accessoriesCompactHeight,
      accessoriesLiveHeight,
      sheetOffset,
      keyboardFlightDelta,
      accessoryLift,
    ],
  );

  return (
    <ComposerExpansionContext value={value}>
      <View
        className="flex-1"
        onLayout={(event) => viewportHeight.set(event.nativeEvent.layout.height)}
      >
        {children}
      </View>
    </ComposerExpansionContext>
  );
}

/** Optional so ordinary chat, image prompts and standalone composers keep their layout. */
export function useComposerExpansion() {
  return use(ComposerExpansionContext);
}

export function ComposerHeaderAccessory({ children }: PropsWithChildren) {
  const isPresented = useComposerExpansion()?.state.isPresented ?? false;
  return (
    <ComposerExpansionMeasure>
      {!isPresented && children ? <View className="pb-2">{children}</View> : null}
    </ComposerExpansionMeasure>
  );
}

/** Tracks accessory growth without asking the message list to resize during expansion. */
export function ComposerExpansionMeasure({ children }: PropsWithChildren) {
  const expansion = useComposerExpansion();
  const height = useRef(0);
  const handleLayout = (event: LayoutChangeEvent) => {
    const nextHeight = Math.ceil(event.nativeEvent.layout.height);
    if (nextHeight === height.current) return;
    if (expansion?.state.isPresented) expansion.actions.resizeContent(nextHeight - height.current);
    height.current = nextHeight;
  };
  return <View onLayout={handleLayout}>{children}</View>;
}

function ExpansionBackgroundLayer({ progress }: { progress: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(progress.get(), [0, 0.35], [0, 1], Extrapolation.CLAMP),
  }));
  return (
    <Animated.View
      className="absolute inset-0 rounded-t-4xl bg-popover"
      pointerEvents="none"
      style={style}
    />
  );
}

/** Crossfade only the opaque sheet fill over SurfaceFrame; never fade ancestors of native glass controls. */
export function ComposerExpansionBackground() {
  const expansion = useComposerExpansion();
  if (!expansion?.state.isPresented) return null;
  return <ExpansionBackgroundLayer progress={expansion.meta.progress} />;
}
