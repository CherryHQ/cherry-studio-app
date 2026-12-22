import type { SkImage } from '@shopify/react-native-skia';
import type { SharedValue } from 'react-native-reanimated';

export type GlassLensProps = {
  bleedX?: number;
  bleedY?: number;
  centerX: SharedValue<number>;
  centerY: SharedValue<number>;
  contentHeight: number;
  contentWidth: number;
  cornerRadius?: number;
  dispersion?: number;
  enabled: boolean;
  halfHeight: SharedValue<number>;
  halfWidth: SharedValue<number>;
  lensProgress: SharedValue<number>;
  magnify?: number;
  refract?: number;
  snapshot: SkImage | null;
  testID?: string;
  touchGlow?: SharedValue<number>;
  touchOffsetX?: SharedValue<number>;
  touchOffsetY?: SharedValue<number>;
  velocityX?: SharedValue<number>;
};
