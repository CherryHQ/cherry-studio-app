import { Directory, File, FileMode } from 'expo-file-system';

import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import { createOrderedUuid } from '@/backend/data/db/schemas';
import { publishFileEntryChanges } from '@/backend/data/fileEntryChanges';
import type { FileEntryService } from '@/backend/data/services/FileEntryService';
import { storageDirectory } from '@/backend/data/storage/storagePaths';
import type { ResolvedFile } from '@/shared/contracts';
import { loggerService } from '@/shared/core/logger/LoggerService';
import {
  FALLBACK_MEDIA_TYPE,
  type FileEntry,
  type FileEntryId,
  type FileEntryProvenance,
  FileEntryIdSchema,
  filenameExtension,
  MediaTypeSchema,
  SafeExtSchema,
  SafeNameSchema,
} from '@/shared/data/types/file';
import type { FilePlacement } from '@/shared/data/types/fileLibrary';
import { resolveAudioImportMediaType } from '@/shared/utils/audioFileTypes';
import { resolveDocumentImportMediaType } from '@/shared/utils/documentFileTypes';
import { generatedImageExtension } from '@/shared/utils/imageFileTypes';
import { resolveTextImportMediaType } from '@/shared/utils/textFileTypes';

import {
  completeFileAiContent,
  readSourceAiContent,
  type AiContentWrite,
} from './aiContentMetadata';
import { deleteFilePreview } from './filePreviewCache';
import { deleteFileTextCache } from './fileTextCache';

const DATA_DIRECTORY_NAME = 'Data';
const FILE_DIRECTORY_NAME = 'Files';
const logger = loggerService.withContext('fileStorage');

export type CreateInternalEntryInput = FilePlacement &
  AiContentWrite & { provenance: FileEntryProvenance } & (
    | {
        /** Authoritative media type from the picker; extension inference is the fallback. */
        mediaType?: string;
        name?: string;
        /** Transient import source; its bytes are copied to Data/Files and the URI is not persisted. */
        source: 'uri';
        uri: string;
      }
    | {
        data: string;
        mediaType: string;
        name?: string;
        source: 'base64';
      }
    | { data: Uint8Array; mediaType: string; name: string; source: 'bytes' }
    | {
        /** UTF-8 text written verbatim. */
        data: string;
        mediaType: string;
        /** Display name; the caller owns extension inference, so it is required. */
        name: string;
        source: 'text';
      }
  );

type WrittenInternalFile = {
  filename: string;
  id: FileEntryId;
  mediaType: string;
  provenance: FileEntryProvenance;
  size: number;
};

function fileDirectory(): Directory {
  return new Directory(storageDirectory(), DATA_DIRECTORY_NAME, FILE_DIRECTORY_NAME);
}

function ensureFileDirectory(): Directory {
  const directory = fileDirectory();
  if (!directory.exists) {
    directory.create({ intermediates: true });
  }
  return directory;
}

function managedFile(id: FileEntryId, ext: string | null): File {
  const safeId = FileEntryIdSchema.parse(id);
  const safeExt = ext === null ? null : SafeExtSchema.parse(ext);
  return new File(fileDirectory(), `${safeId}${safeExt ? `.${safeExt}` : ''}`);
}

function managedFileForEntry(entry: Pick<FileEntry, 'filename' | 'id'>): File {
  return managedFile(entry.id, filenameExtension(entry.filename));
}

function projectFilename(displayFilename: string, sourceFilename: string): string {
  const displayBase =
    basenameForProjection(displayFilename) || basenameForProjection(sourceFilename);
  const displayDot = displayBase.lastIndexOf('.');
  const sourceBase = basenameForProjection(sourceFilename);
  const sourceDot = sourceBase.lastIndexOf('.');
  const rawExt =
    displayDot > 0
      ? displayBase.slice(displayDot + 1).toLowerCase()
      : sourceDot > 0
        ? sourceBase.slice(sourceDot + 1).toLowerCase()
        : null;
  // An unsafe extension is folded back into the base name so the stored
  // filename and the on-disk suffix stay in agreement with filenameExtension().
  const ext = rawExt && SafeExtSchema.safeParse(rawExt).success ? rawExt : null;
  const name = displayDot > 0 ? displayBase.slice(0, displayDot) : displayBase;
  const filename = ext ? `${name}.${ext}` : displayBase;
  return SafeNameSchema.parse(filename);
}

function basenameForProjection(value: string): string {
  return (value.split(/[\\/]/).pop() ?? value).replace(/[\s.]+$/, '');
}

