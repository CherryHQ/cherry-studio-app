import { Directory, File, FileMode, Paths } from 'expo-file-system';

import { codePointStart } from '@/backend/services/file/utf8Text';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { getActiveProfile } from '@/shared/data/activeProfile';
import { isDataApiError } from '@/shared/data/api/errors';
import { fileNameKey, workspacePathSegments } from '@/shared/data/types/fileLibrary';
import { MAX_TEXT_ATTACHMENT_BYTES } from '@/shared/utils/fileAttachmentPolicy';
import { sha256HexOfText } from '@/shared/utils/sha256';

import type { RuntimeToolResult } from '../runtime';
import type { TextWrite } from './workspaceFileAccess';

export const WRITE_FILE_MAX_PART_BYTES = 512 * 1024;
const MAX_PARTS = 512;
const logger = loggerService.withContext('fileWriteParts');

type WriteScope = { sessionId: string; messageId: string; workspaceFolderId: string | null };
type Part = { number: number; size: number; file: File };
type Publish = (file: File, saveToLibrary: boolean) => Promise<TextWrite>;

export type FilePartHandler = (
  request: {
    mode: 'part' | 'finish' | 'status' | 'discard';
    path: string;
    part?: number;
    content: string;
    saveToLibrary?: boolean;
  },
  signal: AbortSignal,
  publish: Publish,
) => Promise<RuntimeToolResult | TextWrite>;

type StagingState = 'empty' | 'active' | 'published';

function stagingState(directory: Directory): StagingState {
  const entries = directory.exists ? directory.list() : [];
  if (!entries.length) return 'empty';
  return entries.some((file) => file.name.startsWith('saved-')) ? 'published' : 'active';
}

function failure(code: string, message: string): RuntimeToolResult {
  return { value: { status: 'error', code, message }, artifacts: [] };
}

function discard(file: File) {
  try {
    if (file.exists) file.delete();
  } catch (error) {
    logger.warn('Could not discard a temporary file write', error as Error);
  }
}

