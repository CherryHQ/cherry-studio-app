import { StyleSheet, View } from 'react-native';

import type { ProgressiveBlurFrameProps } from './progressive-blur-frame.types';
import { ProgressiveBlurTintVeil } from './progressive-blur-tint-veil';

/**
 * Extensionless fallback for Web and tooling: applies CSS `backdrop-filter` with an edge mask
 * and layers a soft surface fallback veil underneath.
 */
export function ProgressiveBlurFrame({
  edge,
  fallbackSurfaceStops,
  maskGradient,
  solidFraction,
  style,
  testID,
}: ProgressiveBlurFrameProps) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, style]} testID={testID}>
      <ProgressiveBlurTintVeil
        edge={edge}
        solidFraction={solidFraction}
        stops={fallbackSurfaceStops}
      />
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            backdropFilter: 'blur(16px)',
            maskImage: maskGradient,
            WebkitBackdropFilter: 'blur(16px)',
            WebkitMaskImage: maskGradient,
          } as object,
        ]}
      />
    </View>
  );
}
