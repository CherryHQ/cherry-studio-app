import { createStandardShaderPack } from '../../engine/create-standard-shader-pack';
import {
  LIQUID_MERCURY_APPROVAL_SKSL,
  LIQUID_MERCURY_COMPOSER_SKSL,
  LIQUID_MERCURY_SHADER_IDS,
  LIQUID_MERCURY_VOICE_SKSL,
} from './shaders';

const built = createStandardShaderPack({
  id: 'liquid-mercury',
  shaderIds: LIQUID_MERCURY_SHADER_IDS,
  shaders: {
    approval: LIQUID_MERCURY_APPROVAL_SKSL,
    composer: LIQUID_MERCURY_COMPOSER_SKSL,
    voice: LIQUID_MERCURY_VOICE_SKSL,
  },
  testIdPrefix: 'liquid-mercury',
  thinkingPalette: {
    dark: {
      core: [0.96, 0.98, 1.0, 1.0],
      halo: [0.58, 0.68, 0.82, 1.0],
      ring: [0.88, 0.92, 0.98, 1.0],
      ringSecondary: [0.46, 0.56, 0.68, 1.0],
    },
    light: {
      core: [0.24, 0.3, 0.4, 1.0],
      halo: [0.52, 0.6, 0.72, 1.0],
      ring: [0.22, 0.28, 0.38, 1.0],
      ringSecondary: [0.58, 0.66, 0.78, 1.0],
    },
  },
});

export const areLiquidMercuryShadersCached = built.areShadersCached;
export const prewarmLiquidMercuryShaders = built.prewarm;
export const liquidMercuryVisualThemePack = built.pack;
