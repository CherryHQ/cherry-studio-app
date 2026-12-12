import { BlurBackdrop } from '@cherrystudio/ui/materials';
import { StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useUniwind } from 'uniwind';

import type { ChatInputEffortBackdropProps } from './ChatInputEffortBackdrop.types';

const blurIntensity = 30;
const scrimOpacity = { app: 0.07, keyboard: 0.08 } as const;

export function ChatInputEffortBackdrop({
  progress,
  scrimColor,
  tint,
  variant,
}: ChatInputEffortBackdropProps) {
  const { theme } = useUniwind();
  const blurTint = tint ?? (theme === 'dark' ? 'dark' : 'light');
  // Changing intensity rebuilt the native blur and dropped a frame on each transition.
  // Keep intensity fixed and fade the layers with `progress`.
  const blurStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: progress.value * scrimOpacity[variant],
  }));

  return (
    <>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, blurStyle]}>
        <BlurBackdrop
          intensity={blurIntensity}
          pointerEvents="auto"
          style={StyleSheet.absoluteFill}
          tint={blurTint}
        />
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: scrimColor }, scrimStyle]}
      />
    </>
  );
}
