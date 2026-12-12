import { BlurView } from 'expo-blur';
import { Platform } from 'react-native';
import { withUniwind } from 'uniwind';

import type { BlurBackdropProps } from './blur-backdrop.types';

const StyledBlurView = withUniwind(BlurView);

export function BlurBackdrop({ pointerEvents = 'none', ...props }: BlurBackdropProps) {
  const blurMethod =
    Platform.OS === 'android' && props.blurTarget ? 'dimezisBlurViewSdk31Plus' : undefined;
  return <StyledBlurView {...props} blurMethod={blurMethod} pointerEvents={pointerEvents} />;
}
