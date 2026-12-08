import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

export type SurfaceFrameProps = {
  children?: ReactNode;
  className: string;
  cornerRadius: number;
  fallbackOverlayClassName?: string;
  interactive?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  tintClassName?: string;
  tintColor?: string;
};
