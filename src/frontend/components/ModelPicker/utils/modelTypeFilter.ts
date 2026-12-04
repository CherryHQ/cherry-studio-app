import { ENDPOINT_TYPE, MODALITY, type Model } from '@/shared/data/types/model';
import { isImageGenerationModel, isTextGenerationModel } from '@/shared/utils/modelPurpose';

/** Product-selectable model families currently shipped on mobile. */
export const MODEL_TYPE_FILTERS = ['all', 'text', 'image'] as const;

export type ModelTypeFilter = (typeof MODEL_TYPE_FILTERS)[number];

/**
 * Pure image-generation models (e.g. GPT-Image-2, DALL-E, Imagen) cannot hold a text
 * conversation and belong in Painting pickers rather than standard chat/agent pickers.
 */
export function isImageOnlyModel(model: Model): boolean {
  if (!isImageGenerationModel(model)) {
    return false;
  }

  const hasImageOnlyEndpoint =
    model.endpointTypes?.some(
      (endpointType) =>
        endpointType === ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION ||
        endpointType === ENDPOINT_TYPE.OPENAI_IMAGE_EDIT,
    ) ?? false;

  if (hasImageOnlyEndpoint) {
    return true;
  }

  return !model.outputModalities?.includes(MODALITY.TEXT);
}

export function matchesModelTypeFilter(model: Model, filter: ModelTypeFilter): boolean {
  switch (filter) {
    case 'text':
      return isTextGenerationModel(model);
    case 'image':
      return isImageGenerationModel(model);
    default:
      return true;
  }
}

export function filterModelsByType(models: readonly Model[], filter: ModelTypeFilter): Model[] {
  return filter === 'all'
    ? [...models]
    : models.filter((model) => matchesModelTypeFilter(model, filter));
}
