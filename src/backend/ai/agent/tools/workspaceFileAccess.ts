import type { File } from 'expo-file-system';

import { fileLibraryService, type FileLibraryService } from '@/backend/data/services/fileLibrary';
import { fileContent } from '@/backend/services/file';
import { FileOperationError } from '@/backend/services/file/errors';
import {
  decodeManagedUtf8,
  describeManagedTextFailure,
  ManagedTextError,
} from '@/backend/services/file/text';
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
} from './file/write';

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
  sourceFileEntryId?: FileEntryId;
  previousRevision?: number;
};

export type ApprovedOperationRead = {
  readonly fileId: string;
  readonly revision: number;
  readonly name: string;
};

export type OperationScopeMode = 'interactive' | 'delegated' | 'readonly';

export type OperationReadResolution = {
  readonly id: FileEntryId;
  readonly approvedRevision?: number;
};

export class FileScopeError extends Error {
  constructor(
    readonly scope: 'operation' | 'strict',
    readonly mode: OperationScopeMode = 'interactive',
    message?: string,
  ) {
    super(message ?? 'File is outside the current conversation and workspace scope.');
    this.name = 'FileScopeError';
  }
}

export async function hasActiveLibraryFolderChain(
  library: Pick<FileLibraryService, 'folder'>,
  folderId: string | null,
): Promise<boolean> {
  const visited = new Set<string>();
  let current = folderId;
  while (current !== null) {
    if (visited.has(current)) return false;
    visited.add(current);
    const folder = await library.folder(current);
    if (!folder || folder.deletedAt != null) return false;
    current = folder.parentId;
  }
  return true;
}

/** One turn captures a folder reference; every operation rechecks its live availability. */
export class WorkspaceFileAccess {
  private readonly createdDraftIds = new Set<FileEntryId>();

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
    private readonly approvedOperationReads: Map<FileEntryId, ApprovedOperationRead> = new Map(),
    readonly operationScopeMode: OperationScopeMode = 'interactive',
    private readonly approvedLibraryReads: Set<string> = new Set(),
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

  hasConversationFile(id: string): boolean {
    return this.resources.fileEntryIds.has(id);
  }

  hasApprovedOperationRead(
    id: FileEntryId,
    expected: { fileId: string; revision: number; name: string },
  ): boolean {
    const approved = this.approvedOperationReads.get(id);
    return Boolean(
      approved &&
      approved.fileId === expected.fileId &&
      approved.revision === expected.revision &&
      approved.name === expected.name,
    );
  }

  approveLibraryRead(id: FileEntryId): void {
    this.approvedLibraryReads.add(id);
  }

  approveOperationRead(id: FileEntryId, target: ApprovedOperationRead): void {
    this.approvedOperationReads.set(id, {
      fileId: target.fileId,
      revision: target.revision,
      name: target.name,
    });
  }

  revokeOperationRead(id: FileEntryId): void {
    this.approvedOperationReads.delete(id);
  }

  /**
   * Resolves a file for local processing tools (`process_image`, `process_pdf`, `query_data`, etc.).
   * Accepts conversation references, live workspace members, or an entry explicitly authorized for
   * this turn via `library_authorize_file` (re-verified live against library state and revision).
   */
  async resolveOperationRead(input: FileToolReference): Promise<OperationReadResolution> {
    const { id } = await this.resolveReference(input);
    if (
      this.resources.fileEntryIds.has(id) ||
      (this.folderId && (await this.library.contains(this.folderId, id)))
    ) {
      return { id };
    }
    const approved = this.approvedOperationReads.get(id);
    if (!approved) {
      throw new FileScopeError('operation', this.operationScopeMode);
    }
    const file = await this.library.fileForEntry(id);
    const activeFolder = file
      ? await hasActiveLibraryFolderChain(this.library, file.folderId)
      : false;
    const fact =
      file && activeFolder ? (await this.files.resolveAvailable([id])).get(id) : undefined;
    if (
      !file ||
      file.deletedAt != null ||
      file.id !== approved.fileId ||
      file.currentEntryId !== id ||
      file.name !== approved.name ||
      !activeFolder ||
      !fact ||
      fact.revision !== approved.revision
    ) {
      this.approvedOperationReads.delete(id);
      throw new FileOperationError(
        'Authorized library file changed or is unavailable. Authorize the current version again.',
      );
    }
    return { id, approvedRevision: approved.revision };
  }

  private isTurnDraft(id: string): boolean {
    return this.resources.draftFileEntryIds.has(id) || this.createdDraftIds.has(id as FileEntryId);
  }

