import { GlassLensFrame } from './glass-lens-frame/glass-lens-frame';
import type { GlassLensProps } from './glass-lens.types';

/**
 * Shared Skia SkSL Liquid Glass lens overlay for transient interactive magnification,
 * edge refraction, and chromatic dispersion.
 */
export function GlassLens(props: GlassLensProps) {
  return <GlassLensFrame {...props} />;
}

export type { GlassLensProps } from './glass-lens.types';
export {
  getGlassLensEffect,
  GLASS_LENS_BLEED_X,
  GLASS_LENS_BLEED_Y,
  GLASS_LENS_DRAW_THRESHOLD,
} from './glass-lens-shader';
export {
  LENS_BLOOM_TIMING,
  LENS_SETTLE_TIMING,
  useGlassLensPhase,
  type GlassLensPhase,
} from './use-glass-lens-phase';
export { useGlassLensSnapshot } from './use-glass-lens-snapshot';
