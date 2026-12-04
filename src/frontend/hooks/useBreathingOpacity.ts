import { duration, easing } from '@cherrystudio/ui/motion';
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import {
  cancelAnimation,
  ReduceMotion,
  useReducedMotion,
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
  const initialReducedMotion = useReducedMotion();
  const hasNativeRead = typeof AccessibilityInfo?.isReduceMotionEnabled === 'function';
  // Reanimated's startup snapshot can be stale while the native read is pending.
  const [reduceMotion, setReduceMotion] = useState(() =>
    hasNativeRead ? true : Boolean(initialReducedMotion),
  );
  const opacity = useSharedValue(restingOpacity);

  useEffect(() => {
    let isCurrent = true;
    let hasReceivedChange = false;
    const subscription = AccessibilityInfo?.addEventListener?.('reduceMotionChanged', (enabled) => {
      if (!isCurrent) return;
      hasReceivedChange = true;
      setReduceMotion(enabled);
    });
    if (hasNativeRead) {
      void AccessibilityInfo.isReduceMotionEnabled().then(
        (enabled) => {
          if (isCurrent && !hasReceivedChange) setReduceMotion(enabled);
        },
        () => {
          if (isCurrent && !hasReceivedChange) setReduceMotion(Boolean(initialReducedMotion));
        },
      );
    }
    return () => {
      isCurrent = false;
      subscription?.remove();
    };
  }, [hasNativeRead, initialReducedMotion]);

  useEffect(() => {
    // The live preference gates the animation. Reanimated's system default can retain the startup value.
    if (active && !reduceMotion) {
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
        reduceMotion
          ? restingOpacity
          : withTiming(restingOpacity, {
              duration: duration.fast,
              reduceMotion: ReduceMotion.Never,
            }),
      );
    }
    return () => cancelAnimation(opacity);
  }, [active, durationMs, maxOpacity, minOpacity, opacity, reduceMotion, restingOpacity]);

  return opacity;
}