function resolveMediaType(...candidates: (string | null | undefined)[]): string {
  for (const candidate of candidates) {
    if (candidate && MediaTypeSchema.safeParse(candidate).success) {
      return candidate;
    }
  }
  return FALLBACK_MEDIA_TYPE;
}

async function writeInternalFile(
  input: CreateInternalEntryInput,
  signal?: AbortSignal,
): Promise<WrittenInternalFile> {
  const id = createOrderedUuid();
  let filename: string;
  let mediaType: string;
  let write: (destination: File) => Promise<void>;

  if (input.source === 'uri') {
    const source = new File(input.uri);
    filename = projectFilename(input.name ?? source.name, source.name);
    mediaType = resolveTextImportMediaType(
      filename,
      resolveDocumentImportMediaType(filename, resolveMediaType(input.mediaType, source.type)),
    );
    mediaType = resolveAudioImportMediaType(filename, mediaType);
    write = (destination) => source.copy(destination);
  } else if (input.source === 'base64') {
    mediaType = resolveMediaType(input.mediaType);
    const ext = SafeExtSchema.parse(generatedImageExtension(mediaType));
    const name = SafeNameSchema.parse(input.name ?? `painting-${id}`);
    filename = filenameExtension(name) ? name : `${name}.${ext}`;
    const rawPayload = input.data.includes(',') ? (input.data.split(',', 2)[1] ?? '') : input.data;
    const payload = rawPayload.trim();
    if (payload.length === 0) {
      throw new Error('Cannot write an empty base64 file');
    }
    write = (destination) => destination.write(payload, { encoding: 'base64' });
  } else {
    mediaType = resolveMediaType(input.mediaType);
    filename = SafeNameSchema.parse(input.name);
    write = (destination) => destination.write(input.data);
  }

  const destination = new File(ensureFileDirectory(), `${id}${extSuffix(filename)}`);

  try {
    await write(destination);
    signal?.throwIfAborted();
    if (input.aiOperation || input.aiContentLabel) {
      await completeFileAiContent(
        {
          uri: destination.uri,
          mediaType,
          aiContentLabel: input.aiContentLabel,
          aiOperation: input.aiOperation,
        },
        signal,
      );
    }

    if (!destination.exists) {
      throw new Error(`Internal file does not exist after write: ${destination.uri}`);
    }

    const size = destination.size;
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new Error(`Internal file has an invalid size: ${destination.uri}`);
    }
    if ((input.source === 'base64' || isImageMediaType(mediaType)) && size === 0) {
      throw new Error(`Internal image file is empty after write: ${destination.uri}`);
    }

    return { filename, id, mediaType, provenance: input.provenance, size };
  } catch (error) {
    try {
      if (destination.exists) {
        destination.delete();
      }
    } catch (cleanupError) {
      logger.warn('Failed to discard partially written internal file', cleanupError as Error, {
        id,
      });
    }
    throw error;
  }
}

function extSuffix(filename: string): string {
  const ext = filenameExtension(filename);
  return ext ? `.${ext}` : '';
}

export async function createInternalEntry(
  entries: Pick<FileEntryService, 'create'>,
  input: CreateInternalEntryInput,
  signal?: AbortSignal,
): Promise<FileEntry> {
  signal?.throwIfAborted();
  const written = await writeInternalFile(input, signal);
  try {
    signal?.throwIfAborted();
    const entry = await entries.create(
      {
        ...written,
        folderId: input.folderId,
        baseFileEntryId: input.baseFileEntryId,
        conflictIfExists: input.conflictIfExists,
        workspaceFolderId: input.workspaceFolderId,
        baseUpdatedAt: input.baseUpdatedAt,
        expectedName: input.expectedName,
        ...(input.saveToLibrary === undefined ? {} : { saveToLibrary: input.saveToLibrary }),
      },
      signal,
    );
    if (input.saveToLibrary === false) publishDataApiChanges([`/files/entries/${entry.id}`]);
    else publishFileEntryChanges([entry.id]);
    return entry;
  } catch (error) {
    try {
      deleteInternalFile(written);
    } catch (cleanupError) {
      logger.warn(
        'Failed to discard an internal file after FileEntry creation failed',
        cleanupError as Error,
        { id: written.id },
      );
    }
    throw error;
  }
}

export async function discardInternalEntries(
  entries: Pick<FileEntryService, 'delete'>,
  createdEntries: readonly Pick<FileEntry, 'filename' | 'id' | 'updatedAt'>[],
): Promise<void> {
  for (const entry of createdEntries) {
    try {
      await entries.delete(entry.id);
    } catch (error) {
      logger.warn('Failed to delete a discarded FileEntry', error as Error, { id: entry.id });
      continue;
    }
    try {
      deleteInternalFile(entry);
      deleteFilePreview(entry);
      deleteFileTextCache(entry);
    } catch (error) {
      logger.warn('Failed to delete a discarded internal file', error as Error, { id: entry.id });
    }
    publishFileEntryChanges([entry.id]);
  }
}

