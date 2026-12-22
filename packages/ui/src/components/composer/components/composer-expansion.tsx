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
import { BackHandler, type LayoutChangeEvent, View } from 'react-native';
import {
  KeyboardController,
  useReanimatedKeyboardAnimation,
} from 'react-native-keyboard-controller';
import {
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { duration, easing } from '../../../motion';
import { getComposerKeyboardStickyOffset } from '../utils/composer-dock-layout';
import { composerActionSize } from '../utils/composer-layout';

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
    progress: SharedValue<number>;
    extraHeight: SharedValue<number>;
    /** Live height with the dock compact, including the editor morph. */
    compactDockHeight: SharedValue<number>;
    /** Resting extra bottom clearance owned by the dock (e.g. floating navigation bar). */
    extraBottomOffset: SharedValue<number>;
    /** Upward translation of the compact dock from its resting position. */
    dockLift: SharedValue<number>;
    editorMorphing: SharedValue<boolean>;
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
  const compactDockHeight = useSharedValue(0);
  const extraBottomOffset = useSharedValue(0);
  const contentInset = useSharedValue(0);
  const dockLift = useSharedValue(0);
  const editorMorphing = useSharedValue(false);
  const keyboardTrackingEnabled = useSharedValue(false);
  const hasAccessoriesRow = useSharedValue(false);
  const accessoriesCompactHeight = useSharedValue(0);
  const accessoriesLiveHeight = useSharedValue(0);
  const isPresentedSignal = useSharedValue(false);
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

  // Commit spacer height only at settled keyboard endpoints so expanded mode never drives
  // per-frame Yoga relayouts while the keyboard is animating.
  useAnimatedReaction(
    () => {
      if (!isPresentedSignal.get()) return null;
      const prog = keyboardProgress.get();
      if (prog > 0 && prog < 1 && keyboardTrackingEnabled.get()) return null;
      return getCompactStickyTranslation(
        keyboardTrackingEnabled.get(),
        keyboardHeight.get(),
        prog,
        keyboardOffsetSignal.get(),
        extraBottomOffset.get(),
      );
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
    const stickyTranslation =
      prog <= 0 || prog >= 1 || !keyboardTrackingEnabled.get()
        ? getCompactStickyTranslation(
            keyboardTrackingEnabled.get(),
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
    if (!isPresentedSignal.get()) {
      expandedContentDelta.set(0);
      isPresentedSignal.set(true);
    }
    setIsPresented(true);
    setIsExpanded(true);
  }, [expandedContentDelta, isPresentedSignal]);

  const collapse = useCallback(() => {
    expandedTarget.current = false;
    setIsExpanded(false);
  }, []);

  const finishCollapse = useCallback(() => {
    if (expandedTarget.current) return;
    isPresentedSignal.set(false);
    expandedContentDelta.set(0);
    setIsPresented(false);
  }, [expandedContentDelta, isPresentedSignal]);

  const resizeContent = useCallback(
    (delta: number) => {
      if (!isPresentedSignal.get()) return;
      expandedContentDelta.set((current) => current + delta);
    },
    [expandedContentDelta, isPresentedSignal],
  );

  // A second action reverses the current motion. Keep the screen isolated until
  // the close lands; reduced motion lands directly on the complete compact UI.
  useEffect(() => {
    if (!isPresented) return;
    progress.set(
      withTiming(
        isExpanded ? 1 : 0,
        { duration: duration.base, easing: easing.sheet, reduceMotion: ReduceMotion.System },
        (finished) => {
          if (finished && !isExpanded) scheduleOnRN(finishCollapse);
        },
      ),
    );
  }, [finishCollapse, isExpanded, isPresented, progress]);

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
        progress,
        extraHeight,
        compactDockHeight,
        extraBottomOffset,
        contentInset,
        dockLift,
        editorMorphing,
        keyboardTrackingEnabled,
        hasAccessoriesRow,
        accessoriesCompactHeight,
        accessoriesLiveHeight,
        sheetOffset,
        accessoryLift,
      },
    }),
    [
      isExpanded,
      isPresented,
      expand,
      collapse,
      resizeContent,
      progress,
      extraHeight,
      compactDockHeight,
      extraBottomOffset,
      contentInset,
      dockLift,
      editorMorphing,
      keyboardTrackingEnabled,
      hasAccessoriesRow,
      accessoriesCompactHeight,
      accessoriesLiveHeight,
      sheetOffset,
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

/** Keep only the opaque surface solid while presented; never fade ancestors of native glass controls. */
export function ComposerExpansionBackground() {
  const expansion = useComposerExpansion();
  if (!expansion?.state.isPresented) return null;
  return <View className="absolute inset-0 rounded-t-4xl bg-popover" pointerEvents="none" />;
}
