import type { VideoTransfer } from '@/shared/contracts/videoTransfer';
import type { FileEntry, FileEntryId } from '@/shared/data/types/file';
import type { VideoComposition } from '@/shared/data/types/videoEditing';

export const fileQueryKeys = {
  documentPreviewPage: () => ['files', 'document-preview-page'] as const,
  imageDimensions: (entry: Pick<FileEntry, 'id' | 'updatedAt'>, uri: string) =>
    ['files', entry.id, 'image-dimensions', entry.updatedAt, uri] as const,
  viewerText: (entry: Pick<FileEntry, 'id' | 'updatedAt'>, uri: string) =>
    ['files', entry.id, 'viewer-text', entry.updatedAt, uri] as const,
  videoSource: (id: FileEntryId) => ['files', id, 'video-source'] as const,
  videoTransfer: (request: VideoTransfer) => ['files', 'video-transfer', request] as const,
  videoExport: (composition: VideoComposition) => ['files', 'video-export', composition] as const,
  mediaPreview: (id: FileEntryId) => ['files', id, 'media-preview'] as const,
  previewUri: (entry: FileEntry) => ['files', entry.id, 'preview-uri', entry.updatedAt] as const,
  trashThumbnailUri: (id: FileEntryId, deletedAt: number) =>
    ['files', id, 'trash-thumbnail-uri', deletedAt] as const,
  uri: (entryId: FileEntryId) => ['files', entryId, 'uri'] as const,
  previewUriPage: (entries: readonly Pick<FileEntry, 'id' | 'updatedAt'>[]) =>
    [
      'files',
      'preview-uri-page',
      entries.map((entry) => `${entry.id}:${entry.updatedAt}`).join(','),
    ] as const,
};
