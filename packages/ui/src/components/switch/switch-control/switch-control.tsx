import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, Pressable, StyleSheet, View, type ViewInstance } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import {
  GLASS_LENS_BLEED_X,
  GLASS_LENS_BLEED_Y,
  GlassLens,
  useGlassLensSnapshot,
} from '../../../materials/glass-lens';
import { duration, easing, spring } from '../../../motion';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { cn } from '../../../utils';
import type { SwitchSize } from '../switch.types';
import type { SwitchControlProps } from './switch-control.types';

const sizeStyles: Record<
  SwitchSize,
  {
    root: string;
    thumb: string;
    thumbSize: number;
    thumbTravel: number;
    trackHeight: number;
    trackWidth: number;
  }
> = {
  default: {
    root: 'h-6 w-11',
    thumb: 'size-5',
    thumbSize: 20,
    thumbTravel: 20,
    trackHeight: 24,
    trackWidth: 44,
  },
  lg: {
    root: 'h-7 w-12',
    thumb: 'size-6',
    thumbSize: 24,
    thumbTravel: 20,
    trackHeight: 28,
    trackWidth: 48,
  },
  sm: {
    root: 'h-5 w-9',
    thumb: 'size-4',
    thumbSize: 16,
    thumbTravel: 16,
    trackHeight: 20,
    trackWidth: 36,
  },
};

