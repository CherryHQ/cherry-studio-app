import { useQuery } from '@/frontend/data';
import type { ListModelsQuery } from '@/shared/data/api/schemas/models';
import type { Model } from '@/shared/data/types/model';

const EMPTY_MODELS: readonly Model[] = Object.freeze([]);

export function useModels(query: ListModelsQuery = {}, options?: { enabled?: boolean }) {
  const modelsQuery = useQuery('/models', {
    enabled: options?.enabled,
    query,
  });

  return {
    models: modelsQuery.data ?? EMPTY_MODELS,
    isLoading: modelsQuery.isLoading,
    refetch: modelsQuery.refetch,
    modelsQuery,
  };
}
