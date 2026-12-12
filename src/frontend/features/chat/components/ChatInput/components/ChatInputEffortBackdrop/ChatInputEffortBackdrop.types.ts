import type { BlurBackdropTint } from '@cherrystudio/ui/materials';
import type { SharedValue } from 'react-native-reanimated';

export type ChatInputEffortBackdropProps = {
  /** Focus bounds in this backdrop window's coordinates, including the fade edges. Android only. */
  focusFrame: { height: number; top: number } | null;
  progress: SharedValue<number>;
  scrimColor: string;
  tint?: BlurBackdropTint;
  variant: 'app' | 'keyboard';
};
