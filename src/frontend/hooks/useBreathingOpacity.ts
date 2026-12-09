import { duration, easing } from '@cherrystudio/ui/motion';
import { useAmbientMotion } from '@cherrystudio/ui/motion-preferences';
import { useEffect } from 'react';
import {
  cancelAnimation,
  ReduceMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

export function useBreathingOpacity({
  active,
  minOpacity = 0.28,
  maxOpacity = 0.65,
  restingOpacity = 0.28,
  durationMs = 1300,
}: {
  active: boolean;
  minOpacity?: number;
  maxOpacity?: number;
  restingOpacity?: number;
  durationMs?: number;
}) {
  const canAnimate = useAmbientMotion(true);
  const opacity = useSharedValue(restingOpacity);

  useEffect(() => {
    // The live preference gates the animation. Reanimated's system default can retain the startup value.
    if (active && canAnimate) {
      // Begin from the closer end when resting at maxOpacity (e.g. recording dot at 1.0) to avoid a 1-frame dip.
      const startOpacity = restingOpacity === maxOpacity ? maxOpacity : minOpacity;
      const targetOpacity = restingOpacity === maxOpacity ? minOpacity : maxOpacity;
      opacity.set(startOpacity);
      opacity.set(
        withRepeat(
          withTiming(targetOpacity, { duration: durationMs, easing: easing.inOut }),
          -1,
          true,
          undefined,
          ReduceMotion.Never,
        ),
      );
    } else {
      opacity.set(
        canAnimate
          ? withTiming(restingOpacity, {
              duration: duration.fast,
              reduceMotion: ReduceMotion.Never,
            })
          : restingOpacity,
      );
    }
    return () => cancelAnimation(opacity);
  }, [active, canAnimate, durationMs, maxOpacity, minOpacity, opacity, restingOpacity]);

  return opacity;
}
