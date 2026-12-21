import type { Model } from '@/shared/data/types/model';

import { createPaintingGenerationStrategy } from './paintingGenerationStrategy';

export type AvatarMotionCapability =
  | {
      tier: 'unavailable';
      reason: 'no_model' | 'no_transparent_background';
      supportsTransparency: false;
      supportsStateSheet: false;
      explicitPngRequired: false;
    }
  | {
      tier: 'single';
      supportsTransparency: true;
      supportsStateSheet: false;
      explicitPngRequired: boolean;
    }
  | {
      tier: 'state-sheet';
      supportsTransparency: true;
      supportsStateSheet: true;
      explicitPngRequired: boolean;
    };

/**
 * Capability gate for AI-generated mobile motion avatars.
 * Derives support strictly from the configured drawing model's Provider Registry
 * capabilities instead of hardcoding UI model allowlists:
 * - L1 (`single`): requires `generate` + `background: 'transparent'`
 * - L2 (`state-sheet`): additionally requires reference-image editing (`acceptsImages`)
 * Also detects models whose default outputFormat is `'gif'` (such as GPT Image 2.6)
 * so callers explicitly pass `outputFormat: 'png'` when requesting transparency.
 */
export function resolveAvatarMotionModelSupport(model: Model | undefined): AvatarMotionCapability {
  const strategy = createPaintingGenerationStrategy(model);
  if (strategy.kind === 'unavailable' || !strategy.canGenerate) {
    return {
      tier: 'unavailable',
      reason: 'no_model',
      supportsTransparency: false,
      supportsStateSheet: false,
      explicitPngRequired: false,
    };
  }

  const generateParams = strategy.resolveParameters(0, 'generate')?.definition.supports;
  const backgroundSpec = generateParams?.background;
  const supportsTransparency =
    backgroundSpec?.type === 'enum' && backgroundSpec.options.includes('transparent');

  if (!supportsTransparency) {
    return {
      tier: 'unavailable',
      reason: 'no_transparent_background',
      supportsTransparency: false,
      supportsStateSheet: false,
      explicitPngRequired: false,
    };
  }

  const outputFormatSpec = generateParams?.outputFormat;
  const supportsPng = outputFormatSpec?.type === 'enum' && outputFormatSpec.options.includes('png');
  const explicitPngRequired =
    supportsPng && (outputFormatSpec.default === 'gif' || outputFormatSpec.options.includes('gif'));

  if (strategy.acceptsImages) {
    return {
      tier: 'state-sheet',
      supportsTransparency: true,
      supportsStateSheet: true,
      explicitPngRequired,
    };
  }

  return {
    tier: 'single',
    supportsTransparency: true,
    supportsStateSheet: false,
    explicitPngRequired,
  };
}
