import type { VisualColorScheme } from '../../../visual-theme-contract';

export type Float4 = readonly [number, number, number, number];

export type LivingLightPalette = Readonly<{
  amber: Float4;
  c1: Float4;
  c2: Float4;
  c3: Float4;
  c4: Float4;
  core: Float4;
  emerald: Float4;
  orbBase: Float4;
}>;

/**
 * Calibrated numeric RGBA uniforms for Living Light optical shaders (dark/light tuned).
 * Stored as numeric GPU uniforms rather than UI hex literals.
 */
export const LIVING_LIGHT_PALETTES: Record<VisualColorScheme, LivingLightPalette> = {
  dark: {
    amber: [1.0, 0.745, 0.361, 1.0],
    c1: [0.259, 0.522, 0.957, 1.0],
    c2: [0.608, 0.42, 1.0, 1.0],
    c3: [1.0, 0.42, 0.616, 1.0],
    c4: [0.22, 0.878, 0.91, 1.0],
    core: [1.0, 1.0, 1.0, 1.0],
    emerald: [0.204, 0.827, 0.6, 1.0],
    orbBase: [0.063, 0.082, 0.141, 1.0],
  },
  light: {
    amber: [0.961, 0.62, 0.043, 1.0],
    c1: [0.231, 0.471, 0.906, 1.0],
    c2: [0.541, 0.361, 0.965, 1.0],
    c3: [0.949, 0.333, 0.553, 1.0],
    c4: [0.094, 0.722, 0.784, 1.0],
    core: [1.0, 1.0, 1.0, 1.0],
    emerald: [0.063, 0.725, 0.506, 1.0],
    orbBase: [0.929, 0.949, 1.0, 1.0],
  },
};
