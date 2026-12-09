import type { SkImage } from '@shopify/react-native-skia';
import type { StyleProp, ViewStyle } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

export type BottomTabBarLensFrameProps = {
  iconSnapshot: SkImage | null;
  lensProgress: SharedValue<number>;
  pillHeight: number;
  pillWidth: number;
  pillX: SharedValue<number>;
  rowHeight: number;
  rowWidth: number;
  showIndicator: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  velocityX: SharedValue<number>;
  velocityStretch: SharedValue<number>;
};
