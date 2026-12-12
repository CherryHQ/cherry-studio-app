import { duration, easing, spring } from '@cherrystudio/ui/motion';
import {
  type EntryExitAnimationFunction,
  ReduceMotion,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

const swapTiming = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.System,
};
const swapSpring = { ...spring.morph, reduceMotion: ReduceMotion.System };

// Motion: a composer slot's actions cross-fade with a slight scale when dictation or the draft
// changes their role, so the swap reads as one control changing. Reduced motion swaps instantly.
export const slotEnter: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.9 }] },
    animations: {
      opacity: withTiming(1, swapTiming),
      transform: [{ scale: withSpring(1, swapSpring) }],
    },
  };
};

export const slotExit: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: withTiming(0, swapTiming),
      transform: [{ scale: withSpring(0.9, swapSpring) }],
    },
  };
};
