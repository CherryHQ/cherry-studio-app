import {
  ALLOWLISTED_TEMP_CACHE_SPECS,
  type AllowlistedTempCacheSpec,
  CACHE_ROOT_TEMP_RESOURCES,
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
 * Explicit allowlist of top-level generated temp entries directly inside `Paths.cache`,
 * derived from `CACHE_ROOT_TEMP_RESOURCES`.
 */
export const TEMP_CACHE_ROOT_ENTRY_SPECS: readonly TempCacheRootEntrySpec[] = Object.values(
  CACHE_ROOT_TEMP_RESOURCES,
).map((resource) => ({
  pattern: resource.clearPattern,
  kind: resource.kind,
  leases: resource.leases,
}));
