import type { Model } from '@/shared/data/types/model';

import { createPaintingGenerationStrategy } from './paintingGenerationStrategy';

export type AvatarMotionBackgroundStrategy = 'native_transparent' | 'solid_backdrop';

export type AvatarMotionCapability =
  | {
      tier: 'unavailable';
      reason: 'no_model';
      supportsTransparency: false;
      backgroundStrategy: null;
      supportsStateSheet: false;
      explicitPngRequired: false;
    }
  | {
      tier: 'single';
      supportsTransparency: boolean;
      backgroundStrategy: AvatarMotionBackgroundStrategy;
      supportsStateSheet: false;
      explicitPngRequired: boolean;
    }
  | {
      tier: 'state-sheet';
      supportsTransparency: boolean;
      backgroundStrategy: AvatarMotionBackgroundStrategy;
      supportsStateSheet: true;
      explicitPngRequired: boolean;
    };

/**
 * Capability resolver for AI-generated mobile motion avatars.
 * Derives support strictly from the configured drawing model's Provider Registry
 * capabilities instead of hardcoding UI model allowlists:
 * - Any model with `generate` is unlocked: native transparent models use
 *   `'native_transparent'`, while opaque-only models use `'solid_backdrop'`
 *   paired with on-device Skia backdrop removal.
 * - L2 (`state-sheet`): additionally requires reference-image editing (`acceptsImages`).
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
      backgroundStrategy: null,
      supportsStateSheet: false,
      explicitPngRequired: false,
    };
  }

  const generateParams = strategy.resolveParameters(0, 'generate')?.definition.supports;
  const backgroundSpec = generateParams?.background;
  const supportsTransparency =
    backgroundSpec?.type === 'enum' && backgroundSpec.options.includes('transparent');
  const backgroundStrategy: AvatarMotionBackgroundStrategy = supportsTransparency
    ? 'native_transparent'
    : 'solid_backdrop';

  const outputFormatSpec = generateParams?.outputFormat;
  const supportsPng = outputFormatSpec?.type === 'enum' && outputFormatSpec.options.includes('png');
  const explicitPngRequired =
    supportsPng && (outputFormatSpec.default === 'gif' || outputFormatSpec.options.includes('gif'));

  if (strategy.acceptsImages) {
    return {
      tier: 'state-sheet',
      supportsTransparency,
      backgroundStrategy,
      supportsStateSheet: true,
      explicitPngRequired,
    };
  }

  return {
    tier: 'single',
    supportsTransparency,
    backgroundStrategy,
    supportsStateSheet: false,
    explicitPngRequired,
  };
}
