import { spring } from '@cherrystudio/ui/motion';
import { useLayoutEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import type { RealtimeVoiceModule } from '@/shared/contracts/voice';

const BAR_WEIGHTS = [0.22, 0.35, 0.55, 0.8, 0.52, 0.7, 0.95, 0.68, 0.85, 0.58, 0.4, 0.28];

function RealtimeBar({ level, weight }: { level: SharedValue<number>; weight: number }) {
  const style = useAnimatedStyle(() => ({
    transform: [{ scaleY: 0.15 + level.get() * weight * 0.85 }],
  }));
  return <Animated.View className="h-6 w-0.5 rounded-full bg-foreground" style={style} />;
}

/** The two halves follow capture and playback on the UI thread. Reduced Motion keeps a static mark. */
export function RealtimeVoiceVisualizer({
  realtime,
}: {
  realtime: Pick<RealtimeVoiceModule, 'getLevels' | 'subscribeLevels'>;
}) {
  const reducedMotion = useReducedMotion();
  const input = useSharedValue(0);
  const output = useSharedValue(0);
  useLayoutEffect(() => {
    if (reducedMotion) return;
    const update = (levels: ReturnType<typeof realtime.getLevels>) => {
      input.set(withSpring(Math.min(1, levels.input * 3), spring.morph));
      output.set(withSpring(Math.min(1, levels.output * 3), spring.morph));
    };
    update(realtime.getLevels());
    return realtime.subscribeLevels(update);
  }, [input, output, realtime, reducedMotion]);
  return (
    <View
      className="h-7 flex-row items-center justify-center gap-0.5"
      aria-hidden
      testID="realtime-audio-visualizer"
    >
      {Object.entries({ input, output }).map(([side, level]) =>
        BAR_WEIGHTS.map((weight) =>
          reducedMotion ? (
            <View
              key={side + weight}
              className="w-0.5 rounded-full bg-foreground"
              style={{ height: 4 + weight * 9 }}
            />
          ) : (
            <RealtimeBar key={side + weight} level={level} weight={weight} />
          ),
        ),
      )}
    </View>
  );
}
