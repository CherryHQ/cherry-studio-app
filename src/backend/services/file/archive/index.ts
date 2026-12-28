import type * as z from 'zod';

import {
  extractZipEntries,
  readZipDirectory,
  type ZipDirectory,
  type ZipEntry,
  type ZipSource,
} from '@/backend/utils/zipReader';

import { FileOperationError } from '../errors';
import { scanLines } from '../ranges';
import { decodeManagedUtf8, ManagedTextError } from '../text';

const MiB = 1024 * 1024;
const format = {
  invalid: () => new FileOperationError('Unsafe, corrupt or unsupported ZIP archive.'),
  maxNameBytes: 512,
  decodeName(bytes: Uint8Array) {
    try {
      return decodeManagedUtf8(bytes, 512).text;
    } catch {
      return null;
    }
  },
};

export function archiveDirectory(source: ZipSource) {
  const seen = new Set<string>();
  return readZipDirectory(source, {
    ...format,
    maxRecords: 10000,
    maxExpandedBytes: 1024 * MiB,
    tooLarge: () => new FileOperationError('ZIP exceeds 10,000 records or 1 GiB expanded.'),
    allowDirectories: true,
    checkLocalRanges: true,
    checkRecord({ path }) {
      const key = path.normalize('NFC');
      if (
        /^[a-z]:/i.test(path) ||
        path.includes('\\') ||
        path.split('/').some((p) => !p || p === '.' || p === '..') ||
        seen.has(key)
      )
        throw format.invalid();
      seen.add(key);
    },
  });
}

export async function extractMember(
  source: ZipSource,
  directory: ZipDirectory,
  entry: ZipEntry,
  signal: AbortSignal,
  write: (chunk: Uint8Array) => void,
) {
  await extractZipEntries(
    source,
    { start: directory.start, entries: [entry] },
    {
      ...format,
      verifyCrc: true,
      signal,
      open: () => ({ write }),
    },
  );
}

type ArchiveQuery = {
  path?: string;
  query?: string;
  offset?: number;
  limit?: number;
  start_line?: number;
  prefix?: string;
};

export async function readArchive(
  source: ZipSource,
  input: ArchiveQuery,
  signal: AbortSignal,
): Promise<Record<string, z.core.util.JSONType>> {
  const { path, query, offset = 0, limit = 20, prefix = '', start_line } = input;
  const directory = archiveDirectory(source);
  const entries = directory.entries.filter((e) =>
    path ? e.name === path : e.name.startsWith(prefix),
  );
  if (path && !entries.length) throw new FileOperationError('Member not found.');
  if (!path && !query) {
    const files = entries
      .slice(offset, offset + limit)
      .map(({ name, size, compressedSize }) => ({ name, size, compressedSize }));
    return {
      total: entries.length,
      files,
      nextOffset: offset + files.length < entries.length ? offset + files.length : null,
    };
  }
  let expanded = 0;
  let cursor = offset;
  let matches = 0;
  const skipped: string[] = [];
  const hits: { path: string; line: number; text: string; clipped: boolean }[] = [];
  // Limit work even on archives consisting entirely of tiny or non-text members.
  for (; cursor < entries.length && cursor - offset < 100; cursor++) {
    signal.throwIfAborted();
    const entry = entries[cursor]!;
    if (entry.size > 5 * MiB) {
      if (path)
        throw new FileOperationError('Member exceeds 5 MiB. Use extract_archive then scan_text.');
      skipped.push(entry.name);
      continue;
    }
    if (expanded + entry.size > 16 * MiB) break;
    expanded += entry.size;
    const bytes = new Uint8Array(entry.size);
    let pos = 0;
    await extractMember(source, directory, entry, signal, (chunk) => {
      bytes.set(chunk, pos);
      pos += chunk.length;
    });
    try {
      const scan = await scanLines(
        { size: bytes.length, read: (start, length) => bytes.subarray(start, start + length) },
        { query, limit: Math.max(1, limit - hits.length), start_line },
        signal,
      );
      if (path) return { path, ...scan };
      matches += scan.matches;
      for (const row of scan.rows) {
        if (hits.length >= limit) break;
        hits.push({ path: entry.name, line: row.line, text: row.text, clipped: row.clipped });
      }
    } catch (error) {
      if (path || !(error instanceof ManagedTextError || error instanceof FileOperationError))
        throw error;
      skipped.push(entry.name);
    }
  }
  return {
    hits,
    matches,
    skipped,
    scanned: cursor - offset - skipped.length,
    total: entries.length,
    nextOffset: cursor < entries.length ? cursor : null,
    complete: !offset && !skipped.length && cursor === entries.length,
  };
}
