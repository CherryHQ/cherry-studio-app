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
import { BackupError } from '@/shared/contracts/backup';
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
  joinFileUri,
  normalizeFileUri,
} from './storagePathGuard';
import {
  createDefaultBrowserDataProvider,
  createDefaultMiniAppsProvider,
  type StorageExtensionProviders,
} from './storageProviders';
import { TEMP_CACHE_DIRECTORY_SPECS, TEMP_CACHE_ROOT_ENTRY_SPECS } from './tempCacheTargets';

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
    isStorageMutationGateFrozen:
      overrides.isStorageMutationGateFrozen ?? (() => storageMutationGate.isFrozen),
    isBackupActive: overrides.isBackupActive ?? (() => false),
    hasPendingAgentWork: overrides.hasPendingAgentWork ?? (() => false),
    hasActiveDocumentExport: overrides.hasActiveDocumentExport ?? (() => false),
    getActiveDownloadDestinations:
      overrides.getActiveDownloadDestinations ?? getActiveDownloadDestinations,
    hasPendingDeepseekImport: overrides.hasPendingDeepseekImport ?? (() => false),
    hasPendingSkillStorageWork: overrides.hasPendingSkillStorageWork ?? (() => false),
    isVoiceActive: overrides.isVoiceActive ?? (() => false),
    getActiveDiagnosticTemporaryRootUri:
      overrides.getActiveDiagnosticTemporaryRootUri ?? getActiveDiagnosticTemporaryRootUri,
  };
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return error instanceof Error && error.name === 'AbortError';
}

