import {
  type PropsWithChildren,
  type ReactNode,
  type RefObject,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type LayoutChangeEvent,
  Platform,
  Pressable,
  type StyleProp,
  StyleSheet,
  View,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, {
  Extrapolation,
  interpolate,
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import { resolveFloatingDockBottomPadding } from '../../../../layout/dock-metrics';
import { ConversationReadingContext, readingDrop } from '../../../../layout/reading-dock';
import { ConversationEdgeContext } from '../../../../materials/conversation-edge';
import { EdgeScrim } from '../../../../materials/edge-scrim';
import { useNativeLiquidGlass } from '../../../../materials/use-glass-capabilities';
import { duration, easing } from '../../../../motion';
import { useLiveReducedMotion } from '../../../../motion-preferences';
import { useLiquidBackdropId } from '../../../../utils/liquid-backdrop-context';
import { ProgressiveBlur } from '../../../progressive-blur';
import { resolveAndroidGlassSurface } from '../../../surface/surface-frame/android-glass-surface';
import {
  composerHorizontalScreenInset,
  getComposerBottomPadding,
  getComposerKeyboardStickyOffset,
} from '../../utils/composer-dock-layout';
import {
  composerActionSize,
  surfacePaddingBottom,
  surfacePaddingTop,
} from '../../utils/composer-layout';
import { useComposerExpansion } from '../composer-expansion';

export { ComposerClearance } from '../composer-clearance';

const COMPOSER_DOCK_FADE_HEIGHT = 20;
const COMPOSER_DOCK_FADE_OVERLAP = 1;
const FADE_START = { x: 0.5, y: 0 } as const;
const FADE_END = { x: 0.5, y: 1 } as const;
const FADE_LOCATIONS = [
  0,
  COMPOSER_DOCK_FADE_HEIGHT / (COMPOSER_DOCK_FADE_HEIGHT + COMPOSER_DOCK_FADE_OVERLAP),
  1,
] as const;
const FLOOR_CONTAINER_STYLE = {
  bottom: 0,
  left: 0,
  position: 'absolute',
  right: 0,
} as const;
const FADE_BAND_STYLE = {
  height: COMPOSER_DOCK_FADE_HEIGHT + COMPOSER_DOCK_FADE_OVERLAP,
  marginBottom: -COMPOSER_DOCK_FADE_OVERLAP,
} as const;

// Static literal pairs so Uniwind / Tailwind v4 always compiles both the solid and 0-alpha utilities.
const DOCK_FADE_SURFACES = {
  'bg-background': 'bg-background/0',
  'bg-chat-background': 'bg-chat-background/0',
} as const;

type ComposerDockBackgroundClassName = keyof typeof DOCK_FADE_SURFACES;

export type ComposerDockProps = PropsWithChildren<{
  /** Paints a solid floor below the compact composer with a short soft fade into its bottom edge. */
  surface?: 'conversation' | 'page';
  containerRef?: RefObject<ViewInstance | null>;
  /**
   * Transparent floating controls anchored directly above the composer surface without joining its
   * background, blur, or measured inset height. Moves on the same sticky transform and stays
   * mounted (fading via `restingBackgroundStyle`) while the composer expands.
   */
  floatingAccessory?: ReactNode;
  /** Expandable overlays publish contentInset instead of reserving parent flow space. */
  layoutMode?: 'floating' | 'flow' | 'expandable' | 'expandable-overlay';
  collapseLabel?: string;
  /** Extra resting bottom clearance (e.g. a floating bottom navigation bar), eased to 0 on keyboard/expansion. */
  extraBottomOffset?: number;
  /**
   * Follows keyboard coordinates only while true, so another surface can own input. Read on the
   * UI thread: focus lifts the dock on the keyboard's first frame, not after a React commit.
   */
  keyboardTracking?: SharedValue<boolean>;
  /** Only an empty, resting conversation editor can share a row with navigation. */
  readingPolicy?: { editingActive: SharedValue<boolean>; hasDraft: boolean };
  onHeightChange?: (height: number) => void;
  onLayout?: (event: LayoutChangeEvent) => void;
}>;

export function ComposerDock({
  surface,
  children,
  containerRef,
  floatingAccessory,
  extraBottomOffset = 0,
  layoutMode = 'floating',
  collapseLabel = 'Collapse editor',
  keyboardTracking,
  readingPolicy,
  onHeightChange,
  onLayout,
}: ComposerDockProps) {
  const { bottom } = useSafeAreaInsets();
  const edge = use(ConversationEdgeContext);
  const scopedBackdropId = useLiquidBackdropId();
  const usesGlassSurface =
    useNativeLiquidGlass() || resolveAndroidGlassSurface(scopedBackdropId) !== null;
  const backgroundClassName =
    !surface || edge || usesGlassSurface
      ? undefined
      : surface === 'conversation'
        ? 'bg-chat-background'
        : 'bg-background';
  const { height: keyboardHeight, progress: keyboardProgress } = useReanimatedKeyboardAnimation();
  const keyboardOffset = getComposerKeyboardStickyOffset(bottom);
  const bottomPadding = getComposerBottomPadding(bottom);
  const restingExtraOffset = Math.max(0, extraBottomOffset);
  const expansion = useComposerExpansion();
  const fallbackRef = useRef<ViewInstance>(null);
  const dockRef = containerRef ?? fallbackRef;
  const [compactHeight, setCompactHeight] = useState(0);
  const reservesSpace = layoutMode === 'expandable';
  const isExpandable = (reservesSpace || layoutMode === 'expandable-overlay') && expansion !== null;
  const isPresented = isExpandable && expansion.state.isPresented;
  const isPresentedSignal = expansion?.meta.isPresentedSignal;
  const tracking = expansion?.meta.keyboardTrackingEnabled;
  const progress = expansion?.meta.progress;
  const compactDockHeight = expansion?.meta.compactDockHeight;
  const extraBottomOffsetSignal = expansion?.meta.extraBottomOffset;
  const contentInset = expansion?.meta.contentInset;
  const dockLift = expansion?.meta.dockLift;
  const editorMorphing = expansion?.meta.editorMorphing;
  const pendingEditorGrowth = expansion?.meta.pendingEditorGrowth;
  const editorMorphShift = expansion?.meta.editorMorphShift;
  const sheetOffset = expansion?.meta.sheetOffset;
  const keyboardFlightDelta = expansion?.meta.keyboardFlightDelta;
  const reading = use(ConversationReadingContext);
  const canShareRow = isExpandable && layoutMode === 'expandable-overlay' && restingExtraOffset > 0;
  const readingProgress = canShareRow && readingPolicy ? reading?.progress : undefined;
  const dropDistance =
    bottomPadding + restingExtraOffset - resolveFloatingDockBottomPadding(bottom, Platform.OS);

  const recordCompactHeight = useCallback(
    (height: number) => {
      const measuredHeight = Math.ceil(height);
      if (reservesSpace) {
        setCompactHeight((current) => (current === measuredHeight ? current : measuredHeight));
      }
      compactDockHeight?.set(measuredHeight);
    },
    [compactDockHeight, reservesSpace],
  );

  useLayoutEffect(() => {
    if (!isExpandable) return;
    extraBottomOffsetSignal?.set(restingExtraOffset);
    return () => {
      extraBottomOffsetSignal?.set(0);
    };
  }, [extraBottomOffsetSignal, isExpandable, restingExtraOffset]);

  useEffect(() => {
    if (!isExpandable) return;
    return () => {
      compactDockHeight?.set(0);
      contentInset?.set(0);
      dockLift?.set(0);
    };
  }, [compactDockHeight, contentInset, dockLift, isExpandable]);

  useAnimatedReaction(
    () => keyboardTracking?.get() ?? true,
    (enabled) => {
      if (isExpandable) tracking?.set(enabled);
    },
  );

  // The editor keeps the Android toolbar reserved until native layout catches up
  // or reflow cancels the growth. Manual expansion also keeps the compact inset frozen.
  useAnimatedReaction(
    () =>
      isExpandable && !isPresented && !editorMorphing?.get() && !pendingEditorGrowth?.get()
        ? compactDockHeight?.get()
        : undefined,
    (height) => {
      if (height !== undefined && contentInset && height !== contentInset.get()) {
        contentInset.set(height);
      }
    },
  );

  const compactStickyTranslation = useDerivedValue(() => {
    const isTracking = keyboardTracking?.get() ?? true;
    const baseTranslation = isTracking
      ? keyboardHeight.get() + keyboardProgress.get() * keyboardOffset
      : 0;
    const collapsedExtraOffset = Math.min(restingExtraOffset, Math.max(0, -baseTranslation));
    const drop = readingProgress
      ? readingDrop(readingProgress.get()) * Math.max(0, dropDistance + baseTranslation)
      : 0;
    return baseTranslation + collapsedExtraOffset + drop;
  });
  useAnimatedReaction(
    // Keep the list's measured inset stable. Only visual affordances follow this signed lift.
    () => {
      const translation = compactStickyTranslation.get();
      return isExpandable && translation !== 0 ? -translation : 0;
    },
    (lift) => dockLift?.set(lift),
  );
  const stickyStyle = useAnimatedStyle(() => {
    const expansionOffset =
      isExpandable && (isPresentedSignal?.get() ?? false)
        ? (sheetOffset?.get() ?? 0) - (progress?.get() ?? 0) * (keyboardFlightDelta?.get() ?? 0)
        : 0;
    return {
      transform: [
        {
          translateY: compactStickyTranslation.get() + expansionOffset,
        },
      ],
    };
  });

  const expandedSurfaceStyle = useAnimatedStyle(() => ({
    opacity:
      (isPresentedSignal?.get() ?? false)
        ? interpolate(progress?.get() ?? 0, [0, 0.35], [0, 1], Extrapolation.CLAMP)
        : 0,
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: isExpandable ? (progress?.get() ?? 0) : 0,
  }));
  const restingBackgroundStyle = useAnimatedStyle(() => ({
    opacity: 1 - (progress?.get() ?? 0),
  }));
  const floatingAccessoryStyle = useAnimatedStyle(() => {
    const shift = !(isPresentedSignal?.get() ?? false) ? (editorMorphShift?.get() ?? 0) : 0;
    return {
      opacity: isExpandable ? 1 - (progress?.get() ?? 0) : 1,
      transform: [{ translateY: shift === 0 ? 0 : shift }],
    };
  });
  const floorHeightStyle = useMemo(
    () => ({
      height: bottomPadding + restingExtraOffset,
    }),
    [bottomPadding, restingExtraOffset],
  );
  const dockPaddingStyle = useMemo(
    () => ({
      paddingBottom: bottomPadding + restingExtraOffset,
      paddingHorizontal: isPresented ? 0 : composerHorizontalScreenInset,
    }),
    [bottomPadding, isPresented, restingExtraOffset],
  );

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const measuredHeight = event.nativeEvent.layout.height;
      if (isExpandable && !isPresented) {
        recordCompactHeight(measuredHeight);
      }
      onHeightChange?.(measuredHeight);
      onLayout?.(event);
    },
    [isExpandable, isPresented, onHeightChange, onLayout, recordCompactHeight],
  );

  const layoutHandler =
    (isExpandable && !isPresented) || onHeightChange || onLayout ? handleLayout : undefined;

  // Move the dock boundary with its content so elevated Android surfaces and keyboard
  // accessories stay aligned with the lifted input during keyboard animations.
  // Keep `floatingAccessory` inside the animated dock bounds (for native touch hit-testing and
  // shared GPU transform) yet outside the inner composer surface so it never paints a horizontal
  // background bar or changes the measured composer height / transcript contentInset.
  const dock = (
    <Animated.View
      ref={dockRef}
      accessibilityViewIsModal={isPresented}
      className={layoutMode === 'flow' ? 'z-10 shrink-0' : 'absolute right-0 bottom-0 left-0 z-10'}
      onAccessibilityEscape={isPresented ? expansion?.actions.collapse : undefined}
      onLayout={!isExpandable && !floatingAccessory ? layoutHandler : undefined}
      pointerEvents="box-none"
      style={isExpandable || floatingAccessory ? stickyStyle : [dockPaddingStyle, stickyStyle]}
    >
      {floatingAccessory ? (
        <Animated.View
          accessibilityElementsHidden={isPresented}
          importantForAccessibility={isPresented ? 'no-hide-descendants' : 'auto'}
          pointerEvents={isPresented ? 'none' : 'box-none'}
          style={isExpandable ? floatingAccessoryStyle : undefined}
          testID="composer-dock-floating-accessory"
        >
          {floatingAccessory}
        </Animated.View>
      ) : null}
      {isExpandable ? (
        <View
          ref={expansion.meta.compactRef}
          collapsable={false}
          className={isPresented ? 'overflow-hidden rounded-t-4xl' : undefined}
          onLayout={layoutHandler}
          pointerEvents="box-none"
          style={dockPaddingStyle}
        >
          {readingProgress && reading && readingPolicy ? (
            <ComposerReadingMotion
              {...readingPolicy}
              compactHeight={expansion.meta.compactDockHeight}
              floor={bottomPadding + restingExtraOffset}
              presented={expansion.meta.isPresentedSignal}
              progress={readingProgress}
              requested={reading.requested}
            />
          ) : null}
          {edge === 'system' ? (
            <ProgressiveBlur.EdgeContainer
              edge="bottom"
              effectStyle="soft"
              enabled={!isPresented}
              style={StyleSheet.absoluteFill}
              testID="conversation-system-edge"
            />
          ) : null}
          {backgroundClassName ? (
            <ComposerDockFade
              backgroundClassName={backgroundClassName}
              floorHeightStyle={floorHeightStyle}
              restingBackgroundStyle={restingBackgroundStyle}
            />
          ) : null}
          <Animated.View
            className="absolute inset-0 rounded-t-4xl border-t border-border bg-popover"
            pointerEvents="none"
            style={expandedSurfaceStyle}
          />
          {children}
        </View>
      ) : floatingAccessory ? (
        <View onLayout={layoutHandler} pointerEvents="box-none" style={dockPaddingStyle}>
          {children}
        </View>
      ) : (
        children
      )}
    </Animated.View>
  );

  if (!isExpandable) return dock;

  return (
    <>
      {reservesSpace ? <View style={{ height: compactHeight }} /> : null}
      <Animated.View
        className="absolute inset-0"
        pointerEvents={isPresented ? 'auto' : 'none'}
        style={backdropStyle}
      >
        <Pressable
          accessibilityLabel={collapseLabel}
          accessibilityRole="button"
          accessible={isPresented}
          className="flex-1"
          onPress={expansion.actions.collapse}
        />
      </Animated.View>
      {dock}
    </>
  );
}

