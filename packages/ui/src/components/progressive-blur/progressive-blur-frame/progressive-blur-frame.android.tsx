import MaskedView from '@react-native-masked-view/masked-view';
import { BlurView } from 'expo-blur';
import { StyleSheet, View } from 'react-native';

import type { ProgressiveBlurFrameProps } from './progressive-blur-frame.types';

export function ProgressiveBlurFrame({
  androidBlurReductionFactor,
  androidIntensity,
  blurTarget,
  maskGradient,
  style,
  testID,
  tint,
}: ProgressiveBlurFrameProps) {
  return (
    <MaskedView
      maskElement={
        <View style={[StyleSheet.absoluteFill, { experimental_backgroundImage: maskGradient }]} />
      }
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, style]}
      testID={testID}
    >
      <BlurView
        blurMethod="dimezisBlurViewSdk31Plus"
        blurReductionFactor={androidBlurReductionFactor}
        blurTarget={blurTarget}
        intensity={androidIntensity}
        style={StyleSheet.absoluteFill}
        tint={tint}
      />
    </MaskedView>
  );
}
