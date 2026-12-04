import { useSyncExternalStore } from 'react';

import { cacheService } from '@/frontend/data/CacheService';

import type { LocalModelPickerGroup } from './modelPickerCloudOffers';
import type { ModelPickerModelItem } from './modelPickerData';

export const MAX_RECENT_MODEL_COUNT = 4;
export const RECENT_MODEL_IDS_CACHE_KEY = 'model_picker.recent_model_ids' as const;

const EMPTY_RECENT_MODEL_IDS: readonly string[] = Object.freeze([]);
const RECENT_GROUP_PROVIDER = Object.freeze({
  id: '__recent__',
  name: 'Recent',
});

function subscribeRecentModels(listener: () => void): () => void {
  return cacheService.subscribe(RECENT_MODEL_IDS_CACHE_KEY, listener);
}

/** Reads the MRU model IDs stored in the shared frontend CacheService. */
export function getRecentModelIds(): readonly string[] {
  return (
    cacheService.getCasual<readonly string[]>(RECENT_MODEL_IDS_CACHE_KEY) ?? EMPTY_RECENT_MODEL_IDS
  );
}

/**
 * Records a model choice at the front of the bounded MRU list.
 * Passing `previousModelId` keeps the model the user just switched away from
 * one tap away on the very next picker open.
 */
export function recordRecentModelSelection(
  selectedModelId: string,
  previousModelId?: string | null,
): readonly string[] {
  const existing = getRecentModelIds();
  const ordered: string[] = [];

  for (const candidate of [selectedModelId, previousModelId, ...existing]) {
    if (!candidate || ordered.includes(candidate)) {
      continue;
    }
    ordered.push(candidate);
    if (ordered.length >= MAX_RECENT_MODEL_COUNT) {
      break;
    }
  }

  cacheService.setCasual(RECENT_MODEL_IDS_CACHE_KEY, ordered);
  return ordered;
}

/** Clears cached MRU model history (used for test isolation). */
export function clearRecentModelIds(): void {
  cacheService.deleteCasual(RECENT_MODEL_IDS_CACHE_KEY);
}

/** Subscribes to the MRU model IDs stored in frontend CacheService. */
export function useRecentModelIds(): readonly string[] {
  return useSyncExternalStore(subscribeRecentModels, getRecentModelIds, getRecentModelIds);
}

/**
 * Resolves cached recent model IDs against the picker's currently selectable models,
 * skipping any disabled, hidden, policy-excluded, or type-mismatched models.
 */
export function buildRecentModelPickerGroup(
  groups: readonly LocalModelPickerGroup[],
  recentModelIds: readonly string[],
  title: string,
): LocalModelPickerGroup | null {
  if (recentModelIds.length === 0 || groups.length === 0) {
    return null;
  }

  const selectableById = new Map<string, ModelPickerModelItem>();
  for (const group of groups) {
    for (const item of group.items) {
      if ('offer' in item || selectableById.has(item.modelId)) {
        continue;
      }
      selectableById.set(item.modelId, item);
    }
  }

  const items: ModelPickerModelItem[] = [];
  for (const modelId of recentModelIds) {
    const match = selectableById.get(modelId);
    if (!match) {
      continue;
    }
    items.push({
      ...match,
      key: `${match.modelId}:recent`,
    });
  }

  if (items.length === 0) {
    return null;
  }

  return {
    excludeFromFastScroll: true,
    items,
    key: 'recent',
    provider: RECENT_GROUP_PROVIDER,
    title,
  };
}
