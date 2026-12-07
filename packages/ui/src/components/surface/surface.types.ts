import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

export type SurfaceProps = {
  children?: ReactNode;
  className?: string;
  interactive?: boolean;
  shape?: SurfaceShape;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  tone?: SurfaceTone;
};

export type SurfaceShape = 'card' | 'circle' | 'pill' | 'rounded';
export type SurfaceTone = 'chrome' | 'default' | 'popover' | 'sidebar-accent' | 'sidebar-primary';
