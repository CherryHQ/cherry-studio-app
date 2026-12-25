import { type ReactNode, useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { ambientMotion, duration, easing, spring } from '../../../motion';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { Profile } from '../../profile';
import { TactilePressable } from '../../tactile-pressable';

const HERO_VARIANTS = {
  entry: 104,
  result: 112,
  working: 116,
} as const;

const haloResetMotion = { duration: duration.fast, easing: easing.settle };
const haloPulseMotion = { duration: ambientMotion.pulseDuration, easing: easing.inOut };

export type AgentCreationHeroVariant = keyof typeof HERO_VARIANTS;

export type AgentCreationHeroProps = {
  accessibilityLabel?: string;
  haloActive?: boolean;
  onPress?: () => void;
  popTrigger?: number;
  renderAvatar: (size: number) => ReactNode;
  showEditBadge?: boolean;
  testID?: string;
  variant?: AgentCreationHeroVariant;
};

/**
 * Centered Agent hero avatar stage with optional UI-thread breathing halo rings
 * and tactile pop spring when switching presets, degrading under Reduce Motion.
 */
export function AgentCreationHero({
  accessibilityLabel,
  haloActive = false,
  onPress,
  popTrigger = 0,
  renderAvatar,
  showEditBadge = false,
  testID,
  variant = 'entry',
}: AgentCreationHeroProps) {
  const reducedMotion = useLiveReducedMotion();
  const haloProgress = useSharedValue(0);
  const avatarScale = useSharedValue(1);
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

  useEffect(() => {
    if (popTrigger <= 0 || reducedMotion) return;
    avatarScale.set(0.93);
    avatarScale.set(withSpring(1, spring.morph));
  }, [avatarScale, popTrigger, reducedMotion]);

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

  const avatarContainerStyle = useAnimatedStyle(() => ({
    transform: [{ scale: avatarScale.get() }],
  }));

  const stageSize = size + 28;
  const ringSize = size + 16;
  const avatarNode = showEditBadge ? (
    <Profile.EditableAvatar>{renderAvatar(size)}</Profile.EditableAvatar>
  ) : (
    renderAvatar(size)
  );

  const core = (
    <View className="items-center justify-center" style={{ height: stageSize, width: stageSize }}>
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
      <Animated.View style={avatarContainerStyle}>{avatarNode}</Animated.View>
    </View>
  );

  if (!onPress) {
    return (
      <View className="items-center" testID={testID}>
        {core}
      </View>
    );
  }

  return (
    <TactilePressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onPress}
      testID={testID}
    >
      <View className="items-center">{core}</View>
    </TactilePressable>
  );
}
