import { makeImageFromView, type SkImage } from '@shopify/react-native-skia';
import {
  type Component,
  memo,
  type ReactNode,
  type RefObject,
  startTransition,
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
  Pressable,
  StyleSheet,
  View,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useUniwind } from 'uniwind';

import { haptics } from '../../haptics';
import { duration, easing, pressMotion, spring } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { BottomTabBarLensFrame } from './bottom-tab-bar-lens-frame/bottom-tab-bar-lens-frame';
import { getBottomTabBarLoupeEffect } from './bottom-tab-bar-lens-frame/bottom-tab-bar-loupe-shader';
import {
  BOTTOM_TAB_BAR_PILL_HEIGHT,
  BOTTOM_TAB_BAR_PILL_WIDTH,
  BOTTOM_TAB_BAR_ROW_HEIGHT,
  type BottomTabBarItem,
  type BottomTabBarProps,
} from './bottom-tab-bar.types';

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
const PRESS_IN_CONFIG = { ...pressMotion.pressIn, reduceMotion: ReduceMotion.Never } as const;
const PRESS_OUT_CONFIG = { ...pressMotion.pressOut, reduceMotion: ReduceMotion.Never } as const;
const RAPID_TAP_WINDOW_MS = 260;
const RAPID_TAP_COALESCE_MS = 96;

const DETACHED_STYLE: ViewStyle = {
  height: 1,
  left: 0,
  opacity: 0,
  overflow: 'hidden',
  position: 'absolute',
  top: 0,
  width: 1,
};

type ScheduleNavigationOptions = {
  immediate: boolean;
  isTabSwitch: boolean;
  skipCoalesce?: boolean;
};

function createTabBarNavigationCoordinator<TValue extends string>(
  initialValue: TValue | undefined,
) {
  let currentValue: TValue | undefined = initialValue;
  let pendingTargetValue: TValue | undefined;
  let dispatchedTargetValue: TValue | undefined;
  const supersededValues = new Set<TValue>();
  let staleCommit = false;
  let lastTapTimestamp = 0;
  let lastAnimatedIndex = -1;
  let scrubActive = false;
  let pendingRaf: number | null = null;
  let pendingTimeout: ReturnType<typeof setTimeout> | null = null;

  const cancel = () => {
    if (pendingRaf !== null) {
      cancelAnimationFrame(pendingRaf);
      pendingRaf = null;
    }
    if (pendingTimeout !== null) {
      clearTimeout(pendingTimeout);
      pendingTimeout = null;
    }
  };

  return {
    beginScrub: () => {
      cancel();
      if (dispatchedTargetValue !== undefined) {
        supersededValues.add(dispatchedTargetValue);
      }
      pendingTargetValue = undefined;
      staleCommit = false;
      scrubActive = true;
    },
    cancel,
    getEffectiveValue: () => pendingTargetValue ?? currentValue,
    getLastAnimatedIndex: () => lastAnimatedIndex,
    getValue: () => currentValue,
    isScrubActive: () => scrubActive,
    isStaleCommit: () => staleCommit,
    scheduleNavigation: (
      nextValue: TValue,
      run: () => void,
      options: ScheduleNavigationOptions,
    ) => {
      const hadPendingNavigation = pendingRaf !== null || pendingTimeout !== null;
      cancel();

      const dispatch = () => {
        dispatchedTargetValue = nextValue;
        run();
        if (nextValue === currentValue && supersededValues.size === 0) {
          pendingTargetValue = undefined;
          dispatchedTargetValue = undefined;
        }
      };

      if (!options.isTabSwitch) {
        if (pendingTargetValue === undefined) {
          run();
        } else if (pendingTargetValue === nextValue && dispatchedTargetValue !== nextValue) {
          dispatch();
        }
        return;
      }

      const now = Date.now();
      const hasInFlightDispatch =
        dispatchedTargetValue !== undefined && dispatchedTargetValue !== currentValue;
      const isRapidBurst =
        !options.skipCoalesce &&
        (hasInFlightDispatch ||
          hadPendingNavigation ||
          (lastTapTimestamp > 0 && now - lastTapTimestamp < RAPID_TAP_WINDOW_MS));
      lastTapTimestamp = now;

      if (dispatchedTargetValue !== undefined && dispatchedTargetValue !== nextValue) {
        supersededValues.add(dispatchedTargetValue);
      }
      supersededValues.delete(nextValue);

      if (
        nextValue === currentValue &&
        dispatchedTargetValue === undefined &&
        supersededValues.size === 0
      ) {
        pendingTargetValue = undefined;
        staleCommit = false;
        return;
      }

      pendingTargetValue = nextValue;
      staleCommit = false;

      if (options.immediate) {
        dispatch();
        return;
      }

      if (!isRapidBurst) {
        pendingRaf = requestAnimationFrame(() => {
          pendingRaf = null;
          dispatch();
        });
        return;
      }

      pendingTimeout = setTimeout(() => {
        pendingTimeout = null;
        dispatch();
      }, RAPID_TAP_COALESCE_MS);
    },
    setLastAnimatedIndex: (index: number) => {
      lastAnimatedIndex = index;
    },
    setScrubActive: (active: boolean) => {
      scrubActive = active;
    },
    syncCommittedValue: (nextValue: TValue | undefined) => {
      currentValue = nextValue;
      if (nextValue !== undefined && supersededValues.has(nextValue)) {
        supersededValues.delete(nextValue);
        if (dispatchedTargetValue === nextValue) {
          dispatchedTargetValue = undefined;
        }
        staleCommit = true;
        return;
      }

      staleCommit = false;
      if (pendingTargetValue === undefined) {
        if (dispatchedTargetValue === nextValue) {
          dispatchedTargetValue = undefined;
        }
        supersededValues.clear();
        return;
      }

      if (nextValue === pendingTargetValue) {
        pendingTargetValue = undefined;
        if (dispatchedTargetValue === nextValue) {
          dispatchedTargetValue = undefined;
        }
        supersededValues.clear();
        return;
      }

      cancel();
      pendingTargetValue = undefined;
      dispatchedTargetValue = undefined;
      supersededValues.clear();
    },
  };
}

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