  private currentTurnDraftIds(): FileEntryId[] {
    const ids = new Set<FileEntryId>();
    for (const raw of [...this.resources.draftFileEntryIds, ...this.createdDraftIds]) {
      const parsed = FileEntryIdSchema.safeParse(raw);
      if (parsed.success) ids.add(parsed.data);
    }
    return [...ids];
  }

  private async findUniqueConversationOnlyDraft(
    name: string,
  ): Promise<{ id: FileEntryId; filename: string } | null> {
    const draftIds = this.currentTurnDraftIds();
    if (!draftIds.length) return null;
    const facts = await this.files.resolveAvailable(draftIds);
    const key = fileNameKey(name);
    const matches: { id: FileEntryId; filename: string }[] = [];
    for (const id of draftIds) {
      const fact = facts.get(id);
      if (!fact || fileNameKey(fact.name) !== key) continue;
      if (await this.library.fileForEntry(id)) continue;
      matches.push({ id, filename: fact.name });
    }
    return matches.length === 1 ? matches[0] : null;
  }

  private async findUniqueRootDraft(
    name: string,
  ): Promise<{ id: FileEntryId; name: string } | null> {
    const draftIds = this.currentTurnDraftIds();
    if (!draftIds.length) return null;
    const key = fileNameKey(name);
    const matches = new Map<string, { id: FileEntryId; name: string }>();
    for (const id of draftIds) {
      const file = await this.library.fileForEntry(id);
      if (file && file.folderId === null && file.currentEntryId === id && file.nameKey === key) {
        matches.set(file.id, { id: file.currentEntryId as FileEntryId, name: file.name });
      }
    }
    return matches.size === 1 ? ([...matches.values()][0] ?? null) : null;
  }

  private async findReusableRootFile(name: string): Promise<{
    currentEntryId: FileEntryId;
    name: string;
    revision?: number;
  } | null> {
    const draftSet = new Set<string>(this.currentTurnDraftIds());
    const candidateIds: FileEntryId[] = [];
    const seen = new Set<string>();
    for (const raw of [...this.resources.fileEntryIds, ...this.resources.availableFiles.keys()]) {
      if (draftSet.has(raw) || seen.has(raw)) continue;
      const parsed = FileEntryIdSchema.safeParse(raw);
      if (!parsed.success) continue;
      seen.add(parsed.data);
      candidateIds.push(parsed.data);
    }
    if (!candidateIds.length) return null;
    const facts = await this.files.resolveAvailable(candidateIds);
    const key = fileNameKey(name);
    const matches = new Map<
      string,
      { currentEntryId: FileEntryId; name: string; revision?: number }
    >();
    for (const fact of facts.values()) {
      if (fileNameKey(fact.name) !== key) continue;
      const existing = await this.library.fileForEntry(fact.fileEntryId);
      if (
        existing &&
        existing.folderId === null &&
        existing.currentEntryId === fact.fileEntryId &&
        existing.nameKey === key
      ) {
        matches.set(existing.id, {
          currentEntryId: fact.fileEntryId,
          name: existing.name,
          ...(fact.revision !== undefined ? { revision: fact.revision } : {}),
        });
      }
    }
    return matches.size === 1 ? ([...matches.values()][0] ?? null) : null;
  }

  private async resolveRootDraft(
    id: string | undefined,
    name: string,
    requestedSaveToLibrary?: boolean,
  ) {
    // Root names are not unique. Only an id granted as a draft by this turn can select one.
    if (!id || !this.isTurnDraft(id))
      throw DataApiErrorFactory.invalidOperation(
        'write_file',
        'Without a workspace, append only to a text draft created in this turn. Use edit_file for a referenced file.',
      );
    const file = await this.library.fileForEntry(id);
    if (file) {
      if (requestedSaveToLibrary === false)
        throw DataApiErrorFactory.invalidOperation(
          'write_file',
          'Cannot append with save_to_library=false to a file already in the file library.',
        );
      if (
        file.folderId !== null ||
        file.currentEntryId !== id ||
        file.nameKey !== fileNameKey(name)
      )
        throw DataApiErrorFactory.conflict(
          'The draft changed, moved or was renamed. Read it again.',
        );
      return { folderId: null, name: file.name, file, conversationOnly: false as const };
    }
    if (requestedSaveToLibrary === true)
      throw DataApiErrorFactory.invalidOperation(
        'write_file',
        'This draft is conversation-only. Omit save_to_library or set save_to_library=false when appending to it.',
      );
    const parsedId = FileEntryIdSchema.parse(id);
    const fact = (await this.files.resolveAvailable([parsedId])).get(parsedId);
    if (!fact || fileNameKey(fact.name) !== fileNameKey(name))
      throw DataApiErrorFactory.conflict('The draft changed, moved or was renamed. Read it again.');
    return {
      folderId: null,
      name: fact.name,
      file: { currentEntryId: parsedId, name: fact.name },
      conversationOnly: true as const,
    };
  }

