import {
  ENDPOINT_TYPE,
  endpointImpliedCapability,
  MODALITY,
  MODEL_CAPABILITY,
} from '@cherrystudio/provider-registry';

import type { Model } from '@/shared/data/types/model';

export function isRealtimeModel(model: Model): boolean {
  return model.capabilities.includes(MODEL_CAPABILITY.REALTIME);
}

export function isTextGenerationModel(model: Model): boolean {
  return !isNonTextGenerationModel(model);
}

function canOutputImage(model: Model): boolean {
  return !model.outputModalities?.length || model.outputModalities.includes(MODALITY.IMAGE);
}

export function isImageGenerationModel(model: Model): boolean {
  const hasImageEndpoint =
    model.endpointTypes?.some(
      (endpointType) =>
        endpointType === ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION ||
        endpointType === ENDPOINT_TYPE.OPENAI_IMAGE_EDIT,
    ) ?? false;

  return (
    hasImageEndpoint ||
    (model.capabilities.includes(MODEL_CAPABILITY.IMAGE_GENERATION) && canOutputImage(model))
  );
}

export function isEmbeddingModel(model: Model): boolean {
  return model.capabilities.includes(MODEL_CAPABILITY.EMBEDDING);
}

export function isRerankModel(model: Model): boolean {
  return model.capabilities.includes(MODEL_CAPABILITY.RERANK);
}

export function isAudioGenerationModel(model: Model): boolean {
  return model.capabilities.includes(MODEL_CAPABILITY.AUDIO_GENERATION);
}

export function isVideoGenerationModel(model: Model): boolean {
  return model.capabilities.includes(MODEL_CAPABILITY.VIDEO_GENERATION);
}

export function isSpeechToTextModel(model: Model): boolean {
  return (
    model.capabilities.includes(MODEL_CAPABILITY.AUDIO_TRANSCRIPT) ||
    (model.capabilities.includes(MODEL_CAPABILITY.AUDIO_RECOGNITION) &&
      model.inputModalities?.includes(MODALITY.AUDIO) === true &&
      !model.inputModalities.includes(MODALITY.TEXT) &&
      model.outputModalities?.includes(MODALITY.TEXT) === true)
  );
}

function isNonTextGenerationModel(model: Model): boolean {
  return (
    endpointImpliedCapability(model.endpointTypes?.[0]) != null ||
    isEmbeddingModel(model) ||
    isRerankModel(model) ||
    isImageGenerationModel(model) ||
    isVideoGenerationModel(model) ||
    isAudioGenerationModel(model) ||
    isRealtimeModel(model) ||
    isSpeechToTextModel(model)
  );
}
