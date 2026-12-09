import { createStandardShaderPack } from '../../engine/create-standard-shader-pack';
import {
  SOLAR_AMBER_APPROVAL_SKSL,
  SOLAR_AMBER_COMPOSER_SKSL,
  SOLAR_AMBER_SHADER_IDS,
  SOLAR_AMBER_THINKING_SKSL,
  SOLAR_AMBER_VOICE_SKSL,
} from './shaders';

const built = createStandardShaderPack({
  id: 'solar-amber',
  shaderIds: SOLAR_AMBER_SHADER_IDS,
  shaders: {
    approval: SOLAR_AMBER_APPROVAL_SKSL,
    composer: SOLAR_AMBER_COMPOSER_SKSL,
    thinking: SOLAR_AMBER_THINKING_SKSL,
    voice: SOLAR_AMBER_VOICE_SKSL,
  },
  testIdPrefix: 'solar-amber',
});

export const areSolarAmberShadersCached = built.areShadersCached;
export const prewarmSolarAmberShaders = built.prewarm;
export const solarAmberVisualThemePack = built.pack;
