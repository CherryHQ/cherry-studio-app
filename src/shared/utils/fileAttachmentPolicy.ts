import {
  FileAttachmentError,
  type FileAttachmentFact,
  type FileAttachmentTarget,
} from '@/shared/contracts/fileAttachment';

import { isAudioMediaType, MAX_AUDIO_FILE_BYTES } from './audioFileTypes';
import { documentFileTypeFromMediaType } from './documentFileTypes';
import { isAiSupportedImageMediaType } from './imageFileTypes';
import { isSupportedTextAttachment } from './textFileTypes';

export const MAX_TEXT_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_TEXT_ATTACHMENT_CHARACTERS = 200_000;
export const MAX_TEXT_ATTACHMENT_TOTAL_CHARACTERS = 400_000;
export const MAX_DOCUMENT_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_PDF_ATTACHMENT_BYTES = 50 * 1024 * 1024;
// Base64 grows by a third. Leave room for the conversation in Pi's default 4 MiB request limit.
export const MAX_INLINE_PDF_BASE64_LENGTH = Math.ceil((2 * 1024 * 1024) / 3) * 4;
export const MAX_PDF_ATTACHMENT_PAGES = 100;
export const MAX_IMAGE_ATTACHMENT_BYTES = 30 * 1024 * 1024;
// Attached images have no request-level count or byte ceiling: the Runtime prices them into the
// context window and compaction folds old ones. Only document-embedded images, which the user did
// not pick one by one, draw from this bounded budget alongside the attached images.
export const MAX_DOCUMENT_IMAGE_TOTAL_BYTES = 20 * 1024 * 1024;
export const IMAGE_CONTEXT_TOKEN_RESERVE = 4_096;
export const MIN_TEXT_CONTEXT_TOKEN_RESERVE = 1_024;

export function fileAttachmentMode(
  file: Pick<FileAttachmentFact, 'mediaType' | 'name'> & { size?: number },
  target?: FileAttachmentTarget,
) {
  if (isAiSupportedImageMediaType(file.mediaType)) return 'image';
  if (documentFileTypeFromMediaType(file.mediaType)) return 'document';
  if (isAudioMediaType(file.mediaType)) return 'audio';
  if (isSupportedTextAttachment(file)) {
    if (
      target?.purpose === 'chat' &&
      target.canReferenceUnsupportedFiles &&
      file.size !== undefined &&
      file.size > MAX_TEXT_ATTACHMENT_BYTES
    )
      return 'reference';
    return 'text';
  }
  return target?.purpose === 'chat' && target.canReferenceUnsupportedFiles
    ? 'reference'
    : undefined;
}

/** PDF uses native file access; other documents retain the bounded whole-byte parser path. */
export function documentAttachmentByteLimit(mediaType: string): number {
  return documentFileTypeFromMediaType(mediaType) === 'pdf'
    ? MAX_PDF_ATTACHMENT_BYTES
    : MAX_DOCUMENT_ATTACHMENT_BYTES;
}

/** Metadata admission only. Content reads happen after the whole request passes. */
export function validateFileAttachments(
  files: readonly FileAttachmentFact[],
  target: FileAttachmentTarget,
): void {
  const images: FileAttachmentFact[] = [];
  for (const file of files) {
    const mode = fileAttachmentMode(file, target);
    const issue = { fileEntryId: file.fileEntryId, name: file.name };
    if (!Number.isSafeInteger(file.size) || file.size < 0) {
      throw new FileAttachmentError({ ...issue, code: 'unavailable' });
    }
    if (!mode || (target.purpose === 'painting' && mode !== 'image')) {
      throw new FileAttachmentError({ ...issue, code: 'unsupported-type' });
    }
    if (mode === 'reference') continue;
    if (mode === 'image') {
      if (!target.acceptsImages && target.purpose === 'painting') {
        throw new FileAttachmentError({ ...issue, code: 'model-unsupported' });
      }
      if (target.acceptsImages) images.push(file);
    }
    const limit =
      mode === 'image'
        ? MAX_IMAGE_ATTACHMENT_BYTES
        : mode === 'audio'
          ? MAX_AUDIO_FILE_BYTES
          : mode === 'document'
            ? documentAttachmentByteLimit(file.mediaType)
            : MAX_TEXT_ATTACHMENT_BYTES;
    if (file.size > limit) throw new FileAttachmentError({ ...issue, code: 'file-bytes', limit });
  }
  // Painting models declare how many references they accept; chat images are unbounded.
  if (target.maxImages !== undefined && images.length > target.maxImages) {
    throw new FileAttachmentError({ code: 'count', limit: target.maxImages });
  }
}

/** Document-embedded images one request can carry, bounded by the model's context reserve. */
export function documentImageCountLimit(
  target: Pick<FileAttachmentTarget, 'maxImages' | 'maxInputTokens'>,
): number {
  const count = target.maxImages ?? Infinity;
  if (target.maxInputTokens === undefined) return count;
  const byContext = Math.floor(
    (target.maxInputTokens - MIN_TEXT_CONTEXT_TOKEN_RESERVE) / IMAGE_CONTEXT_TOKEN_RESERVE,
  );
  return Math.max(0, Math.min(count, byContext));
}
