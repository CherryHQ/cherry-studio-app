import { BlurView } from 'expo-blur';
import { withUniwind } from 'uniwind';

import type { BlurBackdropProps } from './blur-backdrop.types';

const StyledBlurView = withUniwind(BlurView);

export function BlurBackdrop({ pointerEvents = 'none', ...props }: BlurBackdropProps) {
  return <StyledBlurView pointerEvents={pointerEvents} {...props} />;
}
