import { type ReactNode, useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { ambientMotion, duration, easing } from '../../../motion';
import { useLiveReducedMotion } from '../../../motion-preferences';

const HERO_VARIANTS = {
  result: 112,
  working: 116,
} as const;

const haloResetMotion = { duration: duration.fast, easing: easing.settle };
const haloPulseMotion = { duration: ambientMotion.pulseDuration, easing: easing.inOut };

export type AgentCreationHeroVariant = keyof typeof HERO_VARIANTS;

export type AgentCreationHeroProps = {
  haloActive?: boolean;
  renderAvatar: (size: number) => ReactNode;
  variant: AgentCreationHeroVariant;
};

export function AgentCreationHero({
  haloActive = false,
  renderAvatar,
  variant,
}: AgentCreationHeroProps) {
  const reducedMotion = useLiveReducedMotion();
  const haloProgress = useSharedValue(0);
  const size = HERO_VARIANTS[variant];

  useEffect(() => {
    if (!haloActive || reducedMotion) {
      cancelAnimation(haloProgress);
      haloProgress.set(withTiming(0, haloResetMotion));
      return;
    }

    haloProgress.set(
      withRepeat(
        withSequence(withTiming(1, haloPulseMotion), withTiming(0, haloPulseMotion)),
        -1,
        false,
      ),
    );

    return () => {
      cancelAnimation(haloProgress);
    };
  }, [haloActive, haloProgress, reducedMotion]);

  const outerRingStyle = useAnimatedStyle(() => {
    const p = haloProgress.get();
    return {
      opacity: haloActive ? 0.35 + p * 0.45 : 0,
      transform: [{ scale: 1.06 + p * 0.14 }],
    };
  });

  const innerRingStyle = useAnimatedStyle(() => {
    const p = haloProgress.get();
    return {
      opacity: haloActive ? 0.5 + (1 - p) * 0.35 : 0,
      transform: [{ scale: 1.02 + (1 - p) * 0.08 }],
    };
  });

  const stageSize = size + 28;
  const ringSize = size + 16;
  return (
    <View
      className="items-center justify-center self-center"
      style={{ height: stageSize, width: stageSize }}
    >
      <Animated.View
        pointerEvents="none"
        className="absolute rounded-full border border-primary/20 bg-primary/10"
        style={[{ height: ringSize, width: ringSize }, outerRingStyle]}
      />
      <Animated.View
        pointerEvents="none"
        className="absolute rounded-full border border-primary/20 bg-primary/10"
        style={[{ height: size + 8, width: size + 8 }, innerRingStyle]}
      />
      {renderAvatar(size)}
    </View>
  );
}
