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
  | 'ssh'
  | 'file-import'
  | 'conversation-import'
  | 'skill-staging'
  | 'voice'
  | 'diagnostics';

export type StorageCategoryBreakdown = {
  id: StorageCategoryId;
  bytes: number;
  itemCount: number;
  available: boolean;
  clearable: boolean;
};

export type StorageBreakdownSnapshot = {
  measuredAt: number;
  totalBytes: number;
  clearableBytes: number;
  categories: readonly StorageCategoryBreakdown[];
};

export type ClearTempCacheResult = {
  reclaimedBytes: number;
  removedEntries: number;
  failedEntries: number;
  /** Each blocked file, subtree or Agent working copy counts once. */
  skippedBusyEntries: number;
  skippedLeases: readonly StorageLeaseKind[];
  skippedBoundaryViolations: number;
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

/** Only an explicit save may create a snapshot. The reference is scoped to one draft and profile. */
export interface CardTextSnapshots {
  readCardTextSnapshot(draftId: string, ref: string): Record<string, string> | null;
  saveCardTextSnapshot(draftId: string, text: Readonly<Record<string, string>>): string | null;
  removeCardTextSnapshot(draftId: string, ref: string): Promise<boolean>;
}

/**
 * Categorized local storage inspection, lease-safe cache cleanup and private card snapshots.
 *
 * One-tap `clearTempCache()` only removes rebuildable `tempCache` entries not held by active
 * leases and never modifies conversations, managed files, backups, credentials, voice models,
 * Mini App data, or browser login cookies.
 */
export interface StorageModule extends CardTextSnapshots {
  inspect(options?: StorageRequestOptions): Promise<StorageBreakdownSnapshot>;
  clearTempCache(options?: StorageRequestOptions): Promise<ClearTempCacheResult>;
}
