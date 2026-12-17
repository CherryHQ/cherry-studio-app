import type { VoiceModelState } from './voice';

export const STORAGE_CATEGORY_IDS = [
  'conversations',
  'files',
  'voiceModels',
  'miniApps',
  'browserData',
  'tempCache',
] as const;

export type StorageCategoryId = (typeof STORAGE_CATEGORY_IDS)[number];

export type StorageLeaseKind =
  | 'backup'
  | 'storage-gate'
  | 'agent-working-storage'
  | 'document-export'
  | 'download'
  | 'deepseek-import'
  | 'skill-staging'
  | 'voice'
  | 'diagnostics';

export type StorageVoiceModelId = 'sensevoice';

export type StorageVoiceModelItem = {
  id: StorageVoiceModelId;
  name: string;
  bytes: number;
  status: VoiceModelState['status'];
  isDeletable: boolean;
  isInUse: boolean;
};

/** Built-in browser storage keeps cache separate from persistent cookies/login sessions. */
export type StorageBrowserDataDetails = {
  cacheBytes: number;
  cookieBytes: number;
  preservesSessions: true;
};

export type StorageCategoryBreakdown = {
  id: StorageCategoryId;
  bytes: number;
  itemCount: number;
  available: boolean;
  clearable: boolean;
  voiceModels?: readonly StorageVoiceModelItem[];
  browserData?: StorageBrowserDataDetails;
};

export type StorageBreakdownSnapshot = {
  measuredAt: number;
  totalBytes: number;
  clearableBytes: number;
  categories: readonly StorageCategoryBreakdown[];
};

export type ClearTempCacheResult = {
  reclaimedBytes: number;
  beforeBytes: number;
  afterBytes: number;
  removedEntries: number;
  skippedLeases: readonly StorageLeaseKind[];
  skippedBoundaryViolations: number;
};

export type DeleteVoiceModelResult = {
  reclaimedBytes: number;
};

export type StorageRequestOptions = {
  signal?: AbortSignal;
};

export type StorageErrorCode = 'busy' | 'unavailable' | 'cancelled' | 'storage';

export class StorageError extends Error {
  constructor(
    readonly code: StorageErrorCode,
    message?: string,
    options?: { cause?: unknown },
  ) {
    super(message ?? `Storage operation failed: ${code}`, options);
    this.name = 'StorageError';
  }
}

/**
 * Categorized local storage inspection and lease-safe cache cleanup.
 *
 * One-tap `clearTempCache()` only removes rebuildable `tempCache` entries not held by active
 * leases and never modifies conversations, managed files, backups, credentials, voice models,
 * Mini App data, or browser login cookies.
 */
export interface StorageModule {
  inspect(options?: StorageRequestOptions): Promise<StorageBreakdownSnapshot>;
  clearTempCache(options?: StorageRequestOptions): Promise<ClearTempCacheResult>;
  deleteVoiceModel(modelId: StorageVoiceModelId): Promise<DeleteVoiceModelResult>;
}
