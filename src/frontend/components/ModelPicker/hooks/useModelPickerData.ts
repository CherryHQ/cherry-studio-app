import { useCallback, useMemo } from 'react';

import { useModels, useProviders } from '@/frontend/hooks/chat';
import { useCloud } from '@/frontend/hooks/useCloud';
import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_PROVIDER_ID,
  cloudModelUnavailable,
  isCloudModelListed,
  type CloudModelUse,
} from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';

import {
  buildModelPickerGroups,
  getModelPickerModelItem,
  type ModelPickerGroup,
  type ModelPickerModelItem,
} from '../utils/modelPickerData';
import type { ModelTypeFilter } from '../utils/modelTypeFilter';

const EMPTY_GROUPS: ModelPickerGroup[] = [];
const EMPTY_ITEMS: ModelPickerModelItem[] = [];

type UseModelPickerDataOptions = {
  modelType: ModelTypeFilter;
  providerId?: string;
  searchText?: string;
  cloudUse?: CloudModelUse;
  enabled?: boolean;
};

export function useModelPickerData({
  modelType,
  providerId,
  searchText = '',
  cloudUse = 'agent',
  enabled = true,
}: UseModelPickerDataOptions) {
  const { state: cloud } = useCloud();
  const {
    isLoading: isModelsLoading,
    models,
    modelsQuery,
    refetch: refetchModels,
  } = useModels(
    {
      enabled: true,
      ...(modelType === 'image' ? { forPainting: true } : { isSystemSupported: true }),
      providerId,
    },
    { enabled },
  );
  const {
    isLoading: isProvidersLoading,
    providers: enabledProviders,
    providersQuery,
    refetch: refetchProviders,
  } = useProviders({ enabled: true }, { enabled });
  const error = modelsQuery.error ?? providersQuery.error;
  const providers = useMemo(
    () =>
      providerId
        ? enabledProviders.filter((provider) => provider.id === providerId)
        : enabledProviders,
    [enabledProviders, providerId],
  );
  const isCloudIncluded =
    enabled &&
    !isEnterpriseProfile() &&
    (!providerId || providerId === CLOUD_PROVIDER_ID) &&
    providers.some((provider) => provider.id === CLOUD_PROVIDER_ID);
  const cloudSettledError = cloud.guestCatalog === 'error' || cloud.phase === 'error';
  const hasListedCloudModels =
    isCloudModelListed(cloud, CLOUD_AUTO_MODEL_ID) ||
    cloud.models.some((model) => isCloudModelListed(cloud, model.id));
  const hasProjectedCloudModels = models.some((model) => model.providerId === CLOUD_PROVIDER_ID);
  // Cloud publishes its catalog before the invalidated /models query refetches.
  const isCloudCatalogPending =
    modelType !== 'image' &&
    isCloudIncluded &&
    !cloudSettledError &&
    (cloud.phase === 'loading' ||
      (cloud.phase === 'signed_out' && cloud.guestCatalog !== 'ready') ||
      (hasListedCloudModels && !hasProjectedCloudModels));
  const hasLoadedCatalog =
    enabled &&
    !error &&
    modelsQuery.data !== undefined &&
    providersQuery.data !== undefined &&
    !isCloudCatalogPending;
  const isLoading =
    enabled && (isModelsLoading || isProvidersLoading || (!error && isCloudCatalogPending));
  const selectableModels = useMemo(() => {
    if (!enabled || !hasProjectedCloudModels) return models;
    return models.filter(
      (model) =>
        model.providerId !== CLOUD_PROVIDER_ID ||
        !cloudModelUnavailable(cloud, model.modelId, cloudUse),
    );
  }, [cloud, cloudUse, enabled, hasProjectedCloudModels, models]);
  const groups = useMemo(
    () =>
      enabled
        ? buildModelPickerGroups({
            modelType,
            models: selectableModels,
            providers,
            searchText,
          }).map((group) => {
            if (group.provider.id !== CLOUD_PROVIDER_ID) return group;
            const autoMeta = cloud.autoPolicy?.enabled ? cloud.autoPolicy.auto_model : undefined;
            const mapped = group.items.map((item) => {
              if (item.model.modelId === CLOUD_AUTO_MODEL_ID) {
                return {
                  ...item,
                  model: autoMeta?.description
                    ? { ...item.model, description: autoMeta.description }
                    : item.model,
                  isCloudFree: autoMeta?.is_free ?? false,
                };
              }
              return {
                ...item,
                isCloudFree: cloud.models.find((model) => model.id === item.model.modelId)?.is_free,
              };
            });
            const autoIndex = mapped.findIndex(
              (item) => item.model.modelId === CLOUD_AUTO_MODEL_ID,
            );
            const items =
              autoIndex > 0
                ? [
                    mapped[autoIndex]!,
                    ...mapped.slice(0, autoIndex),
                    ...mapped.slice(autoIndex + 1),
                  ]
                : mapped;
            return { ...group, items };
          })
        : EMPTY_GROUPS,
    [enabled, modelType, selectableModels, providers, searchText, cloud.models, cloud.autoPolicy],
  );
  const modelItems = useMemo<ModelPickerModelItem[]>(
    () =>
      enabled
        ? groups.flatMap((group) => group.items.filter((item) => !item.paintingIssue))
        : EMPTY_ITEMS,
    [enabled, groups],
  );
  const getModelItem = useCallback(
    (modelId: string | null) =>
      enabled
        ? getModelPickerModelItem(modelId, { modelType, models: selectableModels, providers })
        : undefined,
    [enabled, modelType, selectableModels, providers],
  );
  const refresh = useCallback(
    () => Promise.all([refetchModels(), refetchProviders()]),
    [refetchModels, refetchProviders],
  );

  // Memoized so consumers can key their own memos/effects on the returned object.
  // Every field here is itself reference-stable (memo, useCallback, react-query
  // `data`, or a primitive). A `queries` bag used to be exposed too, but nothing
  // consumed it and it cannot be stabilized — react-query hands back a freshly
  // tracked proxy for query results on every render — so keeping it would have
  // defeated this memo.
  return useMemo(
    () => ({
      cloudState: cloud,
      error,
      groups,
      hasLoadedCatalog,
      isLoading,
      modelItems,
      models,
      providers,
      getModelItem,
      refresh,
    }),
    [
      cloud,
      error,
      getModelItem,
      groups,
      hasLoadedCatalog,
      isLoading,
      modelItems,
      models,
      providers,
      refresh,
    ],
  );
}
