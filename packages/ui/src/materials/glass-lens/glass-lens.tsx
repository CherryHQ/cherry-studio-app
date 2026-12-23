import { GlassLensFrame } from './glass-lens-frame/glass-lens-frame';
import type { GlassLensProps } from './glass-lens.types';

/**
 * Shared Skia SkSL Liquid Glass lens overlay for transient interactive magnification,
 * edge refraction, and chromatic dispersion.
 */
export function GlassLens(props: GlassLensProps) {
  return <GlassLensFrame {...props} />;
}
