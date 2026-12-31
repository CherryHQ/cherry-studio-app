import { type ReactNode, useEffect } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated, {
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { ambientMotion, easing } from '../../motion';
import { useAmbientMotion } from '../../motion-preferences';
import { cn } from '../../utils/cn';

export type SkeletonAnimation = 'pulse' | 'none' | false;

export type SkeletonAnimationContextValue = {
  animation?: SkeletonAnimation;
};

export type SkeletonProps = {
  animation?: SkeletonAnimation;
  children?: ReactNode;
  className?: string;
  isLoading?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

const PULSE_MIN_OPACITY = 0.45;
const PULSE_STATIC_OPACITY = 0.7;
const PULSE_TIMING_CONFIG = {
  duration: ambientMotion.pulseDuration / 2,
  easing: easing.inOut,
  reduceMotion: ReduceMotion.Never,
} as const;

/** Calm neutral loading placeholder driven on the UI thread with Reduce Motion fallback. */
export function Skeleton({
  animation = 'pulse',
  children,
  className,
  isLoading = true,
  style,
  testID,
}: SkeletonProps) {
  const isMotionEnabled = useAmbientMotion(isLoading);
  const shouldAnimate = isLoading && animation !== 'none' && animation !== false && isMotionEnabled;
  const opacity = useSharedValue(shouldAnimate ? 1 : PULSE_STATIC_OPACITY);

  useEffect(() => {
    if (!shouldAnimate) {
      cancelAnimation(opacity);
      opacity.set(PULSE_STATIC_OPACITY);
      return;
    }

    opacity.set(1);
    opacity.set(withRepeat(withTiming(PULSE_MIN_OPACITY, PULSE_TIMING_CONFIG), -1, true));

    return () => {
      cancelAnimation(opacity);
    };
  }, [opacity, shouldAnimate]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
  }));

  if (!isLoading) {
    return <>{children}</>;
  }

  return (
    <Animated.View
      accessibilityElementsHidden
      className={cn('overflow-hidden rounded-lg border-continuous bg-secondary', className)}
      importantForAccessibility="no-hide-descendants"
      style={[animatedStyle, style]}
      testID={testID}
    >
      {children}
    </Animated.View>
  );
}
