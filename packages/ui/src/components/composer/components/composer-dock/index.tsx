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
  measure,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import { ConversationEdgeContext } from '../../../../materials/conversation-edge';
import { EdgeScrim } from '../../../../materials/edge-scrim';
import { useNativeLiquidGlass } from '../../../../materials/use-glass-capabilities';
import { ProgressiveBlur } from '../../../progressive-blur';
import {
  composerHorizontalScreenInset,
  previewBottomInset,
  getComposerBottomPadding,
  getComposerKeyboardStickyOffset,
} from '../../utils/composer-dock-layout';
import { useComposerExpansion } from '../composer-expansion';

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
  onHeightChange,
  onLayout,
}: ComposerDockProps) {
  const { bottom } = useSafeAreaInsets();
  const edge = use(ConversationEdgeContext);
  const usesNativeLiquidGlass = useNativeLiquidGlass();
  const backgroundClassName =
    !surface || edge || usesNativeLiquidGlass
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
  const compactRef = useAnimatedRef<ViewInstance>();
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
    (height, previous) => {
      if (!contentInset) return;
      const current = contentInset.get();
      const growth = pendingEditorGrowth?.get() ?? 0;
      if (height === undefined) {
        if (growth > 0 && !isPresented && previous === current && current > 0) {
          // A dock callback can lag the editor when a closing keyboard reverses.
          const bounds = measure(compactRef);
          contentInset.set(
            (bounds && bounds.height > 0 ? Math.ceil(bounds.height) : current) + growth,
          );
        }
        return;
      }
      if (height !== current) contentInset.set(height);
    },
  );

  const compactStickyTranslation = useDerivedValue(() => {
    const isTracking = keyboardTracking?.get() ?? true;
    if (!isTracking) return 0;
    const baseTranslation = keyboardHeight.get() + keyboardProgress.get() * keyboardOffset;
    const collapsedExtraOffset = Math.min(restingExtraOffset, Math.max(0, -baseTranslation));
    return baseTranslation + collapsedExtraOffset;
  });
  useAnimatedReaction(
    () => (isExpandable ? Math.max(0, -compactStickyTranslation.get()) : 0),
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
          ref={compactRef}
          collapsable={false}
          className={isPresented ? 'overflow-hidden rounded-t-4xl' : undefined}
          onLayout={layoutHandler}
          pointerEvents="box-none"
          style={dockPaddingStyle}
        >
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

const clearanceClasses = {
  fill: 'flex-1',
  greeting: 'flex-1 items-center justify-center px-6',
  empty: 'flex-1 items-center justify-center px-8',
  notice: 'flex-1 justify-center gap-3 px-8',
} as const;

type ComposerClearanceProps = PropsWithChildren<{
  layout?: 'fill' | 'greeting' | 'empty' | 'notice';
  /** Space kept above the floating composer's compact height. */
  contentBottomInset?: number;
}>;

/** A centered state that stays above the floating composer without rerendering as it resizes. */
export function ComposerClearance({
  children,
  layout = 'fill',
  contentBottomInset = layout === 'empty' ? previewBottomInset : 0,
}: ComposerClearanceProps) {
  const composer = useComposerExpansion()?.meta;
  const composerInset = composer?.contentInset;
  const dockLift = composer?.dockLift;
  const liveDockHeight = composer?.compactDockHeight;
  const { height: keyboardHeight, progress: keyboardProgress } = useReanimatedKeyboardAnimation();
  const keyboardOffset = getComposerKeyboardStickyOffset(useSafeAreaInsets().bottom);
  // Split static resting padding from per-frame GPU translation so keyboard frames never
  // trigger Fabric layout commits.
  const paddingStyle = useAnimatedStyle(() => ({
    paddingBottom: contentBottomInset + (composerInset?.get() ?? 0),
  }));
  const translateStyle = useAnimatedStyle(() => {
    const settledHeight = composerInset?.get() ?? 0;
    const lift =
      dockLift?.get() ??
      Math.max(0, -keyboardHeight.get() - keyboardProgress.get() * keyboardOffset);
    const heightDelta = (liveDockHeight?.get() ?? settledHeight) - settledHeight;
    const translateY = -(lift + heightDelta) / 2;
    return {
      transform: [{ translateY: translateY === 0 ? 0 : translateY }],
    };
  });

  // Shrink-wrap centered states inside a non-collapsing boundary so translating them during
  // keyboard motion does not invalidate the full-screen LiquidBackdropHostView bounds.
  return (
    <Animated.View className={clearanceClasses[layout]} style={paddingStyle}>
      {layout === 'fill' ? (
        <Animated.View className="flex-1" style={translateStyle}>
          {children}
        </Animated.View>
      ) : (
        <View
          collapsable={false}
          className={layout === 'notice' ? 'w-full' : 'w-full items-center'}
        >
          <Animated.View
            className={layout === 'notice' ? 'w-full gap-3' : 'w-full items-center'}
            style={translateStyle}
          >
            {children}
          </Animated.View>
        </View>
      )}
    </Animated.View>
  );
}

/** Continue a sheet's dark surface behind the composer without obscuring its expansion. */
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
