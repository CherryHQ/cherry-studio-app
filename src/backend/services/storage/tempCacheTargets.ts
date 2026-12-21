import {
  ALLOWLISTED_TEMP_CACHE_SPECS,
  type AllowlistedTempCacheSpec,
} from '@/backend/data/storage/storageResources';
import type { StorageLeaseKind } from '@/shared/contracts/storage';

export type TempCacheDirectorySpec = AllowlistedTempCacheSpec;

export type TempCacheRootEntrySpec = {
  readonly pattern: RegExp;
  readonly kind: 'directory' | 'file';
  readonly leases: readonly StorageLeaseKind[];
};

/**
 * Explicit allowlist of rebuildable directories under `Paths.cache` eligible for One-Tap Clear Cache.
 * Derived from `CACHE_STORAGE_RESOURCES`; any directory not listed here (or held by an active lease)
 * is never touched.
 */
export const TEMP_CACHE_DIRECTORY_SPECS: readonly TempCacheDirectorySpec[] =
  ALLOWLISTED_TEMP_CACHE_SPECS;

/**
 * Explicit allowlist of top-level generated temp entries directly inside `Paths.cache`.
 */
export const TEMP_CACHE_ROOT_ENTRY_SPECS: readonly TempCacheRootEntrySpec[] = [
  {
    pattern: /^deepseek-import-[\da-f-]+$/i,
    kind: 'directory',
    leases: ['deepseek-import', 'download'],
  },
  {
    pattern: /^deepseek-asr-[\da-f-]+\.wav$/i,
    kind: 'file',
    leases: ['voice'],
  },
  {
    pattern: /^mcp-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i,
    kind: 'file',
    leases: ['file-import', 'storage-gate'],
  },
  {
    pattern: /^backup-schema-[\da-f-]{36}$/i,
    kind: 'directory',
    leases: ['backup', 'storage-gate'],
  },
];
