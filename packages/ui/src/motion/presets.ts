import { FadeIn, FadeOut, LinearTransition, ReduceMotion } from 'react-native-reanimated';

import { duration, easing } from './tokens';

// Reanimated builders mutate in place. Pass these directly to views without chaining modifiers.
export const fadeEnter = FadeIn.duration(duration.base)
  .easing(easing.settle)
  .reduceMotion(ReduceMotion.System);
export const fadeFastEnter = FadeIn.duration(duration.fast)
  .easing(easing.settle)
  .reduceMotion(ReduceMotion.System);
export const fadeExit = FadeOut.duration(duration.fast)
  .easing(easing.settle)
  .reduceMotion(ReduceMotion.System);
export const rowLayoutTransition = LinearTransition.duration(duration.base)
  .easing(easing.settle)
  .reduceMotion(ReduceMotion.System);
