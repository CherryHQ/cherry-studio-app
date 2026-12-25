import { Paths } from 'expo-file-system';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import {
  cacheResourcesForCategory,
  durableResourcesForCategory,
} from '@/backend/data/storage/manifest';
import {
  databaseDirectory,
  profileRoot,
  storageDirectory,
} from '@/backend/data/storage/storagePaths';
import { getActiveDownloadDestinations } from '@/backend/services/download';
import { SENSE_VOICE_DIRECTORY } from '@/backend/services/voice/senseVoiceAssets';
import { getActiveDiagnosticTemporaryRootUri } from '@/backend/utils/diagnosticTemporaryFiles';
import {
  type ClearTempCacheResult,
  type StorageBreakdownSnapshot,
  type StorageCategoryBreakdown,
  StorageError,
  type StorageLeaseKind,
  type StorageModule,
  type StorageRequestOptions,
} from '@/shared/contracts/storage';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { yieldToRuntime } from '@/shared/utils/yieldToRuntime';

import { getVoiceInput } from '../../../../modules/voice-input';
import { cardTextSnapshots } from './cardTextSnapshots';
import {
  childFileUri,
  createExpoStorageFileSystem,
  isStorageLink,
  MAX_STORAGE_TRAVERSAL_DEPTH,
  measureDirectoryTree,
  measureSingleFile,
  safeByteCount,
  type StorageFileSystem,
  type StorageFsNodeKind,
} from './storageFileSystem';
import {
  assertDeletableCacheUri,
  isUriHeldByActiveLease,
  isUriWithinRoot,
  joinFileUri,
  normalizeFileUri,
} from './storagePathGuard';
import { TEMP_CACHE_DIRECTORY_SPECS, TEMP_CACHE_ROOT_ENTRY_SPECS } from './tempCacheTargets';

const logger = loggerService.withContext('StorageModule');

const CHERRY_DATABASE_FILES = ['cherry.db', 'cherry.db-wal', 'cherry.db-shm'] as const;
const DELETE_YIELD_EVERY = 32;

export type StoragePathsConfig = {
  getCacheRootUri(): string;
  getDatabaseDirectoryUri(): string;
  getProfileRootUri(): string;
  getStorageDirectoryUri(): string;
  getVoiceModelBaseDirectoryUri(): Promise<string | null>;
};

export type StorageLeaseProbe = {
  isStorageMutationGateFrozen(): boolean;
  isBackupActive(): boolean;
  hasPendingAgentWork(): boolean;
  hasPendingSshStorageWork(): boolean;
  hasPendingFileImport(): boolean;
  hasActiveDocumentExport(): boolean;
  getActiveDownloadDestinations(): readonly string[];
  hasPendingConversationImport(): boolean;
  hasPendingSkillStorageWork(): boolean;
  isVoiceActive(): boolean;
  getActiveDiagnosticTemporaryRootUri(): string | undefined;
};

export type StorageModuleDependencies = {
  getWorkingStorageSize(): Promise<number>;
  clearWorkingStorage(): Promise<void>;
  leases: Pick<StorageLeaseProbe, 'hasPendingSshStorageWork' | 'hasPendingFileImport'> &
    Partial<StorageLeaseProbe>;
  fs?: StorageFileSystem;
  paths?: Partial<StoragePathsConfig>;
  now?: () => number;
};

function defaultPathsConfig(): StoragePathsConfig {
  return {
    getCacheRootUri: () => Paths.cache.uri,
    getDatabaseDirectoryUri: () => databaseDirectory(),
    getProfileRootUri: () => profileRoot().uri,
    getStorageDirectoryUri: () => storageDirectory().uri,
    getVoiceModelBaseDirectoryUri: async () => {
      const native = getVoiceInput();
      if (!native) return null;
      try {
        return await native.modelDirectory();
      } catch {
        return null;
      }
    },
  };
}

function defaultLeaseProbe(overrides: StorageModuleDependencies['leases']): StorageLeaseProbe {
  return {
    isStorageMutationGateFrozen: () => storageMutationGate.isFrozen,
    isBackupActive: () => false,
    hasPendingAgentWork: () => false,
    hasActiveDocumentExport: () => false,
    getActiveDownloadDestinations,
    hasPendingConversationImport: () => false,
    hasPendingSkillStorageWork: () => false,
    isVoiceActive: () => false,
    getActiveDiagnosticTemporaryRootUri,
    ...overrides,
  };
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || (error instanceof Error && error.name === 'AbortError');
}

function isBusyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'busy'
  );
}

