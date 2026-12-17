import { Paths } from 'expo-file-system';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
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
  type DeleteVoiceModelResult,
  type StorageBreakdownSnapshot,
  type StorageCategoryBreakdown,
  StorageError,
  type StorageLeaseKind,
  type StorageModule,
  type StorageRequestOptions,
  type StorageVoiceModelId,
  type StorageVoiceModelItem,
} from '@/shared/contracts/storage';
import type { VoiceModelState } from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { yieldToRuntime } from '@/shared/utils/yieldToRuntime';

import { getVoiceInput } from '../../../../modules/voice-input';
import {
  createExpoStorageFileSystem,
  MAX_STORAGE_TRAVERSAL_DEPTH,
  measureDirectoryTree,
  measureSingleFile,
  safeByteCount,
  type StorageFileSystem,
  type StorageFsEntry,
} from './storageFileSystem';
import {
  assertDeletableCacheUri,
  isUriHeldByActiveLease,
  isUriWithinRoot,
  joinFileUri,
  normalizeFileUri,
} from './storagePathGuard';
import {
  createDefaultBrowserDataProvider,
  createDefaultMiniAppsProvider,
  type StorageExtensionProviders,
} from './storageProviders';
import {
  TEMP_CACHE_DIRECTORY_SPECS,
  TEMP_CACHE_ROOT_ENTRY_SPECS,
  type TempCacheRootEntrySpec,
} from './tempCacheTargets';

const logger = loggerService.withContext('StorageModule');

const CHERRY_DATABASE_FILES = ['cherry.db', 'cherry.db-wal', 'cherry.db-shm'] as const;
const CONVERSATION_STORAGE_SUBDIRS = [
  ['user-avatar'],
  ['agent-avatars'],
  ['provider-avatars'],
] as const;
const CHAT_BACKGROUND_SUBDIR = 'chat-backgrounds';
const FILE_PREVIEW_CACHE_SUBDIR = 'FilePreviewImages';
const MANAGED_FILES_SUBDIR = ['Data', 'Files'] as const;
const SENSE_VOICE_DISPLAY_NAME = 'SenseVoiceSmall';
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
  hasActiveDocumentExport(): boolean;
  getActiveDownloadDestinations(): readonly string[];
  hasPendingDeepseekImport(): boolean;
  hasPendingSkillStorageWork(): boolean;
  isVoiceActive(): boolean;
  getActiveDiagnosticTemporaryRootUri(): string | undefined;
};

