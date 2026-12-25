import { View } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';

import { EdgeScrim } from '../../../materials/edge-scrim';
import { computeMonochromeBarScale } from '../voice-audio-envelope';
import type { VoiceVisualRendererProps } from '../voice-visualizer.types';

const BAR_COUNT = 24;
const BAR_INDICES = Array.from({ length: BAR_COUNT }, (_, index) => index);
const BACKDROP_LOCATIONS = [0, 0.38, 1] as const;

function MonochromeWaveformBar({
  audioLevel,
  audioPeak,
  barHeight,
  index,
  phaseCode,
  presence,
  reducedMotion,
  time,
}: {
  audioLevel: SharedValue<number>;
  audioPeak: SharedValue<number>;
  barHeight: number;
  index: number;
  phaseCode: SharedValue<number>;
  presence: SharedValue<number>;
  reducedMotion: boolean;
  time: SharedValue<number>;
}) {
  const animatedStyle = useAnimatedStyle(() => {
    const scale = computeMonochromeBarScale({
      audioLevel: audioLevel.get(),
      audioPeak: audioPeak.get(),
      count: BAR_COUNT,
      index,
      phaseCode: phaseCode.get(),
      reducedMotion,
      time: time.get(),
    });
    return {
      opacity: presence.get() * (0.28 + 0.72 * scale),
      transform: [{ scaleY: scale }],
    };
  });

  return (
    <Animated.View
      className="w-0.75 rounded-full bg-foreground"
      style={[{ height: barHeight }, animatedStyle]}
    />
  );
}

/**
 * Default monochrome-first universal voice renderer matching DESIGN.md across iOS and Android
 * with zero Skia dependencies and full UI-thread animation.
 */
export function DefaultMonochromeVoiceRenderer({
  audioLevel,
  audioPeak,
  height,
  phaseCode,
  placement,
  presence,
  reducedMotion,
  time,
  tokens,
  clearBackground,
}: VoiceVisualRendererProps & { clearBackground?: string }) {
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: presence.get() * 0.94,
  }));

  if (placement === 'backdrop') {
    const solid = tokens.background;
    const clear = clearBackground ?? solid;
    return (
      <Animated.View className="absolute inset-0" pointerEvents="none" style={backdropStyle}>
        {solid && clear ? (
          <EdgeScrim
            className="absolute inset-0"
            colors={[clear, solid, solid]}
            direction="top-to-bottom"
            locations={BACKDROP_LOCATIONS}
          />
        ) : null}
      </Animated.View>
    );
  }

  const barHeight = Math.min(84, Math.max(20, height - 16));

  return (
    <View
      accessibilityElementsHidden
      className="w-full items-center justify-center"
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ height }}
    >
      <View className="absolute h-px w-48 bg-border/60" />
      <View className="flex-row items-center justify-center gap-1.5">
        {BAR_INDICES.map((index) => (
          <MonochromeWaveformBar
            key={index}
            audioLevel={audioLevel}
            audioPeak={audioPeak}
            barHeight={barHeight}
            index={index}
            phaseCode={phaseCode}
            presence={presence}
            reducedMotion={reducedMotion}
            time={time}
          />
        ))}
      </View>
    </View>
  );
}
