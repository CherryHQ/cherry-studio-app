import type { BlurTint, BlurViewProps } from 'expo-blur';

export type BlurBackdropTint = BlurTint;
export type BlurBackdropProps = Omit<BlurViewProps, 'blurMethod' | 'experimentalBlurMethod'> & {
  className?: string;
};
