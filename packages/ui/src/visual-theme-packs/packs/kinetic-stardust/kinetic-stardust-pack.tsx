import { createStandardShaderPack } from '../../engine/create-standard-shader-pack';
import {
  KINETIC_STARDUST_APPROVAL_SKSL,
  KINETIC_STARDUST_COMPOSER_SKSL,
  KINETIC_STARDUST_SHADER_IDS,
  KINETIC_STARDUST_VOICE_SKSL,
} from './shaders';

const built = createStandardShaderPack({
  id: 'kinetic-stardust',
  // Preserve 1x pixel density on crisp procedural micro-dot slots; backdrop still scales to 0.5x.
  resolutionScale: 1,
  shaderIds: KINETIC_STARDUST_SHADER_IDS,
  shaders: {
    approval: KINETIC_STARDUST_APPROVAL_SKSL,
    composer: KINETIC_STARDUST_COMPOSER_SKSL,
    voice: KINETIC_STARDUST_VOICE_SKSL,
  },
  testIdPrefix: 'kinetic-stardust',
  thinkingPalette: {
    dark: {
      core: [0.82, 0.94, 1.0, 1.0],
      halo: [0.42, 0.72, 1.0, 1.0],
      ring: [0.68, 0.9, 1.0, 1.0],
      ringSecondary: [0.32, 0.58, 0.96, 1.0],
    },
    light: {
      core: [0.14, 0.36, 0.82, 1.0],
      halo: [0.36, 0.62, 0.94, 1.0],
      ring: [0.14, 0.36, 0.82, 1.0],
      ringSecondary: [0.44, 0.68, 0.96, 1.0],
    },
  },
});

export const areKineticStardustShadersCached = built.areShadersCached;
export const prewarmKineticStardustShaders = built.prewarm;
export const kineticStardustVisualThemePack = built.pack;
