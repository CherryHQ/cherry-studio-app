import { BlurView, type BlurViewProps } from 'expo-blur';
import { Platform } from 'react-native';
import { withUniwind } from 'uniwind';

import type { BlurBackdropProps } from './blur-backdrop.types';

const StyledBlurView = withUniwind(BlurView);

export function BlurBackdrop(input: BlurBackdropProps) {
  const {
    blurMethod: _blurMethod,
    experimentalBlurMethod: _experimentalBlurMethod,
    pointerEvents = 'none',
    ...props
  }: BlurViewProps = input;
  const blurMethod =
    Platform.OS === 'android' && props.blurTarget ? 'dimezisBlurViewSdk31Plus' : undefined;
  return <StyledBlurView {...props} blurMethod={blurMethod} pointerEvents={pointerEvents} />;
}

export { BlurTargetView } from 'expo-blur';

export type { BlurBackdropProps, BlurBackdropTint } from './blur-backdrop.types';
