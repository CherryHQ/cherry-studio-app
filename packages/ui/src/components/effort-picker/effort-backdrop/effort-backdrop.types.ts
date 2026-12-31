import type { SharedValue } from 'react-native-reanimated';

import type { BlurBackdropTint } from '../../../materials/blur-backdrop';

export type EffortBackdropProps = {
  /** Focus bounds in this backdrop window's coordinates, including the fade edges. Android only. */
  focusFrame: { height: number; top: number } | null;
  progress: SharedValue<number>;
  scrimColor: string;
  testID: string;
  tint?: BlurBackdropTint;
  variant: 'app' | 'keyboard';
};
