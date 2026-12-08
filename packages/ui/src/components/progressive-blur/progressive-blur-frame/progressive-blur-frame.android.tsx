import MaskedView from '@react-native-masked-view/masked-view';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Platform, StyleSheet, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import type { ProgressiveBlurFrameProps } from './progressive-blur-frame.types';

export function ProgressiveBlurFrame({
  androidBlurReductionFactor,
  androidIntensity,
  blurTarget,
  edge,
  maskGradient,
  style,
  testID,
  tint,
}: ProgressiveBlurFrameProps) {
  const isBlurSupported =
    Boolean(blurTarget) && !(Platform.OS === 'android' && Number(Platform.Version) < 31);
  if (!isBlurSupported) {
    return <AndroidProgressiveBlurFallback edge={edge} style={style} testID={testID} />;
  }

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

function AndroidProgressiveBlurFallback({
  edge,
  style,
  testID,
}: Pick<ProgressiveBlurFrameProps, 'edge' | 'style' | 'testID'>) {
  const { backgroundColor } = useResolveClassNames('bg-background');
  const { backgroundColor: clearBackgroundColor } = useResolveClassNames('bg-background/0');
  if (backgroundColor == null || clearBackgroundColor == null) return null;

  return (
    <LinearGradient
      colors={
        edge === 'top'
          ? [backgroundColor, backgroundColor, clearBackgroundColor]
          : [clearBackgroundColor, backgroundColor, backgroundColor]
      }
      locations={edge === 'top' ? [0, 0.62, 1] : [0, 0.38, 1]}
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, style]}
      testID={testID}
    />
  );
}
