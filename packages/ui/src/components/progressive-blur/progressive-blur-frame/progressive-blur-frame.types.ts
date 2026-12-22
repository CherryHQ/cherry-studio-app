import type { StyleProp, ViewStyle } from 'react-native';

import type { ProgressiveBlurEdge } from '../progressive-blur.types';

export type ProgressiveBlurGradientStops = readonly [
  string,
  string,
  string,
  string,
  string,
  string,
];

export type ProgressiveBlurFrameProps = {
  backdropId?: string;
  blurRadius: number;
  edge: ProgressiveBlurEdge;
  fallbackSurfaceStops: ProgressiveBlurGradientStops;
  maskGradient: string;
  solidFraction: number;
  style?: StyleProp<ViewStyle>;
  surfaceClassName: string;
  testID?: string;
  tintOpacity: number;
};
