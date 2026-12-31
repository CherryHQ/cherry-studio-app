import { Directory, File, Paths } from 'expo-file-system';

import type { FileEntry } from '@/shared/data/types/file';

const cacheVersion = 1;

/** Derived image thumbnails, owned by `filePreviewStorage` and removed with their entry. */
export function filePreviewDirectory(): Directory {
  return new Directory(Paths.cache, 'FilePreviewImages');
}

export function imageThumbnailCacheKey(entry: Pick<FileEntry, 'id' | 'updatedAt'>): string {
  return `v${cacheVersion}_${entry.id}_${entry.updatedAt}.webp`;
}

export function videoPosterCacheKey(entry: Pick<FileEntry, 'id' | 'updatedAt'>): string {
  return `v${cacheVersion}_${entry.id}_${entry.updatedAt}.jpg`;
}

/** A removed row may no longer have a media type. Neither derived file can outlive its source. */
export function deleteFilePreview(entry: Pick<FileEntry, 'id' | 'updatedAt'>): void {
  for (const name of [imageThumbnailCacheKey(entry), videoPosterCacheKey(entry)]) {
    const thumbnail = new File(filePreviewDirectory(), name);
    if (thumbnail.exists) thumbnail.delete();
  }
}
