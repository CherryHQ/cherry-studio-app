import {
  extractZipEntries,
  readZipDirectory,
  type ZipDirectory,
  type ZipEntry,
} from '@/backend/utils/zipReader';
import { SkillsError } from '@/shared/contracts/skills';

import { decodeUtf8, isSafePackagePath, type SkillPackageFiles } from './skillPackage';

/** Compressed and expanded ceiling for a single Skill archive (e.g. enterprise sync). */
export const SKILL_ARCHIVE_MAX_BYTES = 32 * 1024 * 1024;
/** Compressed download ceiling for a multi-skill collection bundle. */
export const SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES = 64 * 1024 * 1024;
/** Expanded central-directory ceiling across a multi-skill collection bundle before per-skill splitting. */
export const SKILL_COLLECTION_ARCHIVE_MAX_EXPANDED_BYTES = 256 * 1024 * 1024;
/** Zip-bomb guard: deflated entries over 1 MiB cannot expand past 100x their compressed size. */
export const SKILL_ARCHIVE_MAX_EXPANSION_RATIO = 100;
const RATIO_CHECK_MIN_BYTES = 1024 * 1024;
const ARCHIVE_MAX_FILES = 10_000;

const invalid = () =>
  new SkillsError('package-invalid', 'The Skill archive is invalid or has unsafe paths.');

export type SkillCollectionArchive = {
  readonly entries: readonly ZipEntry[];
  /** Extracts only the requested central-directory entries, verifying local headers and CRC32. */
  extract(
    selectedEntries: readonly ZipEntry[],
    options?: { maxExpandedBytes?: number; signal?: AbortSignal },
  ): Promise<SkillPackageFiles>;
};

function preflightArchiveDirectory(
  bytes: Uint8Array,
  limits: { maxCompressedBytes: number; maxExpandedBytes: number },
): {
  source: { size: number; read(offset: number, length: number): Uint8Array };
  directory: ZipDirectory;
} {
  if (bytes.byteLength > limits.maxCompressedBytes) {
    throw new SkillsError(
      'package-too-large',
      `The Skill archive exceeds ${limits.maxCompressedBytes} bytes.`,
      {
        details: {
          actual: bytes.byteLength,
          limit: limits.maxCompressedBytes,
          unit: 'bytes',
        },
      },
    );
  }
  const source = {
    size: bytes.byteLength,
    read: (offset: number, length: number) => bytes.subarray(offset, offset + length),
  };
  // Preflight the central directory before expanding any untrusted bytes.
  const paths = new Map<string, string>();
  const directories = new Set<string>();
  const directory = readZipDirectory(source, {
    invalid,
    decodeName: decodeUtf8,
    tooLarge: (expandedBytes) =>
      new SkillsError(
        'package-too-large',
        `The expanded Skill archive exceeds ${limits.maxExpandedBytes} bytes.`,
        {
          details: {
            ...(expandedBytes !== undefined ? { actual: expandedBytes } : {}),
            limit: limits.maxExpandedBytes,
            unit: 'bytes',
          },
        },
      ),
    maxRecords: ARCHIVE_MAX_FILES,
    maxExpandedBytes: limits.maxExpandedBytes,
    allowDirectories: true,
    checkRecord: ({ path, directory: isDirectory }) => {
      if (!isSafePackagePath(path)) throw invalid();
      const parts = path.split('/');
      for (let length = 1; length <= parts.length; length++) {
        const prefix = parts.slice(0, length).join('/');
        const folded = prefix.normalize('NFC').toLowerCase();
        if (paths.has(folded) && paths.get(folded) !== prefix) throw invalid();
        paths.set(folded, prefix);
        if (length < parts.length || isDirectory) directories.add(prefix);
      }
    },
  });
  if (directory.entries.some((entry) => directories.has(entry.name))) throw invalid();

  for (const entry of directory.entries) {
    if (entry.compression === 8 && entry.size > RATIO_CHECK_MIN_BYTES) {
      const maxForEntry = Math.max(entry.compressedSize, 1) * SKILL_ARCHIVE_MAX_EXPANSION_RATIO;
      if (entry.size > maxForEntry) {
        throw new SkillsError(
          'package-too-large',
          'A Skill archive entry exceeds the safe compression ratio.',
          {
            details: {
              actual: entry.size,
              limit: maxForEntry,
              unit: 'bytes',
              subject: entry.name,
            },
          },
        );
      }
    }
  }

  return { source, directory };
}

async function extractSelected(
  source: { size: number; read(offset: number, length: number): Uint8Array },
  directoryStart: number,
  selectedEntries: readonly ZipEntry[],
  options: { maxExpandedBytes?: number; signal?: AbortSignal } = {},
): Promise<SkillPackageFiles> {
  const { maxExpandedBytes, signal } = options;
  if (maxExpandedBytes !== undefined) {
    const total = selectedEntries.reduce((sum, entry) => sum + entry.size, 0);
    if (total > maxExpandedBytes) {
      throw new SkillsError(
        'package-too-large',
        `The expanded Skill package exceeds ${maxExpandedBytes} bytes.`,
        {
          details: {
            actual: total,
            limit: maxExpandedBytes,
            unit: 'bytes',
          },
        },
      );
    }
  }
  const ordered = [...selectedEntries].sort((a, b) => a.offset - b.offset);
  const files = new Map<string, Uint8Array>();
  try {
    await extractZipEntries(
      source,
      { entries: ordered, start: directoryStart },
      {
        invalid,
        decodeName: decodeUtf8,
        verifyCrc: true,
        signal,
        open: (entry) => {
          const output = new Uint8Array(entry.size);
          let written = 0;
          files.set(entry.name, output);
          return {
            write: (chunk) => {
              output.set(chunk, written);
              written += chunk.byteLength;
            },
          };
        },
      },
    );
    return files;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof SkillsError) throw error;
    throw new SkillsError('package-invalid', 'The Skill archive could not be read.', {
      cause: error,
    });
  }
}

/**
 * Preflights a multi-skill collection archive without inflating its entries, allowing
 * callers to split and extract individual skills within their per-skill budgets.
 */
export function openSkillCollectionArchive(bytes: Uint8Array): SkillCollectionArchive {
  const { source, directory } = preflightArchiveDirectory(bytes, {
    maxCompressedBytes: SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES,
    maxExpandedBytes: SKILL_COLLECTION_ARCHIVE_MAX_EXPANDED_BYTES,
  });
  return {
    entries: directory.entries,
    extract: (selectedEntries, options) =>
      extractSelected(source, directory.start, selectedEntries, options),
  };
}

/** Bounded streaming inflation; files remain in memory and are never executed or extracted. */
export async function readSkillArchive(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<SkillPackageFiles> {
  const { source, directory } = preflightArchiveDirectory(bytes, {
    maxCompressedBytes: SKILL_ARCHIVE_MAX_BYTES,
    maxExpandedBytes: SKILL_ARCHIVE_MAX_BYTES,
  });
  return extractSelected(source, directory.start, directory.entries, {
    maxExpandedBytes: SKILL_ARCHIVE_MAX_BYTES,
    signal,
  });
}
