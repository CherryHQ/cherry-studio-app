import type { GlassLensFrameProps } from './glass-lens-frame.types';

/** Non-native platforms render controls without a Skia GPU lens canvas. */
export function GlassLensFrame(_props: GlassLensFrameProps) {
  return null;
}
