import { useMemo } from 'react';

import { useModels, useProviders } from '@/frontend/hooks/chat';
import { useCloud } from '@/frontend/hooks/useCloud';
import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_PROVIDER_ID,
  cloudModelUnavailable,
  isCloudModelListed,
} from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import { parseUniqueModelId, type UniqueModelId } from '@/shared/data/types/model';
import {
  cloudUseForModel,
  MODEL_SELECTIONS,
  type ModelSelectionPurpose,
} from '@/shared/utils/modelPurpose';

type Target = {
  enabled: boolean;
  purpose: ModelSelectionPurpose;
  providerId?: string;
  id?: UniqueModelId;
};

// Single selection and browse use the same eligibility rules but keep their own query shapes.
export function useModelAvailability({ enabled, purpose, providerId, id }: Target) {
  const { modelType } = MODEL_SELECTIONS[purpose];
  const target = id && parseUniqueModelId(id);
  const includeCloud =
    enabled &&
    modelType !== 'video' &&
    !isEnterpriseProfile() &&
    (!target || target.providerId === CLOUD_PROVIDER_ID) &&
    (!providerId || providerId === CLOUD_PROVIDER_ID);
  const { state: cloud } = useCloud({ enabled: includeCloud });
  const {
    isLoading: isModelsLoading,
    models,
    modelsQuery,
    refetch: refetchModels,
  } = useModels(
    {
      enabled: true,
      ...(modelType === 'image' ? { forPainting: true } : { isSystemSupported: true }),
      ...(id ? { id } : { providerId }),
    },
    { enabled },
  );
  const {
    isLoading: isProvidersLoading,
    providers: enabledProviders,
    providersQuery,
    refetch: refetchProviders,
  } = useProviders(purpose === 'connectionTest' && providerId ? {} : { enabled: true }, {
    enabled,
  });
  const error = modelsQuery.error ?? providersQuery.error;
  const providers = useMemo(() => {
    if (!providerId && purpose !== 'naming') return enabledProviders;
    return enabledProviders.filter(
      (provider) =>
        (!providerId || provider.id === providerId) &&
        (purpose !== 'naming' || !provider.authMethods?.includes('external-cli')),
    );
  }, [enabledProviders, providerId, purpose]);

  const cloudEnabled =
    includeCloud && providers.some((provider) => provider.id === CLOUD_PROVIDER_ID);
  const reason =
    cloudEnabled && target
      ? cloudModelUnavailable(cloud, target.modelId, cloudUseForModel(purpose, target.modelId))
      : undefined;
  const projected = models.some((model) =>
    id ? model.id === id : model.providerId === CLOUD_PROVIDER_ID,
  );
  // A published cloud catalog can briefly precede its persisted projection.
  // Only wait for a row that is expected in this query.
  const isCloudCatalogPending =
    modelType !== 'image' &&
    cloudEnabled &&
    cloud.guestCatalog !== 'error' &&
    cloud.phase !== 'error' &&
    (cloud.phase === 'loading' ||
      (cloud.phase === 'signed_out' && cloud.guestCatalog !== 'ready') ||
      (!projected &&
        (target
          ? !reason
          : isCloudModelListed(cloud, CLOUD_AUTO_MODEL_ID, [
              cloudUseForModel(purpose, CLOUD_AUTO_MODEL_ID),
            ]) || cloud.models.some((model) => isCloudModelListed(cloud, model.id)))));
  const hasLoadedCatalog =
    enabled &&
    !error &&
    modelsQuery.data !== undefined &&
    providersQuery.data !== undefined &&
    !isCloudCatalogPending;
  const isLoading =
    enabled && (isModelsLoading || isProvidersLoading || (!error && isCloudCatalogPending));
  const selectableModels = useMemo(() => {
    if (!cloudEnabled || !projected) return models;
    if (id) return reason ? [] : models;
    return models.filter(
      (model) =>
        model.providerId !== CLOUD_PROVIDER_ID ||
        !cloudModelUnavailable(cloud, model.modelId, cloudUseForModel(purpose, model.modelId)),
    );
  }, [cloud, cloudEnabled, purpose, projected, models, id, reason]);

  return {
    cloud,
    error,
    hasLoadedCatalog,
    isLoading,
    models,
    providers,
    reason,
    refetchModels,
    refetchProviders,
    selectableModels,
  };
}
