import Animated, {
  type EntryExitAnimationFunction,
  ReduceMotion,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { useLiveReducedMotion } from '../../motion-preferences';
import { duration, easing, glassMotion, spring } from '../tokens';
import type { PresenceProps, PresenceVariant } from './presence.types';

// The live preference gates both transitions, overriding Reanimated's startup snapshot.
const FADE_TIMING = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
};
const SCALE_SPRING = { ...spring.morph, reduceMotion: ReduceMotion.Never };
const HIDDEN_SCALE = 0.9;

const fadeIn: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 0 },
    animations: { opacity: withTiming(1, FADE_TIMING) },
  };
};

const fadeOut: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 1 },
    animations: { opacity: withTiming(0, FADE_TIMING) },
  };
};

const scaleIn: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ scale: HIDDEN_SCALE }] },
    animations: {
      opacity: withTiming(1, FADE_TIMING),
      transform: [{ scale: withSpring(1, SCALE_SPRING) }],
    },
  };
};

const scaleOut: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: withTiming(0, FADE_TIMING),
      transform: [{ scale: withSpring(HIDDEN_SCALE, SCALE_SPRING) }],
    },
  };
};

const GLASS_SWAP_SCALE = 0.94;
const GLASS_SWAP_LIFT = glassMotion.swapLift;

const glassSwapIn: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: {
      opacity: 0,
      transform: [{ translateY: GLASS_SWAP_LIFT }, { scale: GLASS_SWAP_SCALE }],
    },
    animations: {
      opacity: withTiming(1, FADE_TIMING),
      transform: [
        { translateY: withSpring(0, SCALE_SPRING) },
        { scale: withSpring(1, SCALE_SPRING) },
      ],
    },
  };
};

const glassSwapOut: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
    animations: {
      opacity: withTiming(0, FADE_TIMING),
      transform: [
        { translateY: withTiming(-GLASS_SWAP_LIFT / 2, FADE_TIMING) },
        { scale: withTiming(GLASS_SWAP_SCALE, FADE_TIMING) },
      ],
    },
  };
};

export function getPresenceMotion(variant: PresenceVariant, reducedMotion: boolean) {
  if (variant === 'fade') {
    return reducedMotion ? {} : { entering: fadeIn, exiting: fadeOut };
  }
  if (variant === 'glass-swap') {
    return reducedMotion ? {} : { entering: glassSwapIn, exiting: glassSwapOut };
  }
  return reducedMotion ? {} : { entering: scaleIn, exiting: scaleOut };
}

export function Presence({ visible = true, variant = 'fade', ...props }: PresenceProps) {
  const reducedMotion = useLiveReducedMotion();
  if (!visible) return null;

  return <Animated.View {...props} {...getPresenceMotion(variant, reducedMotion)} />;
}

export type { PresenceProps, PresenceVariant } from './presence.types';
