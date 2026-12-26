import * as z from 'zod';

import { fileLibraryService } from '@/backend/data/services/fileLibrary';
import { lineChanges, rowChanges } from '@/backend/services/file/compare';
import { FileOperationError } from '@/backend/services/file/errors';
import { readDocumentUriText } from '@/backend/services/file/readers/document';
import { getInternalFileUri } from '@/backend/services/file/storage';
import type { DataRow } from '@/backend/services/file/tables/query';
import { decodeManagedUtf8 } from '@/backend/services/file/text';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import {
  MAX_DOCUMENT_ATTACHMENT_BYTES,
  MAX_TEXT_ATTACHMENT_BYTES,
} from '@/shared/utils/fileAttachmentPolicy';

import { managedFiles } from '../managedFiles';
import {
  checkSource,
  createdFile,
  type FileAccess,
  fileOperation,
  localSource,
  withBytes,
} from '../operation';

const page = { offset: z.int().nonnegative().optional(), limit: z.int().min(1).max(20).optional() };
const pair = { left: FileEntryIdSchema, right: FileEntryIdSchema, ...page };
const pairSchema = z.strictObject(pair);
const workbookSchema = z.strictObject({
  ...pair,
  key: z.string().min(1).max(128),
  left_sheet: z.string().max(128).optional(),
  right_sheet: z.string().max(128).optional(),
});
const historySchema = z.strictObject({ file_entry_id: FileEntryIdSchema, ...page });
const restoreSchema = z.strictObject({
  file_entry_id: FileEntryIdSchema,
  revision: z.int().nonnegative(),
  version_id: FileEntryIdSchema,
});

async function versions(access: FileAccess, id: string) {
  const current = await localSource(access, id, 'strict');
  const file = await fileLibraryService.fileForEntry(id);
  if (!file || file.currentEntryId !== id || current.revision === undefined)
    throw new FileOperationError('Use the current version of an active library file.');
  const history = await fileLibraryService.history(file.id);
  if (history[0]?.id !== id || history[0].updatedAt !== current.revision)
    throw new FileOperationError('Version changed. Refresh the file.');
  return { file, current, history };
}

export function createVersionTools(access: FileAccess) {
  const readText = (id: string) =>
    withBytes(access, id, async (source) => {
      if (source.size > MAX_TEXT_ATTACHMENT_BYTES)
        throw new FileOperationError('Text comparison accepts 5 MiB per file.');
      return decodeManagedUtf8(source.read(0, source.size), MAX_TEXT_ATTACHMENT_BYTES).text;
    });
  async function document(id: string, signal: AbortSignal) {
    const source = await localSource(access, id);
    const result = await readDocumentUriText(
      source.uri,
      source.mediaType,
      signal,
      'anydoc',
      'local',
    );
    await checkSource(access, source);
    if (result.truncated || result.unrecognizedPages?.length)
      throw new FileOperationError('Incomplete extraction. Inspect missing pages first.');
    return result.text;
  }
  const rows = (id: string, sheet?: string) =>
    withBytes(access, id, async (source) => {
      if (source.size > MAX_DOCUMENT_ATTACHMENT_BYTES)
        throw new FileOperationError('Workbook exceeds 20 MiB.');
      const { workbookRows } = await import('@/backend/services/file/tables/workbook');
      const output: DataRow[] = [];
      workbookRows(source.read(0, source.size), sheet, (row) => output.push(row));
      return output;
    });
  return [
    fileOperation(
      'diff_files',
      'Compare text files',
      'Compare two UTF-8 files up to 5 MiB each. Changes are 1-based line ranges with bounded excerpts. CRLF and LF compare equal.',
      pairSchema,
      async ({ left, right, offset = 0, limit = 10 }) => ({
        value: {
          status: 'read',
          ...lineChanges(await readText(left), await readText(right), offset, limit),
        },
        artifacts: [],
      }),
    ),
    fileOperation(
      'compare_documents',
      'Compare documents',
      'Compare locally extracted PDF, DOCX or PPTX text by line ranges. No layout, signature or visual comparison. Inspect clipped changes in the originals.',
      pairSchema,
      async ({ left, right, offset = 0, limit = 10 }, signal) => ({
        value: {
          status: 'read',
          ...lineChanges(
            await document(left, signal),
            await document(right, signal),
            offset,
            limit,
          ),
        },
        artifacts: [],
      }),
    ),
    fileOperation(
      'compare_workbooks',
      'Compare workbooks',
      'Compare two XLSX sheets by unique key column. Returns added, removed and changed rows using cached values. Defaults to first sheets.',
      workbookSchema,
      async ({ left, right, key, left_sheet, right_sheet, offset = 0, limit = 10 }) => ({
        value: {
          status: 'read',
          ...rowChanges(
            await rows(left, left_sheet),
            await rows(right, right_sheet),
            key,
            offset,
            limit,
          ),
        },
        artifacts: [],
      }),
    ),
    fileOperation(
      'file_history',
      'File history',
      'List version metadata for an accessible current library file. Does not grant access to previous contents.',
      historySchema,
      async ({ file_entry_id, offset = 0, limit = 20 }) => {
        const { history, current } = await versions(access, file_entry_id);
        return {
          value: {
            status: 'read',
            total: history.length,
            revision: current.revision!,
            versions: history.slice(offset, offset + limit).map(({ id, updatedAt, size }) => ({
              id,
              updatedAt,
              size,
              current: id === file_entry_id,
            })),
          },
          artifacts: [],
        };
      },
      () => true,
    ),
    fileOperation(
      'restore_version',
      'Restore file version',
      'After approval, copy a previous version of this library file into a new current version, preserving history. Use the current ID and revision from file_history.',
      restoreSchema,
      async ({ file_entry_id, revision, version_id }, signal) => {
        const { file, current, history } = await versions(access, file_entry_id);
        const version = history.find((v) => v.id === version_id);
        if (!version || version.id === file_entry_id || current.revision !== revision)
          throw new FileOperationError('Invalid or stale version selection.');
        const uri = getInternalFileUri(version);
        if (!uri || managedFiles.size(uri) !== version.size)
          throw new FileOperationError('Version is unavailable.');
        signal.throwIfAborted();
        const entry = await managedFiles.createFileEntry(
          {
            uri,
            name: file.name,
            mediaType: version.mediaType,
            provenance: version.provenance,
            folderId: file.folderId,
            workspaceFolderId: access.folderId,
            expectedName: file.name,
            baseFileEntryId: file_entry_id,
            baseUpdatedAt: revision,
          },
          signal,
        );
        return createdFile(entry);
      },
    ),
  ];
}