// Only the visible chat editor coordinates the strip. Neither drafts nor the animation
// subscribe the shell or the transcript to frame-by-frame updates.
function ComposerReadingMotion({
  compactHeight,
  editingActive,
  floor,
  hasDraft,
  presented,
  progress,
  requested,
}: NonNullable<ComposerDockProps['readingPolicy']> & {
  compactHeight: SharedValue<number>;
  floor: number;
  presented: SharedValue<boolean>;
  progress: SharedValue<number>;
  requested: SharedValue<boolean>;
}) {
  const reducedMotion = useLiveReducedMotion();
  const restingHeight = floor + composerActionSize + surfacePaddingTop + surfacePaddingBottom;
  useLayoutEffect(
    () => () => {
      progress.set(0);
      requested.set(false);
    },
    [progress, requested],
  );
  // A scroll made while drafting must not fold the dock later on send or clear.
  useLayoutEffect(() => {
    if (!hasDraft) return;
    requested.set(false);
    return () => requested.set(false);
  }, [hasDraft, requested]);

  useAnimatedReaction(
    () => {
      const height = compactHeight.get();
      const editing = editingActive.get() || presented.get();
      const compact = height > floor && height <= restingHeight + 1;
      return {
        minimize: !editing && !hasDraft && compact && requested.get(),
        editing,
        reducedMotion,
      };
    },
    (next, previous) => {
      if (
        previous &&
        next.minimize === previous.minimize &&
        next.reducedMotion === previous.reducedMotion &&
        next.editing === previous.editing
      )
        return;
      const target = Number(next.minimize);
      const remaining = Math.abs(target - progress.get());
      // Play the same curve backwards from the current frame, even on a quick reversal.
      progress.set(
        next.reducedMotion || !remaining
          ? target
          : withTiming(target, {
              duration: remaining * (next.editing ? duration.fast : duration.readingDock),
              easing: next.editing ? easing.sheet : easing.linear,
              reduceMotion: ReduceMotion.Never,
            }),
      );
    },
  );
  return null;
}

