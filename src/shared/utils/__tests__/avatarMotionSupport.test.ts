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
      supportsStateSheet: false,
      explicitPngRequired: false,
    });
  });

  it('returns unavailable when the drawing model lacks transparent background support', () => {
    const opaqueOnly = makeImageModel('opaque-gen', {
      modes: {
        generate: {
          supports: {
            background: { type: 'enum', options: ['opaque'] },
          },
        },
      },
    });
    expect(resolveAvatarMotionModelSupport(opaqueOnly)).toMatchObject({
      tier: 'unavailable',
      reason: 'no_transparent_background',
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
      supportsStateSheet: false,
      explicitPngRequired: false,
    });
  });
});
