import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import type { Model } from '@/shared/data/types/model';
import { supportsChatImageInput } from '@/shared/utils/modelCapabilities';

/** The compact model traits that are useful while choosing a chat model. */
export const MODEL_PICKER_BADGES = ['free', 'vision'] as const;

export type ModelPickerBadge = (typeof MODEL_PICKER_BADGES)[number];

export const modelPickerBadgeLabelKeys = {
  free: 'models.capability.free',
  vision: 'models.capability.imageRecognition',
} as const satisfies Record<ModelPickerBadge, string>;
export type ModelBadgeSource = Pick<
  Model,
  | 'apiModelId'
  | 'endpointTypes'
  | 'inputModalities'
  | 'modelId'
  | 'name'
  | 'outputModalities'
  | 'presetModelId'
  | 'providerId'
> & { capabilities: readonly string[] };

const FREE_MARKER_PATTERN = /(?:^|[^a-z0-9])free(?:$|[^a-z0-9])/i;

export function getModelPickerBadges(
  model: ModelBadgeSource,
  isCloudFree = false,
): ModelPickerBadge[] {
  const badges: ModelPickerBadge[] = [];

  if (model.providerId === CLOUD_PROVIDER_ID ? isCloudFree : isFreeModel(model)) {
    badges.push('free');
  }
  if (supportsChatImageInput(model)) {
    badges.push('vision');
  }

  return badges;
}

/** All selected badges must be present; this makes Free + Vision useful together. */
export function matchesModelPickerBadges(
  model: ModelBadgeSource,
  badges: readonly ModelPickerBadge[],
  isCloudFree = false,
): boolean {
  return badges.every((badge) => getModelPickerBadges(model, isCloudFree).includes(badge));
}

function isFreeModel(model: ModelBadgeSource): boolean {
  if (model.providerId.toLocaleLowerCase() === 'cherryai') {
    return true;
  }

  return [model.modelId, model.apiModelId, model.name, model.presetModelId].some(
    (value) => value != null && FREE_MARKER_PATTERN.test(value),
  );
}