export type StorageModuleDependencies = {
  getWorkingStorageSize(): Promise<number>;
  clearWorkingStorage(): Promise<void>;
  getVoiceModelState(): VoiceModelState;
  removeVoiceModel(): Promise<void>;
  leases: Partial<StorageLeaseProbe>;
  fs?: StorageFileSystem;
  paths?: Partial<StoragePathsConfig>;
  providers?: StorageExtensionProviders;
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

function defaultLeaseProbe(overrides: Partial<StorageLeaseProbe>): StorageLeaseProbe {
  return {
    isStorageMutationGateFrozen: () => storageMutationGate.isFrozen,
    isBackupActive: () => false,
    hasPendingAgentWork: () => false,
    hasActiveDocumentExport: () => false,
    getActiveDownloadDestinations,
    hasPendingDeepseekImport: () => false,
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

type DeleteTargetOutcome = {
  removedEntries: number;
  skippedBoundaryViolations: number;
  skippedLeases: StorageLeaseKind[];
  skippedForPreservedUri: boolean;
  preservedChildren: boolean;
};

function deleteOutcome(overrides?: Partial<DeleteTargetOutcome>): DeleteTargetOutcome {
  return {
    removedEntries: 0,
    skippedBoundaryViolations: 0,
    skippedLeases: [],
    skippedForPreservedUri: false,
    preservedChildren: true,
    ...overrides,
  };
}

function listMatchingRootCacheEntries(
  fs: StorageFileSystem,
  cacheRootUri: string,
): { entry: StorageFsEntry; spec: TempCacheRootEntrySpec }[] {
  let rootEntries: readonly StorageFsEntry[];
  try {
    rootEntries = fs.list(cacheRootUri);
  } catch {
    return [];
  }
  const matched: { entry: StorageFsEntry; spec: TempCacheRootEntrySpec }[] = [];
  for (const entry of rootEntries) {
    const spec = TEMP_CACHE_ROOT_ENTRY_SPECS.find(
      (candidate) => candidate.kind === entry.kind && candidate.pattern.test(entry.name),
    );
    if (spec) matched.push({ entry, spec });
  }
  return matched;
}

/**
 * Safely deletes a single file or directory strictly inside `cacheRootUri`.
 * Never follows symlinks, never deletes `cacheRootUri` itself, and re-evaluates live leases
 * right before every deletion check so work starting mid-sweep across cooperative yields is safe.
 */
async function deleteCacheEntrySafely(
  fs: StorageFileSystem,
  entry: StorageFsEntry,
  cacheRootUri: string,
  options: {
    getActiveDownloadUris: () => readonly string[];
    getPreservedUri?: () => string | null;
    getBlockingLeases: () => readonly StorageLeaseKind[];
    signal?: AbortSignal;
    depth?: number;
    visitedDirectories?: Set<string>;
  },
): Promise<DeleteTargetOutcome> {
  const { signal, getActiveDownloadUris, getPreservedUri, getBlockingLeases } = options;
  signal?.throwIfAborted();
  const depth = options.depth ?? 0;
  const visitedDirectories = options.visitedDirectories ?? new Set<string>();

  if (entry.isSymbolicLink) return deleteOutcome({ skippedBoundaryViolations: 1 });

  const canonical = entry.canonicalUri ?? fs.resolveCanonicalUri?.(entry.uri);
  const guard = assertDeletableCacheUri(entry.uri, cacheRootUri, canonical);
  if (!guard.ok) return deleteOutcome({ skippedBoundaryViolations: 1 });

  const liveBlockingLeases = getBlockingLeases();
  if (liveBlockingLeases.length > 0)
    return deleteOutcome({ skippedLeases: [...liveBlockingLeases] });

  if (getPreservedUri?.() === guard.uri) return deleteOutcome({ skippedForPreservedUri: true });
  if (isUriHeldByActiveLease(guard.uri, getActiveDownloadUris())) {
    return deleteOutcome({ skippedLeases: ['download'] });
  }

  if (entry.kind === 'file') {
    try {
      fs.delete(guard.uri, 'file');
      return deleteOutcome({ removedEntries: 1, preservedChildren: false });
    } catch (error) {
      logger.warn('Failed to delete cache file', { error });
      return deleteOutcome();
    }
  }

  if (depth >= MAX_STORAGE_TRAVERSAL_DEPTH) return deleteOutcome({ skippedBoundaryViolations: 1 });

  const normalizedCanonical = canonical ? normalizeFileUri(canonical) : guard.uri;
  if (
    visitedDirectories.has(guard.uri) ||
    (normalizedCanonical !== null && visitedDirectories.has(normalizedCanonical))
  ) {
    return deleteOutcome({ skippedBoundaryViolations: 1 });
  }
  visitedDirectories.add(guard.uri);
  if (normalizedCanonical) visitedDirectories.add(normalizedCanonical);

  let children: readonly StorageFsEntry[];
  try {
    children = fs.list(guard.uri);
  } catch {
    return deleteOutcome();
  }

  let removedEntries = 0;
  let skippedBoundaryViolations = 0;
  const skippedLeaseSet = new Set<StorageLeaseKind>();
  let skippedForPreservedUri = false;
  let preservedChildren = false;

  for (let index = 0; index < children.length; index++) {
    if (index > 0 && index % DELETE_YIELD_EVERY === 0) {
      await yieldToRuntime();
      signal?.throwIfAborted();
    }
    const childResult = await deleteCacheEntrySafely(fs, children[index]!, cacheRootUri, {
      getActiveDownloadUris,
      getPreservedUri,
      getBlockingLeases,
      signal,
      depth: depth + 1,
      visitedDirectories,
    });
    removedEntries += childResult.removedEntries;
    skippedBoundaryViolations += childResult.skippedBoundaryViolations;
    for (const lease of childResult.skippedLeases) skippedLeaseSet.add(lease);
    if (childResult.skippedForPreservedUri) skippedForPreservedUri = true;
    if (childResult.preservedChildren) preservedChildren = true;
  }

  if (!preservedChildren) {
    const postChildrenBlocking = getBlockingLeases();
    const postPreservedUri = getPreservedUri?.() ?? null;
    const hasLatePreservedChild =
      postPreservedUri !== null &&
      isUriWithinRoot(postPreservedUri, guard.uri, { allowEqual: true }) &&
      fs.stat(postPreservedUri) !== null;

    if (postChildrenBlocking.length > 0) {
      for (const lease of postChildrenBlocking) skippedLeaseSet.add(lease);
      preservedChildren = true;
    } else if (hasLatePreservedChild) {
      skippedForPreservedUri = true;
      preservedChildren = true;
    } else if (isUriHeldByActiveLease(guard.uri, getActiveDownloadUris())) {
      skippedLeaseSet.add('download');
      preservedChildren = true;
    } else {
      try {
        fs.delete(guard.uri, 'directory');
      } catch (error) {
        logger.warn('Failed to remove emptied cache directory', { error });
        preservedChildren = true;
      }
    }
  }

  return deleteOutcome({
    removedEntries,
    skippedBoundaryViolations,
    skippedLeases: [...skippedLeaseSet],
    skippedForPreservedUri,
    preservedChildren,
  });
}

/**
 * Creates the local storage inspection and lease-safe cache cleanup module exposed on `Backend.storage`.
 */
export function createStorageModule(deps: StorageModuleDependencies): StorageModule {
  const fs = deps.fs ?? createExpoStorageFileSystem();
  const paths: StoragePathsConfig = { ...defaultPathsConfig(), ...deps.paths };
  const leases = defaultLeaseProbe(deps.leases);
  const now = deps.now ?? Date.now;
  const miniAppsProvider =
    deps.providers?.miniApps ?? createDefaultMiniAppsProvider(fs, paths.getStorageDirectoryUri);
  const browserDataProvider =
    deps.providers?.browserData ?? createDefaultBrowserDataProvider(fs, paths.getCacheRootUri);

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
      const measured = measureSingleFile(fs, fileUri, dbDirUri);
      bytes += measured.bytes;
      itemCount += measured.itemCount;
    }

    const storageDirUri = paths.getStorageDirectoryUri();
    const dirs = await sumDirectories(
      [
        ...CONVERSATION_STORAGE_SUBDIRS.map((segments) => joinFileUri(storageDirUri, ...segments)),
        joinFileUri(paths.getProfileRootUri(), CHAT_BACKGROUND_SUBDIR),
        joinFileUri(paths.getCacheRootUri(), FILE_PREVIEW_CACHE_SUBDIR),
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
    const filesUri = joinFileUri(paths.getStorageDirectoryUri(), ...MANAGED_FILES_SUBDIR);
    const measured = filesUri ? await measureDirectoryTree(fs, filesUri, { signal }) : null;
    return {
      id: 'files',
      bytes: measured?.bytes ?? 0,
      itemCount: measured?.itemCount ?? 0,
      available: true,
      clearable: false,
    };
  }

  async function resolveSenseVoiceDirectoryUri(): Promise<string | null> {
    const base = await paths.getVoiceModelBaseDirectoryUri();
    return base ? joinFileUri(base, SENSE_VOICE_DIRECTORY) : null;
  }

  async function measureVoiceModels(signal?: AbortSignal): Promise<StorageCategoryBreakdown> {
    signal?.throwIfAborted();
    const modelDirUri = await resolveSenseVoiceDirectoryUri();
    signal?.throwIfAborted();
    if (!modelDirUri) {
      return {
        id: 'voiceModels',
        bytes: 0,
        itemCount: 0,
        available: false,
        clearable: false,
        voiceModels: [],
      };
    }

    const modelState = deps.getVoiceModelState();
    const isBusyStatus =
      modelState.status === 'checking' ||
      modelState.status === 'downloading' ||
      modelState.status === 'verifying' ||
      modelState.status === 'removing';
    const isInUse = isBusyStatus || leases.isVoiceActive();
    const measured = await measureDirectoryTree(fs, modelDirUri, { signal });
    const item: StorageVoiceModelItem = {
      id: 'sensevoice',
      name: SENSE_VOICE_DISPLAY_NAME,
      bytes: measured.bytes,
      status:
        measured.bytes > 0 && modelState.status === 'not-downloaded' ? 'ready' : modelState.status,
      isDeletable: measured.bytes > 0 && !isInUse,
      isInUse,
    };

    return {
      id: 'voiceModels',
      bytes: measured.bytes,
      itemCount: measured.bytes > 0 ? 1 : 0,
      available: true,
      clearable: false,
      voiceModels: [item],
    };
  }

  async function measureMiniApps(signal?: AbortSignal): Promise<StorageCategoryBreakdown> {
    signal?.throwIfAborted();
    try {
      const measured = await miniAppsProvider.measure({ signal });
      return {
        id: 'miniApps',
        bytes: safeByteCount(measured.bytes),
        itemCount: Math.max(0, Math.floor(measured.itemCount)),
        available: measured.available,
        clearable: false,
      };
    } catch (error) {
      if (isAbortError(error, signal)) throw error;
      logger.warn('Failed to measure Mini Apps storage', { error });
      return { id: 'miniApps', bytes: 0, itemCount: 0, available: false, clearable: false };
    }
  }

  async function measureBrowserData(signal?: AbortSignal): Promise<StorageCategoryBreakdown> {
    signal?.throwIfAborted();
    try {
      const measured = await browserDataProvider.measure({ signal });
      const cacheBytes = safeByteCount(measured.cacheBytes);
      const cookieBytes = safeByteCount(measured.cookieBytes);
      return {
        id: 'browserData',
        bytes: cacheBytes + cookieBytes,
        itemCount: Math.max(0, Math.floor(measured.itemCount)),
        available: measured.available,
        clearable: false,
        browserData: { cacheBytes, cookieBytes, preservesSessions: true },
      };
    } catch (error) {
      if (isAbortError(error, signal)) throw error;
      logger.warn('Failed to measure browser storage', { error });
      return {
        id: 'browserData',
        bytes: 0,
        itemCount: 0,
        available: false,
        clearable: false,
        browserData: { cacheBytes: 0, cookieBytes: 0, preservesSessions: true },
      };
    }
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
      const dirTotals = await sumDirectories(
        TEMP_CACHE_DIRECTORY_SPECS.map((spec) => joinFileUri(cacheRootUri, spec.name)),
        signal,
      );
      bytes += dirTotals.bytes;
      itemCount += dirTotals.itemCount;

      signal?.throwIfAborted();
      for (const { entry } of listMatchingRootCacheEntries(fs, cacheRootUri)) {
        signal?.throwIfAborted();
        if (entry.isSymbolicLink) continue;
        const measured =
          entry.kind === 'file'
            ? measureSingleFile(fs, entry.uri, cacheRootUri)
            : await measureDirectoryTree(fs, entry.uri, { signal });
        bytes += measured.bytes;
        itemCount += measured.itemCount;
      }
    }

    return { id: 'tempCache', bytes, itemCount, available: true, clearable: true };
  }

  const leaseChecks: Record<StorageLeaseKind, () => boolean> = {
    'storage-gate': () => leases.isStorageMutationGateFrozen(),
    backup: () => leases.isBackupActive(),
    'document-export': () => leases.hasActiveDocumentExport(),
    download: () => false, // Evaluated per-path via active download URIs.
    'deepseek-import': () => leases.hasPendingDeepseekImport(),
    'skill-staging': () => leases.hasPendingSkillStorageWork(),
    voice: () => leases.isVoiceActive(),
    diagnostics: () => leases.getActiveDiagnosticTemporaryRootUri() !== undefined,
    'agent-working-storage': () => leases.hasPendingAgentWork(),
  };

  function activeBlockingLeases(requiredLeases: readonly StorageLeaseKind[]): StorageLeaseKind[] {
    return requiredLeases.filter((lease) => leaseChecks[lease]());
  }

  const categoryMeasurers = [
    measureConversations,
    measureFiles,
    measureVoiceModels,
    measureMiniApps,
    measureBrowserData,
    measureTempCache,
  ] as const;

  return {
    async inspect(options?: StorageRequestOptions): Promise<StorageBreakdownSnapshot> {
      const signal = options?.signal;
      signal?.throwIfAborted();

      const categories: StorageCategoryBreakdown[] = [];
      for (let index = 0; index < categoryMeasurers.length; index++) {
        if (index > 0) await yieldToRuntime();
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
        const before = await measureTempCache(signal);
        const skippedLeases = new Set<StorageLeaseKind>();
        let removedEntries = 0;
        let skippedBoundaryViolations = 0;

        // 1. Clear rebuildable Pi working storage only when neither frozen nor backed up nor active.
        const workingSizeBefore = safeByteCount(await deps.getWorkingStorageSize().catch(() => 0));
        signal?.throwIfAborted();
        if (workingSizeBefore > 0) {
          const workingBlockers = activeBlockingLeases([
            'storage-gate',
            'backup',
            'agent-working-storage',
          ]);
          if (workingBlockers.length > 0) {
            for (const lease of workingBlockers) skippedLeases.add(lease);
          } else {
            try {
              await deps.clearWorkingStorage();
              removedEntries++;
            } catch (error) {
              if (isAbortError(error, signal)) throw error;
              if (!isBusyError(error)) {
                logger.warn('Failed to clear Agent working storage during cache cleanup', {
                  error,
                });
              }
              skippedLeases.add('agent-working-storage');
            }
          }
        }

        signal?.throwIfAborted();

        // 2. Clear allowlisted cache directories and root scratch entries strictly inside cacheRootUri.
        const cacheRootUri = normalizeFileUri(paths.getCacheRootUri());
        if (cacheRootUri) {
          const getActiveDownloadUris = () => leases.getActiveDownloadDestinations();
          const getActiveDiagnosticUri = () => {
            const uri = leases.getActiveDiagnosticTemporaryRootUri();
            return uri ? normalizeFileUri(uri) : null;
          };

          const clearTarget = async (
            entry: StorageFsEntry,
            requiredLeases: readonly StorageLeaseKind[],
            preserveDiagnosticRoot = false,
          ) => {
            const getBlockingLeases = () => activeBlockingLeases(requiredLeases);
            const blocking = getBlockingLeases();
            if (blocking.length > 0) {
              for (const lease of blocking) skippedLeases.add(lease);
              return;
            }
            const outcome = await deleteCacheEntrySafely(fs, entry, cacheRootUri, {
              getActiveDownloadUris,
              getPreservedUri: preserveDiagnosticRoot ? getActiveDiagnosticUri : undefined,
              getBlockingLeases,
              signal,
            });
            removedEntries += outcome.removedEntries;
            skippedBoundaryViolations += outcome.skippedBoundaryViolations;
            for (const lease of outcome.skippedLeases) skippedLeases.add(lease);
            if (preserveDiagnosticRoot && outcome.skippedForPreservedUri) {
              skippedLeases.add('diagnostics');
            }
          };

          for (const spec of TEMP_CACHE_DIRECTORY_SPECS) {
            signal?.throwIfAborted();
            const targetUri = joinFileUri(cacheRootUri, spec.name);
            const stat = targetUri ? fs.stat(targetUri) : null;
            if (!stat) continue;
            await clearTarget(stat, spec.leases, Boolean(spec.preserveActiveDiagnosticRoot));
            await yieldToRuntime();
          }

          for (const { entry, spec } of listMatchingRootCacheEntries(fs, cacheRootUri)) {
            signal?.throwIfAborted();
            await clearTarget(entry, spec.leases);
          }
        }

        const after = await measureTempCache(signal);
        return {
          reclaimedBytes: Math.max(before.bytes - after.bytes, 0),
          beforeBytes: before.bytes,
          afterBytes: after.bytes,
          removedEntries,
          skippedLeases: [...skippedLeases],
          skippedBoundaryViolations,
        };
      } finally {
        isClearing = false;
      }
    },

    async deleteVoiceModel(modelId: StorageVoiceModelId): Promise<DeleteVoiceModelResult> {
      if (modelId !== 'sensevoice') {
        throw new StorageError('unavailable', `Unknown offline voice model: ${String(modelId)}`);
      }
      const modelDirUri = await resolveSenseVoiceDirectoryUri();
      const beforeBytes = modelDirUri ? (await measureDirectoryTree(fs, modelDirUri)).bytes : 0;
      await deps.removeVoiceModel();
      const afterBytes = modelDirUri ? (await measureDirectoryTree(fs, modelDirUri)).bytes : 0;
      return { reclaimedBytes: Math.max(beforeBytes - afterBytes, 0) };
    },
  };
}
