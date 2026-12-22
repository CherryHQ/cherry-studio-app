import { Paths } from 'expo-file-system';
import { getInfoAsync, readDirectoryAsync } from 'expo-file-system/legacy';

import { yieldToRuntime } from '@/shared/utils/yieldToRuntime';

import { getBackupStorage } from '../../../../modules/backup-storage';
import { isUriWithinRoot, joinFileUri, normalizeFileUri } from './storagePathGuard';

export const MAX_STORAGE_TRAVERSAL_DEPTH = 16;
const SIZE_BATCH = 16;

export type StorageFsNodeKind = 'file' | 'directory';

export type StorageFsEntry = {
  kind: StorageFsNodeKind;
  isSymbolicLink?: boolean;
  canonicalUri?: string;
};

export interface StorageFileSystem {
  stat(uri: string): StorageFsEntry | null;
  list(directoryUri: string): Promise<readonly string[]>;
  fileSize(uri: string): Promise<number | null>;
  /** Return bytes unlinked, or null if the file has already disappeared. */
  deleteFile?(uri: string): number | null;
  resolveCanonicalUri?(uri: string): string | null;
}

export type TreeMeasurement = {
  bytes: number;
  itemCount: number;
  exists: boolean;
  skippedBoundaryViolations: number;
};

export function safeByteCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function emptyMeasurement(exists: boolean, skippedBoundaryViolations = 0): TreeMeasurement {
  return { bytes: 0, itemCount: 0, exists, skippedBoundaryViolations };
}

/** Names returned by readDirectoryAsync are raw single path components, including spaces and '#'. */
export function childFileUri(parent: string, name: string): string | null {
  return joinFileUri(parent, encodeURIComponent(name));
}

export function isStorageLink(fs: StorageFileSystem, uri: string, entry: StorageFsEntry): boolean {
  const canonical = entry.canonicalUri ?? fs.resolveCanonicalUri?.(uri);
  return (
    Boolean(entry.isSymbolicLink) ||
    (canonical !== undefined && (!canonical || normalizeFileUri(canonical) !== uri))
  );
}

export function createExpoStorageFileSystem(): StorageFileSystem {
  const unlinkCacheFile = getBackupStorage()?.unlinkCacheFile;
  const cache = normalizeFileUri(Paths.cache.uri);
  return {
    stat(uri) {
      // Legacy getInfoAsync recursively sizes directories. Check the type before requesting sizes.
      const info = Paths.info(uri);
      if (!info.exists) return null;
      if (typeof info.isDirectory !== 'boolean') throw new Error('Unknown storage entry type');
      return { kind: info.isDirectory ? 'directory' : 'file' };
    },
    list: readDirectoryAsync,
    async fileSize(uri) {
      const info = await getInfoAsync(uri);
      return info.exists && !info.isDirectory ? info.size : null;
    },
    // Expo's File.delete() can recurse if the path becomes a directory. Only the
    // native file-only operation can report a successful unlink and its byte count.
    deleteFile:
      unlinkCacheFile && cache
        ? (uri) => {
            if (!isUriWithinRoot(uri, cache)) throw new Error('Invalid cache file');
            const components = uri
              .slice(cache.length + 1)
              .split('/')
              .map(decodeURIComponent);
            return unlinkCacheFile(components);
          }
        : undefined,
  };
}

export async function measureSingleFile(
  fs: StorageFileSystem,
  fileUri: string,
  allowedRootUri: string,
): Promise<TreeMeasurement> {
  const uri = normalizeFileUri(fileUri);
  if (!uri || !isUriWithinRoot(uri, allowedRootUri)) return emptyMeasurement(false, 1);
  const entry = fs.stat(uri);
  if (!entry) return emptyMeasurement(false);
  if (entry.kind !== 'file' || isStorageLink(fs, uri, entry)) return emptyMeasurement(true, 1);
  const size = await fs.fileSize(uri);
  if (size === null) return emptyMeasurement(false);
  return { bytes: safeByteCount(size), itemCount: 1, exists: true, skippedBoundaryViolations: 0 };
}

export async function measureDirectoryTree(
  fs: StorageFileSystem,
  rootUri: string,
  options?: { signal?: AbortSignal; maxDepth?: number },
): Promise<TreeMeasurement> {
  const signal = options?.signal;
  signal?.throwIfAborted();

  const root = normalizeFileUri(rootUri);
  if (!root) return emptyMeasurement(false, 1);
  const rootStat = fs.stat(root);
  if (!rootStat) return emptyMeasurement(false);
  if (rootStat.kind !== 'directory' || isStorageLink(fs, root, rootStat)) {
    return emptyMeasurement(true, 1);
  }

  const maxDepth = options?.maxDepth ?? MAX_STORAGE_TRAVERSAL_DEPTH;
  const visited = new Set([root]);
  const stack = [{ uri: root, depth: 0 }];
  const result = emptyMeasurement(true);

  while (stack.length > 0) {
    signal?.throwIfAborted();
    const current = stack.pop()!;
    const names = await fs.list(current.uri);
    signal?.throwIfAborted();
    for (let start = 0; start < names.length; start += SIZE_BATCH) {
      if (start > 0) await yieldToRuntime();
      signal?.throwIfAborted();
      const sizes = await Promise.all(
        names.slice(start, start + SIZE_BATCH).map((name) => {
          const uri = childFileUri(current.uri, name);
          if (!uri || !isUriWithinRoot(uri, root)) {
            result.skippedBoundaryViolations++;
            return null;
          }
          const entry = fs.stat(uri);
          if (!entry) return null;
          if (isStorageLink(fs, uri, entry)) {
            result.skippedBoundaryViolations++;
            return null;
          }
          if (entry.kind === 'file') return fs.fileSize(uri);
          if (current.depth >= maxDepth || visited.has(uri)) {
            result.skippedBoundaryViolations++;
            return null;
          }
          visited.add(uri);
          stack.push({ uri, depth: current.depth + 1 });
          return null;
        }),
      );
      signal?.throwIfAborted();
      for (const size of sizes) {
        if (size === null) continue;
        result.bytes += safeByteCount(size);
        result.itemCount++;
      }
    }
  }

  return result;
}
