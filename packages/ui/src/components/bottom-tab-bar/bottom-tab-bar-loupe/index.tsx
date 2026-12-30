import {
  memo,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react';
import {
  I18nManager,
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  View,
  type ViewInstance,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  type DerivedValue,
  ReduceMotion,
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useUniwind } from 'uniwind';

import { haptics } from '../../../haptics';
import {
  NavigationReadingContext,
  type ReadingDockProgress,
  readingTabExit,
} from '../../../layout/reading-dock';
import {
  GLASS_LENS_BLEED_X,
  GLASS_LENS_BLEED_Y,
  getGlassLensEffect,
  GlassLens,
  useGlassLensSnapshot,
} from '../../../materials/glass-lens';
import { duration, easing, glassMotion, pressMotion, spring } from '../../../motion';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { useLiveReducedTransparency } from '../../../transparency-preferences';
import {
  createTabBarNavigationCoordinator,
  type ScheduleNavigationOptions,
} from '../bottom-tab-bar-navigation-coordinator';
import {
  BOTTOM_TAB_BAR_PILL_HEIGHT,
  BOTTOM_TAB_BAR_PILL_WIDTH,
  BOTTOM_TAB_BAR_ROW_HEIGHT,
  type BottomTabBarItem,
  type BottomTabBarProps,
} from '../bottom-tab-bar.types';
import { ReadingButton } from '../reading-button';

const LOUPE_BLOOM_TIMING = {
  duration: duration.loupeBloom,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;
const LOUPE_SETTLE_TIMING = {
  duration: duration.loupeSettle,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;
const PILL_SLIDE_SPRING = { ...spring.tactile, reduceMotion: ReduceMotion.Never } as const;
const LOUPE_SCRUB_SPRING = { ...spring.tactile, reduceMotion: ReduceMotion.Never } as const;
const GEL_WAVE_X_SPRING = {
  ...glassMotion.gelWaveX,
  energyThreshold: 1e-2,
  reduceMotion: ReduceMotion.Never,
} as const;
const GEL_WAVE_Y_SPRING = {
  ...glassMotion.gelWaveY,
  energyThreshold: 1e-2,
  reduceMotion: ReduceMotion.Never,
} as const;
const GEL_RELEASE_SPRING = {
  ...glassMotion.gelRelease,
  energyThreshold: 1e-2,
  reduceMotion: ReduceMotion.Never,
} as const;
const PRESS_IN_CONFIG = { ...pressMotion.pressIn, reduceMotion: ReduceMotion.Never } as const;
const PRESS_OUT_CONFIG = { ...pressMotion.pressOut, reduceMotion: ReduceMotion.Never } as const;
const GEL_GROW_X_PX = 5;
const GEL_GROW_Y_PX = 3.5;

const DETACHED_STYLE: ViewStyle = {
  height: 1,
  left: 0,
  opacity: 0,
  overflow: 'hidden',
  position: 'absolute',
  top: 0,
  width: 1,
};

function computeSlotPillX(
  index: number,
  slotCount: number,
  rowWidth: number,
  pillWidth: number,
  isRTL: boolean,
): number {
  if (index < 0 || slotCount <= 0 || rowWidth <= 0) return 0;
  const slotWidth = rowWidth / slotCount;
  const visualIndex = isRTL ? slotCount - 1 - index : index;
  return visualIndex * slotWidth + (slotWidth - pillWidth) / 2;
}

function findTouchById<T extends { id?: number }>(
  touches: readonly T[] | undefined,
  targetId: number,
): T | undefined {
  'worklet';
  if (!touches) return undefined;
  for (let i = 0; i < touches.length; i += 1) {
    const touch = touches[i];
    if ((touch.id ?? 0) === targetId) return touch;
  }
  return undefined;
}

type BottomTabBarSlotProps<TValue extends string> = {
  interactive: boolean;
  isActive: boolean;
  item: BottomTabBarItem<TValue>;
  onSelect: (value: TValue) => void;
  readingProgress?: ReadingDockProgress;
  readingSlotIndex?: DerivedValue<number>;
  slotIndex?: number;
  slotWidth?: number;
  reducedMotion: boolean;
  renderIconActive: boolean;
  renderItemWrapper?: (item: BottomTabBarItem<TValue>, children: ReactNode) => ReactNode;
};

type BottomTabBarLoupeOverlayProps = {
  enabled: boolean;
  gelX: SharedValue<number>;
  gelY: SharedValue<number>;
  lensProgress: SharedValue<number>;
  pillHeight: number;
  pillWidth: number;
  pillX: SharedValue<number>;
  pressLens: SharedValue<number>;
  pullY: SharedValue<number>;
  rowHeight: number;
  rowWidth: number;
  snapshot: ReturnType<typeof useGlassLensSnapshot>;
  testID?: string;
  touchGlow: SharedValue<number>;
  touchOffsetX: SharedValue<number>;
  touchOffsetY: SharedValue<number>;
  velocityStretch: SharedValue<number>;
  velocityX: SharedValue<number>;
};

const BottomTabBarLoupeOverlay = memo(function BottomTabBarLoupeOverlay({
  enabled,
  gelX,
  gelY,
  lensProgress,
  pillHeight,
  pillWidth,
  pillX,
  pressLens,
  pullY,
  rowHeight,
  rowWidth,
  snapshot,
  testID,
  touchGlow,
  touchOffsetX,
  touchOffsetY,
  velocityStretch,
  velocityX,
}: BottomTabBarLoupeOverlayProps) {
  const effectiveLensProgress = useDerivedValue(() =>
    Math.max(lensProgress.get(), pressLens.get()),
  );
  const centerX = useDerivedValue(() => pillX.get() + pillWidth / 2);
  const centerY = useDerivedValue(() => rowHeight / 2 + pullY.get());
  const halfWidth = useDerivedValue(() => {
    const stretch = Math.max(-0.14, velocityStretch.get());
    const w = Math.max(pillWidth * 0.85, pillWidth + 2 * GEL_GROW_X_PX * gelX.get());
    return (w * (1 + stretch)) / 2;
  });
  const halfHeight = useDerivedValue(() => {
    const stretch = Math.max(-0.14, velocityStretch.get());
    const h = Math.max(pillHeight * 0.85, pillHeight + 2 * GEL_GROW_Y_PX * gelY.get());
    return h / (2 * Math.sqrt(1 + stretch));
  });

  if (!enabled || rowWidth <= 0 || !snapshot || !getGlassLensEffect()) {
    return null;
  }

  return (
    <GlassLens
      bleedX={GLASS_LENS_BLEED_X}
      bleedY={GLASS_LENS_BLEED_Y}
      centerX={centerX}
      centerY={centerY}
      contentHeight={rowHeight}
      contentWidth={rowWidth}
      cornerRadius={9999}
      dispersion={0.55}
      enabled={enabled}
      halfHeight={halfHeight}
      halfWidth={halfWidth}
      lensProgress={effectiveLensProgress}
      magnify={0.2}
      refract={4.5}
      snapshot={snapshot}
      testID={testID}
      touchGlow={touchGlow}
      touchOffsetX={touchOffsetX}
      touchOffsetY={touchOffsetY}
      velocityX={velocityX}
    />
  );
});

const BottomTabBarActiveIcons = memo(function BottomTabBarActiveIcons({
  items,
}: {
  items: readonly BottomTabBarItem[];
}) {
  return items.map((item) => (
    <View key={item.value} className="h-12 flex-1 items-center justify-center">
      {item.isPreview ? null : item.renderIcon({ isActive: true })}
    </View>
  ));
});

// A transition can settle on a different render from the selected route. Keep
// its effect outside the render scope that owns the previous strip and icons.
function useTabTransition(setPending: (pending: boolean) => void, navigationPending: boolean) {
  const [pending, startTransition] = useTransition();
  const isPending = navigationPending || pending;
  useLayoutEffect(() => {
    setPending(isPending);
  }, [isPending, setPending]);
  return startTransition;
}

const BottomTabBarSlot = memo(function BottomTabBarSlot<TValue extends string>({
  interactive,
  isActive,
  item,
  onSelect,
  readingProgress,
  readingSlotIndex,
  slotIndex = 0,
  slotWidth = 0,
  reducedMotion,
  renderIconActive,
  renderItemWrapper,
}: BottomTabBarSlotProps<TValue>) {
  const pressScale = useSharedValue(1);

  useLayoutEffect(() => {
    if (reducedMotion) pressScale.set(1);
  }, [pressScale, reducedMotion]);

  const handlePressIn = useCallback(() => {
    if (!reducedMotion) {
      pressScale.set(withTiming(0.95, PRESS_IN_CONFIG));
    }
  }, [pressScale, reducedMotion]);

  const handlePressOut = useCallback(() => {
    if (!reducedMotion) {
      pressScale.set(withSpring(1, PRESS_OUT_CONFIG));
    }
  }, [pressScale, reducedMotion]);

  const handlePress = useCallback(() => {
    onSelect(item.value);
  }, [item.value, onSelect]);

  const direction = I18nManager.isRTL ? -1 : 1;
  const iconAnimatedStyle = useAnimatedStyle(() => {
    const selectedIndex = readingSlotIndex?.get() ?? -1;
    const progress = selectedIndex >= 0 ? readingProgress?.get() : 0;
    if (!progress) return { opacity: 1, transform: [{ scale: pressScale.get() }] };
    const slotsToSelection = (selectedIndex - slotIndex) * direction;
    const exit = slotsToSelection === 0 ? 1 : readingTabExit(progress, slotsToSelection);
    return {
      opacity: 1 - exit,
      transform: [
        { translateX: slotsToSelection * slotWidth * 0.12 * exit },
        { translateY: 2 * exit },
        { scale: pressScale.get() * (1 - 0.22 * exit) },
      ],
    };
  });

  const button = (
    <Pressable
      accessibilityLabel={item.accessibilityLabel}
      accessibilityRole="tab"
      accessibilityState={{ disabled: item.disabled, selected: isActive }}
      className="h-full w-full items-center justify-center"
      disabled={item.disabled || !interactive}
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      testID={item.testID}
    >
      <Animated.View collapsable={false} pointerEvents="none" style={iconAnimatedStyle}>
        {item.renderIcon({ isActive: renderIconActive })}
      </Animated.View>
    </Pressable>
  );

  return renderItemWrapper ? renderItemWrapper(item, button) : button;
}) as <TValue extends string>(props: BottomTabBarSlotProps<TValue>) => ReactNode;

/**
 * Borderless compact bottom tab bar shared by iOS and Android.
 * Rests with a flat neutral capsule pill (`76×44pt`) over a transparent row and activates a
 * GPU-accelerated Skia SkSL Liquid Glass loupe (SDF dome refraction, RGB chromatic dispersion,
 * Fresnel specular rim, and floating shadow) during presses, tab switches, and scrubbing.
 *
 * Custom mobile liquid-edge wave & touch-rolling motion contract:
 * - Purpose: align with native iOS 26 UITabBar Liquid Glass touch semantics — touching any
 *   non-disabled tab immediately moves and blooms the loupe to that tab as a preview without
 *   navigating; releasing inside the strip commits that tab directly via `onTouchesUp` (deduped
 *   against the trailing `Pressable.onPress`), while cancel or off-strip release snaps the loupe
 *   back to the active tab. Adds an out-of-phase liquid edge ripple and rolling specular rim glow
 *   under direct touch. Chromatic separation is confined to the active lens edge.
 * - Trigger: passive `onTouchesDown` / `onTouchesMove` / `onTouchesUp` / `onTouchesCancelled` on
 *   the strip drive `pillX`, asymmetric wave springs (`gelWaveX` omega=16/zeta=0.30 vs `gelWaveY`
 *   omega=11/zeta=0.26), and `uTouch`; crossing the 3px horizontal pan threshold hands off
 *   seamlessly to tab scrubbing with velocity-driven `1 / sqrt(1 + stretch)` elasticity and damped
 *   vertical pull.
 * - Owner: `BottomTabBarLoupe` UI-thread shared values (`pillX`, `settledPillX`, `gelWaveX`,
 *   `gelWaveY`, `gelRelease`) and `navCoordinator` for commit-source deduplication.
 * - Interruption: new touches, scrub start, or tab taps immediately retarget live springs.
 * - Reading: the focused conversation takes over the selected pill and releases the rest
 *   of the row to the editor. Expanding keeps the committed route and reading anchor.
 * - Reduced motion / transparency: resets wave/touch/pull state and omits the Skia lens canvas.
 */
export function BottomTabBarLoupe<TValue extends string>({
  accessibilityLabel,
  containerRef,
  interactive = true,
  items,
  navigationPending = false,
  onLayout,
  onValueChange,
  renderItemWrapper,
  style,
  suppressIndicator = false,
  testID,
  value,
}: BottomTabBarProps<TValue>) {
  const reducedMotion = useLiveReducedMotion();
  const reducedTransparency = useLiveReducedTransparency();
  const reading = use(NavigationReadingContext);
  const { theme } = useUniwind();
  const isRTL = I18nManager.isRTL;
  const [{ width: rowWidth, x: stripInset }, setStripLayout] = useState({ width: 0, x: 0 });
  const [scrubHoveredValue, setScrubHoveredValue] = useState<TValue | null>(null);
  const [prevReducedMotion, setPrevReducedMotion] = useState(reducedMotion);
  if (reducedMotion !== prevReducedMotion) {
    setPrevReducedMotion(reducedMotion);
    if (reducedMotion) {
      setScrubHoveredValue(null);
    }
  }
  const captureRef = useRef<ViewInstance>(null);
  const [navCoordinator] = useState(() => createTabBarNavigationCoordinator(value));

  const visibleItems = useMemo(() => items.filter((item) => !item.detached), [items]);
  const slotDisabled = useMemo(
    () => visibleItems.map((item) => Boolean(item.disabled || item.isPreview)),
    [visibleItems],
  );
  const slotCount = visibleItems.length;
  const slotWidth = slotCount > 0 ? rowWidth / slotCount : 0;
  const pillWidth =
    slotWidth > 0
      ? Math.min(BOTTOM_TAB_BAR_PILL_WIDTH, Math.max(56, slotWidth - 10))
      : BOTTOM_TAB_BAR_PILL_WIDTH;
  const pillTop = (BOTTOM_TAB_BAR_ROW_HEIGHT - BOTTOM_TAB_BAR_PILL_HEIGHT) / 2;
  const previousGeometry = useRef({ isRTL, pillWidth, rowWidth, slotCount });

  const effectiveValue = suppressIndicator || reducedMotion ? value : (scrubHoveredValue ?? value);
  const activeVisibleIndex = useMemo(
    () => visibleItems.findIndex((item) => item.value === effectiveValue),
    [effectiveValue, visibleItems],
  );
  const committedVisibleIndex = useMemo(
    () => visibleItems.findIndex((item) => item.value === value),
    [value, visibleItems],
  );
  const showIndicator = !suppressIndicator && rowWidth > 0 && activeVisibleIndex >= 0;
  const showLoupeCanvas = showIndicator && !reducedMotion && !reducedTransparency;
  const shouldCaptureSnapshot = showLoupeCanvas && interactive;
  const canShowReadingButton = !suppressIndicator && rowWidth > 0 && committedVisibleIndex >= 0;
  const activeReadingProgress =
    canShowReadingButton && reading?.enabled ? reading.progress : undefined;
  // Only the threshold changes touch and accessibility ownership. Keep the icon atlas
  // and loupe mounted across reversals, without scheduling a React commit.
  const minimized = useDerivedValue(() => (activeReadingProgress?.get() ?? 0) > 0);
  // Keep idle slots stable across route changes. Only a fold needs the committed
  // destination, never the temporary selection under a scrubbing finger.
  const readingSlotIndex = useDerivedValue(() => (minimized.get() ? committedVisibleIndex : -1));
  const stripProps = useAnimatedProps<ViewProps>(() => ({
    accessibilityElementsHidden: minimized.get(),
    importantForAccessibility: minimized.get() ? 'no-hide-descendants' : 'auto',
    pointerEvents: minimized.get() ? 'none' : 'auto',
  }));

  const pillX = useSharedValue(0);
  const settledPillX = useSharedValue(0);
  const touchOriginSlot = useSharedValue(-1);
  const gelX = useSharedValue(0);
  const gelY = useSharedValue(0);
  const lensProgress = useSharedValue(0);
  const pressLens = useSharedValue(0);
  const pullY = useSharedValue(0);
  const touchOffsetX = useSharedValue(0);
  const touchOffsetY = useSharedValue(0);
  const touchGlow = useSharedValue(0);
  const touchActive = useSharedValue(false);
  const activeTouchId = useSharedValue(-1);
  const velocityStretch = useSharedValue(0);
  const velocityX = useSharedValue(0);
  const scrubActive = useSharedValue(false);
  const scrubLastSlot = useSharedValue(-1);

  const visibleSignature = useMemo(
    () =>
      visibleItems
        .map((item) => `${item.value}:${item.isPreview ? 1 : 0}:${item.disabled ? 1 : 0}`)
        .join('|'),
    [visibleItems],
  );
  // Folding changes visibility, not the atlas of tab icons. Reuse it on return.
  const snapshotKey = showLoupeCanvas ? `${rowWidth}:${isRTL}:${theme}:${visibleSignature}` : null;
  const matchingSnapshot = useGlassLensSnapshot(captureRef, {
    active: shouldCaptureSnapshot,
    cacheKey: snapshotKey ?? undefined,
    enabled: showLoupeCanvas,
    keepPrevious: false,
    retainWhenInactive: true,
  });
  const hasMatchingSnapshot = matchingSnapshot !== null;
  const hasGpuLoupe = hasMatchingSnapshot && Boolean(getGlassLensEffect());

  const cancelPendingNavigation = useCallback(() => {
    navCoordinator.cancel();
  }, [navCoordinator]);

  useLayoutEffect(() => {
    navCoordinator.setOnReconcile(() => {
      if (rowWidth > 0 && committedVisibleIndex >= 0) {
        const targetX = computeSlotPillX(
          committedVisibleIndex,
          slotCount,
          rowWidth,
          pillWidth,
          isRTL,
        );
        settledPillX.set(targetX);
        pillX.set(reducedMotion ? targetX : withSpring(targetX, PILL_SLIDE_SPRING));
        navCoordinator.setLastAnimatedIndex(committedVisibleIndex);
      }
    });
    return () => {
      navCoordinator.setOnReconcile(undefined);
    };
  }, [
    committedVisibleIndex,
    isRTL,
    navCoordinator,
    pillWidth,
    pillX,
    reducedMotion,
    rowWidth,
    settledPillX,
    slotCount,
  ]);

  useLayoutEffect(() => {
    navCoordinator.syncCommittedValue(value);
  }, [navCoordinator, value]);

  const startNavigationTransition = useTabTransition(
    navCoordinator.setTransitionPending,
    navigationPending,
  );

  useEffect(() => {
    return () => {
      cancelPendingNavigation();
    };
  }, [cancelPendingNavigation]);

  const commitTabChange = useCallback(
    (nextValue: TValue, options: ScheduleNavigationOptions) => {
      navCoordinator.scheduleNavigation(
        nextValue,
        () => {
          startNavigationTransition(() => {
            onValueChange(nextValue);
          });
        },
        options,
      );
    },
    [navCoordinator, onValueChange, startNavigationTransition],
  );

  const triggerTapLoupe = useCallback(
    (direction: number) => {
      lensProgress.set(
        withSequence(
          ReduceMotion.Never,
          withTiming(1, LOUPE_BLOOM_TIMING),
          withDelay(duration.loupeHold, withTiming(0, LOUPE_SETTLE_TIMING), ReduceMotion.Never),
        ),
      );
      velocityX.set(
        withSequence(
          ReduceMotion.Never,
          withTiming(direction * 750, LOUPE_BLOOM_TIMING),
          withDelay(duration.loupeHold, withTiming(0, LOUPE_SETTLE_TIMING), ReduceMotion.Never),
        ),
      );
      gelX.set(
        withSequence(
          ReduceMotion.Never,
          withTiming(1, LOUPE_BLOOM_TIMING),
          withSpring(0, GEL_WAVE_X_SPRING),
        ),
      );
      gelY.set(
        withSequence(
          ReduceMotion.Never,
          withTiming(1, LOUPE_BLOOM_TIMING),
          withSpring(0, GEL_WAVE_Y_SPRING),
        ),
      );
      velocityStretch.set(
        withSequence(
          ReduceMotion.Never,
          withTiming(0.09, LOUPE_BLOOM_TIMING),
          withSpring(0, GEL_RELEASE_SPRING),
        ),
      );
      touchOffsetX.set(
        withSequence(
          ReduceMotion.Never,
          withTiming(direction * 0.65, LOUPE_BLOOM_TIMING),
          withSpring(0, GEL_RELEASE_SPRING),
        ),
      );
      touchGlow.set(
        withSequence(
          ReduceMotion.Never,
          withTiming(0.6, LOUPE_BLOOM_TIMING),
          withDelay(duration.loupeHold, withTiming(0, LOUPE_SETTLE_TIMING), ReduceMotion.Never),
        ),
      );
    },
    [gelX, gelY, lensProgress, touchGlow, touchOffsetX, velocityStretch, velocityX],
  );

  useLayoutEffect(() => {
    if (!reducedMotion) return;
    activeTouchId.set(-1);
    touchActive.set(false);
    touchOriginSlot.set(-1);
    gelX.set(0);
    gelY.set(0);
    pressLens.set(0);
    pullY.set(0);
    touchOffsetX.set(0);
    touchOffsetY.set(0);
    touchGlow.set(0);
    velocityStretch.set(0);
    velocityX.set(0);
    scrubActive.set(false);
    scrubLastSlot.set(-1);
    navCoordinator.clearCommitDedup();
    navCoordinator.endScrub(false);
  }, [
    activeTouchId,
    gelX,
    gelY,
    navCoordinator,
    pressLens,
    pullY,
    reducedMotion,
    scrubActive,
    scrubLastSlot,
    touchActive,
    touchGlow,
    touchOffsetX,
    touchOffsetY,
    touchOriginSlot,
    velocityStretch,
    velocityX,
  ]);

  useLayoutEffect(() => {
    if (suppressIndicator || !interactive) {
      activeTouchId.set(-1);
      touchActive.set(false);
      touchOriginSlot.set(-1);
      navCoordinator.clearCommitDedup();
    }
  }, [activeTouchId, interactive, navCoordinator, suppressIndicator, touchActive, touchOriginSlot]);

  useLayoutEffect(() => {
    if (!showLoupeCanvas) {
      lensProgress.set(0);
      pressLens.set(0);
      activeTouchId.set(-1);
      touchActive.set(false);
      touchGlow.set(0);
      touchOffsetX.set(0);
      touchOffsetY.set(0);
      velocityStretch.set(0);
      velocityX.set(0);
    }
  }, [
    activeTouchId,
    lensProgress,
    pressLens,
    showLoupeCanvas,
    touchActive,
    touchGlow,
    touchOffsetX,
    touchOffsetY,
    velocityStretch,
    velocityX,
  ]);

  useLayoutEffect(() => {
    const previous = previousGeometry.current;
    const geometryChanged =
      previous.rowWidth !== rowWidth ||
      previous.slotCount !== slotCount ||
      previous.pillWidth !== pillWidth ||
      previous.isRTL !== isRTL;
    previousGeometry.current = { isRTL, pillWidth, rowWidth, slotCount };

    if (
      rowWidth <= 0 ||
      committedVisibleIndex < 0 ||
      (navCoordinator.isScrubActive() && !geometryChanged)
    ) {
      navCoordinator.setLastAnimatedIndex(committedVisibleIndex);
      return;
    }

    if (!geometryChanged && !reducedMotion && navCoordinator.isStaleCommit()) {
      return;
    }

    const effectiveTargetValue =
      geometryChanged || reducedMotion ? navCoordinator.getEffectiveValue() : undefined;
    const resolvedIndex =
      effectiveTargetValue !== undefined
        ? visibleItems.findIndex((item) => item.value === effectiveTargetValue)
        : -1;
    const targetIndex = resolvedIndex >= 0 ? resolvedIndex : committedVisibleIndex;

    const targetX = computeSlotPillX(targetIndex, slotCount, rowWidth, pillWidth, isRTL);
    const prevIndex = navCoordinator.getLastAnimatedIndex();
    const hadPreviousIndex = prevIndex >= 0;
    const indexChanged = prevIndex !== targetIndex;

    if (geometryChanged || !hadPreviousIndex || reducedMotion) {
      settledPillX.set(targetX);
      pillX.set(targetX);
    } else if (indexChanged) {
      const direction = Math.sign((targetIndex - prevIndex) * (isRTL ? -1 : 1));
      settledPillX.set(targetX);
      pillX.set(withSpring(targetX, PILL_SLIDE_SPRING));
      if (showLoupeCanvas) {
        triggerTapLoupe(direction);
      }
    } else {
      settledPillX.set(targetX);
    }

    navCoordinator.setLastAnimatedIndex(targetIndex);
  }, [
    committedVisibleIndex,
    isRTL,
    navCoordinator,
    pillWidth,
    pillX,
    reducedMotion,
    rowWidth,
    settledPillX,
    showLoupeCanvas,
    slotCount,
    triggerTapLoupe,
    visibleItems,
  ]);

  const commitTouchTap = useCallback(
    (logicalIndex: number) => {
      const target = visibleItems[logicalIndex];
      if (!target || target.disabled || target.isPreview) return;
      if (navCoordinator.consumeOppositeCommitSource(target.value, 'touch')) return;
      navCoordinator.recordCommitSource(target.value, 'touch');

      const isTabSwitch = target.value !== navCoordinator.getEffectiveValue();
      if (isTabSwitch) {
        haptics.selection();
        if (rowWidth > 0) {
          const targetX = computeSlotPillX(logicalIndex, slotCount, rowWidth, pillWidth, isRTL);
          settledPillX.set(targetX);
          pillX.set(reducedMotion ? targetX : withSpring(targetX, PILL_SLIDE_SPRING));
          navCoordinator.setLastAnimatedIndex(logicalIndex);
        }
      }
      commitTabChange(target.value, {
        immediate: !isTabSwitch || reducedMotion,
        isTabSwitch,
      });
    },
    [
      commitTabChange,
      isRTL,
      navCoordinator,
      pillWidth,
      pillX,
      reducedMotion,
      rowWidth,
      settledPillX,
      slotCount,
      visibleItems,
    ],
  );

  const handleSelectItem = useCallback(
    (nextValue: TValue) => {
      if (navCoordinator.consumeOppositeCommitSource(nextValue, 'press')) return;
      navCoordinator.recordCommitSource(nextValue, 'press');

      const isTabSwitch = nextValue !== navCoordinator.getEffectiveValue();
      const nextIndex = visibleItems.findIndex((item) => item.value === nextValue);
      if (isTabSwitch) {
        haptics.selection();
        if (nextIndex >= 0 && rowWidth > 0) {
          const prevIndex = navCoordinator.getLastAnimatedIndex();
          const targetX = computeSlotPillX(nextIndex, slotCount, rowWidth, pillWidth, isRTL);
          const direction = Math.sign(
            (prevIndex >= 0 ? nextIndex - prevIndex : 1) * (isRTL ? -1 : 1),
          );
          settledPillX.set(targetX);
          pillX.set(reducedMotion ? targetX : withSpring(targetX, PILL_SLIDE_SPRING));
          navCoordinator.setLastAnimatedIndex(nextIndex);
          if (interactive && !reducedMotion && !suppressIndicator) {
            triggerTapLoupe(direction);
          }
        }
      }
      commitTabChange(nextValue, {
        immediate: !isTabSwitch || reducedMotion,
        isTabSwitch,
      });
    },
    [
      commitTabChange,
      interactive,
      isRTL,
      navCoordinator,
      pillWidth,
      pillX,
      reducedMotion,
      rowWidth,
      settledPillX,
      slotCount,
      suppressIndicator,
      triggerTapLoupe,
      visibleItems,
    ],
  );

  const hoverScrubSlot = useCallback(
    (logicalIndex: number) => {
      navCoordinator.beginScrub();
      const target = visibleItems[logicalIndex];
      if (!target || target.disabled) return;
      setScrubHoveredValue((current) => {
        if (current !== target.value) {
          haptics.selection({ continuous: true });
        }
        return target.value;
      });
    },
    [navCoordinator, visibleItems],
  );

  const finishScrub = useCallback(
    (commit: boolean, logicalIndex: number) => {
      activeTouchId.set(-1);
      touchActive.set(false);
      touchOriginSlot.set(-1);
      navCoordinator.clearCommitDedup();
      pressLens.set(0);
      gelX.set(reducedMotion ? 0 : withSpring(0, GEL_WAVE_X_SPRING));
      gelY.set(reducedMotion ? 0 : withSpring(0, GEL_WAVE_Y_SPRING));
      pullY.set(reducedMotion ? 0 : withSpring(0, GEL_RELEASE_SPRING));
      velocityStretch.set(reducedMotion ? 0 : withSpring(0, GEL_RELEASE_SPRING));
      velocityX.set(reducedMotion ? 0 : withSpring(0, GEL_RELEASE_SPRING));
      touchOffsetX.set(reducedMotion ? 0 : withSpring(0, GEL_RELEASE_SPRING));
      touchOffsetY.set(reducedMotion ? 0 : withSpring(0, GEL_RELEASE_SPRING));
      touchGlow.set(reducedMotion ? 0 : withTiming(0, LOUPE_SETTLE_TIMING));
      lensProgress.set(reducedMotion ? 0 : withTiming(0, LOUPE_SETTLE_TIMING));

      const committedValue = navCoordinator.getValue();
      const targetItem = commit && logicalIndex >= 0 ? visibleItems[logicalIndex] : undefined;
      const targetValue = targetItem && !targetItem.disabled ? targetItem.value : committedValue;
      const shouldNavigate = commit && targetValue !== undefined && targetValue !== committedValue;
      navCoordinator.endScrub(shouldNavigate);
      const resolvedIndex = visibleItems.findIndex((item) => item.value === targetValue);

      if (resolvedIndex >= 0 && rowWidth > 0) {
        const targetX = computeSlotPillX(resolvedIndex, slotCount, rowWidth, pillWidth, isRTL);
        settledPillX.set(targetX);
        pillX.set(reducedMotion ? targetX : withSpring(targetX, PILL_SLIDE_SPRING));
        navCoordinator.setLastAnimatedIndex(resolvedIndex);
      }

      setScrubHoveredValue(null);

      if (shouldNavigate) {
        commitTabChange(targetValue, {
          immediate: reducedMotion,
          isTabSwitch: true,
          skipCoalesce: true,
        });
      }
    },
    [
      activeTouchId,
      commitTabChange,
      gelX,
      gelY,
      isRTL,
      lensProgress,
      navCoordinator,
      pillWidth,
      pillX,
      pressLens,
      pullY,
      reducedMotion,
      rowWidth,
      settledPillX,
      slotCount,
      touchActive,
      touchGlow,
      touchOffsetX,
      touchOffsetY,
      touchOriginSlot,
      velocityStretch,
      velocityX,
      visibleItems,
    ],
  );

  const scrubGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(
          interactive && !suppressIndicator && slotCount > 1 && rowWidth > 0 && !reducedMotion,
        )
        .activeOffsetX([-3, 3])
        .failOffsetY([-28, 28])
        .onTouchesDown((event) => {
          'worklet';
          if (scrubActive.get() || activeTouchId.get() !== -1 || !event.changedTouches?.length) {
            return;
          }
          const touch = event.changedTouches[0];
          const pillCenterY = BOTTOM_TAB_BAR_ROW_HEIGHT / 2;
          if (
            touch.x < 0 ||
            touch.x > rowWidth ||
            touch.y < 0 ||
            touch.y > BOTTOM_TAB_BAR_ROW_HEIGHT
          ) {
            return;
          }
          const sw = rowWidth / slotCount;
          const visualSlot = Math.min(slotCount - 1, Math.max(0, Math.floor(touch.x / sw)));
          const logicalIndex = isRTL ? slotCount - 1 - visualSlot : visualSlot;
          if (slotDisabled[logicalIndex]) {
            return;
          }
          const targetX = visualSlot * sw + (sw - pillWidth) / 2;
          const targetCenterX = targetX + pillWidth / 2;
          const currentX = pillX.get();
          const movingSlot = Math.abs(targetX - currentX) > 1;
          activeTouchId.set(touch.id ?? 0);
          touchActive.set(true);
          touchOriginSlot.set(logicalIndex);
          if (movingSlot) {
            const direction = Math.sign(targetX - currentX);
            pillX.set(withSpring(targetX, PILL_SLIDE_SPRING));
            velocityX.set(
              withSequence(
                ReduceMotion.Never,
                withTiming(direction * 750, LOUPE_BLOOM_TIMING),
                withSpring(0, GEL_RELEASE_SPRING),
              ),
            );
            velocityStretch.set(
              withSequence(
                ReduceMotion.Never,
                withTiming(0.09, LOUPE_BLOOM_TIMING),
                withSpring(0, GEL_RELEASE_SPRING),
              ),
            );
          }
          gelX.set(withSpring(1, GEL_WAVE_X_SPRING));
          gelY.set(withSpring(1, GEL_WAVE_Y_SPRING));
          touchOffsetX.set(Math.max(-1, Math.min(1, (touch.x - targetCenterX) / (pillWidth / 2))));
          touchOffsetY.set(
            Math.max(-1, Math.min(1, (touch.y - pillCenterY) / (BOTTOM_TAB_BAR_PILL_HEIGHT / 2))),
          );
          touchGlow.set(withTiming(0.8, LOUPE_BLOOM_TIMING));
          if (showLoupeCanvas) {
            pressLens.set(withTiming(1, LOUPE_BLOOM_TIMING));
          }
        })
        .onTouchesMove((event) => {
          'worklet';
          if (!touchActive.get() || scrubActive.get()) return;
          const touch = findTouchById(event.changedTouches, activeTouchId.get());
          if (!touch) return;
          const originSlot = touchOriginSlot.get();
          const sw = rowWidth / slotCount;
          const visualSlot = isRTL ? slotCount - 1 - originSlot : originSlot;
          const pillCenterX =
            originSlot >= 0
              ? visualSlot * sw + (sw - pillWidth) / 2 + pillWidth / 2
              : pillX.get() + pillWidth / 2;
          const pillCenterY = BOTTOM_TAB_BAR_ROW_HEIGHT / 2;
          touchOffsetX.set(Math.max(-1, Math.min(1, (touch.x - pillCenterX) / (pillWidth / 2))));
          touchOffsetY.set(
            Math.max(-1, Math.min(1, (touch.y - pillCenterY) / (BOTTOM_TAB_BAR_PILL_HEIGHT / 2))),
          );
        })
        .onTouchesUp((event) => {
          'worklet';
          if (!touchActive.get()) return;
          const hasTouches = Boolean(event?.changedTouches?.length);
          const touch = hasTouches
            ? findTouchById(event.changedTouches, activeTouchId.get())
            : undefined;
          if (hasTouches && !touch) return;
          const originSlot = touchOriginSlot.get();
          activeTouchId.set(-1);
          touchActive.set(false);
          touchOriginSlot.set(-1);
          if (scrubActive.get()) return;
          const insideStrip =
            !touch ||
            (touch.x >= 0 &&
              touch.x <= rowWidth &&
              touch.y >= -12 &&
              touch.y <= BOTTOM_TAB_BAR_ROW_HEIGHT + 12);
          gelX.set(withSpring(0, GEL_WAVE_X_SPRING));
          gelY.set(withSpring(0, GEL_WAVE_Y_SPRING));
          touchOffsetX.set(withSpring(0, GEL_RELEASE_SPRING));
          touchOffsetY.set(withSpring(0, GEL_RELEASE_SPRING));
          touchGlow.set(withTiming(0, LOUPE_SETTLE_TIMING));
          if (!insideStrip) {
            pillX.set(withSpring(settledPillX.get(), PILL_SLIDE_SPRING));
            pressLens.set(withTiming(0, LOUPE_SETTLE_TIMING));
            return;
          }
          pressLens.set(
            withDelay(duration.base, withTiming(0, LOUPE_SETTLE_TIMING), ReduceMotion.Never),
          );
          if (originSlot >= 0) {
            scheduleOnRN(commitTouchTap, originSlot);
          }
        })
        .onTouchesCancelled((event) => {
          'worklet';
          if (!touchActive.get()) return;
          const hasTouches = Boolean(event?.changedTouches?.length);
          const touch = hasTouches
            ? findTouchById(event.changedTouches, activeTouchId.get())
            : undefined;
          if (hasTouches && !touch) return;
          activeTouchId.set(-1);
          touchActive.set(false);
          touchOriginSlot.set(-1);
          if (scrubActive.get()) return;
          pillX.set(withSpring(settledPillX.get(), PILL_SLIDE_SPRING));
          gelX.set(withSpring(0, GEL_WAVE_X_SPRING));
          gelY.set(withSpring(0, GEL_WAVE_Y_SPRING));
          touchOffsetX.set(withSpring(0, GEL_RELEASE_SPRING));
          touchOffsetY.set(withSpring(0, GEL_RELEASE_SPRING));
          touchGlow.set(withTiming(0, LOUPE_SETTLE_TIMING));
          pressLens.set(withTiming(0, LOUPE_SETTLE_TIMING));
        })
        .onStart((event) => {
          'worklet';
          activeTouchId.set(-1);
          touchActive.set(false);
          touchOriginSlot.set(-1);
          gelX.set(withSpring(1, GEL_WAVE_X_SPRING));
          gelY.set(withSpring(1, GEL_WAVE_Y_SPRING));
          touchGlow.set(withTiming(0.7, LOUPE_BLOOM_TIMING));
          scrubActive.set(true);
          lensProgress.set(withSpring(1, LOUPE_SCRUB_SPRING));
          const sw = rowWidth / slotCount;
          const visualSlot = Math.min(slotCount - 1, Math.max(0, Math.floor(event.x / sw)));
          const logicalIndex = isRTL ? slotCount - 1 - visualSlot : visualSlot;
          scrubLastSlot.set(logicalIndex);
          scheduleOnRN(hoverScrubSlot, logicalIndex);
        })
        .onUpdate((event) => {
          'worklet';
          if (!scrubActive.get()) return;
          const sw = rowWidth / slotCount;
          const minX = (sw - pillWidth) / 2;
          const maxX = (slotCount - 1) * sw + (sw - pillWidth) / 2;
          const rawX = event.x - pillWidth / 2;
          const clampedX =
            rawX < minX
              ? minX - (minX - rawX) * 0.28
              : rawX > maxX
                ? maxX + (rawX - maxX) * 0.28
                : rawX;
          pillX.set(clampedX);
          velocityX.set(event.velocityX);
          const overDrag = rawX < minX ? minX - rawX : rawX > maxX ? rawX - maxX : 0;
          const overDragStretch = Math.min(0.06, overDrag / (pillWidth * 2));
          velocityStretch.set(Math.min(0.12, Math.abs(event.velocityX) / 4200 + overDragStretch));
          const absY = Math.abs(event.translationY);
          const dampedY =
            absY > 0
              ? Math.sign(event.translationY) * glassMotion.pullReachY * (1 - 1 / (1 + absY * 0.12))
              : 0;
          pullY.set(dampedY);
          touchOffsetX.set(Math.max(-1, Math.min(1, event.velocityX / 1600)));
          touchOffsetY.set(dampedY / glassMotion.pullReachY);

          const visualSlot = Math.min(slotCount - 1, Math.max(0, Math.floor(event.x / sw)));
          const logicalIndex = isRTL ? slotCount - 1 - visualSlot : visualSlot;
          if (logicalIndex !== scrubLastSlot.get()) {
            scrubLastSlot.set(logicalIndex);
            scheduleOnRN(hoverScrubSlot, logicalIndex);
          }
        })
        .onEnd((_event, success) => {
          'worklet';
          if (!scrubActive.get()) return;
          scrubActive.set(false);
          const finalIndex = scrubLastSlot.get();
          scrubLastSlot.set(-1);
          scheduleOnRN(finishScrub, Boolean(success), finalIndex);
        })
        .onFinalize(() => {
          'worklet';
          if (!scrubActive.get()) return;
          scrubActive.set(false);
          scrubLastSlot.set(-1);
          scheduleOnRN(finishScrub, false, -1);
        }),
    [
      activeTouchId,
      commitTouchTap,
      finishScrub,
      gelX,
      gelY,
      hoverScrubSlot,
      interactive,
      isRTL,
      lensProgress,
      pillWidth,
      pillX,
      pressLens,
      pullY,
      reducedMotion,
      rowWidth,
      scrubActive,
      scrubLastSlot,
      settledPillX,
      showLoupeCanvas,
      slotCount,
      slotDisabled,
      suppressIndicator,
      touchActive,
      touchGlow,
      touchOffsetX,
      touchOffsetY,
      touchOriginSlot,
      velocityStretch,
      velocityX,
    ],
  );

  const restingWrapperStyle = useAnimatedStyle(() => {
    const x = pillX.get();
    if (!showIndicator || minimized.get()) {
      return {
        opacity: 0,
        transform: [{ translateX: x }],
      };
    }
    const lp = Math.max(lensProgress.get(), pressLens.get());
    const gx = gelX.get();
    const gy = gelY.get();
    const py = pullY.get();
    const stretch = Math.max(-0.14, velocityStretch.get());
    const isRestingTransform = py === 0 && stretch === 0 && gx === 0 && gy === 0;
    const scaleX = ((pillWidth + 2 * GEL_GROW_X_PX * gx) / pillWidth) * (1 + stretch);
    const scaleY =
      (BOTTOM_TAB_BAR_PILL_HEIGHT + 2 * GEL_GROW_Y_PX * gy) /
      BOTTOM_TAB_BAR_PILL_HEIGHT /
      Math.sqrt(1 + stretch);
    return {
      opacity: hasGpuLoupe && lp > 0.04 ? 0 : 1,
      transform: isRestingTransform
        ? [{ translateX: x }]
        : [{ translateX: x }, { translateY: py }, { scaleX }, { scaleY }],
    };
  });

  const counterTranslateStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -pillX.get() }],
  }));

  const handleStripLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, x = 0 } = event.nativeEvent.layout;
    setStripLayout((current) =>
      Math.abs(current.width - width) < 0.5 && Math.abs(current.x - x) < 0.5
        ? current
        : { width, x },
    );
  }, []);

  return (
    <View
      ref={containerRef}
      accessibilityLabel={reading ? undefined : accessibilityLabel}
      accessibilityRole={reading ? undefined : 'tablist'}
      className="h-12 w-full flex-row items-center px-6"
      onLayout={onLayout}
      pointerEvents={interactive ? (reading ? 'box-none' : 'auto') : 'none'}
      style={style}
      testID={testID ? `${testID}-row` : undefined}
    >
      <GestureDetector gesture={scrubGesture}>
        <Animated.View
          accessibilityLabel={reading ? accessibilityLabel : undefined}
          accessibilityRole={reading ? 'tablist' : undefined}
          animatedProps={stripProps}
          className="relative h-12 flex-1 flex-row items-center"
          collapsable={false}
          onLayout={handleStripLayout}
          testID={testID ? `${testID}-strip` : undefined}
        >
          {shouldCaptureSnapshot && !hasMatchingSnapshot ? (
            <View
              ref={captureRef}
              accessibilityElementsHidden
              collapsable={false}
              importantForAccessibility="no-hide-descendants"
              pointerEvents="none"
              style={[styles.offscreenCapture, { width: rowWidth }]}
              testID={testID ? `${testID}-capture` : undefined}
            >
              <BottomTabBarActiveIcons items={visibleItems} />
            </View>
          ) : null}

          <View className="h-12 flex-1 flex-row items-center" collapsable={false}>
            {items.map((item, index) => {
              if (item.detached) {
                return (
                  <View
                    key={item.value}
                    pointerEvents="none"
                    style={DETACHED_STYLE}
                    testID={testID ? `${testID}-detached-${item.value}` : undefined}
                  >
                    <BottomTabBarSlot
                      interactive={false}
                      isActive={false}
                      item={item}
                      onSelect={handleSelectItem}
                      reducedMotion={reducedMotion}
                      renderIconActive={false}
                      renderItemWrapper={renderItemWrapper}
                    />
                  </View>
                );
              }

              if (item.isPreview) {
                return (
                  <View
                    key={item.value}
                    className="h-12 flex-1 items-center justify-center"
                    testID={testID ? `${testID}-preview-${item.value}` : undefined}
                  >
                    <View
                      className="bg-secondary-active/75 dark:bg-secondary-active items-center justify-center overflow-hidden rounded-full"
                      collapsable={false}
                      style={{
                        height: BOTTOM_TAB_BAR_PILL_HEIGHT,
                        width: pillWidth,
                      }}
                    >
                      <View
                        className="border-border-selected absolute inset-0 rounded-full border border-dashed"
                        pointerEvents="none"
                        testID={testID ? `${testID}-dashed-border-${item.value}` : undefined}
                      />
                      {item.renderIcon({ isActive: true })}
                    </View>
                  </View>
                );
              }

              const isActive = effectiveValue === item.value;
              return (
                <View key={item.value} className="h-12 flex-1 items-center justify-center">
                  <BottomTabBarSlot
                    interactive={interactive}
                    isActive={isActive}
                    item={item}
                    onSelect={handleSelectItem}
                    readingProgress={reading?.progress}
                    readingSlotIndex={readingSlotIndex}
                    reducedMotion={reducedMotion}
                    renderIconActive={showIndicator ? false : isActive}
                    renderItemWrapper={renderItemWrapper}
                    slotIndex={slotCount === items.length ? index : visibleItems.indexOf(item)}
                    slotWidth={slotWidth}
                  />
                </View>
              );
            })}
          </View>

          <Animated.View
            collapsable={false}
            pointerEvents="none"
            style={[
              styles.restingOverlay,
              { height: BOTTOM_TAB_BAR_PILL_HEIGHT, top: pillTop, width: pillWidth },
              restingWrapperStyle,
            ]}
            testID={testID ? `${testID}-resting-wrapper` : undefined}
          >
            <View
              className="bg-secondary-active/75 dark:bg-secondary-active rounded-full"
              collapsable={false}
              pointerEvents="none"
              style={styles.restingCapsuleClip}
              testID={testID ? `${testID}-resting-pill` : undefined}
            >
              {rowWidth > 0 ? (
                <Animated.View
                  collapsable={false}
                  pointerEvents="none"
                  style={[
                    styles.loupeIconStrip,
                    { height: BOTTOM_TAB_BAR_ROW_HEIGHT, top: -pillTop, width: rowWidth },
                    counterTranslateStyle,
                  ]}
                  testID={testID ? `${testID}-loupe-icons` : undefined}
                >
                  <BottomTabBarActiveIcons items={visibleItems} />
                </Animated.View>
              ) : null}
            </View>
          </Animated.View>

          <BottomTabBarLoupeOverlay
            enabled={showLoupeCanvas}
            gelX={gelX}
            gelY={gelY}
            lensProgress={lensProgress}
            pillHeight={BOTTOM_TAB_BAR_PILL_HEIGHT}
            pillWidth={pillWidth}
            pillX={pillX}
            pressLens={pressLens}
            pullY={pullY}
            rowHeight={BOTTOM_TAB_BAR_ROW_HEIGHT}
            rowWidth={rowWidth}
            snapshot={matchingSnapshot}
            testID={testID ? `${testID}-lens` : undefined}
            touchGlow={touchGlow}
            touchOffsetX={touchOffsetX}
            touchOffsetY={touchOffsetY}
            velocityStretch={velocityStretch}
            velocityX={velocityX}
          />
        </Animated.View>
      </GestureDetector>
      {reading && canShowReadingButton ? (
        <ReadingButton
          expandLabel={reading.expandLabel}
          minimized={minimized}
          onExpand={reading.actions.expand}
          pillWidth={pillWidth}
          progress={reading.progress}
          slotCenter={stripInset + (committedVisibleIndex + 0.5) * slotWidth}
          testID={testID ? `${testID}-expand` : undefined}
        >
          {visibleItems[committedVisibleIndex]!.renderIcon({ isActive: true })}
        </ReadingButton>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  loupeIconStrip: {
    alignItems: 'center',
    flexDirection: 'row',
    left: 0,
    position: 'absolute',
  },
  offscreenCapture: {
    alignItems: 'center',
    flexDirection: 'row',
    height: BOTTOM_TAB_BAR_ROW_HEIGHT,
    left: -4000,
    position: 'absolute',
    top: 0,
  },
  restingCapsuleClip: {
    bottom: 0,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    right: 0,
    top: 0,
  },
  restingOverlay: {
    left: 0,
    position: 'absolute',
  },
});
