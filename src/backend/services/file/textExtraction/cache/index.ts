import { Directory, File, Paths } from 'expo-file-system';
import { deleteAsync, getInfoAsync, readDirectoryAsync } from 'expo-file-system/legacy';
import * as z from 'zod';

import type { FileEntry } from '@/shared/data/types/file';
import { MAX_PDF_ATTACHMENT_PAGES } from '@/shared/utils/fileAttachmentPolicy';

import type { ExtractResult } from '../../../../../../modules/pdf-text-extractor';

// Increment when native extraction policy changes. Cached text is disposable, never canonical.
const CACHE_VERSION = 5;
const MAX_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 256;
const PRUNE_COOLDOWN_MS = 5 * 60 * 1000;
let lastPruneAt = 0;
const resultSchema = (maxPages: number) =>
  z.object({
    text: z.string().max(1_000_000),
    totalPages: z.number().int().nonnegative(),
    extractedPages: z.number().int().min(0).max(maxPages),
    isTruncated: z.boolean(),
    extractionError: z.literal(false),
    ocrError: z.literal(false),
    ocrUnavailable: z.boolean(),
    unrecognizedPages: z.array(z.number().int().min(1).max(maxPages)).max(maxPages),
    tables: z
      .array(z.array(z.array(z.string()).max(64)).max(500))
      .max(50)
      .optional(),
  });

function directory(): Directory {
  return new Directory(Paths.cache, 'PdfText');
}

/** Managed filenames contain the immutable entry ID. Never persist a sandbox path. */
export function fileTextCacheFile(
  source: File,
  language: string,
  kind: 'pdf' | 'image' = 'pdf',
): File {
  return new File(
    directory(),
    `${source.name}.v${CACHE_VERSION}.${kind}.${source.size}.${source.modificationTime ?? 0}.${MAX_PDF_ATTACHMENT_PAGES}.${language}.json`,
  );
}

export async function readFileTextCache(
  file: File,
  maxPages = MAX_PDF_ATTACHMENT_PAGES,
): Promise<ExtractResult | undefined> {
  try {
    if (!file.exists || file.size > MAX_ENTRY_BYTES) return undefined;
    return resultSchema(maxPages).parse(JSON.parse(await file.text()));
  } catch {
    // An interrupted write or an OS-purged cache is a miss, not a document error.
    return undefined;
  }
}

export async function writeFileTextCache(
  file: File,
  result: ExtractResult,
  maxPages = MAX_PDF_ATTACHMENT_PAGES,
): Promise<void> {
  if (result.extractionError || result.ocrError) return;
  try {
    const data = JSON.stringify(resultSchema(maxPages).parse(result));
    if (
      data.length * 3 > MAX_ENTRY_BYTES &&
      new TextEncoder().encode(data).byteLength > MAX_ENTRY_BYTES
    )
      return;
    const folder = directory();
    folder.create({ intermediates: true, idempotent: true });
    await file.write(data);
    const now = Date.now();
    if (lastPruneAt === 0 || now - lastPruneAt >= PRUNE_COOLDOWN_MS) {
      lastPruneAt = now;
      void pruneFileTextCache(folder).catch(() => {});
    }
  } catch {
    // Cache storage failure must not discard successfully extracted document text.
  }
}

async function pruneFileTextCache(folder: Directory): Promise<void> {
  const names = await readDirectoryAsync(folder.uri);
  const folderUri = folder.uri.replace(/\/$/, '');
  const files = await Promise.all(
    names.map((name) => getInfoAsync(`${folderUri}/${encodeURIComponent(name)}`)),
  );
  const entries = files
    .filter((info) => info.exists)
    .filter((info) => !info.isDirectory)
    .sort((a, b) => b.modificationTime - a.modificationTime);
  let bytes = 0;
  for (const [index, { uri, size }] of entries.entries()) {
    bytes += size;
    if (bytes > MAX_CACHE_BYTES || index >= MAX_CACHE_ENTRIES) {
      await deleteAsync(uri, { idempotent: true });
    }
  }
}

export function deleteFileTextCache(entry: Pick<FileEntry, 'id'>): void {
  deleteFileTextCaches([entry]);
}

export function deleteFileTextCaches(entries: readonly Pick<FileEntry, 'id'>[]): void {
  if (entries.length === 0) return;
  const folder = directory();
  if (!folder.exists) return;

  const ids = new Set<string>();
  const dottedPrefixes: string[] = [];
  for (const { id } of entries) {
    if (id.includes('.')) dottedPrefixes.push(`${id}.`);
    else ids.add(id);
  }

  let firstError: { cause: unknown } | undefined;
  for (const file of folder.list()) {
    if (!(file instanceof File)) continue;
    const name = file.name;
    const dotIndex = name.indexOf('.');
    if (dotIndex === -1) continue;
    if (
      !ids.has(name.slice(0, dotIndex)) &&
      !dottedPrefixes.some((prefix) => name.startsWith(prefix))
    ) {
      continue;
    }
    try {
      file.delete();
    } catch (error) {
      firstError ??= { cause: error };
    }
  }
  if (firstError) throw firstError.cause;
}

/** Called at the cold-start restore gate, before file readers exist. */
export function resetFileTextCacheForRestore(): void {
  lastPruneAt = 0;
  const folder = directory();
  if (folder.exists) folder.delete();
}
