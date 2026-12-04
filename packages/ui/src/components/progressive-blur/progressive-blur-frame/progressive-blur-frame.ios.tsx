import { BlurView } from 'expo-blur';
import { StyleSheet, View } from 'react-native';

import type { ProgressiveBlurFrameProps } from './progressive-blur-frame.types';

export function ProgressiveBlurFrame({
  edge,
  iosBands,
  style,
  testID,
  tint,
}: ProgressiveBlurFrameProps) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, style]} testID={testID}>
      {iosBands.map(({ ratio, intensity }) => (
        <BlurView
          key={ratio}
          intensity={intensity}
          tint={tint}
          style={{
            height: `${ratio * 100}%`,
            left: 0,
            position: 'absolute',
            right: 0,
            ...(edge === 'top' ? { top: 0 } : { bottom: 0 }),
          }}
        />
      ))}
    </View>
  );
}
