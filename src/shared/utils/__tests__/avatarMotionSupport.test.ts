import {
  MODEL_CAPABILITY,
  type ImageGenerationSupport,
  type ModelConfig,
} from '@cherrystudio/provider-registry';

import type { Model } from '@/shared/data/types/model';

import { resolveAvatarMotionModelSupport } from '../avatarMotionSupport';

function makeImageModel(id: string, imageGeneration: ImageGenerationSupport | undefined): Model {
  return {
    id: `provider::${id}`,
    apiModelId: id,
    providerId: 'provider',
    name: id,
    isEnabled: true,
    isHidden: false,
    capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
    imageGeneration: imageGeneration as ModelConfig['imageGeneration'],
  } as unknown as Model;
}

describe('resolveAvatarMotionModelSupport', () => {
  it('returns unavailable when no drawing model is configured', () => {
    expect(resolveAvatarMotionModelSupport(undefined)).toEqual({
      tier: 'unavailable',
      reason: 'no_model',
      supportsTransparency: false,
      backgroundStrategy: null,
      supportsStateSheet: false,
      explicitPngRequired: false,
    });
  });

  it('unlocks opaque-only drawing models using the solid_backdrop strategy', () => {
    const opaqueOnly = makeImageModel('opaque-gen', {
      modes: {
        generate: {
          supports: {
            background: { type: 'enum', options: ['opaque'] },
          },
        },
      },
    });
    expect(resolveAvatarMotionModelSupport(opaqueOnly)).toEqual({
      tier: 'single',
      supportsTransparency: false,
      backgroundStrategy: 'solid_backdrop',
      supportsStateSheet: false,
      explicitPngRequired: false,
    });

    const opaqueWithEdit = makeImageModel('opaque-edit', {
      modes: {
        generate: {
          supports: {
            background: { type: 'enum', options: ['opaque'] },
          },
        },
        edit: {
          maxInputImages: 2,
          supports: {
            background: { type: 'enum', options: ['opaque'] },
          },
        },
      },
    });
    expect(resolveAvatarMotionModelSupport(opaqueWithEdit)).toEqual({
      tier: 'state-sheet',
      supportsTransparency: false,
      backgroundStrategy: 'solid_backdrop',
      supportsStateSheet: true,
      explicitPngRequired: false,
    });
  });

  it('unlocks state-sheet tier for Nano Banana 3 style models with transparent + edit', () => {
    const nanoBanana3 = makeImageModel('gemini-nano-banana-3', {
      modes: {
        generate: {
          maxInputImages: 4,
          supports: {
            background: { type: 'enum', options: ['auto', 'transparent', 'opaque'] },
            outputFormat: { type: 'enum', options: ['png', 'svg'] },
          },
        },
      },
    });
    expect(resolveAvatarMotionModelSupport(nanoBanana3)).toEqual({
      tier: 'state-sheet',
      supportsTransparency: true,
      backgroundStrategy: 'native_transparent',
      supportsStateSheet: true,
      explicitPngRequired: false,
    });
  });

  it('unlocks state-sheet tier and flags explicitPngRequired for GPT Image 2.6 default-gif models', () => {
    const gptImage26 = makeImageModel('gpt-image-2.6-flare', {
      modes: {
        generate: {
          supports: {
            background: { type: 'enum', options: ['auto', 'transparent', 'opaque'] },
            outputFormat: { type: 'enum', options: ['png', 'webp', 'gif'], default: 'gif' },
          },
        },
        edit: {
          maxInputImages: 4,
          supports: {
            background: { type: 'enum', options: ['auto', 'transparent', 'opaque'] },
            outputFormat: { type: 'enum', options: ['png', 'webp'] },
          },
        },
      },
    });
    expect(resolveAvatarMotionModelSupport(gptImage26)).toEqual({
      tier: 'state-sheet',
      supportsTransparency: true,
      backgroundStrategy: 'native_transparent',
      supportsStateSheet: true,
      explicitPngRequired: true,
    });
  });

  it('returns single tier when transparent generate exists without image editing', () => {
    const generateOnly = makeImageModel('transparent-gen-only', {
      modes: {
        generate: {
          maxInputImages: 0,
          supports: {
            background: { type: 'enum', options: ['transparent', 'opaque'] },
          },
        },
      },
    });
    expect(resolveAvatarMotionModelSupport(generateOnly)).toEqual({
      tier: 'single',
      supportsTransparency: true,
      backgroundStrategy: 'native_transparent',
      supportsStateSheet: false,
      explicitPngRequired: false,
    });
  });
});