/**
 * Replace the bytes of a draft text entry in place and record the new size.
 * The one content write in the file model: a turn may rewrite an entry it
 * produced until the turn ends, so repeated edits leave one artifact rather
 * than a chain of same-name copies. Bytes go first; a crash before the row
 * update leaves a stale `size`, which the next read tolerates, while a row
 * updated ahead of its bytes would misreport content the blob never held.
 */
export async function rewriteInternalTextEntry(
  entries: Pick<
    FileEntryService,
    'findByIdTx' | 'updateSizeTx' | 'withWriteTx' | 'assertCurrentTx'
  >,
  input: {
    data: string;
    id: FileEntryId;
    aiOperation?: AiContentWrite['aiOperation'];
    workspaceFolderId?: string | null;
    baseUpdatedAt?: number;
  },
  signal?: AbortSignal,
): Promise<FileEntry> {
  signal?.throwIfAborted();
  const { entry, file } = await entries.withWriteTx(async (tx) => {
    signal?.throwIfAborted();
    const entry = await entries.findByIdTx(tx, input.id, null);
    signal?.throwIfAborted();
    if (!entry) {
      throw new Error(`Draft file entry does not exist: ${input.id}`);
    }
    if (entry.provenance === 'imported') throw new Error('Imported file originals are immutable');
    const file = managedFileForEntry(entry);
    if (!file.exists) {
      throw new Error(`Draft file bytes are missing: ${input.id}`);
    }
    await entries.assertCurrentTx(tx, entry.id, input);
    return { entry, file };
  });
  signal?.throwIfAborted();
  const aiContentLabel = input.aiOperation
    ? null
    : await readSourceAiContent({ uri: file.uri, mediaType: entry.mediaType }, signal);
  const pending = new File(fileDirectory(), createOrderedUuid() + '.draft');
  let updatedEntry: FileEntry;
  try {
    await pending.write(input.data);
    await completeFileAiContent(
      {
        uri: pending.uri,
        mediaType: entry.mediaType,
        aiContentLabel,
        aiOperation: input.aiOperation,
      },
      signal,
    );
    updatedEntry = await entries.withWriteTx(async (tx) => {
      signal?.throwIfAborted();
      if (!(await entries.findByIdTx(tx, entry.id, null))) {
        throw new Error(`Draft file entry does not exist: ${entry.id}`);
      }
      await entries.assertCurrentTx(tx, entry.id, {
        workspaceFolderId: input.workspaceFolderId,
        baseUpdatedAt: input.baseUpdatedAt ?? entry.updatedAt,
      });
      signal?.throwIfAborted();
      // Once bytes change, complete bookkeeping even if the caller cancels.
      await pending.copy(file, { overwrite: true });
      const size = file.size;
      if (!Number.isSafeInteger(size) || size < 0) {
        throw new Error(`Rewritten internal file has an invalid size: ${file.uri}`);
      }
      return entries.updateSizeTx(tx, entry.id, size);
    });
  } finally {
    try {
      if (pending.exists) pending.delete();
    } catch (error) {
      logger.warn('Failed to discard draft preparation file', error as Error, { id: entry.id });
    }
  }
  publishFileEntryChanges([updatedEntry.id]);
  return updatedEntry;
}

/**
 * Hard-delete an entry, its bytes and its preview. The row is removed first; the unlink is
 * best-effort (a leftover blob is reclaimable by the future cache-cleanup
 * sweep, while a dangling row would not be). A `deletedAt` limits removal to that trash
 * incarnation, so a concurrent restore wins over stale cleanup.
 */
export async function deleteInternalEntry(
  entries: Pick<FileEntryService, 'deleteTx' | 'findByIdTx' | 'withWriteTx'>,
  id: FileEntryId,
  deletedAt?: number,
): Promise<boolean> {
  const deletedEntry = await entries.withWriteTx(async (tx) => {
    const entry = await entries.findByIdTx(tx, id, deletedAt);
    if (!entry) {
      return null;
    }
    await entries.deleteTx(tx, id);
    return entry;
  });

  if (!deletedEntry) {
    return false;
  }

  deleteInternalEntryFiles(deletedEntry);
  publishFileEntryChanges([deletedEntry.id]);
  return true;
}

