import type { Model } from '@/shared/data/types/model';
import { isTextGenerationModel } from '@/shared/utils/modelPurpose';

/** Small/medium provider catalogs auto-add all returned models; huge catalogs cap to a curated batch. */
export const AUTO_ADD_FULL_THRESHOLD = 25;
export const AUTO_ADD_CURATED_LIMIT = 20;

/**
 * Selects which newly discovered remote models to auto-add on first-time provider setup.
 * Small/medium catalogs (<= 25) add everything so the user can chat immediately; huge aggregator
 * catalogs prefer text/chat models and cap to a curated first batch.
 */
export function selectInitialModelsToAutoAdd(added: readonly Model[]): Model[] {
  if (added.length === 0) return [];
  if (added.length <= AUTO_ADD_FULL_THRESHOLD) {
    return [...added];
  }

  const chatModels: Model[] = [];
  const otherModels: Model[] = [];
  for (const model of added) {
    if (isTextGenerationModel(model)) {
      chatModels.push(model);
    } else {
      otherModels.push(model);
    }
  }

  return [...chatModels, ...otherModels].slice(0, AUTO_ADD_CURATED_LIMIT);
}
