import {
  ENDPOINT_TYPE,
  endpointImpliedCapability,
  MODALITY,
  MODEL_CAPABILITY,
} from '@cherrystudio/provider-registry';

import { CLOUD_AUTO_MODEL_ID, type CloudModelUse } from '@/shared/contracts/cloud';
import type { AgentMode } from '@/shared/data/types/agent';
import type { Model } from '@/shared/data/types/model';

/** Product-selectable model families currently shipped on mobile. */
export type ModelTypeFilter = 'all' | 'text' | 'image';

export function getChatModelPurpose(mode: AgentMode) {
  return mode === 'standard' ? 'chat' : 'textChat';
}

// Callers choose the operation. Its model family and cloud entitlement travel together.
const chat = { modelType: 'all', cloudUse: 'agent' } as const;
const textChat = { modelType: 'text', cloudUse: 'agent' } as const;
const generalText = { modelType: 'text', cloudUse: 'general' } as const;

export const MODEL_SELECTIONS = {
  chat,
  textChat,
  default: textChat,
  connectionTest: textChat,
  diagnosis: textChat,
  usage: chat,
  painting: { modelType: 'image', cloudUse: 'agent' },
  translate: generalText,
  naming: generalText,
  miniApp: generalText,
} as const satisfies Record<string, { modelType: ModelTypeFilter; cloudUse: CloudModelUse }>;

export type ModelSelectionPurpose = keyof typeof MODEL_SELECTIONS;

// Auto routes each operation independently. Ordinary cloud models retain the general entitlement.
export function cloudUseForModel(purpose: ModelSelectionPurpose, modelId: string): CloudModelUse {
  if (modelId === CLOUD_AUTO_MODEL_ID) {
    if (purpose === 'naming') return 'agent';
    if (purpose === 'translate') return 'translate';
  }
  return MODEL_SELECTIONS[purpose].cloudUse;
}

export function isAgentModelCompatible(mode: AgentMode, model: Model): boolean {
  return matchesModelTypeFilter(model, MODEL_SELECTIONS[getChatModelPurpose(mode)].modelType);
}

/** Shared by the picker and Agent queries after system/Cloud eligibility. */
export function selectableForPurpose(
  model: Model,
  enabledProviders: ReadonlySet<string>,
  purpose: ModelSelectionPurpose,
) {
  return (
    model.isEnabled &&
    !model.isHidden &&
    enabledProviders.has(model.providerId) &&
    matchesModelTypeFilter(model, MODEL_SELECTIONS[purpose].modelType)
  );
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
    isSpeechToTextModel(model)
  );
}
