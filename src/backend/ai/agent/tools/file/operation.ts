import { File, FileMode } from 'expo-file-system';
import type * as z from 'zod';

import { FileOperationError } from '@/backend/services/file/errors';
import type { TextSource } from '@/backend/services/file/ranges';
import { describeManagedTextFailure, ManagedTextError } from '@/backend/services/file/text';
import { createConcurrencySlots } from '@/backend/utils/concurrencySlots';
import { ErrorCode, isDataApiError } from '@/shared/data/api/errors';
import {
  BUILT_IN_TOOL_CATALOG,
  type BuiltInToolCapabilityId,
} from '@/shared/data/builtInTools/catalog';
import {
  type FileEntry,
  type FileEntryId,
  filenameExtension,
  SafeNameSchema,
} from '@/shared/data/types/file';

import type { ManagedFileFact } from '../../resources/managedFileResolver';
import type { RuntimeJsonValue, RuntimeTool, RuntimeToolResult } from '../../runtime';
import { toRuntimeInputSchema, toolValidationError } from '../runtimeToolSchema';
import { FileScopeError, type WorkspaceFileAccess } from '../workspaceFileAccess';
import { managedFiles } from './managedFiles';

export type FileAccess = Pick<WorkspaceFileAccess, 'resolveRead' | 'folderId'> &
  Partial<
    Pick<WorkspaceFileAccess, 'resolveOperationRead' | 'revokeOperationRead' | 'operationScopeMode'>
  >;
export type LocalSourceScope = 'operation' | 'strict';
export type LocalSource = ManagedFileFact & { uri: string };

// Directory and version listings can overlap a scan, decoder or writer across sessions.
const processing = createConcurrencySlots(1);
const metadata = createConcurrencySlots(1);

export function fileOperation<T>(
  id: BuiltInToolCapabilityId,
  displayName: string,
  description: string,
  schema: z.ZodType<T>,
  run: (input: T, signal: AbortSignal) => Promise<RuntimeToolResult>,
  metadataOnly?: (input: T) => boolean,
): RuntimeTool {
  const spec = BUILT_IN_TOOL_CATALOG[id];
  return {
    ref: { source: 'builtin', capabilityId: id },
    providerName: id,
    displayName,
    description,
    deferred: true,
    approval: spec.defaultApproval,
    effect: spec.effect,
    inputSchema: toRuntimeInputSchema(schema, 'input'),
    async execute({ input, signal }): Promise<RuntimeToolResult> {
      const parsed = schema.safeParse(input);
      if (!parsed.success)
        return {
          value: { status: 'error', message: toolValidationError(parsed.error) },
          artifacts: [],
        };
      const jobs = metadataOnly?.(parsed.data) ? metadata : processing;
      const release = await jobs.acquire(signal);
      try {
        signal.throwIfAborted();
        return await run(parsed.data, signal);
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof FileScopeError) {
          const message =
            error.scope === 'strict'
              ? error.mode === 'delegated'
                ? "File is outside this delegated task's shared files and workspace. Stop and report the missing file access to the parent conversation."
                : 'File is outside the current conversation and workspace. Attach the file or select its folder as the workspace before accessing version history or restoring versions.'
              : error.mode === 'delegated'
                ? "File is outside this delegated task's shared files and workspace. This task cannot request user file authorization; stop and report the missing file access to the parent conversation."
                : error.mode === 'readonly'
                  ? 'File is outside the current conversation and workspace. Explicit file authorization is unavailable in read-only mode; ask the user to attach the file or select its workspace.'
                  : 'File is outside the current conversation and workspace. Call library_authorize_file (requires user approval) to authorize this library file for local processing in this turn, or ask the user to attach the file or select its workspace. Calling library_read_file does not authorize local processing tools.';
          return {
            value: {
              status: 'error',
              code: 'file_not_in_scope',
              retryable: false,
              message,
            },
            artifacts: [],
          };
        }
        const message =
          error instanceof FileOperationError
            ? error.message
            : error instanceof ManagedTextError
              ? describeManagedTextFailure(error.failure, 1024 * 1024)
              : 'Operation failed. Check file access, format and available storage.';
        return { value: { status: 'error', message }, artifacts: [] };
      } finally {
        release();
      }
    },
  };
}

function isReadScopeError(error: unknown): boolean {
  return (
    isDataApiError(error) &&
    error.code === ErrorCode.INVALID_OPERATION &&
    error.details?.operation === 'read_file'
  );
}

