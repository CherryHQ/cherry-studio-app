import type { File } from 'expo-file-system';

import {
  fileLibraryService,
  type FileLibraryService,
} from '@/backend/data/services/FileLibraryService';
import { fileContent } from '@/backend/services/file/fileContent';
import {
  decodeManagedUtf8,
  describeManagedTextFailure,
  ManagedTextError,
} from '@/backend/services/file/utf8Text';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import { FileEntryIdSchema, type FileEntry, type FileEntryId } from '@/shared/data/types/file';
import { fileNameKey } from '@/shared/data/types/fileLibrary';
import { aiContentTextType } from '@/shared/utils/aiContentText';
import { MAX_TEXT_ATTACHMENT_BYTES } from '@/shared/utils/fileAttachmentPolicy';
import { isSvgMediaType } from '@/shared/utils/imageFileTypes';
import { isSupportedTextAttachment } from '@/shared/utils/textFileTypes';

import {
  managedFileResolver,
  type ManagedFileResolver,
  type TurnToolResources,
} from '../resources/managedFileResolver';
import {
  assertPreparedTextSize,
  oversizedTextBytes,
  WRITE_FILE_MAX_CONTENT_BYTES,
} from './writeFileTool';

export type FileToolReference = {
  file_entry_id?: string;
  path?: string;
  base_file_entry_id?: string;
  base_revision?: number;
};
type FileLocation = { folderId: string; name: string };
export type FileEditTarget = { id: FileEntryId; location?: FileLocation };

type TextInput = {
  onPreparedText?: (text: string) => void;
  data: string;
  name: string;
  mediaType: string;
  baseUpdatedAt?: number;
};

export type TextWrite = {
  entry: FileEntry;
  filename: string;
  effect: 'file_created' | 'draft_updated' | 'version_created' | 'copy_created';
};

/** One turn captures a folder reference; every operation rechecks its live availability. */
export class WorkspaceFileAccess {
  private readonly approvedLibraryReads = new Set<string>();

  constructor(
    readonly folderId: string | null,
    private readonly resources: TurnToolResources,
    readonly library: FileLibraryService = fileLibraryService,
    private readonly content: Pick<
      typeof fileContent,
      'createTextEntry' | 'rewriteTextEntry' | 'createFileEntry'
    > = fileContent,
    private readonly files: Pick<
      ManagedFileResolver,
      'readAsBytes' | 'resolveAvailable'
    > = managedFileResolver,
  ) {}

  async resolveRead(input: FileToolReference): Promise<FileEntryId> {
    const { id } = await this.resolveReference(input);
    if (
      !this.resources.fileEntryIds.has(id) &&
      !(this.folderId && (await this.library.contains(this.folderId, id)))
    ) {
      throw DataApiErrorFactory.invalidOperation(
        'read_file',
        'Use library_read_file to read a file outside the workspace.',
      );
    }
    return id;
  }

  async resolveEdit(input: FileToolReference): Promise<FileEntryId> {
    return (await this.resolveEditTarget(input)).id;
  }

  async resolveEditTarget(input: FileToolReference): Promise<FileEditTarget> {
    const target = await this.resolveReference(input);
    const { id } = target;
    if (
      !this.resources.fileEntryIds.has(id) &&
      !this.approvedLibraryReads.has(id) &&
      !(this.folderId && (await this.library.contains(this.folderId, id)))
    ) {
      throw DataApiErrorFactory.invalidOperation(
        'edit_file',
        'Read this file with library_read_file first.',
      );
    }
    if (input.path && (input.base_file_entry_id !== id || input.base_revision === undefined))
      throw DataApiErrorFactory.conflict(
        'Provide base_file_entry_id and base_revision from the last read of this path; read again if its version changed.',
      );
    return target;
  }

  approveLibraryRead(id: FileEntryId): void {
    this.approvedLibraryReads.add(id);
  }

  private async resolveRootDraft(id: string | undefined, name: string) {
    // Root names are not unique. Only an id granted as a draft by this turn can select one.
    if (!id || !this.resources.draftFileEntryIds.has(id))
      throw DataApiErrorFactory.invalidOperation(
        'write_file',
        'Without a workspace, append only to a text draft created in this turn. Use edit_file for a referenced file.',
      );
    const file = await this.library.fileForEntry(id);
    if (
      !file ||
      file.folderId !== null ||
      file.currentEntryId !== id ||
      file.nameKey !== fileNameKey(name)
    )
      throw DataApiErrorFactory.conflict('The draft changed, moved or was renamed. Read it again.');
    return { folderId: null, name: file.name, file };
  }