type BottomTabBarSlotProps<TValue extends string> = {
  interactive: boolean;
  isActive: boolean;
  item: BottomTabBarItem<TValue>;
  onSelect: (value: TValue) => void;
  reducedMotion: boolean;
  renderIconActive: boolean;
  renderItemWrapper?: (item: BottomTabBarItem<TValue>, children: ReactNode) => ReactNode;
};

type IconSnapshot = { image: SkImage; key: string };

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

const BottomTabBarSlot = memo(function BottomTabBarSlot<TValue extends string>({
  interactive,
  isActive,
  item,
  onSelect,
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

  const iconAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.get() }],
  }));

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
 * Fresnel specular rim, and floating shadow) during tab switches and horizontal scrubbing.
 */
export function BottomTabBarLoupe<TValue extends string>({
  accessibilityLabel,
  containerRef,
  interactive = true,
  items,
  onLayout,
  onValueChange,
  renderItemWrapper,
  style,
  suppressIndicator = false,
  testID,
  value,
}: BottomTabBarProps<TValue>) {
  const reducedMotion = useLiveReducedMotion();
  const { theme } = useUniwind();
  const isRTL = I18nManager.isRTL;
  const [rowWidth, setRowWidth] = useState(0);
  const [scrubHoveredValue, setScrubHoveredValue] = useState<TValue | null>(null);
  const [prevReducedMotion, setPrevReducedMotion] = useState(reducedMotion);
  if (reducedMotion !== prevReducedMotion) {
    setPrevReducedMotion(reducedMotion);
    if (reducedMotion) {
      setScrubHoveredValue(null);
    }
  }
  const [iconSnapshot, setIconSnapshot] = useState<IconSnapshot | null>(null);

  const captureRef = useRef<ViewInstance>(null);
  const [navCoordinator] = useState(() => createTabBarNavigationCoordinator(value));

  const visibleItems = useMemo(() => items.filter((item) => !item.detached), [items]);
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
  const showLoupeCanvas = showIndicator && !reducedMotion;
  const shouldCaptureSnapshot = showLoupeCanvas && interactive;

  const pillX = useSharedValue(0);
  const lensProgress = useSharedValue(0);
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
  const snapshotKey = showLoupeCanvas ? `${rowWidth}:${isRTL}:${theme}:${visibleSignature}` : null;
  const matchingSnapshot = iconSnapshot?.key === snapshotKey ? iconSnapshot.image : null;
  const hasMatchingSnapshot = matchingSnapshot !== null;
  const hasGpuLoupe = hasMatchingSnapshot && Boolean(getBottomTabBarLoupeEffect());

  const cancelPendingNavigation = useCallback(() => {
    navCoordinator.cancel();
  }, [navCoordinator]);

  useLayoutEffect(() => {
    navCoordinator.syncCommittedValue(value);
  }, [navCoordinator, value]);

  useLayoutEffect(() => {
    if (
      !shouldCaptureSnapshot ||
      snapshotKey === null ||
      hasMatchingSnapshot ||
      !captureRef.current
    ) {
      return;
    }
    let cancelled = false;
    let rafOuter = 0;
    let rafInner = 0;

    rafOuter = requestAnimationFrame(() => {
      rafInner = requestAnimationFrame(() => {
        if (cancelled || !captureRef.current) return;
        void makeImageFromView(
          captureRef as unknown as RefObject<Component<unknown, unknown> | null>,
        )
          .then((nextImage) => {
            if (cancelled) {
              nextImage?.dispose();
              return;
            }
            if (nextImage) setIconSnapshot({ image: nextImage, key: snapshotKey });
          })
          .catch(() => {
            // Retain the resting native fallback strip if snapshot capture is unavailable.
          });
      });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafOuter);
      cancelAnimationFrame(rafInner);
    };
  }, [hasMatchingSnapshot, shouldCaptureSnapshot, snapshotKey]);

  useEffect(() => {
    return () => {
      cancelPendingNavigation();
    };
  }, [cancelPendingNavigation]);

  useEffect(() => {
    return () => {
      iconSnapshot?.image.dispose();
    };
  }, [iconSnapshot]);

  const commitTabChange = useCallback(
    (nextValue: TValue, options: ScheduleNavigationOptions) => {
      navCoordinator.scheduleNavigation(
        nextValue,
        () => {
          startTransition(() => {
            onValueChange(nextValue);
          });
        },
        options,
      );
    },
    [navCoordinator, onValueChange],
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
    },
    [lensProgress, velocityX],
  );

  useLayoutEffect(() => {
    if (!reducedMotion) return;
    scrubActive.set(false);
    scrubLastSlot.set(-1);
    navCoordinator.setScrubActive(false);
  }, [navCoordinator, reducedMotion, scrubActive, scrubLastSlot]);

  useLayoutEffect(() => {
    if (!showLoupeCanvas) {
      lensProgress.set(0);
      velocityStretch.set(0);
      velocityX.set(0);
    }
  }, [lensProgress, showLoupeCanvas, velocityStretch, velocityX]);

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
      pillX.set(targetX);
    } else if (indexChanged) {
      const direction = Math.sign((targetIndex - prevIndex) * (isRTL ? -1 : 1));
      pillX.set(withSpring(targetX, PILL_SLIDE_SPRING));
      if (showLoupeCanvas) {
        triggerTapLoupe(direction);
      }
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
    showLoupeCanvas,
    slotCount,
    triggerTapLoupe,
    visibleItems,
  ]);

  const handleSelectItem = useCallback(
    (nextValue: TValue) => {
      const isTabSwitch = nextValue !== navCoordinator.getEffectiveValue();
      if (isTabSwitch) {
        haptics.selection();
        const nextIndex = visibleItems.findIndex((item) => item.value === nextValue);
        if (nextIndex >= 0 && rowWidth > 0) {
          const prevIndex = navCoordinator.getLastAnimatedIndex();
          const targetX = computeSlotPillX(nextIndex, slotCount, rowWidth, pillWidth, isRTL);
          const direction = Math.sign(
            (prevIndex >= 0 ? nextIndex - prevIndex : 1) * (isRTL ? -1 : 1),
          );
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
          haptics.selection();
        }
        return target.value;
      });
    },
    [navCoordinator, visibleItems],
  );

  const finishScrub = useCallback(
    (commit: boolean, logicalIndex: number) => {
      navCoordinator.setScrubActive(false);
      velocityStretch.set(reducedMotion ? 0 : withSpring(0, LOUPE_SCRUB_SPRING));
      velocityX.set(reducedMotion ? 0 : withSpring(0, LOUPE_SCRUB_SPRING));
      lensProgress.set(reducedMotion ? 0 : withTiming(0, LOUPE_SETTLE_TIMING));

      const committedValue = navCoordinator.getValue();
      const targetItem = commit && logicalIndex >= 0 ? visibleItems[logicalIndex] : undefined;
      const targetValue = targetItem && !targetItem.disabled ? targetItem.value : committedValue;
      const resolvedIndex = visibleItems.findIndex((item) => item.value === targetValue);

      if (resolvedIndex >= 0 && rowWidth > 0) {
        const targetX = computeSlotPillX(resolvedIndex, slotCount, rowWidth, pillWidth, isRTL);
        pillX.set(reducedMotion ? targetX : withSpring(targetX, PILL_SLIDE_SPRING));
        if (commit) {
          navCoordinator.setLastAnimatedIndex(resolvedIndex);
        }
      }

      setScrubHoveredValue(null);

      if (commit && targetValue !== undefined && targetValue !== committedValue) {
        commitTabChange(targetValue, {
          immediate: reducedMotion,
          isTabSwitch: true,
          skipCoalesce: true,
        });
      }
    },
    [
      commitTabChange,
      isRTL,
      lensProgress,
      navCoordinator,
      pillWidth,
      pillX,
      reducedMotion,
      rowWidth,
      slotCount,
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
        .activeOffsetX([-6, 6])
        .failOffsetY([-16, 16])
        .onStart((event) => {
          'worklet';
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
          velocityStretch.set(Math.min(0.05, Math.abs(event.velocityX) / 7000));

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
      finishScrub,
      hoverScrubSlot,
      interactive,
      isRTL,
      lensProgress,
      pillWidth,
      pillX,
      reducedMotion,
      rowWidth,
      scrubActive,
      scrubLastSlot,
      slotCount,
      suppressIndicator,
      velocityStretch,
      velocityX,
    ],
  );

  const restingWrapperStyle = useAnimatedStyle(() => {
    if (!showIndicator) {
      return {
        opacity: 0,
        transform: [{ translateX: pillX.get() }],
      };
    }
    const lp = lensProgress.get();
    return {
      opacity: hasGpuLoupe && lp > 0.04 ? 0 : 1,
      transform: [{ translateX: pillX.get() }],
    };
  });

  const counterTranslateStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -pillX.get() }],
  }));

  const handleStripLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    setRowWidth((current) => (Math.abs(current - nextWidth) < 0.5 ? current : nextWidth));
  }, []);

  return (
    <View
      ref={containerRef}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="tablist"
      className="h-12 w-full flex-row items-center px-6"
      onLayout={onLayout}
      pointerEvents={interactive ? 'auto' : 'none'}
      style={style}
      testID={testID ? `${testID}-row` : undefined}
    >
      <GestureDetector gesture={scrubGesture}>
        <View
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
            {items.map((item) => {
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
                    reducedMotion={reducedMotion}
                    renderIconActive={showIndicator ? false : isActive}
                    renderItemWrapper={renderItemWrapper}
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

          <BottomTabBarLensFrame
            iconSnapshot={matchingSnapshot}
            lensProgress={lensProgress}
            pillHeight={BOTTOM_TAB_BAR_PILL_HEIGHT}
            pillWidth={pillWidth}
            pillX={pillX}
            rowHeight={BOTTOM_TAB_BAR_ROW_HEIGHT}
            rowWidth={rowWidth}
            enabled={showLoupeCanvas}
            testID={testID ? `${testID}-lens` : undefined}
            velocityX={velocityX}
            velocityStretch={velocityStretch}
          />
        </View>
      </GestureDetector>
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
