import type { BlurTint } from 'expo-blur';
import type { RefObject } from 'react';
import type { StyleProp, ViewInstance, ViewStyle } from 'react-native';

import type { ProgressiveBlurBand, ProgressiveBlurEdge } from '../progressive-blur.types';

export type ProgressiveBlurFrameProps = {
  androidBlurReductionFactor: number;
  androidIntensity: number;
  blurTarget?: RefObject<ViewInstance | null>;
  edge: ProgressiveBlurEdge;
  iosBands: readonly ProgressiveBlurBand[];
  maskGradient: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  tint: BlurTint;
};