  async write(
    input: Omit<TextInput, 'data'> & {
      data: string | File;
      path?: string;
      baseFileEntryId?: string;
      mode?: 'create' | 'append' | 'overwrite';
    },
    signal: AbortSignal,
  ): Promise<TextWrite> {
    signal.throwIfAborted();
    if (!this.folderId && input.path?.includes('/'))
      throw DataApiErrorFactory.invalidOperation(
        'write_file',
        'Select a workspace to write by path.',
      );
    const limit =
      typeof input.data === 'string' && input.mode !== 'append'
        ? WRITE_FILE_MAX_CONTENT_BYTES
        : MAX_TEXT_ATTACHMENT_BYTES;
    const onPreparedText = (text: string) => assertPreparedTextSize(text, limit);
    const create = async (
      data: string | File,
      target: Omit<Parameters<typeof fileContent.createTextEntry>[0], 'data'>,
    ) => {
      // Only formats that carry generated text metadata need a complete string at publication.
      if (typeof data !== 'string' && !aiContentTextType(target.mediaType))
        return this.content.createFileEntry({ ...target, uri: data.uri }, signal);
      return this.content.createTextEntry(
        {
          ...target,
          data: typeof data === 'string' ? data : await data.text(),
          onPreparedText,
        },
        signal,
      );
    };
    if (!this.folderId && input.mode !== 'append') {
      if (
        input.baseFileEntryId !== undefined ||
        input.baseUpdatedAt !== undefined ||
        input.mode === 'overwrite'
      )
        throw DataApiErrorFactory.invalidOperation(
          'write_file',
          'Select a workspace to write by path. Use edit_file to revise a referenced file.',
        );
      const entry = await create(input.data, {
        name: input.name,
        mediaType: input.mediaType,
        provenance: 'generated',
        aiOperation: 'generate',
      });
      return { entry, filename: entry.filename, effect: 'file_created' };
    }
    const target = this.folderId
      ? await this.library.resolvePath(this.folderId, input.path ?? input.name)
      : await this.resolveRootDraft(input.baseFileEntryId, input.name);
    let data = input.data;
    let mediaType = input.mediaType;
    const aiOperation = input.mode === 'append' ? 'edit' : 'generate';
    if (target.file) {
      if (
        input.mode === 'create' ||
        input.baseFileEntryId !== target.file.currentEntryId ||
        input.baseUpdatedAt === undefined
      )
        throw DataApiErrorFactory.conflict(
          'This path already exists. Read it and supply its current base_file_entry_id and base_revision.',
        );
      if (input.mode === 'append') {
        if (typeof input.data !== 'string')
          throw DataApiErrorFactory.invalidOperation(
            'write_file',
            'Append requires a text suffix.',
          );
        const id = FileEntryIdSchema.parse(target.file.currentEntryId);
        const file = (await this.files.resolveAvailable([id])).get(id);
        if (!file || file.revision !== input.baseUpdatedAt)
          throw DataApiErrorFactory.conflict('The file changed. Read it again before appending.');
        if (!this.folderId && !isSupportedTextAttachment(file) && !isSvgMediaType(file.mediaType))
          throw DataApiErrorFactory.invalidOperation(
            'write_file',
            'Only text drafts support append.',
          );
        if (file.size > MAX_TEXT_ATTACHMENT_BYTES)
          throw DataApiErrorFactory.invalidOperation('write_file', 'File exceeds 5 MiB.');
        signal.throwIfAborted();
        const bytes = await this.files.readAsBytes(file, signal);
        signal.throwIfAborted();
        if (!bytes) throw DataApiErrorFactory.notFound('FileEntry', id);
        if (
          input.data.includes('\0') ||
          oversizedTextBytes(input.data, MAX_TEXT_ATTACHMENT_BYTES - bytes.byteLength) !== undefined
        )
          throw DataApiErrorFactory.invalidOperation(
            'write_file',
            'Appended text must fit 5 MiB without NUL.',
          );
        try {
          const decoded = decodeManagedUtf8(bytes, MAX_TEXT_ATTACHMENT_BYTES);
          data = (decoded.hasBom ? '\uFEFF' : '') + decoded.text + input.data;
        } catch (error) {
          if (!(error instanceof ManagedTextError)) throw error;
          throw DataApiErrorFactory.invalidOperation(
            'write_file',
            describeManagedTextFailure(error.failure, MAX_TEXT_ATTACHMENT_BYTES),
          );
        }
        mediaType = file.mediaType;
      }
      if (this.resources.draftFileEntryIds.has(target.file.currentEntryId)) {
        const entry = await this.content.rewriteTextEntry(
          {
            data: typeof data === 'string' ? data : await data.text(),
            id: target.file.currentEntryId,
            baseUpdatedAt: input.baseUpdatedAt,
            workspaceFolderId: this.folderId,
            folderId: target.folderId,
            expectedName: target.file.name,
            aiOperation,
            onPreparedText,
          },
          signal,
        );
        return { entry, filename: target.file.name, effect: 'draft_updated' };
      }
    } else if (
      input.baseFileEntryId !== undefined ||
      input.baseUpdatedAt !== undefined ||
      input.mode === 'append' ||
      input.mode === 'overwrite'
    ) {
      throw DataApiErrorFactory.conflict('The path no longer names the version you read.');
    }
    const entry = await create(data, {
      mediaType,
      name: target.file?.name ?? target.name,
      provenance: 'generated',
      aiOperation,
      folderId: target.folderId,
      baseFileEntryId: target.file?.currentEntryId,
      baseUpdatedAt: input.baseUpdatedAt,
      workspaceFolderId: this.folderId,
      expectedName: target.name,
      conflictIfExists: true,
    });
    return {
      entry,
      filename: entry.filename,
      effect: target.file ? 'version_created' : 'file_created',
    };
  }

