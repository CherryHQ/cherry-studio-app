import { createStandardShaderPack } from '../../engine/create-standard-shader-pack';
import {
  SOLAR_AMBER_APPROVAL_SKSL,
  SOLAR_AMBER_COMPOSER_SKSL,
  SOLAR_AMBER_SHADER_IDS,
  SOLAR_AMBER_VOICE_SKSL,
} from './shaders';

const built = createStandardShaderPack({
  id: 'solar-amber',
  shaderIds: SOLAR_AMBER_SHADER_IDS,
  shaders: {
    approval: SOLAR_AMBER_APPROVAL_SKSL,
    composer: SOLAR_AMBER_COMPOSER_SKSL,
    voice: SOLAR_AMBER_VOICE_SKSL,
  },
  testIdPrefix: 'solar-amber',
  thinkingPalette: {
    dark: {
      core: [1.0, 0.94, 0.74, 1.0],
      halo: [0.98, 0.58, 0.14, 1.0],
      ring: [1.0, 0.84, 0.4, 1.0],
      ringSecondary: [0.92, 0.36, 0.08, 1.0],
    },
    light: {
      core: [0.82, 0.4, 0.05, 1.0],
      halo: [0.96, 0.68, 0.22, 1.0],
      ring: [0.86, 0.46, 0.06, 1.0],
      ringSecondary: [0.96, 0.72, 0.22, 1.0],
    },
  },
});

export const areSolarAmberShadersCached = built.areShadersCached;
export const prewarmSolarAmberShaders = built.prewarm;
export const solarAmberVisualThemePack = built.pack;
