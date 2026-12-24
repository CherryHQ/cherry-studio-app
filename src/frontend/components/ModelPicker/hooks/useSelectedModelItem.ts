import { useMemo } from 'react';

import type { CloudModelUse } from '@/shared/contracts/cloud';
import type { PaintingModelListItem } from '@/shared/data/api/schemas/models';
import { type UniqueModelId, UniqueModelIdSchema } from '@/shared/data/types/model';

import { getModelPickerModelItem } from '../utils/modelPickerData';
import type { ModelTypeFilter } from '../utils/modelTypeFilter';
import { useModelAvailability } from './useModelAvailability';

type UseSelectedModelItemOptions = {
  modelId: UniqueModelId | string | null | undefined;
  modelType?: ModelTypeFilter;
  enabled?: boolean;
  cloudUse?: CloudModelUse;
};

/**
 * Lightweight single-model lookup for first-paint chat surfaces.
 * Queries only the active `user_model` row instead of loading and grouping the entire catalog.
 */
export function useSelectedModelItem({
  modelId,
  modelType = 'all',
  enabled = true,
  cloudUse = 'agent',
}: UseSelectedModelItemOptions) {
  const requested = enabled && Boolean(modelId);
  const id = requested ? UniqueModelIdSchema.safeParse(modelId).data : undefined;
  const { error, hasLoadedCatalog, isLoading, selectableModels, models, providers, reason } =
    useModelAvailability({
      enabled: !!id,
      id,
      modelType,
      cloudUse,
    });
  const hasResolved = requested && (!id || hasLoadedCatalog);
  const item = useMemo(
    () =>
      id
        ? getModelPickerModelItem(id, { modelType, models: selectableModels, providers })
        : undefined,
    [id, modelType, selectableModels, providers],
  );
  return useMemo(() => {
    const snapshot = { error, hasResolved, isLoading, item };
    if (!requested) return { ...snapshot, status: 'idle' } as const;
    if (error) return { ...snapshot, status: 'error', error } as const;
    if (!hasResolved) return { ...snapshot, status: 'loading' } as const;
    if (item) return { ...snapshot, status: 'available', item } as const;
    if (reason) return { ...snapshot, status: 'unavailable', reason } as const;
    const model: PaintingModelListItem | undefined = id
      ? models.find((row) => row.id === id)
      : undefined;
    if (!model) return { ...snapshot, status: 'missing' } as const;
    return {
      ...snapshot,
      status: 'unavailable',
      reason: model.paintingIssue ?? 'not_selectable',
    } as const;
  }, [requested, error, hasResolved, isLoading, item, id, models, reason]);
}
