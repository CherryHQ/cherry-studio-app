import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useQuery } from '@/frontend/data';
import { localizeAutoModelName } from '@/frontend/utils/modelDisplayName';
import type { ListModelsQuery } from '@/shared/data/api/schemas/models';
import type { Model } from '@/shared/data/types/model';

const EMPTY_MODELS: readonly Model[] = Object.freeze([]);

export function useModels(query: ListModelsQuery = {}, options?: { enabled?: boolean }) {
  const { t } = useTranslation();
  const autoModelName = t('cloud.autoModel.name');
  const modelsQuery = useQuery('/models', {
    enabled: options?.enabled,
    query,
  });
  const models = useMemo(() => {
    const data = modelsQuery.data;
    if (!data) return EMPTY_MODELS;
    let changed = false;
    const localized = data.map((model) => {
      const next = localizeAutoModelName(model, autoModelName);
      if (next !== model) changed = true;
      return next;
    });
    return changed ? localized : data;
  }, [autoModelName, modelsQuery.data]);

  return {
    models,
    isLoading: modelsQuery.isLoading,
    refetch: modelsQuery.refetch,
    modelsQuery,
  };
}
