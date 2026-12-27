import { getAvailableCloudSubscriptionModelIds, type CloudState } from '@/shared/contracts/cloud';
import type { PaintingModelListItem } from '@/shared/data/api/schemas/models';
import type { Model, UniqueModelId } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import {
  matchesModelTypeFilter,
  type ModelSelectionPurpose,
  MODEL_SELECTIONS,
} from '@/shared/utils/modelPurpose';
import { getVideoCapabilities } from '@/shared/utils/videoCapabilities';

export function getSubscriptionModelIds(state: CloudState, purpose: ModelSelectionPurpose) {
  return getAvailableCloudSubscriptionModelIds(state, MODEL_SELECTIONS[purpose].cloudUse);
}

export type ModelPickerModelItem = {
  key: string;
  model: Model;
  modelId: UniqueModelId;
  provider: Provider;
  isCloudFree?: boolean;
  paintingIssue?: PaintingModelListItem['paintingIssue'];
};

export type ModelPickerGroup = {
  items: ModelPickerModelItem[];
  key: string;
  provider: Pick<Provider, 'id' | 'logoKey' | 'name' | 'presetProviderId'>;
  title: string;
};

export function getModelPickerModelItem(
  modelId: string | null,
  {
    purpose = 'chat',
    models,
    providers,
  }: {
    purpose?: ModelSelectionPurpose;
    models: readonly PaintingModelListItem[];
    providers: readonly Provider[];
  },
): ModelPickerModelItem | undefined {
  const selectableModels = getSelectableModelPickerModels(models, providers, purpose);
  const model = selectableModels.find((item) => item.id === modelId && !item.paintingIssue);
  const provider = model ? providers.find((item) => item.id === model.providerId) : undefined;

  if (!model || !provider) {
    return undefined;
  }

  return createModelPickerItem({ model, provider, suffix: 'selected' });
}

export function buildModelPickerGroups({
  purpose = 'chat',
  models,
  providers,
  searchText,
}: {
  purpose?: ModelSelectionPurpose;
  models: readonly PaintingModelListItem[];
  providers: readonly Provider[];
  searchText: string;
}): ModelPickerGroup[] {
  const providerById = new Map(providers.map((provider) => [provider.id, provider]));
  const keywords = getSearchKeywords(searchText);
  const selectableModels = getSelectableModelPickerModels(models, providers, purpose);
  const filteredModels = selectableModels.filter((model) => {
    const provider = providerById.get(model.providerId);

    return provider ? matchesModelPickerKeywords(model, provider, keywords) : false;
  });
  const groups: ModelPickerGroup[] = [];

  for (const provider of providers) {
    const providerModels = filteredModels.filter((model) => model.providerId === provider.id);

    if (providerModels.length === 0) {
      continue;
    }

    groups.push({
      items: providerModels.map((model) =>
        createModelPickerItem({ model, provider, suffix: 'provider' }),
      ),
      key: `provider:${provider.id}`,
      provider,
      title: provider.name,
    });
  }

  return groups;
}

function createModelPickerItem({
  model,
  provider,
  suffix,
}: {
  model: PaintingModelListItem;
  provider: Provider;
  suffix: string;
}): ModelPickerModelItem {
  return {
    key: `${model.id}:${suffix}`,
    model,
    modelId: model.id,
    provider,
    ...(model.paintingIssue && { paintingIssue: model.paintingIssue }),
  };
}

function getSelectableModelPickerModels(
  models: readonly PaintingModelListItem[],
  providers: readonly Provider[],
  purpose: ModelSelectionPurpose,
) {
  const byId = new Map(providers.map((provider) => [provider.id, provider]));
  return models.filter((model) => {
    if (
      !model.isEnabled ||
      model.isHidden ||
      !matchesModelTypeFilter(model, MODEL_SELECTIONS[purpose].modelType)
    )
      return false;
    const provider = byId.get(model.providerId);
    if (!provider) return false;
    if (purpose === 'video') return Boolean(getVideoCapabilities(provider, model));
    return provider.isEnabled || purpose === 'connectionTest';
  });
}

function getSearchKeywords(searchText: string): string[] {
  return searchText
    .toLocaleLowerCase()
    .split(/\s+/)
    .map((keyword) => keyword.trim())
    .filter(Boolean);
}

function matchesModelPickerKeywords(
  model: Model,
  provider: Provider,
  keywords: readonly string[],
): boolean {
  if (keywords.length === 0) {
    return true;
  }

  const haystack = [
    model.id,
    model.modelId,
    model.name,
    model.presetModelId,
    model.description,
    provider.id,
    provider.name,
    provider.presetProviderId,
  ]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase();

  return keywords.every((keyword) => haystack.includes(keyword));
}
