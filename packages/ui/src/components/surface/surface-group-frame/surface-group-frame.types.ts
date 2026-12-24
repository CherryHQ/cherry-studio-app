import type { ReactNode } from 'react';
import type { StyleProp, ViewProps, ViewStyle } from 'react-native';

export type SurfaceGroupFrameProps = {
  children?: ReactNode;
  className?: string;
  pointerEvents?: ViewProps['pointerEvents'];
  spacing?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};
