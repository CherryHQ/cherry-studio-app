import { StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { EffortBackdropFocus } from '../effort-backdrop-focus';
import type { EffortBackdropProps } from './effort-backdrop.types';

const scrimOpacity = { app: 0.2, keyboard: 0.24 } as const;

export function EffortBackdrop({
  focusFrame,
  progress,
  scrimColor,
  variant,
  testID,
}: EffortBackdropProps) {
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: progress.value * scrimOpacity[variant],
  }));

  return (
    <>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: scrimColor }, scrimStyle]}
      />
      <EffortBackdropFocus testID={testID} focusFrame={focusFrame} progress={progress} />
    </>
  );
}
