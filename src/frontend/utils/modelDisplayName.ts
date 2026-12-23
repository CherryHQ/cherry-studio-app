import type { TFunction } from 'i18next';

import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_PROVIDER_ID,
  type CloudState,
  isCloudAutoModelId,
} from '@/shared/contracts/cloud';
import { createUniqueModelId } from '@/shared/data/types/model';

const CLOUD_AUTO_UNIQUE_MODEL_ID = createUniqueModelId(CLOUD_PROVIDER_ID, CLOUD_AUTO_MODEL_ID);

export function isCloudAutoModel(model: {
  id?: string | null;
  modelId?: string | null;
  providerId?: string | null;
}): boolean {
  if (model.providerId === CLOUD_PROVIDER_ID && model.modelId != null) {
    return isCloudAutoModelId(model.modelId);
  }
  return model.id === CLOUD_AUTO_UNIQUE_MODEL_ID;
}

export function localizeAutoModelName<
  T extends {
    id?: string | null;
    modelId?: string | null;
    providerId?: string | null;
    name: string;
  },
>(model: T, autoModelName: string): T {
  return isCloudAutoModel(model) && model.name !== autoModelName
    ? { ...model, name: autoModelName }
    : model;
}

export function localizeCloudAutoState(state: CloudState, autoModelName: string): CloudState {
  const autoPolicy =
    state.autoPolicy?.enabled && state.autoPolicy.auto_model.display_name !== autoModelName
      ? {
          ...state.autoPolicy,
          auto_model: {
            ...state.autoPolicy.auto_model,
            display_name: autoModelName,
          },
        }
      : state.autoPolicy;
  let modelsChanged = false;
  const models = state.models.map((model) => {
    if (isCloudAutoModelId(model.id) && model.display_name !== autoModelName) {
      modelsChanged = true;
      return { ...model, display_name: autoModelName };
    }
    return model;
  });
  if (autoPolicy === state.autoPolicy && !modelsChanged) {
    return state;
  }
  return {
    ...state,
    ...(autoPolicy !== state.autoPolicy ? { autoPolicy } : {}),
    ...(modelsChanged ? { models } : {}),
  };
}

export function localizeAgentAutoModelName<
  T extends { model?: string | null; modelName?: string | null },
>(agent: T, autoModelName: string): T {
  return isCloudAutoModel({ id: agent.model }) && agent.modelName !== autoModelName
    ? { ...agent, modelName: autoModelName }
    : agent;
}

export function getCloudModelDisplayName(
  model: { id: string; display_name?: string | null },
  t: TFunction,
): string {
  return isCloudAutoModelId(model.id) ? t('cloud.autoModel.name') : model.display_name || model.id;
}
