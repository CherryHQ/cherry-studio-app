import type { ComposerAttachmentReady } from '@/frontend/components/Composer/utils/composerAttachments';
import type { FileEntryId } from '@/shared/data/types/file';
import { imageMediaTypeFromExtension } from '@/shared/utils/imageFileTypes';

// Reuse the stored file by ID when starting another generation.
export function createPaintingOutputAttachmentDraft(output: {
  fileEntryId: FileEntryId;
  uri: string;
}): ComposerAttachmentReady {
  const fileName = output.uri.split('/').pop() || 'image';
  const dotIndex = fileName.lastIndexOf('.');
  const extension = dotIndex > 0 ? fileName.slice(dotIndex + 1) : null;

  return {
    fileEntryId: output.fileEntryId,
    id: `painting-file:${output.fileEntryId}`,
    kind: 'image',
    mediaType: imageMediaTypeFromExtension(extension),
    name: fileName,
    status: 'ready',
    uri: output.uri,
  };
}
