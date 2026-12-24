import { useMemo } from 'react';

import type { PaintingModelListItem } from '@/shared/data/api/schemas/models';
import { type UniqueModelId, UniqueModelIdSchema } from '@/shared/data/types/model';
import type { ModelSelectionPurpose } from '@/shared/utils/modelPurpose';

import { getModelPickerModelItem } from '../utils/modelPickerData';
import { useModelAvailability } from './useModelAvailability';

type UseSelectedModelItemOptions = {
  modelId: UniqueModelId | string | null | undefined;
  purpose: ModelSelectionPurpose;
  enabled?: boolean;
};

/**
 * Lightweight single-model lookup for first-paint chat surfaces.
 * Queries only the active `user_model` row instead of loading and grouping the entire catalog.
 */
export function useSelectedModelItem({
  modelId,
  purpose,
  enabled = true,
}: UseSelectedModelItemOptions) {
  const requested = enabled && Boolean(modelId);
  const id = requested ? UniqueModelIdSchema.safeParse(modelId).data : undefined;
  const {
    modelType,
    error,
    hasLoadedCatalog,
    isLoading,
    selectableModels,
    models,
    providers,
    reason,
  } = useModelAvailability({
    enabled: !!id,
    id,
    purpose,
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
