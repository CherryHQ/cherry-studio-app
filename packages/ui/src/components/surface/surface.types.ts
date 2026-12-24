import type { ReactNode } from 'react';
import type { StyleProp, ViewProps, ViewStyle } from 'react-native';

export type SurfaceMaterial = 'frosted' | 'clear' | 'tinted';
export type SurfaceBackdropSampling = 'scoped' | 'active';

export type SurfaceProps = {
  backdropSampling?: SurfaceBackdropSampling;
  children?: ReactNode;
  className?: string;
  interactive?: boolean;
  material?: SurfaceMaterial;
  shape?: SurfaceShape;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  tone?: SurfaceTone;
};

export type SurfaceGroupProps = {
  children?: ReactNode;
  className?: string;
  pointerEvents?: ViewProps['pointerEvents'];
  spacing?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export type SurfaceShape = 'card' | 'circle' | 'pill' | 'rounded';
export type SurfaceTone = 'chrome' | 'default' | 'popover' | 'popover-tinted';
