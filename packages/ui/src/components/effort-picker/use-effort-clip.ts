import {
  type SharedValue,
  type DerivedValue,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
} from 'react-native-reanimated';

import type { EffortFrame } from './effort-layout';

/** The capsule interpolates the measured mask. The track and its thumb retain their resting size. */
export function useEffortClip(
  progress: SharedValue<number>,
  closeOpacity: DerivedValue<number>,
  gaugeFrame: EffortFrame,
  sliderFrame: EffortFrame,
) {
  return useAnimatedStyle(() => ({
    height: interpolate(
      progress.value,
      [0, 1],
      [gaugeFrame.height, sliderFrame.height],
      Extrapolation.CLAMP,
    ),
    opacity: closeOpacity.get(),
    transform: [
      {
        translateX: interpolate(
          progress.value,
          [0, 1],
          [gaugeFrame.left, sliderFrame.left],
          Extrapolation.CLAMP,
        ),
      },
      {
        translateY: interpolate(
          progress.value,
          [0, 1],
          [gaugeFrame.top, sliderFrame.top],
          Extrapolation.CLAMP,
        ),
      },
    ],
    width: interpolate(
      progress.value,
      [0, 1],
      [gaugeFrame.width, sliderFrame.width],
      Extrapolation.CLAMP,
    ),
  }));
}
