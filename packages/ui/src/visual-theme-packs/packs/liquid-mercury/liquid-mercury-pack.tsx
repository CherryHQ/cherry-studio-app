import { createStandardShaderPack } from '../../engine/create-standard-shader-pack';
import {
  LIQUID_MERCURY_APPROVAL_SKSL,
  LIQUID_MERCURY_COMPOSER_SKSL,
  LIQUID_MERCURY_SHADER_IDS,
  LIQUID_MERCURY_THINKING_SKSL,
  LIQUID_MERCURY_VOICE_SKSL,
} from './shaders';

const built = createStandardShaderPack({
  id: 'liquid-mercury',
  shaderIds: LIQUID_MERCURY_SHADER_IDS,
  shaders: {
    approval: LIQUID_MERCURY_APPROVAL_SKSL,
    composer: LIQUID_MERCURY_COMPOSER_SKSL,
    thinking: LIQUID_MERCURY_THINKING_SKSL,
    voice: LIQUID_MERCURY_VOICE_SKSL,
  },
  testIdPrefix: 'liquid-mercury',
});

export const areLiquidMercuryShadersCached = built.areShadersCached;
export const prewarmLiquidMercuryShaders = built.prewarm;
export const liquidMercuryVisualThemePack = built.pack;
