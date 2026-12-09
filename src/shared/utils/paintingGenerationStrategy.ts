import type { ImageGenerationMode, ParamValues } from '@cherrystudio/provider-registry';

import { FileAttachmentError, type FileAttachmentFact } from '@/shared/contracts/fileAttachment';
import type { Model } from '@/shared/data/types/model';

import { validateFileAttachments } from './fileAttachmentPolicy';
import { prepareImageParamRequest, resolveImageGenerationMode } from './imageGenerationParams';
import { resolvePaintingGenerationMode } from './paintingModelSupport';

type PaintingMode = Extract<ImageGenerationMode, 'generate' | 'edit'>;
export type PaintingGenerationIssue =
  | {
      code:
        | 'model-unavailable'
        | 'image-required'
        | 'images-unsupported'
        | 'prompt-required'
        | 'invalid-parameters'
        | 'mode-changed';
    }
  | { code: 'too-many-images'; limit: number };

export class PaintingGenerationError extends Error {
  constructor(readonly issue: PaintingGenerationIssue) {
    super(`Invalid painting request: ${issue.code}`);
    this.name = 'PaintingGenerationError';
  }
}

export type PaintingGenerationStrategy = ReturnType<typeof createPaintingGenerationStrategy>;

/**
 * One model-bound strategy for controls and both execution owners. Routes are
 * resolved once; callers never branch on model names or infer edit from images.
 */
export function createPaintingGenerationStrategy(model: Model | undefined) {
  const isAvailable = model !== undefined && model.isEnabled !== false && !model.isHidden;
  const withoutImages = isAvailable ? resolvePaintingGenerationMode(model, false) : undefined;
  const withImages = isAvailable ? resolvePaintingGenerationMode(model, true) : undefined;
  const kind: 'generate-only' | 'generate-and-edit' | 'image-required' | 'unavailable' =
    withoutImages
      ? withImages
        ? 'generate-and-edit'
        : 'generate-only'
      : withImages
        ? 'image-required'
        : 'unavailable';
  // Only the model's declared reference limit applies; undeclared means unbounded.
  const maxInputImages = withImages ? model?.imageGeneration?.modes[withImages]?.maxInputImages : 0;
  const upscaleDef = isAvailable ? model?.imageGeneration?.modes.upscale : undefined;
  const canUpscale = upscaleDef !== undefined;
  const upscaleMaxInputImages = upscaleDef?.maxInputImages;
  const resolveMode = (imageCount: number): PaintingMode | undefined =>
    imageCount > 0 ? withImages : withoutImages;
  const resolveRequestedMode = (
    imageCount: number,
    explicitMode?: ImageGenerationMode,
  ): ImageGenerationMode | undefined => {
    if (explicitMode === 'upscale') return canUpscale ? 'upscale' : undefined;
    return resolveMode(imageCount);
  };
  const resolveParameters = (imageCount: number, explicitMode?: ImageGenerationMode) =>
    resolveImageGenerationMode(
      model?.imageGeneration,
      resolveRequestedMode(imageCount, explicitMode),
    );
  const attachmentTarget = {
    purpose: 'painting' as const,
    acceptsImages: withImages !== undefined,
    maxImages: maxInputImages,
  };
  const resolveAttachmentTarget = (mode?: ImageGenerationMode) =>
    mode === 'upscale'
      ? {
          purpose: 'painting' as const,
          acceptsImages: canUpscale,
          maxImages: upscaleMaxInputImages,
        }
      : attachmentTarget;
  const inputIssue = (
    imageCount: number,
    explicitMode?: ImageGenerationMode,
  ): PaintingGenerationIssue | undefined => {
    if (kind === 'unavailable') return { code: 'model-unavailable' };
    if (explicitMode === 'upscale') {
      if (!canUpscale) return { code: 'mode-changed' };
      if (imageCount === 0) return { code: 'image-required' };
      if (upscaleMaxInputImages !== undefined && imageCount > upscaleMaxInputImages)
        return { code: 'too-many-images', limit: upscaleMaxInputImages };
      return undefined;
    }
    if (imageCount === 0 && !withoutImages) return { code: 'image-required' };
    if (imageCount > 0 && !withImages) return { code: 'images-unsupported' };
    if (maxInputImages !== undefined && imageCount > maxInputImages)
      return { code: 'too-many-images', limit: maxInputImages };
    return undefined;
  };
  return {
    kind,
    canGenerate: withoutImages !== undefined,
    acceptsImages: withImages !== undefined,
    canUpscale,
    maxInputImages,
    upscaleMaxInputImages,
    resolveMode,
    resolveParameters,
    inputIssue,
    requiresPrompt: (imageCount: number, explicitMode?: ImageGenerationMode) =>
      resolveParameters(imageCount, explicitMode)?.definition.requirePrompt !== false,
    attachmentTarget,
    resolveAttachmentTarget,
    /** Metadata here may come from a query; admission must supply authoritative facts. */
    canReference(image: FileAttachmentFact) {
      if (!withImages) return false;
      try {
        validateFileAttachments([image], {
          purpose: 'painting',
          acceptsImages: true,
          maxImages: maxInputImages,
        });
        return true;
      } catch (error) {
        if (error instanceof FileAttachmentError) return false;
        throw error;
      }
    },
    prepare(input: {
      images: readonly FileAttachmentFact[];
      prompt: string;
      mode?: ImageGenerationMode;
      paramValues: ParamValues;
    }) {
      const images = [...new Map(input.images.map((image) => [image.fileEntryId, image])).values()];
      const issue = inputIssue(images.length, input.mode);
      if (issue) throw new PaintingGenerationError(issue);
      const mode = resolveRequestedMode(images.length, input.mode)!;
      if (input.mode !== undefined && input.mode !== mode)
        throw new PaintingGenerationError({ code: 'mode-changed' });
      validateFileAttachments(images, resolveAttachmentTarget(input.mode));
      const parameters = resolveParameters(images.length, input.mode);
      if (parameters?.definition.requirePrompt !== false && !input.prompt.trim())
        throw new PaintingGenerationError({ code: 'prompt-required' });
      const paramValues = prepareImageParamRequest(input.paramValues, parameters);
      if (!paramValues) throw new PaintingGenerationError({ code: 'invalid-parameters' });
      return { mode, paramValues, prompt: input.prompt.trim() };
    },
  };
}
