import type { RefObject } from 'react';
import type { StyleProp, ViewInstance, ViewStyle } from 'react-native';

export type ProgressiveBlurEdge = 'top' | 'bottom';

export type ProgressiveBlurBand = {
  /** Band height as a fraction of the container height, in `(0, 1]`. */
  ratio: number;
  /** Per-band iOS `BlurView` intensity. */
  intensity: number;
};

export type ProgressiveBlurProps = {
  /** Anchored edge where blur is strongest; fades to clear toward the opposite edge. */
  edge: ProgressiveBlurEdge;
  /** Android `BlurTargetView` ref sampled by `expo-blur`. Ignored on iOS. */
  blurTarget?: RefObject<ViewInstance | null>;
  /**
   * Fraction of the container from the anchored edge kept at full blur on Android
   * before fading linearly to transparent at the opposite edge. Defaults to `0.62`.
   */
  solidFraction?: number;
  /** Android single-pass `BlurView` intensity. Defaults to `24`. */
  androidIntensity?: number;
  /** Android `BlurView` reduction factor. Defaults to `2`. */
  androidBlurReductionFactor?: number;
  /**
   * iOS stacked progressive blur bands. Defaults to `[1, 0.72, 0.46, 0.22]` at intensity `9`.
   */
  iosBands?: readonly ProgressiveBlurBand[];
  style?: StyleProp<ViewStyle>;
  testID?: string;
};
