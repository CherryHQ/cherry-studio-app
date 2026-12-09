import { createStandardShaderPack } from '../../engine/create-standard-shader-pack';
import {
  KINETIC_STARDUST_APPROVAL_SKSL,
  KINETIC_STARDUST_COMPOSER_SKSL,
  KINETIC_STARDUST_SHADER_IDS,
  KINETIC_STARDUST_THINKING_SKSL,
  KINETIC_STARDUST_VOICE_SKSL,
} from './shaders';

const built = createStandardShaderPack({
  id: 'kinetic-stardust',
  shaderIds: KINETIC_STARDUST_SHADER_IDS,
  shaders: {
    approval: KINETIC_STARDUST_APPROVAL_SKSL,
    composer: KINETIC_STARDUST_COMPOSER_SKSL,
    thinking: KINETIC_STARDUST_THINKING_SKSL,
    voice: KINETIC_STARDUST_VOICE_SKSL,
  },
  testIdPrefix: 'kinetic-stardust',
});

export const areKineticStardustShadersCached = built.areShadersCached;
export const prewarmKineticStardustShaders = built.prewarm;
export const kineticStardustVisualThemePack = built.pack;
