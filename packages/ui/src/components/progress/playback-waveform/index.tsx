import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { useAmbientMotion } from '../../../motion-preferences';
import { easing } from '../../../motion/tokens';

const BAR_SPECS = [
  { id: 'left', delay: 0, duration: 480, min: 0.35, max: 0.9, rest: 0.32, staticActive: 0.6 },
  { id: 'center', delay: 140, duration: 600, min: 0.45, max: 1.0, rest: 0.38, staticActive: 1.0 },
  { id: 'right', delay: 80, duration: 520, min: 0.3, max: 0.85, rest: 0.32, staticActive: 0.72 },
] as const;

/** Audio activity, independent of playback position. Paused bars rest lower than a static playing state. */
function WaveformBar({ playing, spec }: { playing: boolean; spec: (typeof BAR_SPECS)[number] }) {
  const active = useAmbientMotion(playing);
  const targetStatic = playing ? spec.staticActive : spec.rest;
  const scaleY = useSharedValue<number>(targetStatic);

  useEffect(() => {
    if (active) {
      scaleY.set(spec.min);
      scaleY.set(
        withDelay(
          spec.delay,
          withRepeat(
            withSequence(
              withTiming(spec.max, { duration: spec.duration, easing: easing.inOut }),
              withTiming(spec.min, { duration: spec.duration, easing: easing.inOut }),
            ),
            -1,
            false,
          ),
        ),
      );
      return () => {
        cancelAnimation(scaleY);
      };
    }

    cancelAnimation(scaleY);
    scaleY.set(targetStatic);
    return undefined;
  }, [active, scaleY, spec, targetStatic]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scaleY: scaleY.get() }],
  }));

  return (
    <Animated.View
      className={`h-3.5 w-0.75 rounded-full ${playing ? 'bg-primary' : 'bg-muted-foreground'}`}
      style={animatedStyle}
    />
  );
}

/** Compact three-bar indicator reflecting active reading vs paused silence. */
export type PlaybackWaveformProps = { playing: boolean; testID?: string };
export function PlaybackWaveform({ playing, testID }: PlaybackWaveformProps) {
  return (
    <View
      accessibilityElementsHidden
      className="h-3.5 w-4 flex-row items-center justify-center gap-0.5"
      importantForAccessibility="no-hide-descendants"
      testID={testID}
    >
      {BAR_SPECS.map((spec) => (
        <WaveformBar key={spec.id} playing={playing} spec={spec} />
      ))}
    </View>
  );
}
