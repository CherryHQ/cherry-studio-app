import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { MODEL_CAPABILITY, type Model } from '@/shared/data/types/model';

/** The compact model traits shared with provider management rows. */
export const MODEL_PICKER_BADGES = ['free', 'vision'] as const;

export type ModelPickerBadge = (typeof MODEL_PICKER_BADGES)[number];

/** Core daily capability filters supported in the model picker. */
export const MODEL_PICKER_CAPABILITY_FILTERS = [
  'free',
  'vision',
  'reasoning',
  'functionCalling',
  'webSearch',
] as const;

export type ModelPickerCapabilityFilter = (typeof MODEL_PICKER_CAPABILITY_FILTERS)[number];

export const modelPickerBadgeLabelKeys = {
  free: 'models.capability.free',
  vision: 'models.capability.imageRecognition',
} as const satisfies Record<ModelPickerBadge, string>;

export const modelPickerCapabilityFilterLabelKeys = {
  free: 'models.capability.free',
  vision: 'models.capability.imageRecognition',
  reasoning: 'modelPicker.filter.reasoning',
  functionCalling: 'modelPicker.filter.functionCalling',
  webSearch: 'modelPicker.filter.webSearch',
} as const satisfies Record<ModelPickerCapabilityFilter, string>;

export type ModelBadgeSource = Pick<
  Model,
  'apiModelId' | 'modelId' | 'name' | 'presetModelId' | 'providerId'
> & { capabilities: readonly string[] };

export type ModelCapabilityFilterSource = ModelBadgeSource & {
  reasoning?: Model['reasoning'];
};

const FREE_MARKER_PATTERN = /(?:^|[^a-z0-9])free(?:$|[^a-z0-9])/i;

export function getModelPickerBadges(
  model: ModelBadgeSource,
  isCloudFree = false,
): ModelPickerBadge[] {
  const badges: ModelPickerBadge[] = [];

  if (model.providerId === CLOUD_PROVIDER_ID ? isCloudFree : isFreeModel(model)) {
    badges.push('free');
  }
  if (model.capabilities.includes(MODEL_CAPABILITY.IMAGE_RECOGNITION)) {
    badges.push('vision');
  }

  return badges;
}

export function getModelPickerCapabilities(
  model: ModelCapabilityFilterSource,
  isCloudFree = false,
): ModelPickerCapabilityFilter[] {
  const capabilities: ModelPickerCapabilityFilter[] = getModelPickerBadges(model, isCloudFree);

  if (model.capabilities.includes(MODEL_CAPABILITY.REASONING) || model.reasoning != null) {
    capabilities.push('reasoning');
  }
  if (model.capabilities.includes(MODEL_CAPABILITY.FUNCTION_CALL)) {
    capabilities.push('functionCalling');
  }
  if (model.capabilities.includes(MODEL_CAPABILITY.WEB_SEARCH)) {
    capabilities.push('webSearch');
  }

  return capabilities;
}

/** All selected badges must be present; this makes Free + Vision useful together. */
export function matchesModelPickerBadges(
  model: ModelBadgeSource,
  badges: readonly ModelPickerBadge[],
  isCloudFree = false,
): boolean {
  return badges.every((badge) => getModelPickerBadges(model, isCloudFree).includes(badge));
}

/** All selected capability filters must be present on the model. */
export function matchesModelPickerCapabilityFilters(
  model: ModelCapabilityFilterSource,
  filters: readonly ModelPickerCapabilityFilter[],
  isCloudFree = false,
): boolean {
  const capabilities = getModelPickerCapabilities(model, isCloudFree);
  return filters.every((filter) => capabilities.includes(filter));
}

function isFreeModel(model: ModelBadgeSource): boolean {
  if (model.providerId.toLocaleLowerCase() === 'cherryai') {
    return true;
  }

  return [model.modelId, model.apiModelId, model.name, model.presetModelId].some(
    (value) => value != null && FREE_MARKER_PATTERN.test(value),
  );
}
