import { cacheService } from '@/frontend/data/CacheService';
import { loggerService } from '@/shared/core/logger/LoggerService';
import {
  DEFAULT_FEATURE_GUIDE_STATE,
  type FeatureGuidePersistedState,
} from '@/shared/featureGuide';

const logger = loggerService.withContext('FeatureGuide');

export type GuideStoragePort = {
  read: () => FeatureGuidePersistedState;
  write: (next: FeatureGuidePersistedState) => void;
};

function isValidPersistedState(value: unknown): value is FeatureGuidePersistedState {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<FeatureGuidePersistedState>;
  return (
    candidate.schemaVersion === 1 &&
    (candidate.lastSeenVersion === null || typeof candidate.lastSeenVersion === 'string') &&
    Array.isArray(candidate.pendingGuideIds) &&
    typeof candidate.completedGuides === 'object' &&
    candidate.completedGuides !== null &&
    typeof candidate.dismissedGuides === 'object' &&
    candidate.dismissedGuides !== null &&
    Array.isArray(candidate.recordedActions)
  );
}

/**
 * Persists guide progress under the single `feature_guide.state` MMKV key.
 * Storage failures fall back to an in-memory copy so the UI never loops or blocks.
 */
export function createCacheGuideStorage(): GuideStoragePort {
  let memoryFallback: FeatureGuidePersistedState | null = null;

  return {
    read() {
      if (memoryFallback) return memoryFallback;
      try {
        const value = cacheService.getPersist('feature_guide.state');
        return isValidPersistedState(value) ? value : DEFAULT_FEATURE_GUIDE_STATE;
      } catch (error) {
        logger.warn(
          'Failed to read feature guide state; using in-memory fallback',
          error instanceof Error ? error : { error: String(error) },
        );
        memoryFallback = DEFAULT_FEATURE_GUIDE_STATE;
        return memoryFallback;
      }
    },
    write(next) {
      if (memoryFallback) {
        memoryFallback = next;
        return;
      }
      try {
        cacheService.setPersist('feature_guide.state', next);
      } catch (error) {
        logger.warn(
          'Failed to persist feature guide state; using in-memory fallback',
          error instanceof Error ? error : { error: String(error) },
        );
        memoryFallback = next;
      }
    },
  };
}
