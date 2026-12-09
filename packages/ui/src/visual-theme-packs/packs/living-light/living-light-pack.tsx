import type { VisualColorScheme } from '../../../visual-theme-contract';
import {
  createStandardShaderPack,
  type ShaderSlotKind,
} from '../../engine/create-standard-shader-pack';
import type { VisualShaderUniformRecord } from '../../engine/visual-shader-surface';
import { LIVING_LIGHT_PALETTES, type LivingLightPalette } from './palette';
import {
  LIVING_LIGHT_APPROVAL_SKSL,
  LIVING_LIGHT_COMPOSER_SKSL,
  LIVING_LIGHT_SHADER_IDS,
  LIVING_LIGHT_VOICE_SKSL,
} from './shaders';

function buildSlotUniforms(
  palette: LivingLightPalette,
): Record<ShaderSlotKind, VisualShaderUniformRecord> {
  return {
    approval: {
      uAmber: palette.amber,
      uC1: palette.c1,
      uC4: palette.c4,
      uCore: palette.core,
      uEmerald: palette.emerald,
    },
    composer: {
      uC1: palette.c1,
      uC2: palette.c2,
      uC3: palette.c3,
      uC4: palette.c4,
      uCore: palette.core,
    },
    voice: {
      uAmber: palette.amber,
      uC1: palette.c1,
      uC2: palette.c2,
      uC3: palette.c3,
      uC4: palette.c4,
      uCore: palette.core,
    },
  };
}

const LIVING_LIGHT_SLOT_UNIFORMS: Record<
  VisualColorScheme,
  Record<ShaderSlotKind, VisualShaderUniformRecord>
> = {
  dark: buildSlotUniforms(LIVING_LIGHT_PALETTES.dark),
  light: buildSlotUniforms(LIVING_LIGHT_PALETTES.light),
};

const built = createStandardShaderPack({
  getExtraUniforms: (slot, colorScheme) => LIVING_LIGHT_SLOT_UNIFORMS[colorScheme][slot],
  id: 'living-light',
  shaderIds: LIVING_LIGHT_SHADER_IDS,
  shaders: {
    approval: LIVING_LIGHT_APPROVAL_SKSL,
    composer: LIVING_LIGHT_COMPOSER_SKSL,
    voice: LIVING_LIGHT_VOICE_SKSL,
  },
  testIdPrefix: 'living-light',
  thinkingPalette: {
    dark: {
      core: LIVING_LIGHT_PALETTES.dark.core,
      halo: LIVING_LIGHT_PALETTES.dark.c1,
      ring: LIVING_LIGHT_PALETTES.dark.c4,
      ringSecondary: LIVING_LIGHT_PALETTES.dark.c3,
    },
    light: {
      core: LIVING_LIGHT_PALETTES.light.c1,
      halo: LIVING_LIGHT_PALETTES.light.c4,
      ring: LIVING_LIGHT_PALETTES.light.c1,
      ringSecondary: LIVING_LIGHT_PALETTES.light.c3,
    },
  },
});

export const areLivingLightShadersCached = built.areShadersCached;
export const prewarmLivingLightShaders = built.prewarm;
export const livingLightVisualThemePack = built.pack;
