import { LinearGradient } from 'expo-linear-gradient';
import {
  createContext,
  type PropsWithChildren,
  type RefObject,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type LayoutChangeEvent, Pressable, View, type ViewInstance } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, {
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import { supportsLiquidGlass } from '../../../materials/glass-capability';
import {
  composerHorizontalScreenInset,
  previewBottomInset,
  getComposerBottomPadding,
  getComposerKeyboardStickyOffset,
} from '../utils/composer-dock-layout';
import { useComposerExpansion } from './composer-expansion';

const ComposerDecorationsPausedContext = createContext(false);

/** Reads whether the enclosing dock is covered and requesting composer decorations to pause. */
export function useComposerDecorationsPaused(): boolean {
  return use(ComposerDecorationsPausedContext);
}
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
  /** Expandable overlays publish contentInset instead of reserving parent flow space. */
  layoutMode?: 'floating' | 'flow' | 'expandable' | 'expandable-overlay';
  collapseLabel?: string;
  /** Pauses ambient visual-theme decorations inside this dock (e.g. while an overlay covers it). */
  decorationsPaused?: boolean;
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
  decorationsPaused = false,
  extraBottomOffset = 0,
  layoutMode = 'floating',
  collapseLabel = 'Collapse editor',
  keyboardTracking,
  onHeightChange,
  onLayout,
}: ComposerDockProps) {
  const { bottom } = useSafeAreaInsets();
  const backgroundClassName =
    !surface || supportsLiquidGlass()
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
  const tracking = expansion?.meta.keyboardTrackingEnabled;
  const progress = expansion?.meta.progress;
  const compactDockHeight = expansion?.meta.compactDockHeight;
  const contentInset = expansion?.meta.contentInset;
  const dockLift = expansion?.meta.dockLift;
  const editorMorphing = expansion?.meta.editorMorphing;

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

  useEffect(() => {
    if (!isExpandable) return;
    return () => {
      compactDockHeight?.set(0);
      contentInset?.set(0);
      dockLift?.set(0);
    };
  }, [compactDockHeight, contentInset, dockLift, isExpandable]);

  useEffect(() => {
    if (!isExpandable || isPresented) return;
    let active = true;
    // Closing may end without another layout event. Re-measure once so new
    // text or attachments leave the transcript exactly the compact space.
    dockRef.current?.measure((_x, _y, _width, height) => {
      if (active) recordCompactHeight(height);
    });
    return () => {
      active = false;
    };
  }, [dockRef, isExpandable, isPresented, recordCompactHeight]);

  useAnimatedReaction(
    () => keyboardTracking?.get() ?? true,
    (enabled) => {
      if (isExpandable) tracking?.set(enabled);
    },
  );

  // The list uses the settled compact footprint. Intermediate editor layout events only move
  // visual accessories. Manual expansion separately keeps the compact footprint reserved.
  useAnimatedReaction(
    () =>
      isExpandable && !isPresented && !editorMorphing?.get() ? compactDockHeight?.get() : undefined,
    (height) => {
      if (height !== undefined && height !== contentInset?.get()) contentInset?.set(height);
    },
  );

  const stickyTranslation = useDerivedValue(() => {
    const isTracking = keyboardTracking?.get() ?? true;
    const expandProgress = isExpandable ? (progress?.get() ?? 0) : 0;
    if (!isTracking) return 0;
    const baseTranslation = keyboardHeight.get() + keyboardProgress.get() * keyboardOffset;
    const collapsedExtraOffset =
      Math.min(restingExtraOffset, Math.max(0, -baseTranslation)) * (1 - expandProgress);
    return baseTranslation + collapsedExtraOffset;
  });
  useAnimatedReaction(
    () => (isExpandable ? Math.max(0, -stickyTranslation.get()) : 0),
    (lift) => dockLift?.set(lift),
  );
  const stickyStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: stickyTranslation.get() }],
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: isExpandable ? (progress?.get() ?? 0) : 0,
  }));
  const restingBackgroundStyle = useAnimatedStyle(() => ({
    opacity: 1 - (progress?.get() ?? 0),
  }));
  const floorHeightStyle = useAnimatedStyle(() => {
    const expandProgress = isExpandable ? (progress?.get() ?? 0) : 0;
    const restingOffset = restingExtraOffset * (1 - expandProgress);
    return {
      height: bottomPadding + restingOffset,
    };
  });
  const dockStyle = useAnimatedStyle(() => {
    const expandProgress = isExpandable ? (progress?.get() ?? 0) : 0;
    const restingOffset = restingExtraOffset * (1 - expandProgress);
    const baseHorizontal = composerHorizontalScreenInset * (1 - expandProgress);
    return {
      paddingBottom: bottomPadding + restingOffset,
      paddingHorizontal: baseHorizontal,
    };
  });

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

  // Move the dock boundary with its content: Android BlurTargetView clips
  // children to their own bounds, so a stationary wrapper hides the lifted input.
  const dock = (
    <Animated.View
      ref={dockRef}
      accessibilityViewIsModal={isPresented}
      className={layoutMode === 'flow' ? 'z-10 shrink-0' : 'absolute right-0 bottom-0 left-0 z-10'}
      onAccessibilityEscape={isPresented ? expansion?.actions.collapse : undefined}
      onLayout={
        (isExpandable && !isPresented) || onHeightChange || onLayout ? handleLayout : undefined
      }
      pointerEvents="box-none"
      style={isExpandable ? stickyStyle : [dockStyle, stickyStyle]}
    >
      {isExpandable ? (
        <Animated.View pointerEvents="box-none" style={dockStyle}>
          {backgroundClassName ? (
            <ComposerDockFade
              backgroundClassName={backgroundClassName}
              floorHeightStyle={floorHeightStyle}
              restingBackgroundStyle={restingBackgroundStyle}
            />
          ) : null}
          <Animated.View
            className="absolute inset-0 rounded-t-4xl bg-popover"
            pointerEvents="none"
            style={backdropStyle}
          />
          <ComposerDecorationsPausedContext value={decorationsPaused}>
            {children}
          </ComposerDecorationsPausedContext>
        </Animated.View>
      ) : (
        <ComposerDecorationsPausedContext value={decorationsPaused}>
          {children}
        </ComposerDecorationsPausedContext>
      )}
    </Animated.View>
  );

  if (!isExpandable) return dock;

  return (
    <>
      {reservesSpace ? <View style={{ height: compactHeight }} /> : null}
      <Animated.View
        className="absolute inset-0 bg-scrim"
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
  floorHeightStyle: ReturnType<typeof useAnimatedStyle>;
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
        <LinearGradient
          colors={fadeColors}
          end={FADE_END}
          locations={FADE_LOCATIONS}
          pointerEvents="none"
          start={FADE_START}
          style={FADE_BAND_STYLE}
        />
      ) : null}
      <Animated.View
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
  // Match the live dock top while holding layout padding steady through the editor morph.
  const style = useAnimatedStyle(() => {
    const settledHeight = composerInset?.get() ?? 0;
    const lift =
      dockLift?.get() ??
      Math.max(0, -keyboardHeight.get() - keyboardProgress.get() * keyboardOffset);
    const heightDelta = (liveDockHeight?.get() ?? settledHeight) - settledHeight;
    return {
      paddingBottom: contentBottomInset + settledHeight,
      transform: [{ translateY: -(lift + heightDelta) / 2 }],
    };
  });

  return (
    <Animated.View className={clearanceClasses[layout]} style={style}>
      {children}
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