export async function localSource(
  access: FileAccess,
  fileEntryId: string,
  scope: LocalSourceScope = 'operation',
): Promise<LocalSource> {
  let id: FileEntryId;
  let approvedRevision: number | undefined;
  try {
    if (scope === 'strict' || !access.resolveOperationRead) {
      id = await access.resolveRead({ file_entry_id: fileEntryId });
    } else {
      const resolved = await access.resolveOperationRead({ file_entry_id: fileEntryId });
      id = resolved.id;
      approvedRevision = resolved.approvedRevision;
    }
  } catch (error) {
    if (error instanceof FileScopeError) throw error;
    if (isReadScopeError(error))
      throw new FileScopeError(scope, access.operationScopeMode ?? 'interactive');
    throw error;
  }
  const file = (await managedFiles.resolveAvailable([id])).get(id);
  const uri = file && managedFiles.localUri(file);
  if (
    !file ||
    !uri ||
    managedFiles.size(uri) !== file.size ||
    (approvedRevision !== undefined && file.revision !== approvedRevision)
  ) {
    if (approvedRevision !== undefined) {
      access.revokeOperationRead?.(id);
      throw new FileOperationError(
        'Authorized library file changed or is unavailable. Authorize the current version again.',
      );
    }
    throw new FileOperationError('File unavailable or changed.');
  }
  return { ...file, uri };
}

export async function checkSource(
  access: FileAccess,
  source: LocalSource,
  scope: LocalSourceScope = 'operation',
) {
  const current = await localSource(access, source.fileEntryId, scope);
  if (
    source.revision !== current.revision ||
    source.size !== current.size ||
    source.uri !== current.uri
  )
    throw new FileOperationError('File changed during processing. Retry with the current version.');
}

export async function withBytes<T>(
  access: FileAccess,
  id: string,
  run: (source: TextSource, file: LocalSource) => Promise<T>,
) {
  const file = await localSource(access, id);
  const handle = new File(file.uri).open(FileMode.ReadOnly);
  try {
    const result = await run(
      {
        size: file.size,
        readAsync(offset, length) {
          handle.offset = offset;
          return handle.readBytes(Math.min(length, file.size - offset));
        },
        read(offset, length) {
          handle.offset = offset;
          return handle.readBytesSync(Math.min(length, file.size - offset));
        },
      },
      file,
    );
    await checkSource(access, file);
    return result;
  } finally {
    handle.close();
  }
}

/** Only a verified, closed output is published. Partial files never become tool artifacts. */
export async function publishFile(
  access: FileAccess,
  name: string,
  mediaType: string,
  signal: AbortSignal,
  write: (uri: string) => Promise<void>,
  provenance: 'imported' | 'generated' = 'generated',
  verify?: (
    entry: FileEntry,
    uri: string,
    signal: AbortSignal,
  ) =>
    | Promise<Record<string, RuntimeJsonValue> | undefined>
    | Record<string, RuntimeJsonValue>
    | undefined,
): Promise<RuntimeToolResult> {
  if (!SafeNameSchema.safeParse(name).success) throw new FileOperationError('Invalid output name.');
  const uri = managedFiles.temporaryUri('tmp');
  try {
    await write(uri);
    signal.throwIfAborted();
    const entry = await managedFiles.createFileEntry(
      {
        uri,
        name,
        mediaType,
        provenance,
        folderId: access.folderId,
        workspaceFolderId: access.folderId,
      },
      signal,
    );
    signal.throwIfAborted();
    let verified: Record<string, RuntimeJsonValue> | undefined;
    if (verify) {
      const finalUri = managedFiles.localUri({
        fileEntryId: entry.id,
        name: entry.filename,
        mediaType: entry.mediaType,
        size: entry.size,
        revision: entry.updatedAt,
      });
      if (finalUri) {
        verified = await verify(entry, finalUri, signal);
        signal.throwIfAborted();
      }
    }
    return createdFile(entry, verified);
  } finally {
    managedFiles.discard(uri);
  }
}

export function createdFile(
  entry: FileEntry,
  verified?: Record<string, RuntimeJsonValue>,
): RuntimeToolResult {
  return {
    value: {
      status: 'created',
      fileEntryId: entry.id,
      filename: entry.filename,
      size: entry.size,
      ...(verified ? { verified } : {}),
    },
    artifacts: [
      {
        ref: { kind: 'managed-file', fileEntryId: entry.id },
        name: entry.filename,
        mediaType: entry.mediaType,
        kind: 'created',
      },
    ],
  };
}

/** The model's filename with the format's extension, or null when it names another format. */
export function normalizeOutputFilename(name: string, format: string): string | null {
  const extension = filenameExtension(name);
  const filename = extension ? name : `${name}.${format}`;
  return (extension && extension !== format) || !SafeNameSchema.safeParse(filename).success
    ? null
    : filename;
}
