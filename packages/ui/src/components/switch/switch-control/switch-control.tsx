import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { I18nManager, Pressable, StyleSheet, View, type ViewInstance } from 'react-native';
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

import {
  GLASS_LENS_BLEED_X,
  GLASS_LENS_BLEED_Y,
  GlassLens,
  LENS_BLOOM_TIMING,
  LENS_SETTLE_TIMING,
  useGlassLensPhase,
  useGlassLensSnapshot,
} from '../../../materials/glass-lens';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { spring } from '../../../motion/tokens';
import { cn } from '../../../utils/cn';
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

// Android and Web use Cherry-owned geometry and colors. Product `Switch` and `Section.SwitchItem`
// own press + haptics and render this control presentationally via `SwitchIndicator`; controlled
// value toggles bloom a transient Skia glass-lens thumb that unmounts completely at rest.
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

  const { canUseLens, lensActive, lensProgress, setLensPhase } = useGlassLensPhase({
    enabled: !disabled,
    reducedMotion: reduced,
  });

  const [prevControlState, setPrevControlState] = useState({ recyclingKey, value });
  if (prevControlState.value !== value || prevControlState.recyclingKey !== recyclingKey) {
    const isRecycled = prevControlState.recyclingKey !== recyclingKey;
    const valueChanged = prevControlState.value !== value;
    setPrevControlState({ recyclingKey, value });
    if (!isRecycled && valueChanged && canUseLens) {
      setLensPhase('settling');
    }
  }

  const position = useSharedValue(target);
  const previousRef = useRef({ recyclingKey, target });

  useEffect(() => {
    return () => {
      cancelAnimation(position);
    };
  }, [position]);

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
      if (canUseLens) {
        lensProgress.set(
          withSequence(withTiming(1, LENS_BLOOM_TIMING), withTiming(0, LENS_SETTLE_TIMING)),
        );
      }
    }
  }, [canUseLens, lensProgress, position, recyclingKey, reduced, target]);

  const lensSnapshot = useGlassLensSnapshot(trackBgRef, {
    active: lensActive,
    cacheKey: `${size}-${value ? 1 : 0}-${recyclingKey ?? ''}`,
    enabled: canUseLens,
    keepPrevious: true,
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
      onPress={onValueChange ? () => onValueChange(!value) : undefined}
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
          enabled={lensActive}
          halfHeight={lensHalfHeight}
          halfWidth={lensHalfWidth}
          lensProgress={lensProgress}
          magnify={0.1}
          refract={5}
          snapshot={lensSnapshot}
          testID={testID ? `${testID}-lens` : undefined}
        />
      ) : null}
    </Pressable>
  );
}