function isBusyError(error: unknown): boolean {
  if (error instanceof BackupError && error.code === 'busy') return true;
  if (error instanceof StorageError && error.code === 'busy') return true;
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

  if (entry.isSymbolicLink) {
    return {
      removedEntries: 0,
      skippedBoundaryViolations: 1,
      skippedLeases: [],
      skippedForPreservedUri: false,
      preservedChildren: true,
    };
  }

  const canonical = entry.canonicalUri ?? fs.resolveCanonicalUri?.(entry.uri);
  const guard = assertDeletableCacheUri(entry.uri, cacheRootUri, canonical);
  if (!guard.ok) {
    return {
      removedEntries: 0,
      skippedBoundaryViolations: 1,
      skippedLeases: [],
      skippedForPreservedUri: false,
      preservedChildren: true,
    };
  }

  const liveBlockingLeases = getBlockingLeases();
  if (liveBlockingLeases.length > 0) {
    return {
      removedEntries: 0,
      skippedBoundaryViolations: 0,
      skippedLeases: [...liveBlockingLeases],
      skippedForPreservedUri: false,
      preservedChildren: true,
    };
  }

  const preservedUri = getPreservedUri?.() ?? null;
  if (preservedUri !== null && guard.uri === preservedUri) {
    return {
      removedEntries: 0,
      skippedBoundaryViolations: 0,
      skippedLeases: [],
      skippedForPreservedUri: true,
      preservedChildren: true,
    };
  }

  if (isUriHeldByActiveLease(guard.uri, getActiveDownloadUris())) {
    return {
      removedEntries: 0,
      skippedBoundaryViolations: 0,
      skippedLeases: ['download'],
      skippedForPreservedUri: false,
      preservedChildren: true,
    };
  }

  if (entry.kind === 'file') {
    try {
      fs.delete(guard.uri, 'file');
      return {
        removedEntries: 1,
        skippedBoundaryViolations: 0,
        skippedLeases: [],
        skippedForPreservedUri: false,
        preservedChildren: false,
      };
    } catch (error) {
      logger.warn('Failed to delete cache file', { error });
      return {
        removedEntries: 0,
        skippedBoundaryViolations: 0,
        skippedLeases: [],
        skippedForPreservedUri: false,
        preservedChildren: true,
      };
    }
  }

  if (depth >= MAX_STORAGE_TRAVERSAL_DEPTH) {
    return {
      removedEntries: 0,
      skippedBoundaryViolations: 1,
      skippedLeases: [],
      skippedForPreservedUri: false,
      preservedChildren: true,
    };
  }

  const normalizedCanonical = canonical ? normalizeFileUri(canonical) : guard.uri;
  if (
    visitedDirectories.has(guard.uri) ||
    (normalizedCanonical !== null && visitedDirectories.has(normalizedCanonical))
  ) {
    return {
      removedEntries: 0,
      skippedBoundaryViolations: 1,
      skippedLeases: [],
      skippedForPreservedUri: false,
      preservedChildren: true,
    };
  }
  visitedDirectories.add(guard.uri);
  if (normalizedCanonical) visitedDirectories.add(normalizedCanonical);

  let children: readonly StorageFsEntry[];
  try {
    children = fs.list(guard.uri);
  } catch {
    return {
      removedEntries: 0,
      skippedBoundaryViolations: 0,
      skippedLeases: [],
      skippedForPreservedUri: false,
      preservedChildren: true,
    };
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
    const postChildrenDownload = isUriHeldByActiveLease(guard.uri, getActiveDownloadUris());
    if (postChildrenBlocking.length > 0) {
      for (const lease of postChildrenBlocking) skippedLeaseSet.add(lease);
      preservedChildren = true;
    } else if (postChildrenDownload) {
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

  return {
    removedEntries,
    skippedBoundaryViolations,
    skippedLeases: [...skippedLeaseSet],
    skippedForPreservedUri,
    preservedChildren,
  };
}

/**
 * Creates the local storage inspection and lease-safe cache cleanup module exposed on `Backend.storage`.
 */
export function createStorageModule(deps: StorageModuleDependencies): StorageModule {
  const fs = deps.fs ?? createExpoStorageFileSystem();
  const basePaths = defaultPathsConfig();
  const paths: StoragePathsConfig = {
    getCacheRootUri: deps.paths?.getCacheRootUri ?? basePaths.getCacheRootUri,
    getDatabaseDirectoryUri:
      deps.paths?.getDatabaseDirectoryUri ?? basePaths.getDatabaseDirectoryUri,
    getProfileRootUri: deps.paths?.getProfileRootUri ?? basePaths.getProfileRootUri,
    getStorageDirectoryUri: deps.paths?.getStorageDirectoryUri ?? basePaths.getStorageDirectoryUri,
    getVoiceModelBaseDirectoryUri:
      deps.paths?.getVoiceModelBaseDirectoryUri ?? basePaths.getVoiceModelBaseDirectoryUri,
  };
  const leases = defaultLeaseProbe(deps.leases);
  const now = deps.now ?? Date.now;
  const miniAppsProvider =
    deps.providers?.miniApps ?? createDefaultMiniAppsProvider(fs, paths.getStorageDirectoryUri);
  const browserDataProvider =
    deps.providers?.browserData ?? createDefaultBrowserDataProvider(fs, paths.getCacheRootUri);

  let isClearing = false;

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
    for (const segments of CONVERSATION_STORAGE_SUBDIRS) {
      signal?.throwIfAborted();
      const dirUri = joinFileUri(storageDirUri, ...segments);
      if (!dirUri) continue;
      const measured = await measureDirectoryTree(fs, dirUri, { signal });
      bytes += measured.bytes;
      itemCount += measured.itemCount;
    }

    const backgroundsUri = joinFileUri(paths.getProfileRootUri(), CHAT_BACKGROUND_SUBDIR);
    if (backgroundsUri) {
      const measured = await measureDirectoryTree(fs, backgroundsUri, { signal });
      bytes += measured.bytes;
      itemCount += measured.itemCount;
    }

    const previewCacheUri = joinFileUri(paths.getCacheRootUri(), FILE_PREVIEW_CACHE_SUBDIR);
    if (previewCacheUri) {
      const measured = await measureDirectoryTree(fs, previewCacheUri, { signal });
      bytes += measured.bytes;
      itemCount += measured.itemCount;
    }

    return {
      id: 'conversations',
      bytes,
      itemCount,
      available: true,
      clearable: false,
    };
  }

  async function measureFiles(signal?: AbortSignal): Promise<StorageCategoryBreakdown> {
    signal?.throwIfAborted();
    const filesUri = joinFileUri(paths.getStorageDirectoryUri(), ...MANAGED_FILES_SUBDIR);
    if (!filesUri) {
      return { id: 'files', bytes: 0, itemCount: 0, available: true, clearable: false };
    }
    const measured = await measureDirectoryTree(fs, filesUri, { signal });
    return {
      id: 'files',
      bytes: measured.bytes,
      itemCount: measured.itemCount,
      available: true,
      clearable: false,
    };
  }

  async function resolveSenseVoiceDirectoryUri(): Promise<string | null> {
    const base = await paths.getVoiceModelBaseDirectoryUri();
    if (!base) return null;
    return joinFileUri(base, SENSE_VOICE_DIRECTORY);
  }

  async function measureVoiceModels(signal?: AbortSignal): Promise<StorageCategoryBreakdown> {
    signal?.throwIfAborted();
    const modelDirUri = await resolveSenseVoiceDirectoryUri();
    signal?.throwIfAborted();
    const modelState = deps.getVoiceModelState();
    const isBusyStatus =
      modelState.status === 'checking' ||
      modelState.status === 'downloading' ||
      modelState.status === 'verifying' ||
      modelState.status === 'removing';
    const isInUse = isBusyStatus || leases.isVoiceActive();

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
      return {
        id: 'miniApps',
        bytes: 0,
        itemCount: 0,
        available: false,
        clearable: false,
      };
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
        browserData: {
          cacheBytes,
          cookieBytes,
          preservesSessions: true,
        },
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
        browserData: {
          cacheBytes: 0,
          cookieBytes: 0,
          preservesSessions: true,
        },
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
      for (const spec of TEMP_CACHE_DIRECTORY_SPECS) {
        signal?.throwIfAborted();
        const dirUri = joinFileUri(cacheRootUri, spec.name);
        if (!dirUri) continue;
        const measured = await measureDirectoryTree(fs, dirUri, { signal });
        bytes += measured.bytes;
        itemCount += measured.itemCount;
      }

      signal?.throwIfAborted();
      let rootEntries: readonly StorageFsEntry[] = [];
      try {
        rootEntries = fs.list(cacheRootUri);
      } catch {
        rootEntries = [];
      }

      for (const entry of rootEntries) {
        signal?.throwIfAborted();
        if (entry.isSymbolicLink) continue;
        const spec = TEMP_CACHE_ROOT_ENTRY_SPECS.find(
          (candidate) => candidate.kind === entry.kind && candidate.pattern.test(entry.name),
        );
        if (!spec) continue;
        if (entry.kind === 'file') {
          const measured = measureSingleFile(fs, entry.uri, cacheRootUri);
          bytes += measured.bytes;
          itemCount += measured.itemCount;
        } else {
          const measured = await measureDirectoryTree(fs, entry.uri, { signal });
          bytes += measured.bytes;
          itemCount += measured.itemCount;
        }
      }
    }

    return {
      id: 'tempCache',
      bytes,
      itemCount,
      available: true,
      clearable: true,
    };
  }

  function isLeaseActive(lease: StorageLeaseKind): boolean {
    switch (lease) {
      case 'storage-gate':
        return leases.isStorageMutationGateFrozen();
      case 'backup':
        return leases.isBackupActive();
      case 'document-export':
        return leases.hasActiveDocumentExport();
      case 'download':
        return false; // Evaluated per-path via active download URIs below.
      case 'deepseek-import':
        return leases.hasPendingDeepseekImport();
      case 'skill-staging':
        return leases.hasPendingSkillStorageWork();
      case 'voice':
        return leases.isVoiceActive();
      case 'diagnostics':
        return leases.getActiveDiagnosticTemporaryRootUri() !== undefined;
      case 'agent-working-storage':
        return leases.hasPendingAgentWork();
    }
  }

  function activeBlockingLeases(requiredLeases: readonly StorageLeaseKind[]): StorageLeaseKind[] {
    return requiredLeases.filter((lease) => isLeaseActive(lease));
  }

  return {
    async inspect(options?: StorageRequestOptions): Promise<StorageBreakdownSnapshot> {
      const signal = options?.signal;
      signal?.throwIfAborted();

      const categories: StorageCategoryBreakdown[] = [];
      categories.push(await measureConversations(signal));
      await yieldToRuntime();
      categories.push(await measureFiles(signal));
      await yieldToRuntime();
      categories.push(await measureVoiceModels(signal));
      await yieldToRuntime();
      categories.push(await measureMiniApps(signal));
      await yieldToRuntime();
      categories.push(await measureBrowserData(signal));
      await yieldToRuntime();
      categories.push(await measureTempCache(signal));

      const totalBytes = categories.reduce((sum, category) => sum + category.bytes, 0);
      const clearableBytes = categories
        .filter((category) => category.clearable)
        .reduce((sum, category) => sum + category.bytes, 0);

      return {
        measuredAt: now(),
        totalBytes,
        clearableBytes,
        categories,
      };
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
          const gateFrozen = leases.isStorageMutationGateFrozen();
          const backupActive = leases.isBackupActive();
          const agentBusy = leases.hasPendingAgentWork();
          if (gateFrozen) skippedLeases.add('storage-gate');
          if (backupActive) skippedLeases.add('backup');
          if (agentBusy) skippedLeases.add('agent-working-storage');
          if (!gateFrozen && !backupActive && !agentBusy) {
            try {
              await deps.clearWorkingStorage();
              removedEntries++;
            } catch (error) {
              if (isAbortError(error, signal)) throw error;
              if (isBusyError(error)) {
                skippedLeases.add('agent-working-storage');
              } else {
                logger.warn('Failed to clear Agent working storage during cache cleanup', {
                  error,
                });
                skippedLeases.add('agent-working-storage');
              }
            }
          }
        }

        signal?.throwIfAborted();

        // 2. Clear allowlisted cache directories and top-level scratch entries strictly inside cacheRootUri.
        const cacheRootUri = normalizeFileUri(paths.getCacheRootUri());
        if (cacheRootUri) {
          const getActiveDownloadUris = () => leases.getActiveDownloadDestinations();
          const getActiveDiagnosticUri = () => {
            const uri = leases.getActiveDiagnosticTemporaryRootUri();
            return uri ? normalizeFileUri(uri) : null;
          };

          for (const spec of TEMP_CACHE_DIRECTORY_SPECS) {
            signal?.throwIfAborted();
            const targetUri = joinFileUri(cacheRootUri, spec.name);
            if (!targetUri) continue;
            const stat = fs.stat(targetUri);
            if (!stat) continue;

            const getBlockingLeases = () => activeBlockingLeases(spec.leases);
            const blocking = getBlockingLeases();
            if (blocking.length > 0) {
              for (const lease of blocking) skippedLeases.add(lease);
              continue;
            }

            const outcome = await deleteCacheEntrySafely(fs, stat, cacheRootUri, {
              getActiveDownloadUris,
              getPreservedUri: spec.preserveActiveDiagnosticRoot
                ? getActiveDiagnosticUri
                : undefined,
              getBlockingLeases,
              signal,
            });
            removedEntries += outcome.removedEntries;
            skippedBoundaryViolations += outcome.skippedBoundaryViolations;
            for (const lease of outcome.skippedLeases) skippedLeases.add(lease);
            if (spec.preserveActiveDiagnosticRoot && outcome.skippedForPreservedUri) {
              skippedLeases.add('diagnostics');
            }
            await yieldToRuntime();
          }

          let rootEntries: readonly StorageFsEntry[] = [];
          try {
            rootEntries = fs.list(cacheRootUri);
          } catch {
            rootEntries = [];
          }

          for (const entry of rootEntries) {
            signal?.throwIfAborted();
            const spec = TEMP_CACHE_ROOT_ENTRY_SPECS.find(
              (candidate) => candidate.kind === entry.kind && candidate.pattern.test(entry.name),
            );
            if (!spec) continue;

            const getBlockingLeases = () => activeBlockingLeases(spec.leases);
            const blocking = getBlockingLeases();
            if (blocking.length > 0) {
              for (const lease of blocking) skippedLeases.add(lease);
              continue;
            }

            const outcome = await deleteCacheEntrySafely(fs, entry, cacheRootUri, {
              getActiveDownloadUris,
              getBlockingLeases,
              signal,
            });
            removedEntries += outcome.removedEntries;
            skippedBoundaryViolations += outcome.skippedBoundaryViolations;
            for (const lease of outcome.skippedLeases) skippedLeases.add(lease);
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