type CacheTarget = {
  uri: string;
  kind: StorageFsNodeKind;
  leases: readonly StorageLeaseKind[];
  preserveActiveDiagnosticRoot?: boolean;
};

/** Inspection and cleanup use the same allowlist. A failed root listing admits no targets. */
async function listCacheTargets(
  fs: StorageFileSystem,
  cacheRootUri: string,
  signal?: AbortSignal,
): Promise<CacheTarget[]> {
  const names = await fs.list(cacheRootUri);
  const targets: CacheTarget[] = [];
  for (let index = 0; index < names.length; index++) {
    if (index > 0 && index % DELETE_YIELD_EVERY === 0) await yieldToRuntime();
    signal?.throwIfAborted();
    const name = names[index]!;
    const directory = TEMP_CACHE_DIRECTORY_SPECS.find((spec) => spec.name === name);
    const spec = directory ?? TEMP_CACHE_ROOT_ENTRY_SPECS.find((item) => item.pattern.test(name));
    if (!spec) continue;
    const uri = childFileUri(cacheRootUri, name);
    if (!uri) continue;
    targets.push({
      uri,
      kind: 'kind' in spec ? spec.kind : 'directory',
      leases: spec.leases,
      preserveActiveDiagnosticRoot: directory?.preserveActiveDiagnosticRoot,
    });
  }
  return targets;
}

/**
 * Creates the local storage inspection and lease-safe cache cleanup module exposed on `Backend.storage`.
 */
