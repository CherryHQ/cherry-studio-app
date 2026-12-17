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

function basenameFromUri(uri: string): string {
  const trimmed = uri.replace(/\/+$/, '');
  const slash = trimmed.lastIndexOf('/');
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

/** Default Expo FileSystem adapter for local sandbox inspection and safe deletion. */
export function createExpoStorageFileSystem(): StorageFileSystem {
  return {
    stat(uri: string): StorageFsEntry | null {
      try {
        const info = Paths.info(uri);
        if (!info.exists) return null;
        if (info.isDirectory) {
          const directory = new Directory(uri);
          let canonicalUri: string | undefined;
          try {
            canonicalUri = directory.info().uri;
          } catch {
            canonicalUri = undefined;
          }
          return {
            uri: directory.uri,
            name: directory.name || basenameFromUri(directory.uri),
            kind: 'directory',
            canonicalUri,
          };
        }
        const file = new File(uri);
        let canonicalUri: string | undefined;
        try {
          canonicalUri = file.info().uri;
        } catch {
          canonicalUri = undefined;
        }
        return {
          uri: file.uri,
          name: file.name || basenameFromUri(file.uri),
          kind: 'file',
          size: safeByteCount(file.size),
          canonicalUri,
        };
      } catch {
        return null;
      }
    },
    list(directoryUri: string): readonly StorageFsEntry[] {
      try {
        const directory = new Directory(directoryUri);
        if (!directory.exists) return [];
        const entries: StorageFsEntry[] = [];
        for (const item of directory.list()) {
          if (item instanceof Directory) {
            entries.push({
              uri: item.uri,
              name: item.name || basenameFromUri(item.uri),
              kind: 'directory',
            });
          } else {
            entries.push({
              uri: item.uri,
              name: item.name || basenameFromUri(item.uri),
              kind: 'file',
              size: safeByteCount(item.size),
            });
          }
        }
        return entries;
      } catch {
        return [];
      }
    },
    delete(uri: string, kind: StorageFsNodeKind): void {
      if (kind === 'directory') {
        const directory = new Directory(uri);
        if (directory.exists) directory.delete();
        return;
      }
      const file = new File(uri);
      if (file.exists) file.delete();
    },
  };
}

/** Measures a single file without following symlinks or crossing `allowedRootUri`. */
export function measureSingleFile(
  fs: StorageFileSystem,
  fileUri: string,
  allowedRootUri: string,
): TreeMeasurement {
  if (!isUriWithinRoot(fileUri, allowedRootUri, { allowEqual: false })) {
    return { bytes: 0, itemCount: 0, exists: false, skippedBoundaryViolations: 1 };
  }
  const entry = fs.stat(fileUri);
  if (!entry) return { bytes: 0, itemCount: 0, exists: false, skippedBoundaryViolations: 0 };
  if (entry.isSymbolicLink) {
    return { bytes: 0, itemCount: 0, exists: true, skippedBoundaryViolations: 1 };
  }
  const canonical = entry.canonicalUri ?? fs.resolveCanonicalUri?.(entry.uri);
  if (canonical !== undefined) {
    if (!canonical || !isUriWithinRoot(canonical, allowedRootUri, { allowEqual: false })) {
      return { bytes: 0, itemCount: 0, exists: true, skippedBoundaryViolations: 1 };
    }
  }
  if (entry.kind !== 'file') {
    return { bytes: 0, itemCount: 0, exists: true, skippedBoundaryViolations: 0 };
  }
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
  options?: {
    signal?: AbortSignal;
    maxDepth?: number;
    excludeChildUris?: readonly string[];
  },
): Promise<TreeMeasurement> {
  const signal = options?.signal;
  signal?.throwIfAborted();

  const normalizedRoot = normalizeFileUri(rootUri);
  if (!normalizedRoot) {
    return { bytes: 0, itemCount: 0, exists: false, skippedBoundaryViolations: 1 };
  }

  const rootStat = fs.stat(normalizedRoot);
  if (!rootStat) {
    return { bytes: 0, itemCount: 0, exists: false, skippedBoundaryViolations: 0 };
  }
  if (rootStat.isSymbolicLink) {
    return { bytes: 0, itemCount: 0, exists: true, skippedBoundaryViolations: 1 };
  }
  if (rootStat.kind === 'file') {
    return {
      bytes: safeByteCount(rootStat.size),
      itemCount: 1,
      exists: true,
      skippedBoundaryViolations: 0,
    };
  }

  const maxDepth = options?.maxDepth ?? MAX_STORAGE_TRAVERSAL_DEPTH;
  const excluded = new Set(
    (options?.excludeChildUris ?? [])
      .map((uri) => normalizeFileUri(uri))
      .filter((uri): uri is string => uri !== null),
  );
  const visitedDirectories = new Set<string>([normalizedRoot]);
  const rootCanonical = rootStat.canonicalUri ?? fs.resolveCanonicalUri?.(normalizedRoot);
  if (rootCanonical) {
    const normalizedCanonical = normalizeFileUri(rootCanonical);
    if (normalizedCanonical) visitedDirectories.add(normalizedCanonical);
  }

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

      if (child.isSymbolicLink) {
        skippedBoundaryViolations++;
        continue;
      }

      const normalizedChild = normalizeFileUri(child.uri);
      if (
        !normalizedChild ||
        !isUriWithinRoot(normalizedChild, normalizedRoot, { allowEqual: false })
      ) {
        skippedBoundaryViolations++;
        continue;
      }

      if (excluded.has(normalizedChild)) continue;

      const resolvedCanonical = child.canonicalUri ?? fs.resolveCanonicalUri?.(normalizedChild);
      if (resolvedCanonical !== undefined) {
        const normalizedCanonical = resolvedCanonical ? normalizeFileUri(resolvedCanonical) : null;
        if (
          !normalizedCanonical ||
          !isUriWithinRoot(normalizedCanonical, normalizedRoot, { allowEqual: false })
        ) {
          skippedBoundaryViolations++;
          continue;
        }
        if (child.kind === 'directory' && visitedDirectories.has(normalizedCanonical)) {
          skippedBoundaryViolations++;
          continue;
        }
      }

      if (child.kind === 'directory') {
        if (current.depth >= maxDepth || visitedDirectories.has(normalizedChild)) {
          skippedBoundaryViolations++;
          continue;
        }
        visitedDirectories.add(normalizedChild);
        if (resolvedCanonical) {
          const normalizedCanonical = normalizeFileUri(resolvedCanonical);
          if (normalizedCanonical) visitedDirectories.add(normalizedCanonical);
        }
        stack.push({ uri: normalizedChild, depth: current.depth + 1 });
      } else {
        const size =
          child.size !== undefined
            ? safeByteCount(child.size)
            : safeByteCount(fs.stat(normalizedChild)?.size);
        bytes += size;
        itemCount++;
      }
    }
  }

  return { bytes, itemCount, exists: true, skippedBoundaryViolations };
}
