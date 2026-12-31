import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { type NativeSyntheticEvent, Platform, type StyleProp, type ViewStyle } from 'react-native';

import type { SystemIntegrationNativeModule } from './types';

export type SystemBarRegion = {
  side: 'left' | 'right' | 'none';
  offset: number;
  width: number;
  top: number;
  bottom: number;
};

type SystemBarLayoutProps = {
  onBarLayout: (event: NativeSyntheticEvent<SystemBarRegion>) => void;
  style: StyleProp<ViewStyle>;
  pointerEvents: 'none';
};

export const SystemBarLayoutView =
  Platform.OS === 'ios' &&
  requireOptionalNativeModule<SystemIntegrationNativeModule>('SystemIntegration')
    ?.supportsSystemBarLayout
    ? requireNativeView<SystemBarLayoutProps>('SystemIntegration')
    : null;
