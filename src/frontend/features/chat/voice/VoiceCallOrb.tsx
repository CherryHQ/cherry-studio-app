import { ambientMotion, duration, easing } from '@cherrystudio/ui/motion';
import { useAmbientMotion } from '@cherrystudio/ui/motion-preferences';
import { useLayoutEffect } from 'react';
import { Pressable } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import type { VoiceCallPhase } from '@/shared/contracts/voice';

const settleMotion = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;

export function VoiceCallOrb({
  phase,
  level,
  interruptLabel,
  onInterrupt,
}: {
  phase: VoiceCallPhase;
  level: SharedValue<number>;
  interruptLabel: string;
  onInterrupt: () => void;
}) {
  const canInterrupt = phase === 'speaking' || phase === 'thinking';
  const canAnimate = useAmbientMotion(true);
  const isListening = canAnimate && phase === 'listening';
  const isSpeaking = phase === 'speaking';
  const isBreathing = canAnimate && (canInterrupt || phase === 'connecting');
  const breath = useSharedValue(0);

  // Pending phases breathe slowly. Speech gets a tighter pulse, while listening
  // hands the halo over to the microphone. The shared value settles from its current position.
  useLayoutEffect(() => {
    if (isBreathing) {
      const pulse = {
        duration: isSpeaking ? ambientMotion.pulseDuration * 0.65 : ambientMotion.pulseDuration,
        easing: easing.inOut,
        reduceMotion: ReduceMotion.Never,
      };
      breath.set(
        withRepeat(
          withSequence(withTiming(isSpeaking ? 1 : 0.6, pulse), withTiming(0, pulse)),
          -1,
          false,
          undefined,
          ReduceMotion.Never,
        ),
      );
    } else {
      breath.set(canAnimate ? withTiming(0, settleMotion) : 0);
    }
    return () => cancelAnimation(breath);
  }, [breath, canAnimate, isBreathing, isSpeaking]);

  const coreStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + breath.get() * 0.045 }],
  }));
  const innerHaloStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + breath.get() * 0.055 }],
  }));
  const inputScale = useDerivedValue(() =>
    canAnimate ? withTiming(isListening ? level.get() * 0.12 : 0, settleMotion) : 0,
  );
  const haloStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + inputScale.get() + breath.get() * 0.08 }],
  }));

  return (
    <Pressable
      accessibilityLabel={canInterrupt ? interruptLabel : undefined}
      accessibilityRole={canInterrupt ? 'button' : undefined}
      accessible={canInterrupt}
      className="aspect-square w-full items-center justify-center rounded-full active:opacity-80"
      disabled={!canInterrupt}
      onPress={onInterrupt}
      testID="voice-call-orb"
    >
      <Animated.View
        className="absolute size-10/12 rounded-full border border-border-strong bg-primary/15"
        pointerEvents="none"
        style={haloStyle}
      />
      <Animated.View
        className="absolute size-8/12 rounded-full bg-secondary"
        pointerEvents="none"
        style={innerHaloStyle}
      />
      <Animated.View
        className="size-1/2 rounded-full bg-foreground"
        pointerEvents="none"
        style={coreStyle}
      />
    </Pressable>
  );
}