  private async editDestination(sourceId: FileEntryId, location?: FileLocation) {
    // A path edit must commit against the folder and name resolved before reading.
    // Reclassifying a moved path as an outside source would silently create a copy.
    if (location) return { file: location, inDestination: true };
    const file = await this.library.fileForEntry(sourceId);
    if (!file) throw DataApiErrorFactory.notFound('FileEntry', sourceId);
    const inDestination = this.folderId
      ? await this.library.contains(this.folderId, sourceId)
      : file.folderId === null;
    return { file, inDestination };
  }

  async createVersion(
    sourceId: FileEntryId,
    input: TextInput,
    signal: AbortSignal,
    location?: FileLocation,
  ): Promise<TextWrite> {
    const { file, inDestination } = await this.editDestination(sourceId, location);
    const entry = await this.content.createTextEntry(
      {
        ...input,
        name: file.name,
        provenance: 'generated',
        aiOperation: 'edit',
        folderId: inDestination ? file.folderId : this.folderId,
        workspaceFolderId: this.folderId,
        ...(inDestination ? { baseFileEntryId: sourceId, expectedName: file.name } : {}),
      },
      signal,
    );
    return {
      entry,
      filename: entry.filename,
      effect: inDestination ? 'version_created' : 'copy_created',
    };
  }

  async rewrite(
    input: {
      data: string;
      id: FileEntryId;
      baseUpdatedAt?: number;
      onPreparedText?: (text: string) => void;
    },
    signal: AbortSignal,
    location?: FileLocation,
  ): Promise<TextWrite> {
    const { file, inDestination } = await this.editDestination(input.id, location);
    if (!inDestination)
      throw DataApiErrorFactory.conflict(
        'This draft moved outside the workspace. Read it again and create a new file.',
      );
    const entry = await this.content.rewriteTextEntry(
      {
        aiOperation: 'edit',
        ...input,
        workspaceFolderId: this.folderId,
        folderId: file.folderId,
        expectedName: file.name,
      },
      signal,
    );
    return { entry, filename: file.name, effect: 'draft_updated' };
  }

  private async resolveReference(input: FileToolReference): Promise<FileEditTarget> {
    if (Boolean(input.file_entry_id) === Boolean(input.path))
      throw DataApiErrorFactory.invalidOperation(
        'file reference',
        'Provide exactly one of file_entry_id or path.',
      );
    if (input.file_entry_id) return { id: FileEntryIdSchema.parse(input.file_entry_id) };
    if (!this.folderId)
      throw DataApiErrorFactory.invalidOperation('file path', 'No workspace is selected.');
    const result = await this.library.resolvePath(this.folderId, input.path!);
    if (!result.file) throw DataApiErrorFactory.notFound('File', input.path);
    return {
      id: FileEntryIdSchema.parse(result.file.currentEntryId),
      location: { folderId: result.folderId, name: result.file.name },
    };
  }
}
