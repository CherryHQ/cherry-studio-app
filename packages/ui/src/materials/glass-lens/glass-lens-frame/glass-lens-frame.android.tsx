import { memo } from 'react';

import { GlassLensCanvas } from '../glass-lens-canvas';
import type { GlassLensFrameProps } from './glass-lens-frame.types';

/** Android GPU-accelerated Skia SkSL Liquid Glass lens overlay. */
export const GlassLensFrame = memo(function GlassLensFrame(props: GlassLensFrameProps) {
  return <GlassLensCanvas {...props} />;
});