export function createStorageModule(deps: StorageModuleDependencies): StorageModule {
  const fs = deps.fs ?? createExpoStorageFileSystem();
  const paths: StoragePathsConfig = { ...defaultPathsConfig(), ...deps.paths };
  const leases = defaultLeaseProbe(deps.leases);
  const now = deps.now ?? Date.now;
  let isClearing = false;

  async function sumDirectories(
    uris: readonly (string | null)[],
    signal?: AbortSignal,
  ): Promise<{ bytes: number; itemCount: number }> {
    let bytes = 0;
    let itemCount = 0;
    for (const dirUri of uris) {
      signal?.throwIfAborted();
      if (!dirUri) continue;
      const measured = await measureDirectoryTree(fs, dirUri, { signal });
      bytes += measured.bytes;
      itemCount += measured.itemCount;
    }
    return { bytes, itemCount };
  }

  async function measureConversations(signal?: AbortSignal): Promise<StorageCategoryBreakdown> {
    signal?.throwIfAborted();
    let bytes = 0;
    let itemCount = 0;

    const dbDirUri = paths.getDatabaseDirectoryUri();
    for (const filename of CHERRY_DATABASE_FILES) {
      const fileUri = joinFileUri(dbDirUri, filename);
      if (!fileUri) continue;
      const measured = await measureSingleFile(fs, fileUri, dbDirUri);
      bytes += measured.bytes;
      itemCount += measured.itemCount;
    }

    const storageDirUri = paths.getStorageDirectoryUri();
    const profileDirUri = paths.getProfileRootUri();
    const cacheDirUri = paths.getCacheRootUri();
    const dirs = await sumDirectories(
      [
        ...durableResourcesForCategory('conversations').map((resource) =>
          joinFileUri(
            resource.root === 'storage' ? storageDirUri : profileDirUri,
            ...resource.segments,
          ),
        ),
        ...cacheResourcesForCategory('conversations').map((name) => joinFileUri(cacheDirUri, name)),
      ],
      signal,
    );

    return {
      id: 'conversations',
      bytes: bytes + dirs.bytes,
      itemCount: itemCount + dirs.itemCount,
      available: true,
      clearable: false,
    };
  }

  async function measureFiles(signal?: AbortSignal): Promise<StorageCategoryBreakdown> {
    signal?.throwIfAborted();
    const storageDirUri = paths.getStorageDirectoryUri();
    const profileDirUri = paths.getProfileRootUri();
    const cacheDirUri = paths.getCacheRootUri();
    const totals = await sumDirectories(
      [
        ...durableResourcesForCategory('files').map((resource) =>
          joinFileUri(
            resource.root === 'storage' ? storageDirUri : profileDirUri,
            ...resource.segments,
          ),
        ),
        ...cacheResourcesForCategory('files').map((name) => joinFileUri(cacheDirUri, name)),
      ],
      signal,
    );
    return { id: 'files', ...totals, available: true, clearable: false };
  }

  async function measureReadOnlyDirectories(
    id: 'voiceModels' | 'miniApps' | 'browserData',
    uris: readonly (string | null)[],
    signal?: AbortSignal,
  ): Promise<StorageCategoryBreakdown> {
    let bytes = 0;
    let itemCount = 0;
    let available = false;
    for (const uri of uris) {
      signal?.throwIfAborted();
      if (!uri) continue;
      const measured = await measureDirectoryTree(fs, uri, { signal });
      bytes += measured.bytes;
      itemCount += measured.itemCount;
      available ||= measured.exists;
    }
    return {
      id,
      bytes,
      itemCount,
      available,
      clearable: false,
    };
  }

  async function measureReadOnlyDirectory(
    id: 'voiceModels' | 'miniApps' | 'browserData',
    uri: string | null,
    signal?: AbortSignal,
  ): Promise<StorageCategoryBreakdown> {
    return measureReadOnlyDirectories(id, [uri], signal);
  }

  async function measureVoiceModels(signal?: AbortSignal): Promise<StorageCategoryBreakdown> {
    const base = await paths.getVoiceModelBaseDirectoryUri();
    return measureReadOnlyDirectory(
      'voiceModels',
      base ? joinFileUri(base, SENSE_VOICE_DIRECTORY) : null,
      signal,
    );
  }

  async function measureTempCache(signal?: AbortSignal): Promise<StorageCategoryBreakdown> {
    signal?.throwIfAborted();
    let bytes = 0;
    let itemCount = 0;

    try {
      const workingBytes = safeByteCount(await deps.getWorkingStorageSize());
      bytes += workingBytes;
      if (workingBytes > 0) itemCount++;
    } catch (error) {
      if (isAbortError(error, signal)) throw error;
      logger.warn('Failed to read Agent working storage size', { error });
    }

    signal?.throwIfAborted();
    const cacheRootUri = normalizeFileUri(paths.getCacheRootUri());
    if (cacheRootUri) {
      for (const target of await listCacheTargets(fs, cacheRootUri, signal)) {
        signal?.throwIfAborted();
        const measured =
          target.kind === 'file'
            ? await measureSingleFile(fs, target.uri, cacheRootUri)
            : await measureDirectoryTree(fs, target.uri, { signal });
        bytes += measured.bytes;
        itemCount += measured.itemCount;
      }
    }

    return { id: 'tempCache', bytes, itemCount, available: true, clearable: true };
  }

  const leaseChecks: Record<StorageLeaseKind, () => boolean> = {
    'storage-gate': () => leases.isStorageMutationGateFrozen(),
    backup: () => leases.isBackupActive(),
    ssh: () => leases.hasPendingSshStorageWork(),
    'file-import': () => leases.hasPendingFileImport(),
    'document-export': () => leases.hasActiveDocumentExport(),
    download: () => false, // Evaluated per-path via active download URIs.
    'conversation-import': () => leases.hasPendingConversationImport(),
    'skill-staging': () => leases.hasPendingSkillStorageWork(),
    voice: () => leases.isVoiceActive(),
    diagnostics: () => leases.getActiveDiagnosticTemporaryRootUri() !== undefined,
    'agent-working-storage': () => leases.hasPendingAgentWork(),
  };

  const categoryMeasurers = [
    measureConversations,
    measureFiles,
    measureVoiceModels,
    (signal?: AbortSignal) => {
      const storageDirUri = paths.getStorageDirectoryUri();
      const profileDirUri = paths.getProfileRootUri();
      return measureReadOnlyDirectories(
        'miniApps',
        durableResourcesForCategory('miniApps').map((resource) =>
          joinFileUri(
            resource.root === 'storage' ? storageDirUri : profileDirUri,
            ...resource.segments,
          ),
        ),
        signal,
      );
    },
    (signal?: AbortSignal) => {
      const cacheDirUri = paths.getCacheRootUri();
      return measureReadOnlyDirectories(
        'browserData',
        cacheResourcesForCategory('browserData').map((cacheName) =>
          joinFileUri(cacheDirUri, cacheName),
        ),
        signal,
      );
    },
    measureTempCache,
  ] as const;

  return {
    ...cardTextSnapshots,
    async inspect(options?: StorageRequestOptions): Promise<StorageBreakdownSnapshot> {
      const signal = options?.signal;
      signal?.throwIfAborted();

      const categories: StorageCategoryBreakdown[] = [];
      for (let index = 0; index < categoryMeasurers.length; index++) {
        if (index > 0) await yieldToRuntime();
        signal?.throwIfAborted();
        categories.push(await categoryMeasurers[index]!(signal));
      }

      const totalBytes = categories.reduce((sum, category) => sum + category.bytes, 0);
      const clearableBytes = categories
        .filter((category) => category.clearable)
        .reduce((sum, category) => sum + category.bytes, 0);

      return { measuredAt: now(), totalBytes, clearableBytes, categories };
    },

    async clearTempCache(options?: StorageRequestOptions): Promise<ClearTempCacheResult> {
      const signal = options?.signal;
      signal?.throwIfAborted();
      if (isClearing) throw new StorageError('busy', 'Cache cleanup is already in progress.');

      isClearing = true;
      try {
        const skippedLeases = new Set<StorageLeaseKind>();
        let reclaimedBytes = 0;
        let removedEntries = 0;
        let failedEntries = 0;
        let skippedBusyEntries = 0;
        let skippedBoundaryViolations = 0;

        function recordFailure(error: unknown) {
          if (isAbortError(error, signal)) throw error;
          failedEntries++;
          logger.warn('Failed to clear cache entry', { error });
        }

        function skipBusy(reasons: readonly StorageLeaseKind[]) {
          skippedBusyEntries++;
          for (const reason of reasons) skippedLeases.add(reason);
        }

        function isBlocked(required: readonly StorageLeaseKind[]) {
          const active = required.filter((lease) => leaseChecks[lease]());
          if (!active.length) return false;
          skipBusy(active);
          return true;
        }

        // The Agent owns suspend/discard/reopen. Only compare its own working copy,
        // which can already have been recreated by the time the command resolves.
        try {
          const before = safeByteCount(await deps.getWorkingStorageSize());
          signal?.throwIfAborted();
          if (before > 0 && !isBlocked(['storage-gate', 'backup', 'agent-working-storage'])) {
            await deps.clearWorkingStorage();
            const after = safeByteCount(await deps.getWorkingStorageSize());
            reclaimedBytes += Math.max(0, before - after);
            removedEntries++;
          }
        } catch (error) {
          if (isBusyError(error)) skipBusy(['agent-working-storage']);
          else recordFailure(error);
        }

        async function clearEntry(target: CacheTarget, uri: string, parent: string, depth: number) {
          signal?.throwIfAborted();
          try {
            const guard = assertDeletableCacheUri(uri, parent);
            if (!guard.ok) {
              skippedBoundaryViolations++;
              return;
            }
            const entry = fs.stat(guard.uri);
            if (!entry || (depth === 0 && entry.kind !== target.kind)) return;
            if (isStorageLink(fs, guard.uri, entry)) {
              skippedBoundaryViolations++;
              return;
            }
            if (isBlocked(target.leases)) return;
            if (isUriHeldByActiveLease(target.uri, leases.getActiveDownloadDestinations())) {
              skipBusy(['download']);
              return;
            }
            if (target.preserveActiveDiagnosticRoot) {
              const active = leases.getActiveDiagnosticTemporaryRootUri();
              if (active && isUriWithinRoot(guard.uri, active, { allowEqual: true })) {
                skipBusy(['diagnostics']);
                return;
              }
            }

            if (entry.kind === 'file') {
              if (!fs.deleteFile) {
                failedEntries++;
                return;
              }
              const bytes = fs.deleteFile(guard.uri);
              if (typeof bytes === 'number') {
                reclaimedBytes += safeByteCount(bytes);
                removedEntries++;
              }
              return;
            }

            // Expo directory deletion is recursive. Leave directories in place even
            // after a successful listing: new children may arrive during the sweep.
            if (depth >= MAX_STORAGE_TRAVERSAL_DEPTH) {
              skippedBoundaryViolations++;
              return;
            }
            const names = await fs.list(guard.uri);
            for (let index = 0; index < names.length; index++) {
              if (index > 0 && index % DELETE_YIELD_EVERY === 0) await yieldToRuntime();
              const child = childFileUri(guard.uri, names[index]!);
              if (child) await clearEntry(target, child, guard.uri, depth + 1);
              else skippedBoundaryViolations++;
            }
          } catch (error) {
            recordFailure(error);
          }
        }

        signal?.throwIfAborted();
        const root = normalizeFileUri(paths.getCacheRootUri());
        if (!root) {
          skippedBoundaryViolations++;
        } else {
          try {
            const targets = await listCacheTargets(fs, root, signal);
            for (const target of targets) {
              await clearEntry(target, target.uri, root, 0);
              await yieldToRuntime();
            }
          } catch (error) {
            recordFailure(error);
          }
        }
        signal?.throwIfAborted();
        return {
          reclaimedBytes,
          removedEntries,
          failedEntries,
          skippedBusyEntries,
          skippedLeases: [...skippedLeases],
          skippedBoundaryViolations,
        };
      } finally {
        isClearing = false;
      }
    },
  };
}
