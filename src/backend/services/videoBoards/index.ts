import { File } from 'expo-file-system';
import * as z from 'zod';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { fileContent } from '@/backend/services/file';
import type { BoardLoadResult, VideoBoardsModule } from '@/shared/contracts/videoBoards';
import { FileEntryIdSchema, readableFilename } from '@/shared/data/types/file';
import {
  BOARD_EXTENSION,
  BOARD_MEDIA_TYPE,
  VideoBoardSchema,
  type VideoBoard,
} from '@/shared/data/types/videoBoard';
import { MAX_TEXT_ATTACHMENT_BYTES } from '@/shared/utils/fileAttachmentPolicy';
import { safeParseJson } from '@/shared/utils/safeParseJson';

export function decodeBoard(text: string): BoardLoadResult {
  const parsed = safeParseJson(text);
  if (parsed.ok) {
    const info = z.object({ version: z.int() }).safeParse(parsed.value);
    if (info.success && info.data.version > 1) return { status: 'newer' };
    const result = VideoBoardSchema.safeParse(parsed.value);
    if (result.success) return { status: 'loaded', board: result.data };
  }
  throw new Error('Invalid video board');
}

export function createVideoBoardsModule(
  files: Pick<typeof fileContent, 'resolve' | 'createTextEntry'>,
  track: <T>(write: Promise<T>) => Promise<T>,
): VideoBoardsModule {
  async function read(id: string) {
    const resolved = await files.resolve(FileEntryIdSchema.parse(id));
    if (!resolved || resolved.entry.mediaType !== BOARD_MEDIA_TYPE)
      throw new Error('Board not available');
    const file = new File(resolved.uri);
    if (!file.exists || file.size !== resolved.entry.size || file.size > MAX_TEXT_ATTACHMENT_BYTES)
      throw new Error('Invalid board file');
    return { entry: resolved.entry, result: decodeBoard(await file.text()) };
  }

  async function save(board: VideoBoard, baseFileId?: string) {
    storageMutationGate.assertWritable();
    const document = VideoBoardSchema.parse(board);
    const data = JSON.stringify(document);
    if (new TextEncoder().encode(data).length > MAX_TEXT_ATTACHMENT_BYTES)
      throw new Error('Board exceeds text file limit');
    const current = baseFileId === undefined ? undefined : await read(baseFileId);
    if (current?.result.status === 'newer') throw new Error('Newer board version is read-only');
    storageMutationGate.assertWritable();
    return files.createTextEntry({
      baseFileEntryId: current?.entry.id,
      baseUpdatedAt: current?.entry.updatedAt,
      name:
        current?.entry.filename ??
        readableFilename(document.title, { fallback: 'canvas', extension: BOARD_EXTENSION }),
      mediaType: BOARD_MEDIA_TYPE,
      provenance: 'document-export',
      data,
    });
  }
  return {
    async load(id) {
      return (await read(id)).result;
    },
    save: (board, baseFileId) => track(save(board, baseFileId)),
  };
}
