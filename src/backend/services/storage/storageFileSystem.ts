import { Directory, File, Paths } from 'expo-file-system';

import { yieldToRuntime } from '@/shared/utils/yieldToRuntime';

import { isUriWithinRoot, normalizeFileUri } from './storagePathGuard';

export const MAX_STORAGE_TRAVERSAL_DEPTH = 16;
const YIELD_EVERY_ENTRIES = 64;

export type StorageFsNodeKind = 'file' | 'directory';

export type StorageFsEntry = {
  uri: string;
  name: string;
  kind: StorageFsNodeKind;
  size?: number;
  isSymbolicLink?: boolean;
  canonicalUri?: string;
};

export interface StorageFileSystem {
  stat(uri: string): StorageFsEntry | null;
  list(directoryUri: string): readonly StorageFsEntry[];
  delete(uri: string, kind: StorageFsNodeKind): void;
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

function entryName(name: string, uri: string): string {
  if (name) return name;
  const trimmed = uri.replace(/\/+$/, '');
  const slash = trimmed.lastIndexOf('/');
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

function emptyMeasurement(exists: boolean, skippedBoundaryViolations = 0): TreeMeasurement {
  return { bytes: 0, itemCount: 0, exists, skippedBoundaryViolations };
}

/**
 * Validates that an adapter-supplied canonical URI stays strictly inside `allowedRoot`.
 * Returns `undefined` when the adapter does not report canonical paths, `null` when escaping.
 */
function resolveContainedCanonicalUri(
  fs: StorageFileSystem,
  entry: StorageFsEntry,
  normalizedUri: string,
  allowedRoot: string,
): string | null | undefined {
  const rawCanonical = entry.canonicalUri ?? fs.resolveCanonicalUri?.(normalizedUri);
  if (rawCanonical === undefined) return undefined;
  const normalizedCanonical = rawCanonical ? normalizeFileUri(rawCanonical) : null;
  if (!normalizedCanonical || !isUriWithinRoot(normalizedCanonical, allowedRoot)) {
    return null;
  }
  return normalizedCanonical;
}

/** Default Expo FileSystem adapter for local sandbox inspection and safe deletion. */
export function createExpoStorageFileSystem(): StorageFileSystem {
  return {
    stat(uri: string): StorageFsEntry | null {
      try {
        const info = Paths.info(uri);
        if (!info.exists) return null;
        if (info.isDirectory) {
          // Avoid `directory.info()`, which synchronously walks and sums the full subtree on JS.
          const directory = new Directory(uri);
          return {
            uri: directory.uri,
            name: entryName(directory.name, directory.uri),
            kind: 'directory',
          };
        }
        const file = new File(uri);
        return {
          uri: file.uri,
          name: entryName(file.name, file.uri),
          kind: 'file',
          size: safeByteCount(file.size),
        };
      } catch {
        return null;
      }
    },
    list(directoryUri: string): readonly StorageFsEntry[] {
      try {
        const directory = new Directory(directoryUri);
        if (!directory.exists) return [];
        return directory.list().map((item) =>
          item instanceof Directory
            ? { uri: item.uri, name: entryName(item.name, item.uri), kind: 'directory' }
            : {
                uri: item.uri,
                name: entryName(item.name, item.uri),
                kind: 'file',
                size: safeByteCount(item.size),
              },
        );
      } catch {
        return [];
      }
    },
    delete(uri: string, kind: StorageFsNodeKind): void {
      const target = kind === 'directory' ? new Directory(uri) : new File(uri);
      if (target.exists) target.delete();
    },
  };
}

/** Measures a single file without following symlinks or crossing `allowedRootUri`. */
export function measureSingleFile(
  fs: StorageFileSystem,
  fileUri: string,
  allowedRootUri: string,
): TreeMeasurement {
  const normalizedFile = normalizeFileUri(fileUri);
  const normalizedRoot = normalizeFileUri(allowedRootUri);
  if (!normalizedFile || !normalizedRoot || !isUriWithinRoot(normalizedFile, normalizedRoot)) {
    return emptyMeasurement(false, 1);
  }
  const entry = fs.stat(normalizedFile);
  if (!entry) return emptyMeasurement(false);
  if (
    entry.isSymbolicLink ||
    resolveContainedCanonicalUri(fs, entry, normalizedFile, normalizedRoot) === null
  ) {
    return emptyMeasurement(true, 1);
  }
  if (entry.kind !== 'file') return emptyMeasurement(true);
  return {
    bytes: safeByteCount(entry.size),
    itemCount: 1,
    exists: true,
    skippedBoundaryViolations: 0,
  };
}

/**
 * Asynchronously and cancellably sums all regular file bytes inside `rootUri`.
 * Never traverses symlinks, never leaves `rootUri`, guards against cycles, and yields
 * cooperatively so large file libraries never block UI frames.
 */
export async function measureDirectoryTree(
  fs: StorageFileSystem,
  rootUri: string,
  options?: { signal?: AbortSignal; maxDepth?: number },
): Promise<TreeMeasurement> {
  const signal = options?.signal;
  signal?.throwIfAborted();

  const normalizedRoot = normalizeFileUri(rootUri);
  if (!normalizedRoot) return emptyMeasurement(false, 1);

  const rootStat = fs.stat(normalizedRoot);
  if (!rootStat) return emptyMeasurement(false);
  if (rootStat.isSymbolicLink) return emptyMeasurement(true, 1);
  if (rootStat.kind === 'file') {
    return {
      bytes: safeByteCount(rootStat.size),
      itemCount: 1,
      exists: true,
      skippedBoundaryViolations: 0,
    };
  }

  const maxDepth = options?.maxDepth ?? MAX_STORAGE_TRAVERSAL_DEPTH;
  const visitedDirectories = new Set<string>([normalizedRoot]);
  const rootCanonical = rootStat.canonicalUri ?? fs.resolveCanonicalUri?.(normalizedRoot);
  const normalizedRootCanonical = rootCanonical ? normalizeFileUri(rootCanonical) : null;
  if (normalizedRootCanonical) visitedDirectories.add(normalizedRootCanonical);

  const stack: { uri: string; depth: number }[] = [{ uri: normalizedRoot, depth: 0 }];
  let bytes = 0;
  let itemCount = 0;
  let skippedBoundaryViolations = 0;
  let processed = 0;

  while (stack.length > 0) {
    signal?.throwIfAborted();
    const current = stack.pop()!;
    let children: readonly StorageFsEntry[];
    try {
      children = fs.list(current.uri);
    } catch {
      continue;
    }

    for (const child of children) {
      processed++;
      if (processed % YIELD_EVERY_ENTRIES === 0) {
        await yieldToRuntime();
        signal?.throwIfAborted();
      }

      const normalizedChild = child.isSymbolicLink ? null : normalizeFileUri(child.uri);
      if (!normalizedChild || !isUriWithinRoot(normalizedChild, normalizedRoot)) {
        skippedBoundaryViolations++;
        continue;
      }

      const canonical = resolveContainedCanonicalUri(fs, child, normalizedChild, normalizedRoot);
      if (canonical === null) {
        skippedBoundaryViolations++;
        continue;
      }

      if (child.kind === 'directory') {
        if (
          current.depth >= maxDepth ||
          visitedDirectories.has(normalizedChild) ||
          (canonical !== undefined && visitedDirectories.has(canonical))
        ) {
          skippedBoundaryViolations++;
          continue;
        }
        visitedDirectories.add(normalizedChild);
        if (canonical) visitedDirectories.add(canonical);
        stack.push({ uri: normalizedChild, depth: current.depth + 1 });
      } else {
        bytes +=
          child.size !== undefined
            ? safeByteCount(child.size)
            : safeByteCount(fs.stat(normalizedChild)?.size);
        itemCount++;
      }
    }
  }

  return { bytes, itemCount, exists: true, skippedBoundaryViolations };
}
