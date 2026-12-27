import type { FileEntry } from '@/shared/data/types/file';
import type { VideoBoard } from '@/shared/data/types/videoBoard';

export type BoardLoadResult = { status: 'newer' } | { status: 'loaded'; board: VideoBoard };

export interface VideoBoardsModule {
  load(fileId: string): Promise<BoardLoadResult>;
  /** A base id advances only the version actually opened. Omission creates an independent copy. */
  save(board: VideoBoard, baseFileId?: string): Promise<FileEntry>;
}
