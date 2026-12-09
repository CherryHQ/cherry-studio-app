import { useEffect, useMemo } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { ambientMotion, easing } from '../../motion';
import { useAppForeground } from '../../motion-preferences';

export type ThinkingOrbFloat4 = readonly [number, number, number, number];

export type ThinkingOrbPalette = Readonly<{
  core: ThinkingOrbFloat4;
  halo: ThinkingOrbFloat4;
  ring: ThinkingOrbFloat4;
  ringSecondary: ThinkingOrbFloat4;
}>;

const ORB_SIZE = 22;
const STATIC_PULSE = 0.5;
const STATIC_ORBIT_TURNS = 0.18;

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value * 255)));
}

function float4ToRgba(tuple: ThinkingOrbFloat4, alphaScale = 1): string {
  const [r, g, b, a] = tuple;
  const alpha = Math.max(0, Math.min(1, a * alphaScale));
  return `rgba(${clampChannel(r)}, ${clampChannel(g)}, ${clampChannel(b)}, ${Number(alpha.toFixed(3))})`;
}

/**
 * Zero-Skia concentric orbital indicator driven exclusively by GPU-composited Reanimated
 * `transform` and `opacity` properties so scrolling lists never mount a Skia `<Canvas>` per row.
 */
// Motion: concentric halo pulse + linear orbital spin via GPU-composited transforms;
// gated by foreground state, Reduce Motion, and scroll/paused state, snapping statically when idle.
export function ReanimatedThinkingOrb({
  mode,
  palette,
  paused,
  reducedMotion,
  testID,
}: {
  mode: 'pending' | 'reasoning';
  palette: ThinkingOrbPalette;
  paused: boolean;
  reducedMotion: boolean;
  testID?: string;
}) {
  const isForeground = useAppForeground();
  const canAnimate = !paused && !reducedMotion && isForeground;
  const pulse = useSharedValue(STATIC_PULSE);
  const orbit = useSharedValue(STATIC_ORBIT_TURNS);

  const colors = useMemo(
    () => ({
      coreStyle: {
        backgroundColor: float4ToRgba(palette.core),
      } satisfies ViewStyle,
      haloStyle: {
        backgroundColor: float4ToRgba(palette.halo, 0.34),
      } satisfies ViewStyle,
      ringStyle: {
        borderBottomColor: 'transparent',
        borderLeftColor: 'transparent',
        borderRightColor: float4ToRgba(palette.ringSecondary, 0.78),
        borderTopColor: float4ToRgba(palette.ring, 0.96),
      } satisfies ViewStyle,
    }),
    [palette],
  );

  useEffect(() => {
    if (!canAnimate) {
      cancelAnimation(pulse);
      cancelAnimation(orbit);
      pulse.set(STATIC_PULSE);
      orbit.set(STATIC_ORBIT_TURNS);
      return;
    }

    const pulseMs =
      mode === 'reasoning'
        ? Math.round(ambientMotion.pulseDuration * 0.85)
        : ambientMotion.pulseDuration;
    const orbitMs =
      mode === 'reasoning'
        ? Math.round(ambientMotion.shimmerDuration * 0.78)
        : ambientMotion.shimmerDuration;

    pulse.set(0);
    pulse.set(
      withRepeat(
        withTiming(1, {
          duration: pulseMs,
          easing: easing.inOut,
          reduceMotion: ReduceMotion.Never,
        }),
        -1,
        true,
        undefined,
        ReduceMotion.Never,
      ),
    );

    orbit.set(0);
    orbit.set(
      withRepeat(
        withTiming(1, {
          duration: orbitMs,
          easing: easing.linear,
          reduceMotion: ReduceMotion.Never,
        }),
        -1,
        false,
        undefined,
        ReduceMotion.Never,
      ),
    );

    return () => {
      cancelAnimation(pulse);
      cancelAnimation(orbit);
    };
  }, [canAnimate, mode, orbit, pulse]);

  const haloAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const p = pulse.get();
    return {
      opacity: 0.42 + p * 0.48,
      transform: [{ scale: 0.84 + p * 0.24 }],
    };
  });

  const ringAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const deg = orbit.get() * 360;
    return {
      opacity: mode === 'reasoning' ? 0.96 : 0.82,
      transform: [{ rotate: `${deg}deg` }],
    };
  });

  const coreAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const p = pulse.get();
    return {
      opacity: 0.85 + p * 0.15,
      transform: [{ scale: 0.9 + p * 0.18 }],
    };
  });

  return (
    <View pointerEvents="none" style={styles.container} testID={testID}>
      <Animated.View
        className="absolute rounded-full"
        style={[styles.halo, colors.haloStyle, haloAnimatedStyle]}
      />
      <Animated.View
        className="absolute rounded-full"
        style={[styles.ring, colors.ringStyle, ringAnimatedStyle]}
      />
      <Animated.View
        className="absolute rounded-full"
        style={[styles.core, colors.coreStyle, coreAnimatedStyle]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    height: ORB_SIZE,
    justifyContent: 'center',
    width: ORB_SIZE,
  },
  core: {
    height: 7,
    width: 7,
  },
  halo: {
    height: 20,
    width: 20,
  },
  ring: {
    borderWidth: 1.5,
    height: 16,
    width: 16,
  },
});
