import type { FileEntry } from '@/shared/data/types/file';
import {
  BOARD_EXTENSION,
  BOARD_MEDIA_TYPE,
  type AssetKind,
  type BoardAsset,
} from '@/shared/data/types/videoBoard';

export type StudioAsset = Pick<BoardAsset, 'media' | 'fileId' | 'creationId'>;

export function assetKind(mediaType?: string): AssetKind | undefined {
  const kind = mediaType?.toLowerCase().split('/')[0];
  return kind === 'image' || kind === 'audio' || kind === 'video' ? kind : undefined;
}

export function libraryAsset(entry: FileEntry): StudioAsset | undefined {
  const media = assetKind(entry.mediaType);
  return media && { fileId: entry.id, media };
}

export function isBoard(entry: FileEntry) {
  return entry.mediaType === BOARD_MEDIA_TYPE;
}

export function boardTitle(entry: FileEntry) {
  const suffix = `.${BOARD_EXTENSION}`;
  return entry.filename.endsWith(suffix) ? entry.filename.slice(0, -suffix.length) : entry.filename;
}
