import {
  extractZipEntries,
  readZipDirectory,
  type ZipEntry,
  type ZipSource,
} from '@/backend/utils/zipReader';
import { SkillsError } from '@/shared/contracts/skills';

import { decodeUtf8, isSafePackagePath, type SkillPackageFiles } from './skillPackage';

/** Compressed and expanded ceiling for a single Skill archive (e.g. enterprise sync). */
export const SKILL_ARCHIVE_MAX_BYTES = 32 * 1024 * 1024;
/** Compressed download ceiling for a multi-skill collection bundle. */
export const SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES = 64 * 1024 * 1024;
const ARCHIVE_MAX_FILES = 10_000;

const invalid = () =>
  new SkillsError('package-invalid', 'The Skill archive is invalid or has unsafe paths.');

export type SkillCollectionArchive = {
  readonly byteLength: number;
  readonly entries: readonly ZipEntry[];
  extract(
    entries: readonly ZipEntry[],
    signal?: AbortSignal,
    stripPrefix?: string,
  ): Promise<SkillPackageFiles>;
};

export function skillArchiveTooLarge(limit: number, actual?: number, cause?: unknown) {
  return new SkillsError('package-too-large', `The Skill archive exceeds ${limit} bytes.`, {
    cause,
    details: { limit, actual, unit: 'bytes', archive: true },
  });
}

function openSkillArchive(
  bytes: Uint8Array,
  maxCompressedBytes: number,
  maxExpandedBytes = Infinity,
): SkillCollectionArchive {
  if (bytes.byteLength > maxCompressedBytes)
    throw skillArchiveTooLarge(maxCompressedBytes, bytes.byteLength);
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
    tooLarge: () => skillArchiveTooLarge(maxExpandedBytes),
    maxRecords: ARCHIVE_MAX_FILES,
    maxExpandedBytes,
    checkLocalRanges: true,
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

  return {
    byteLength: bytes.byteLength,
    entries: directory.entries,
    extract: (entries, signal, stripPrefix) =>
      extractSelected(source, directory.start, entries, signal, stripPrefix),
  };
}

async function extractSelected(
  source: ZipSource,
  directoryStart: number,
  entries: readonly ZipEntry[],
  signal?: AbortSignal,
  stripPrefix = '',
): Promise<SkillPackageFiles> {
  const files = new Map<string, Uint8Array>();
  try {
    await extractZipEntries(
      source,
      { entries, start: directoryStart },
      {
        invalid,
        decodeName: decodeUtf8,
        verifyCrc: true,
        signal,
        open: (entry) => {
          const output = new Uint8Array(entry.size);
          let written = 0;
          files.set(entry.name.slice(stripPrefix.length), output);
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
  return openSkillArchive(bytes, SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES);
}

/** Bounded streaming inflation; extracted files remain in memory. */
export async function readSkillArchive(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<SkillPackageFiles> {
  const archive = openSkillArchive(bytes, SKILL_ARCHIVE_MAX_BYTES, SKILL_ARCHIVE_MAX_BYTES);
  return archive.extract(archive.entries, signal);
}