async function stagePart(
  directory: Directory,
  part: number,
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<Part> {
  directory.create({ intermediates: true, idempotent: true });
  // The cache may lose a partial write on interruption. A rename acknowledges the whole part.
  const incoming = new File(directory, 'incoming');
  const file = new File(directory, part + '-' + bytes.length);
  try {
    await incoming.write(bytes);
    signal.throwIfAborted();
    if (incoming.size !== bytes.length) throw new Error('Incomplete file section');
    incoming.moveSync(file, { overwrite: false });
  } catch (error) {
    discard(incoming);
    throw error;
  }
  return { number: part, size: bytes.length, file };
}

async function assemble(output: File, parts: Part[], signal: AbortSignal) {
  let written = 0;
  output.create({ overwrite: true });
  const handle = output.open(FileMode.WriteOnly);
  try {
    for (const item of parts) {
      signal.throwIfAborted();
      const bytes = await item.file.bytes();
      if (bytes.length !== item.size) throw new Error('Incomplete file section');
      await handle.writeBytes(bytes);
      written += bytes.length;
    }
  } finally {
    handle.close();
  }
  if (output.size !== written) throw new Error('Incomplete file');
}

async function publishParts(
  directory: Directory,
  pending: File,
  parts: Part[],
  signal: AbortSignal,
  publish: () => Promise<TextWrite>,
) {
  const output = new File(directory, 'output');
  try {
    await assemble(output, parts, signal);
    signal.throwIfAborted();
    // A process exit during library publication must not silently create a second root file.
    pending.create();
    let result: TextWrite;
    try {
      result = await publish();
    } catch (error) {
      discard(pending);
      throw error;
    }
    try {
      pending.moveSync(new File(directory, 'saved-' + result.entry.id));
    } catch (error) {
      logger.warn('Could not record a completed file write', error as Error);
    }
    for (const item of parts) discard(item.file);
    return result;
  } finally {
    discard(output);
  }
}

/** The Host serializes calls by normalized path. Only complete, numbered segments count. */
export function createFilePartHandler(getScope: () => WriteScope | undefined): FilePartHandler {
  return async (
    { mode, path, part, content, saveToLibrary },
    signal,
    publish,
  ): ReturnType<FilePartHandler> => {
    signal.throwIfAborted();
    const scope = getScope();
    if (!scope) return failure('write_unavailable', 'No active conversation for this write.');
    const segments = workspacePathSegments(path);
    if (!segments.length)
      return failure('invalid_filename', 'Use a relative path within the selected workspace.');
    if ((mode === 'status' || mode === 'discard') && content)
      return failure('invalid_tool_input', 'Use empty content for status or discard.');
    if (mode === 'part' && !content)
      return failure('invalid_tool_input', 'Send a nonempty section or use finish.');
    if (/[\uD800-\uDFFF]/u.test(content))
      return failure('not_text', 'Send complete Unicode characters in each part.');
    const bytes =
      content.length <= WRITE_FILE_MAX_PART_BYTES ? new TextEncoder().encode(content) : undefined;
    if (!bytes || bytes.length > WRITE_FILE_MAX_PART_BYTES)
      return failure(
        'part_too_large',
        `Split this section into smaller parts of at most ${WRITE_FILE_MAX_PART_BYTES / 1024} KiB.`,
      );

    const profileId = getActiveProfile().id;
    const normalizedPath = fileNameKey(segments.join('/'));
    const dirFor = (target: 'library' | 'conversation') => {
      const key = sha256HexOfText(
        JSON.stringify(
          target === 'library'
            ? [profileId, scope.sessionId, scope.messageId, scope.workspaceFolderId, normalizedPath]
            : [profileId, scope.sessionId, scope.messageId, null, normalizedPath, 'conversation'],
        ),
      );
      // FileExports is already cleared when the active profile changes.
      return new Directory(Paths.cache, 'FileExports', 'AgentFileWrites', key);
    };
    const libDir = dirFor('library');
    const convDir = dirFor('conversation');
    let target: 'library' | 'conversation';
    if (saveToLibrary === false) {
      target = 'conversation';
    } else if (saveToLibrary === true) {
      target = 'library';
    } else {
      const libState = stagingState(libDir);
      const convState = stagingState(convDir);
      if (mode === 'part' && part === 1) {
        target = libState === 'empty' && convState === 'active' ? 'conversation' : 'library';
      } else if (libState === 'active' && convState === 'active') {
        return failure(
          'invalid_tool_input',
          'Specify save_to_library because both library and conversation-only staged writes are in progress for this filename.',
        );
      } else if (convState === 'active') {
        target = 'conversation';
      } else if (libState !== 'empty') {
        target = 'library';
      } else if (convState === 'published') {
        target = 'conversation';
      } else {
        target = 'library';
      }
    }
    if ((!scope.workspaceFolderId || target === 'conversation') && segments.length !== 1)
      return failure(
        'invalid_filename',
        target === 'conversation'
          ? 'Conversation-only files require a plain filename.'
          : 'Use a relative path within the selected workspace.',
      );
    const directory = target === 'conversation' ? convDir : libDir;
    try {
      const entries = directory.exists ? directory.list() : [];
      const saved = entries.find((file) => file.name.startsWith('saved-'));
      if (saved)
        return {
          value: {
            status: 'published',
            path,
            fileEntryId: saved.name.slice(6),
            ...(target === 'conversation' ? { savedToLibrary: false } : {}),
          },
          artifacts: [],
        };
      if (mode === 'discard') {
        if (directory.exists) directory.delete();
        return { value: { status: 'discarded', path }, artifacts: [] };
      }
      const pending = new File(directory, 'publishing');
      if (pending.exists)
        return failure(
          'publication_unknown',
          'Publication was interrupted. Check the library first. Only if no file was saved, discard the temporary parts and restart.',
        );
      const parts = entries
        .filter((file): file is File => file instanceof File && /^\d+-\d+$/.test(file.name))
        .map((file) => {
          const [number, size] = file.name.split('-').map(Number);
          return { number, size, file };
        })
        .sort((a, b) => a.number - b.number);
      if (!parts.length && (mode !== 'part' || part !== 1))
        return failure(
          'write_missing',
          'No saved parts for this path in this turn. Start with part 1.',
        );
      if (parts.some((item, index) => item.number !== index + 1))
        return failure(
          'part_missing',
          'A cached part is missing. Discard the incomplete write and start again.',
        );
      let size = parts.reduce((sum, item) => sum + item.size, 0);
      if (part !== undefined) {
        const next = parts.length + 1;
        if (
          part > next ||
          (mode === 'finish' && part < next && (!content || part !== parts.length))
        )
          return failure('part_out_of_order', 'Use nextPart ' + next + ' or call status.');
        if (part < next) {
          const previous = await parts[part - 1].file.bytes();
          if (previous.length !== bytes.length || !previous.every((byte, i) => byte === bytes[i]))
            return failure(
              'part_conflict',
              'This part already contains different text. Check status before continuing.',
            );
        } else if (content) {
          if (part > MAX_PARTS || size + bytes.length > MAX_TEXT_ATTACHMENT_BYTES)
            return failure(
              'file_too_large',
              'The file must fit 512 parts and 5 MiB. Do not publish an incomplete file. Discard and retry with shorter text.',
            );
          parts.push(await stagePart(directory, part, bytes, signal));
          size += bytes.length;
        }
      }
      if (mode !== 'finish') {
        const last = mode === 'status' ? await parts[parts.length - 1].file.text() : '';
        return {
          value: {
            status: 'staged',
            path,
            size,
            nextPart: parts.length + 1,
            ...(last
              ? { tail: last.slice(codePointStart(last, Math.max(0, last.length - 600))) }
              : {}),
          },
          artifacts: [],
        };
      }

      return await publishParts(directory, pending, parts, signal, () =>
        publish(new File(directory, 'output'), target === 'library'),
      );
    } catch (error) {
      signal.throwIfAborted();
      if (isDataApiError(error)) throw error;
      return failure('write_failed', 'Check available storage and call status before retrying.');
    }
  };
}
