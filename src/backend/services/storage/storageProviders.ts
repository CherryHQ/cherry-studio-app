import type { StorageRequestOptions } from '@/shared/contracts/storage';

import { measureDirectoryTree, type StorageFileSystem } from './storageFileSystem';
import { joinFileUri } from './storagePathGuard';

export type CategoryMeasurement = {
  bytes: number;
  itemCount: number;
  available: boolean;
};

export type BrowserDataMeasurement = {
  cacheBytes: number;
  cookieBytes: number;
  itemCount: number;
  available: boolean;
};

/** Extensible hook allowing optional modules (such as M1 Mini Apps) to report storage usage. */
export interface StorageCategoryProvider {
  measure(options?: StorageRequestOptions): Promise<CategoryMeasurement>;
}

/**
 * Extensible hook allowing the built-in browser (M3) to report cache vs persistent cookies.
 * One-Tap Clear Cache never clears browser logins or cookies through this provider.
 */
export interface BrowserDataStorageProvider {
  measure(options?: StorageRequestOptions): Promise<BrowserDataMeasurement>;
}

export type StorageExtensionProviders = {
  miniApps?: StorageCategoryProvider;
  browserData?: BrowserDataStorageProvider;
};

const DEFAULT_MINI_APPS_SEGMENTS = ['Data', 'MiniApps'] as const;
const DEFAULT_BROWSER_CACHE_DIRECTORY = 'AgentBrowserCache';

/** Default probe for M1 Mini Apps storage; gracefully reports 0 B when absent. */
export function createDefaultMiniAppsProvider(
  fs: StorageFileSystem,
  getStorageDirectoryUri: () => string,
): StorageCategoryProvider {
  return {
    async measure(options?: StorageRequestOptions): Promise<CategoryMeasurement> {
      const rootUri = joinFileUri(getStorageDirectoryUri(), ...DEFAULT_MINI_APPS_SEGMENTS);
      if (!rootUri) return { bytes: 0, itemCount: 0, available: false };
      const measured = await measureDirectoryTree(fs, rootUri, { signal: options?.signal });
      if (!measured.exists) return { bytes: 0, itemCount: 0, available: false };
      return { bytes: measured.bytes, itemCount: measured.itemCount, available: true };
    },
  };
}

/**
 * Default probe for M3 built-in browser cache directory; gracefully reports 0 B when absent
 * and leaves persistent cookies/sessions completely untouched.
 */
export function createDefaultBrowserDataProvider(
  fs: StorageFileSystem,
  getCacheRootUri: () => string,
): BrowserDataStorageProvider {
  return {
    async measure(options?: StorageRequestOptions): Promise<BrowserDataMeasurement> {
      const cacheUri = joinFileUri(getCacheRootUri(), DEFAULT_BROWSER_CACHE_DIRECTORY);
      if (!cacheUri) {
        return { cacheBytes: 0, cookieBytes: 0, itemCount: 0, available: false };
      }
      const measured = await measureDirectoryTree(fs, cacheUri, { signal: options?.signal });
      if (!measured.exists) {
        return { cacheBytes: 0, cookieBytes: 0, itemCount: 0, available: false };
      }
      return {
        cacheBytes: measured.bytes,
        cookieBytes: 0,
        itemCount: measured.itemCount,
        available: true,
      };
    },
  };
}
