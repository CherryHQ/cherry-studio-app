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
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import {
  composerHorizontalScreenInset,
  getComposerBottomPadding,
  getComposerKeyboardStickyOffset,
} from '../utils/composer-dock-layout';
import { useComposerExpansion } from './composer-expansion';

const INLINE_MAX_CONTENT_HEIGHT = 64;
const INLINE_SPRING = {
  duration: 300,
  dampingRatio: 1,
  reduceMotion: ReduceMotion.System,
} as const;

const ComposerInlineInsetContext = createContext<SharedValue<number> | null>(null);
const ComposerDecorationsPausedContext = createContext(false);

/** Reads the UI-thread horizontal inset reserved when docking beside a minimized tab orb. */
export function useComposerInlineLeadingOffset(): SharedValue<number> | null {
  return use(ComposerInlineInsetContext);
}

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

export type ComposerDockBackgroundClassName = keyof typeof DOCK_FADE_SURFACES;

export type ComposerDockInlineLayout = {
  active: boolean;
  leadingInset: number;
  verticalDrop: number;
};

export type ComposerDockProps = PropsWithChildren<{
  /** Paints a solid floor below the compact composer with a short soft fade into its bottom edge. */
  backgroundClassName?: ComposerDockBackgroundClassName;
  containerRef?: RefObject<ViewInstance | null>;
  /** Expandable overlays publish contentInset instead of reserving parent flow space. */
  layoutMode?: 'floating' | 'flow' | 'expandable' | 'expandable-overlay';
  collapseLabel?: string;
  /** Pauses ambient visual-theme decorations inside this dock (e.g. while an overlay covers it). */
  decorationsPaused?: boolean;
  /** Extra resting bottom clearance (e.g. a floating bottom navigation bar), eased to 0 on keyboard/expansion. */
  extraBottomOffset?: number;
  /** Disables inline tab bar docking (e.g. when the composer has a draft, attachment, or focus). */
  inlineDisabled?: SharedValue<boolean>;
  /** Target inset and downward shift when docking beside a minimized iOS tab bar orb. */
  inlineLayout?: SharedValue<ComposerDockInlineLayout>;
  /**
   * Follows keyboard coordinates only while true, so another surface can own input. Read on the
   * UI thread: focus lifts the dock on the keyboard's first frame, not after a React commit.
   */
  keyboardTracking?: SharedValue<boolean>;
  onHeightChange?: (height: number) => void;
  onLayout?: (event: LayoutChangeEvent) => void;
}>;

export function ComposerDock({
  backgroundClassName,
  children,
  containerRef,
  decorationsPaused = false,
  extraBottomOffset = 0,
  inlineDisabled,
  inlineLayout,
  layoutMode = 'floating',
  collapseLabel = 'Collapse editor',
  keyboardTracking,
  onHeightChange,
  onLayout,
}: ComposerDockProps) {
  const { bottom } = useSafeAreaInsets();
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
  const dockDrop = expansion?.meta.dockDrop;
  const editorMorphing = expansion?.meta.editorMorphing;
  const restingContentHeight = useSharedValue(0);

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
      dockDrop?.set(0);
    };
  }, [compactDockHeight, contentInset, dockDrop, dockLift, isExpandable]);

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
    [isExpandable, keyboardTracking, tracking],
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

  const inlineTarget = useDerivedValue(() => {
    if (!inlineLayout || isPresented) return 0;
    if (inlineDisabled?.get()) return 0;
    if (keyboardProgress.get() > 0.05) return 0;
    const measuredContent = restingContentHeight.get();
    if (measuredContent > INLINE_MAX_CONTENT_HEIGHT) return 0;
    return inlineLayout.get().active ? 1 : 0;
  });

  const inlineProgress = useDerivedValue(() => withSpring(inlineTarget.get(), INLINE_SPRING));

  const inlineLeadingOffset = useDerivedValue(() => {
    if (!inlineLayout) return 0;
    const expandProgress = isExpandable ? (progress?.get() ?? 0) : 0;
    const targetLeading = Math.max(composerHorizontalScreenInset, inlineLayout.get().leadingInset);
    return (
      (targetLeading - composerHorizontalScreenInset) * inlineProgress.get() * (1 - expandProgress)
    );
  });

  const stickyTranslation = useDerivedValue(() => {
    const isTracking = keyboardTracking?.get() ?? true;
    const expandProgress = isExpandable ? (progress?.get() ?? 0) : 0;
    const inlineDrop =
      (inlineLayout?.get().verticalDrop ?? 0) *
      inlineProgress.get() *
      (1 - expandProgress) *
      (1 - (isTracking ? keyboardProgress.get() : 0));
    if (!isTracking) return inlineDrop;
    const baseTranslation = keyboardHeight.get() + keyboardProgress.get() * keyboardOffset;
    const collapsedExtraOffset =
      Math.min(restingExtraOffset, Math.max(0, -baseTranslation)) * (1 - expandProgress);
    return baseTranslation + collapsedExtraOffset + inlineDrop;
  });
  useAnimatedReaction(
    () => (isExpandable ? Math.max(0, -stickyTranslation.get()) : 0),
    (lift) => dockLift?.set(lift),
  );
  useAnimatedReaction(
    () => (isExpandable ? Math.max(0, stickyTranslation.get()) : 0),
    (drop) => dockDrop?.set(drop),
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
      if (!isPresented && keyboardProgress.get() < 0.05) {
        restingContentHeight.set(
          Math.max(0, Math.ceil(measuredHeight - (bottomPadding + restingExtraOffset))),
        );
      }
      if (isExpandable && !isPresented) {
        recordCompactHeight(measuredHeight);
      }
      onHeightChange?.(measuredHeight);
      onLayout?.(event);
    },
    [
      bottomPadding,
      isExpandable,
      isPresented,
      keyboardProgress,
      onHeightChange,
      onLayout,
      recordCompactHeight,
      restingContentHeight,
      restingExtraOffset,
    ],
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
        (isExpandable && !isPresented) || inlineLayout || onHeightChange || onLayout
          ? handleLayout
          : undefined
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
          <ComposerInlineInsetContext value={inlineLayout ? inlineLeadingOffset : null}>
            <ComposerDecorationsPausedContext value={decorationsPaused}>
              {children}
            </ComposerDecorationsPausedContext>
          </ComposerInlineInsetContext>
        </Animated.View>
      ) : (
        <ComposerInlineInsetContext value={inlineLayout ? inlineLeadingOffset : null}>
          <ComposerDecorationsPausedContext value={decorationsPaused}>
            {children}
          </ComposerDecorationsPausedContext>
        </ComposerInlineInsetContext>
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