const THUMB_SLIDE_SPRING = { ...spring.tactile, reduceMotion: ReduceMotion.Never } as const;
const LENS_BLOOM_TIMING = {
  duration: duration.loupeBloom,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;
const LENS_SETTLE_TIMING = {
  duration: duration.loupeSettle,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;

// Android and Web use Cherry-owned geometry and colors with an interactive glass-lens thumb
// that blooms during horizontal drag or controlled toggles and unmounts its Skia canvas at rest.
export function SwitchControl({
  accessibilityElementsHidden,
  accessibilityLabel,
  disabled = false,
  importantForAccessibility,
  onValueChange,
  pointerEvents,
  recyclingKey,
  size = 'default',
  style,
  testID,
  value,
}: SwitchControlProps) {
  const { root, thumb, thumbSize, thumbTravel, trackHeight, trackWidth } = sizeStyles[size];
  const direction = I18nManager.isRTL ? -1 : 1;
  const target = value ? thumbTravel * direction : 0;
  const reduced = useLiveReducedMotion();
  const trackBgRef = useRef<ViewInstance>(null);
  const [lensPhase, setLensPhase] = useState<'idle' | 'active' | 'settling'>('idle');
  const lensActive = !reduced && !disabled && lensPhase !== 'idle';

  const position = useSharedValue(target);
  const lensProgress = useSharedValue(0);
  const velocityX = useSharedValue(0);
  const dragStartPos = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const previousRef = useRef({ recyclingKey, target });

  const commitValue = useCallback(
    (next: boolean) => {
      if (!disabled && onValueChange && next !== value) {
        onValueChange(next);
      }
    },
    [disabled, onValueChange, value],
  );

  useEffect(() => {
    if (lensPhase !== 'settling') return;
    const timer = setTimeout(
      () => setLensPhase('idle'),
      duration.loupeBloom + duration.loupeSettle + 40,
    );
    return () => clearTimeout(timer);
  }, [lensPhase]);

  useEffect(() => {
    return () => {
      cancelAnimation(lensProgress);
    };
  }, [lensProgress]);

  useLayoutEffect(() => {
    const isRecycled = previousRef.current.recyclingKey !== recyclingKey;
    const hasTargetChanged = previousRef.current.target !== target;
    previousRef.current = { recyclingKey, target };
    if (reduced || isRecycled) {
      cancelAnimation(position);
      cancelAnimation(lensProgress);
      position.set(target);
      lensProgress.set(0);
    } else if (hasTargetChanged) {
      position.set(withSpring(target, THUMB_SLIDE_SPRING));
      if (!isDragging.get()) {
        lensProgress.set(
          withSequence(withTiming(1, LENS_BLOOM_TIMING), withTiming(0, LENS_SETTLE_TIMING)),
        );
      }
    }
  }, [isDragging, lensProgress, position, recyclingKey, reduced, target]);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!disabled && !reduced && Boolean(onValueChange))
        .activeOffsetX([-6, 6])
        .failOffsetY([-8, 8])
        .onStart(() => {
          'worklet';
          isDragging.set(true);
          dragStartPos.set(position.get());
          lensProgress.set(withTiming(1, LENS_BLOOM_TIMING));
          scheduleOnRN(setLensPhase, 'active');
        })
        .onUpdate((event) => {
          'worklet';
          velocityX.set(event.velocityX);
          const raw = dragStartPos.get() + event.translationX;
          const minX = direction === 1 ? 0 : -thumbTravel;
          const maxX = direction === 1 ? thumbTravel : 0;
          position.set(Math.min(maxX, Math.max(minX, raw)));
        })
        .onEnd(() => {
          'worklet';
          const progress = (position.get() * direction) / thumbTravel;
          const nextValue = progress >= 0.5;
          const nextTarget = nextValue ? thumbTravel * direction : 0;
          position.set(withSpring(nextTarget, THUMB_SLIDE_SPRING));
          velocityX.set(0);
          scheduleOnRN(commitValue, nextValue);
        })
        .onFinalize(() => {
          'worklet';
          isDragging.set(false);
          velocityX.set(0);
          lensProgress.set(withTiming(0, LENS_SETTLE_TIMING));
          scheduleOnRN(setLensPhase, 'settling');
        }),
    [
      commitValue,
      direction,
      disabled,
      dragStartPos,
      isDragging,
      lensProgress,
      onValueChange,
      position,
      reduced,
      thumbTravel,
      velocityX,
    ],
  );

  const lensSnapshot = useGlassLensSnapshot(trackBgRef, {
    active: lensActive,
    cacheKey: `${size}-${recyclingKey ?? ''}`,
    enabled: !reduced && !disabled,
  });

  const lensCenterX = useDerivedValue(() => {
    const pad = 2;
    return pad + thumbSize / 2 + (direction === 1 ? position.get() : thumbTravel + position.get());
  });
  const lensCenterY = useDerivedValue(() => trackHeight / 2);
  const lensHalfWidth = useDerivedValue(() => {
    const lp = lensProgress.get();
    return (thumbSize * (1 + lp * 0.22)) / 2;
  });
  const lensHalfHeight = useDerivedValue(() => {
    const lp = lensProgress.get();
    return (thumbSize * (1 + lp * 0.14)) / 2;
  });

  const thumbStyle = useAnimatedStyle(() => {
    const x = reduced ? target : position.get();
    return {
      transform: [{ translateX: x }],
    };
  });

  return (
    <GestureDetector gesture={panGesture}>
      <Pressable
        accessibilityElementsHidden={accessibilityElementsHidden}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="switch"
        accessibilityState={{ checked: value, disabled }}
        className={cn(
          'items-start justify-center rounded-full p-0.5',
          root,
          disabled && 'opacity-40',
        )}
        disabled={disabled}
        hitSlop={8}
        importantForAccessibility={importantForAccessibility}
        onPress={
          onValueChange
            ? () => {
                if (!reduced) {
                  setLensPhase('settling');
                }
                onValueChange(!value);
              }
            : undefined
        }
        pointerEvents={pointerEvents}
        style={style}
        testID={testID}
      >
        <View
          className={cn('rounded-full', value ? 'bg-control-active' : 'bg-border-selected')}
          collapsable={false}
          pointerEvents="none"
          ref={trackBgRef}
          style={StyleSheet.absoluteFill}
        />
        <Animated.View
          className={cn('rounded-full bg-constant-black/30 p-px', thumb)}
          style={thumbStyle}
        >
          <View className="flex-1 rounded-full bg-constant-white" />
        </Animated.View>
        {lensActive && lensSnapshot ? (
          <GlassLens
            bleedX={GLASS_LENS_BLEED_X}
            bleedY={GLASS_LENS_BLEED_Y}
            centerX={lensCenterX}
            centerY={lensCenterY}
            contentHeight={trackHeight}
            contentWidth={trackWidth}
            cornerRadius={9999}
            dispersion={1.1}
            enabled={lensActive && !reduced}
            halfHeight={lensHalfHeight}
            halfWidth={lensHalfWidth}
            lensProgress={lensProgress}
            magnify={0.1}
            refract={5}
            snapshot={lensSnapshot}
            testID={testID ? `${testID}-lens` : undefined}
            velocityX={velocityX}
          />
        ) : null}
      </Pressable>
    </GestureDetector>
  );
}
