import type { Model } from '@/shared/data/types/model';
import {
  matchesModelTypeFilter,
  MODEL_SELECTIONS,
  type ModelSelectionPurpose,
} from '@/shared/utils/modelPurpose';

export function filterModelsForPurpose(
  models: readonly Model[],
  purpose: ModelSelectionPurpose,
): Model[] {
  const { modelType: filter } = MODEL_SELECTIONS[purpose];
  return filter === 'all'
    ? [...models]
    : models.filter((model) => matchesModelTypeFilter(model, filter));
}