function ComposerDockFade({
  backgroundClassName,
  floorHeightStyle,
  restingBackgroundStyle,
}: {
  backgroundClassName: ComposerDockBackgroundClassName;
  floorHeightStyle: StyleProp<ViewStyle>;
  restingBackgroundStyle: ReturnType<typeof useAnimatedStyle>;
}) {
  const resolvedSolid = useResolveClassNames(backgroundClassName);
  const resolvedTransparent = useResolveClassNames(DOCK_FADE_SURFACES[backgroundClassName]);
  const fadeSolidColor =
    typeof resolvedSolid.backgroundColor === 'string' ? resolvedSolid.backgroundColor : undefined;
  const fadeStartColor =
    typeof resolvedTransparent.backgroundColor === 'string'
      ? resolvedTransparent.backgroundColor
      : undefined;
  const fadeColors = useMemo(
    () =>
      fadeStartColor && fadeSolidColor
        ? ([fadeStartColor, fadeSolidColor, fadeSolidColor] as const)
        : null,
    [fadeSolidColor, fadeStartColor],
  );

  return (
    <Animated.View
      pointerEvents="none"
      style={[FLOOR_CONTAINER_STYLE, restingBackgroundStyle]}
      testID="composer-dock-fade"
    >
      {fadeColors ? (
        <EdgeScrim
          colors={fadeColors}
          end={FADE_END}
          locations={FADE_LOCATIONS}
          pointerEvents="none"
          start={FADE_START}
          style={FADE_BAND_STYLE}
        />
      ) : null}
      <View
        className={backgroundClassName}
        pointerEvents="none"
        style={floorHeightStyle}
        testID="composer-dock-floor"
      />
    </Animated.View>
  );
}

export function ComposerSheetBackdrop() {
  const { bottom } = useSafeAreaInsets();
  return (
    <View
      className="absolute -inset-x-4 top-6 bg-background dark:bg-popover"
      pointerEvents="none"
      style={{ bottom: -getComposerBottomPadding(bottom) }}
    >
      <View className="absolute inset-0 dark:bg-secondary" />
    </View>
  );
}