/** Clean up bytes after their metadata removal commits, including grouped trash deletion. */
export function deleteInternalEntryFiles(entry: FileEntry): void {
  try {
    deleteInternalFile(entry);
    deleteFilePreview(entry);
    deleteFileTextCache(entry);
  } catch (error) {
    logger.warn('Failed to unlink a deleted internal file', error as Error, { id: entry.id });
  }
}

export async function resolveFileEntry(
  entries: Pick<FileEntryService, 'findById'>,
  id: FileEntryId,
): Promise<ResolvedFile | null> {
  const entry = await entries.findById(id);
  if (!entry) return null;
  const uri = getInternalFileUri(entry);
  return uri ? { entry, uri } : null;
}

export async function getFileUri(
  entries: Pick<FileEntryService, 'findById'>,
  id: FileEntryId,
): Promise<string | undefined> {
  return (await resolveFileEntry(entries, id))?.uri;
}

export function deleteInternalFile(entry: Pick<FileEntry, 'filename' | 'id'>): boolean {
  const file = managedFileForEntry(entry);
  if (!file.exists) {
    return false;
  }
  file.delete();
  return true;
}

export type ManagedFileReadability =
  | { readable: true; size?: number }
  | {
      error?: unknown;
      readable: false;
      reason: 'empty' | 'missing' | 'unreadable';
      size?: number;
    };

export function extractFileErrorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' && code.length > 0 ? code : undefined;
  }
  return undefined;
}

function isImageMediaType(mediaType: string | null | undefined): boolean {
  return Boolean(mediaType && mediaType.split(';')[0].trim().toLowerCase().startsWith('image/'));
}

/**
 * Verifies that a local file not only exists in directory metadata, but can also be opened for
 * reading (catching iOS file-protection/permission errors) and is non-empty when required.
 */
export function probeManagedFileReadability(
  file: File,
  options?: { requireNonEmpty?: boolean },
): ManagedFileReadability {
  try {
    if (!file.exists) {
      return { readable: false, reason: 'missing' };
    }
  } catch (error) {
    return { error, readable: false, reason: 'unreadable' };
  }

  let size: number | undefined;
  try {
    if (typeof file.size === 'number') {
      size = file.size;
    }
  } catch (error) {
    return { error, readable: false, reason: 'unreadable' };
  }

  if (options?.requireNonEmpty && size !== undefined && size <= 0) {
    return { readable: false, reason: 'empty', size };
  }

  if (typeof file.open === 'function') {
    let handle: ReturnType<File['open']> | undefined;
    try {
      const readOnly = (FileMode as typeof FileMode | undefined)?.ReadOnly;
      handle = file.open(readOnly);
      if (options?.requireNonEmpty) {
        const sample = handle.readBytesSync(1);
        if (sample.length === 0) {
          return { readable: false, reason: 'empty', size: 0 };
        }
      }
    } catch (error) {
      return { error, readable: false, reason: 'unreadable', size };
    } finally {
      try {
        handle?.close();
      } catch {
        // Ignore close errors after probing readability.
      }
    }
  }

  return { readable: true, size };
}

export function getInternalFileUri(
  entry: Pick<FileEntry, 'filename' | 'id'> & Partial<Pick<FileEntry, 'mediaType'>>,
): string | undefined {
  const file = managedFileForEntry(entry);
  const probe = probeManagedFileReadability(file, {
    requireNonEmpty: isImageMediaType(entry.mediaType),
  });
  if (!probe.readable) {
    if (probe.reason !== 'missing') {
      const meta = {
        errorCode: extractFileErrorCode(probe.error),
        id: entry.id,
        mediaType: entry.mediaType,
        reason: probe.reason,
        size: probe.size,
      };
      if (probe.error instanceof Error) {
        logger.warn('Managed file is not readable', probe.error, meta);
      } else {
        logger.warn('Managed file is not readable', meta);
      }
    }
    return undefined;
  }
  return file.uri;
}

export async function imageUriToDataUrl(
  uri: string,
  mediaType: string,
  signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted();
  if (uri.startsWith('data:')) {
    return uri;
  }
  const file = new File(uri);
  const base64 = await file.base64();
  signal?.throwIfAborted();
  const resolvedMediaType = resolveMediaType(mediaType, file.type, 'image/*');
  return `data:${resolvedMediaType};base64,${base64}`;
}

export async function readFileUriBytes(uri: string, signal?: AbortSignal): Promise<Uint8Array> {
  signal?.throwIfAborted();
  const bytes = await new File(uri).bytes();
  signal?.throwIfAborted();
  return bytes;
}
