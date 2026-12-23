import { MODALITY, MODEL_CAPABILITY, type Model } from '@/shared/data/types/model';

import { isTextGenerationModel } from './modelPurpose';

export type ChatImageInputSource = Pick<
  Model,
  'inputModalities' | 'outputModalities' | 'endpointTypes'
> & { capabilities: readonly string[] };

/**
 * Single read-time decision for whether a resolved model accepts chat image input.
 * Non-chat models and explicit non-text outputs are excluded before reading modalities.
 * Explicit non-image `inputModalities` (user opt-out or provider restriction) always wins.
 */
export function supportsChatImageInput(model?: ChatImageInputSource | null): boolean {
  if (!model) return false;
  if (!isTextGenerationModel(model as Model)) return false;
  if (model.outputModalities?.length && !model.outputModalities.includes(MODALITY.TEXT)) {
    return false;
  }
  if (model.inputModalities?.length) {
    return model.inputModalities.includes(MODALITY.IMAGE);
  }
  return model.capabilities.includes(MODEL_CAPABILITY.IMAGE_RECOGNITION);
}
