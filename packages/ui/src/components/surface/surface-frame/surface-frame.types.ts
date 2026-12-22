import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

import type { SurfaceBackdropSampling, SurfaceMaterial } from '../surface.types';

export type SurfaceFrameProps = {
  backdropSampling?: SurfaceBackdropSampling;
  children?: ReactNode;
  className: string;
  cornerRadius: number;
  fallbackOverlayClassName?: string;
  interactive?: boolean;
  material?: SurfaceMaterial;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  tintClassName?: string;
  tintColor?: string;
};
