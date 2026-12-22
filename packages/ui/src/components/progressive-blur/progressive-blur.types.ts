import type { PropsWithChildren } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

export type ProgressiveBlurEdge = 'top' | 'bottom';

export type ProgressiveBlurEffectStyle = 'soft' | 'hard' | 'automatic' | 'none';

export type ProgressiveBlurSurface = 'background' | 'chat-background' | 'sidebar' | 'popover';

export type ProgressiveBlurTintStrength = 'none' | 'subtle' | 'regular' | 'strong';

export type ProgressiveBlurScopeProps = PropsWithChildren<{
  /** Optional explicit backdrop identifier; defaults to a stable React `useId()`. */
  backdropId?: string;
  /** Disables native backdrop recording and sampling while covered. Defaults to `true`. */
  enabled?: boolean;
}>;

export type ProgressiveBlurProps = {
  /** Anchored edge where blur is strongest; fades to clear toward the opposite edge. */
  edge: ProgressiveBlurEdge;
  /** Optional explicit backdrop identifier; defaults to the enclosing `ProgressiveBlur.Scope`. */
  backdropId?: string;
  /**
   * Fraction of the container from the anchored edge held near peak strength before
   * easing smoothly to clear at the opposite edge. Defaults to `0.48`.
   */
  solidFraction?: number;
  /** Semantic surface matched by the subtle optical tint and non-GPU fallback gradient. */
  surface?: ProgressiveBlurSurface;
  /** Optical surface tint strength blended with Android GPU blur. Defaults to `'regular'`. */
  tintStrength?: ProgressiveBlurTintStrength;
  /** Maximum Android GPU Gaussian blur radius in dp at the anchored edge. Defaults to `24`. */
  androidBlurRadius?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export type ProgressiveBlurTargetProps = PropsWithChildren<{
  /** Optional explicit backdrop identifier; defaults to the enclosing `ProgressiveBlur.Scope`. */
  backdropId?: string;
  /**
   * iOS 26+ only: binds this target's primary vertical `UIScrollView` to the hosting
   * `UIViewController` top edge (`setContentScrollView(_:for:.top)` + `UIScrollEdgeEffect`)
   * so transparent native navigation bars render Apple's native variable blur.
   */
  navigationBarTopEdge?: ProgressiveBlurEffectStyle;
  className?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}>;

export type ProgressiveBlurEdgeContainerProps = PropsWithChildren<{
  /** Edge of the scrolling target overlaid by these floating controls. */
  edge: ProgressiveBlurEdge;
  /** Optional explicit backdrop identifier; defaults to the enclosing `ProgressiveBlur.Scope`. */
  backdropId?: string;
  /** Official iOS 26 `UIScrollEdgeEffect.Style`. Defaults to `'soft'`. */
  effectStyle?: ProgressiveBlurEffectStyle;
  enabled?: boolean;
  className?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}>;
