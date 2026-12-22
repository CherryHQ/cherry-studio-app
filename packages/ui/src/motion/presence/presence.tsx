import Animated, {
  type EntryExitAnimationFunction,
  ReduceMotion,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { useLiveReducedMotion } from '../../motion-preferences';
import { duration, easing, spring } from '../tokens';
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

export function getPresenceMotion(variant: PresenceVariant, reducedMotion: boolean) {
  if (variant === 'fade') {
    return reducedMotion ? {} : { entering: fadeIn, exiting: fadeOut };
  }
  return reducedMotion ? {} : { entering: scaleIn, exiting: scaleOut };
}

export function Presence({ visible = true, variant = 'fade', ...props }: PresenceProps) {
  const reducedMotion = useLiveReducedMotion();
  if (!visible) return null;

  return <Animated.View {...props} {...getPresenceMotion(variant, reducedMotion)} />;
}