  async write(
    input: Omit<TextInput, 'data'> & {
      data: string | File;
      path?: string;
      baseFileEntryId?: string;
      mode?: 'create' | 'append' | 'overwrite';
      saveToLibrary?: boolean;
    },
    signal: AbortSignal,
  ): Promise<TextWrite> {
    signal.throwIfAborted();
    const saveToLibrary = input.saveToLibrary !== false;
    if (!this.folderId && input.path?.includes('/'))
      throw DataApiErrorFactory.invalidOperation(
        'write_file',
        'Select a workspace to write by path.',
      );
    if (!saveToLibrary && input.path?.includes('/'))
      throw DataApiErrorFactory.invalidOperation(
        'write_file',
        'Conversation-only files must use a plain filename.',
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
    if (!saveToLibrary && input.mode !== 'append') {
      if (
        input.baseFileEntryId !== undefined ||
        input.baseUpdatedAt !== undefined ||
        input.mode === 'overwrite'
      )
        throw DataApiErrorFactory.invalidOperation(
          'write_file',
          'Use edit_file to revise a referenced file.',
        );
      const draft = await this.findUniqueConversationOnlyDraft(input.name);
      if (draft) {
        const entry = await this.content.rewriteTextEntry(
          {
            data: typeof input.data === 'string' ? input.data : await input.data.text(),
            id: draft.id,
            expectedName: draft.filename,
            saveToLibrary: false,
            aiOperation: 'generate',
            onPreparedText,
          },
          signal,
        );
        return { entry, filename: draft.filename, effect: 'draft_updated' };
      }
      const entry = await create(input.data, {
        name: input.name,
        mediaType: input.mediaType,
        provenance: 'generated',
        aiOperation: 'generate',
        saveToLibrary: false,
      });
      this.createdDraftIds.add(entry.id);
      return { entry, filename: entry.filename, effect: 'file_created' };
    }
    if (saveToLibrary && !this.folderId && input.mode !== 'append') {
      if (
        input.baseFileEntryId !== undefined ||
        input.baseUpdatedAt !== undefined ||
        input.mode === 'overwrite'
      )
        throw DataApiErrorFactory.invalidOperation(
          'write_file',
          'Select a workspace to write by path. Use edit_file to revise a referenced file.',
        );
      const rootDraft = await this.findUniqueRootDraft(input.name);
      if (rootDraft) {
        const entry = await this.content.rewriteTextEntry(
          {
            data: typeof input.data === 'string' ? input.data : await input.data.text(),
            id: rootDraft.id,
            workspaceFolderId: null,
            folderId: null,
            expectedName: rootDraft.name,
            saveToLibrary: true,
            aiOperation: 'generate',
            onPreparedText,
          },
          signal,
        );
        return { entry, filename: rootDraft.name, effect: 'draft_updated' };
      }
      const existingRoot = await this.findReusableRootFile(input.name);
      if (existingRoot) {
        const entry = await create(input.data, {
          mediaType: input.mediaType,
          name: existingRoot.name,
          provenance: 'generated',
          aiOperation: 'edit',
          folderId: null,
          baseFileEntryId: existingRoot.currentEntryId,
          ...(existingRoot.revision !== undefined ? { baseUpdatedAt: existingRoot.revision } : {}),
          expectedName: existingRoot.name,
        });
        this.createdDraftIds.add(entry.id);
        return {
          entry,
          filename: entry.filename,
          effect: 'version_created',
          sourceFileEntryId: existingRoot.currentEntryId,
          ...(existingRoot.revision !== undefined
            ? { previousRevision: existingRoot.revision }
            : {}),
        };
      }
      const entry = await create(input.data, {
        name: input.name,
        mediaType: input.mediaType,
        provenance: 'generated',
        aiOperation: 'generate',
      });
      this.createdDraftIds.add(entry.id);
      return { entry, filename: entry.filename, effect: 'file_created' };
    }
    const target =
      !saveToLibrary && input.mode === 'append'
        ? await this.resolveRootDraft(input.baseFileEntryId, input.name, input.saveToLibrary)
        : this.folderId
          ? await this.library.resolvePath(this.folderId, input.path ?? input.name)
          : await this.resolveRootDraft(input.baseFileEntryId, input.name, input.saveToLibrary);
    const isConversationOnly = 'conversationOnly' in target && target.conversationOnly;
    let data = input.data;
    let mediaType = input.mediaType;
    const aiOperation = input.mode === 'append' ? 'edit' : 'generate';
    if (target.file) {
      if (
        this.folderId &&
        saveToLibrary &&
        input.mode !== 'append' &&
        input.mode !== 'overwrite' &&
        input.baseFileEntryId === undefined &&
        input.baseUpdatedAt === undefined &&
        this.isTurnDraft(target.file.currentEntryId)
      ) {
        const entry = await this.content.rewriteTextEntry(
          {
            data: typeof input.data === 'string' ? input.data : await input.data.text(),
            id: FileEntryIdSchema.parse(target.file.currentEntryId),
            workspaceFolderId: this.folderId,
            folderId: target.folderId,
            expectedName: target.file.name,
            saveToLibrary: true,
            aiOperation: 'generate',
            onPreparedText,
          },
          signal,
        );
        return { entry, filename: target.file.name, effect: 'draft_updated' };
      }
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
        if (
          (!this.folderId || !saveToLibrary || isConversationOnly) &&
          !isSupportedTextAttachment(file) &&
          !isSvgMediaType(file.mediaType)
        )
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
      if (this.isTurnDraft(target.file.currentEntryId)) {
        const entry = await this.content.rewriteTextEntry(
          isConversationOnly
            ? {
                data: typeof data === 'string' ? data : await data.text(),
                id: FileEntryIdSchema.parse(target.file.currentEntryId),
                baseUpdatedAt: input.baseUpdatedAt,
                expectedName: target.file.name,
                saveToLibrary: false,
                aiOperation,
                onPreparedText,
              }
            : {
                data: typeof data === 'string' ? data : await data.text(),
                id: FileEntryIdSchema.parse(target.file.currentEntryId),
                baseUpdatedAt: input.baseUpdatedAt,
                workspaceFolderId: this.folderId,
                folderId: target.folderId,
                expectedName: target.file.name,
                saveToLibrary: true,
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
    this.createdDraftIds.add(entry.id);
    return {
      entry,
      filename: entry.filename,
      effect: target.file ? 'version_created' : 'file_created',
    };
  }

  private async editDestination(sourceId: FileEntryId, location?: FileLocation) {
    // A path edit must commit against the folder and name resolved before reading.
    // Reclassifying a moved path as an outside source would silently create a copy.
    if (location) return { file: location, inDestination: true, conversationOnly: false as const };
    const file = await this.library.fileForEntry(sourceId);
    if (!file) {
      const fact = (await this.files.resolveAvailable([sourceId])).get(sourceId);
      if (!fact) throw DataApiErrorFactory.notFound('FileEntry', sourceId);
      return {
        file: { folderId: null, name: fact.name },
        inDestination: true,
        conversationOnly: true as const,
      };
    }
    const inDestination = this.folderId
      ? await this.library.contains(this.folderId, sourceId)
      : file.folderId === null;
    return { file, inDestination, conversationOnly: false as const };
  }

  async createVersion(
    sourceId: FileEntryId,
    input: TextInput,
    signal: AbortSignal,
    location?: FileLocation,
  ): Promise<TextWrite> {
    const { file, inDestination, conversationOnly } = await this.editDestination(
      sourceId,
      location,
    );
    if (conversationOnly) {
      const { baseUpdatedAt: _ignored, ...cleanInput } = input;
      const entry = await this.content.createTextEntry(
        {
          ...cleanInput,
          name: file.name,
          provenance: 'generated',
          aiOperation: 'edit',
          saveToLibrary: false,
        },
        signal,
      );
      this.createdDraftIds.add(entry.id);
      return { entry, filename: entry.filename, effect: 'version_created' };
    }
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
    this.createdDraftIds.add(entry.id);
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
    const { file, inDestination, conversationOnly } = await this.editDestination(
      input.id,
      location,
    );
    if (!inDestination)
      throw DataApiErrorFactory.conflict(
        'This draft moved outside the workspace. Read it again and create a new file.',
      );
    const entry = await this.content.rewriteTextEntry(
      conversationOnly
        ? {
            aiOperation: 'edit',
            ...input,
            expectedName: file.name,
            saveToLibrary: false,
          }
        : {
            aiOperation: 'edit',
            ...input,
            workspaceFolderId: this.folderId,
            folderId: file.folderId,
            expectedName: file.name,
            saveToLibrary: true,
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
