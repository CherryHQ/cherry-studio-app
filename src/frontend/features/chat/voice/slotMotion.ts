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
  reduceMotion: ReduceMotion.Never,
};
const swapSpring = { ...spring.morph, reduceMotion: ReduceMotion.Never };

// The cancel action fades and scales on mount and unmount only when the live preference allows it.
export function getSlotMotion(reducedMotion: boolean) {
  return reducedMotion ? {} : { entering: slotEnter, exiting: slotExit };
}

const slotEnter: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.9 }] },
    animations: {
      opacity: withTiming(1, swapTiming),
      transform: [{ scale: withSpring(1, swapSpring) }],
    },
  };
};

const slotExit: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: withTiming(0, swapTiming),
      transform: [{ scale: withSpring(0.9, swapSpring) }],
    },
  };
};
