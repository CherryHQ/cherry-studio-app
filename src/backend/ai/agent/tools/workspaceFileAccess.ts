import {
  fileLibraryService,
  type FileLibraryService,
} from '@/backend/data/services/FileLibraryService';
import { fileContent } from '@/backend/services/file/fileContent';
import { decodeManagedUtf8 } from '@/backend/services/file/utf8Text';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { AiContentOperation } from '@/shared/data/types/aiContent';
import { FileEntryIdSchema, type FileEntry, type FileEntryId } from '@/shared/data/types/file';
import { aiContentTextType } from '@/shared/utils/aiContentText';

import {
  managedFileResolver,
  type ManagedFileResolver,
  type TurnToolResources,
} from '../resources/managedFileResolver';
import { WRITE_FILE_MAX_CONTENT_BYTES } from './writeFileTool';

export type FileToolReference = {
  file_entry_id?: string;
  path?: string;
  base_file_entry_id?: string;
  base_revision?: number;
};
type TextInput = {
  onPreparedText?: (text: string) => void;
  data: string;
  name: string;
  mediaType: string;
  baseUpdatedAt?: number;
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
      'createTextEntry' | 'rewriteTextEntry'
    > = fileContent,
    private readonly files: Pick<
      ManagedFileResolver,
      'readAsBytes' | 'resolveAvailable'
    > = managedFileResolver,
  ) {}

  async resolveRead(input: FileToolReference): Promise<FileEntryId> {
    const id = await this.resolveReference(input);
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
    const id = await this.resolveReference(input);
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
    return id;
  }

  approveLibraryRead(id: FileEntryId): void {
    this.approvedLibraryReads.add(id);
  }

  isDraft(id: FileEntryId): boolean {
    return this.resources.draftFileEntryIds.has(id);
  }

  async write(
    input: TextInput & {
      path?: string;
      baseFileEntryId?: string;
      mode?: 'create' | 'append' | 'overwrite';
    },
    signal: AbortSignal,
  ): Promise<FileEntry> {
    signal.throwIfAborted();
    if (!this.folderId) {
      if (
        input.path?.includes('/') ||
        input.baseFileEntryId ||
        input.mode === 'overwrite' ||
        input.mode === 'append'
      )
        throw DataApiErrorFactory.invalidOperation(
          'write_file',
          'Select a workspace to write by path. Use edit_file to revise a referenced file.',
        );
      return this.content.createTextEntry(
        {
          data: input.data,
          name: input.name,
          mediaType: input.mediaType,
          provenance: 'generated',
          aiOperation: 'generate',
        },
        signal,
      );
    }
    const target = await this.library.resolvePath(this.folderId, input.path ?? input.name);
    let data = input.data;
    let mediaType = input.mediaType;
    const aiOperation = input.mode === 'append' ? 'edit' : 'generate';
    let onPreparedText: TextInput['onPreparedText'];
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
        const id = FileEntryIdSchema.parse(target.file.currentEntryId);
        const file = (await this.files.resolveAvailable([id])).get(id);
        if (!file || file.revision !== input.baseUpdatedAt)
          throw DataApiErrorFactory.conflict('The file changed. Read it again before appending.');
        if (file.size > WRITE_FILE_MAX_CONTENT_BYTES)
          throw DataApiErrorFactory.invalidOperation('write_file', 'File exceeds 1 MiB.');
        signal.throwIfAborted();
        const bytes = await this.files.readAsBytes(file, signal);
        signal.throwIfAborted();
        if (!bytes) throw DataApiErrorFactory.notFound('FileEntry', id);
        const decoded = decodeManagedUtf8(bytes, WRITE_FILE_MAX_CONTENT_BYTES);
        data = (decoded.hasBom ? '\uFEFF' : '') + decoded.text + input.data;
        if (
          data.includes('\0') ||
          new TextEncoder().encode(data).length > WRITE_FILE_MAX_CONTENT_BYTES
        )
          throw DataApiErrorFactory.invalidOperation(
            'write_file',
            'Appended text must fit 1 MiB without NUL.',
          );
        mediaType = file.mediaType;
        // Relabeling can add a header to a previously unlabeled file.
        if (aiContentTextType(mediaType))
          onPreparedText = (text) => {
            if (new TextEncoder().encode(text).length > WRITE_FILE_MAX_CONTENT_BYTES)
              throw DataApiErrorFactory.invalidOperation(
                'write_file',
                'Labeled file exceeds 1 MiB.',
              );
          };
      }
      if (this.resources.draftFileEntryIds.has(target.file.currentEntryId))
        return this.rewrite(
          {
            data,
            id: target.file.currentEntryId,
            baseUpdatedAt: input.baseUpdatedAt,
            aiOperation,
            onPreparedText,
          },
          signal,
        );
    } else if (input.baseFileEntryId || input.mode === 'append' || input.mode === 'overwrite') {
      throw DataApiErrorFactory.conflict('The path no longer names the version you read.');
    }
    return this.content.createTextEntry(
      {
        data,
        mediaType,
        name: target.file?.name ?? target.name,
        provenance: 'generated',
        aiOperation,
        onPreparedText,
        folderId: target.folderId,
        baseFileEntryId: target.file?.currentEntryId,
        baseUpdatedAt: input.baseUpdatedAt,
        workspaceFolderId: this.folderId,
        expectedName: target.name,
        conflictIfExists: true,
      },
      signal,
    );
  }

  async createVersion(
    sourceId: FileEntryId,
    input: TextInput,
    signal: AbortSignal,
  ): Promise<FileEntry> {
    const file = await this.library.fileForEntry(sourceId);
    if (!file) throw DataApiErrorFactory.notFound('FileEntry', sourceId);
    const inDestination = this.folderId
      ? await this.library.contains(this.folderId, sourceId)
      : file.folderId === null;
    return this.content.createTextEntry(
      {
        ...input,
        name: file.name,
        provenance: 'generated',
        aiOperation: 'edit',
        folderId: inDestination ? file.folderId : this.folderId,
        workspaceFolderId: this.folderId,
        ...(inDestination ? { baseFileEntryId: sourceId } : {}),
      },
      signal,
    );
  }

  async rewrite(
    input: {
      data: string;
      id: FileEntryId;
      baseUpdatedAt?: number;
      onPreparedText?: (text: string) => void;
      /** A write_file replacement generates; edit_file edits. */
      aiOperation?: AiContentOperation;
    },
    signal: AbortSignal,
  ): Promise<FileEntry> {
    const file = await this.library.fileForEntry(input.id);
    const inDestination =
      file &&
      (this.folderId
        ? await this.library.contains(this.folderId, input.id)
        : file.folderId === null);
    if (!inDestination)
      throw DataApiErrorFactory.conflict(
        'This draft moved outside the workspace. Read it again and create a new file.',
      );
    return this.content.rewriteTextEntry(
      { aiOperation: 'edit', ...input, workspaceFolderId: this.folderId },
      signal,
    );
  }

  private async resolveReference(input: FileToolReference): Promise<FileEntryId> {
    if (Boolean(input.file_entry_id) === Boolean(input.path))
      throw DataApiErrorFactory.invalidOperation(
        'file reference',
        'Provide exactly one of file_entry_id or path.',
      );
    if (input.file_entry_id) return FileEntryIdSchema.parse(input.file_entry_id);
    if (!this.folderId)
      throw DataApiErrorFactory.invalidOperation('file path', 'No workspace is selected.');
    const result = await this.library.resolvePath(this.folderId, input.path!);
    if (!result.file) throw DataApiErrorFactory.notFound('File', input.path);
    return FileEntryIdSchema.parse(result.file.currentEntryId);
  }
}
