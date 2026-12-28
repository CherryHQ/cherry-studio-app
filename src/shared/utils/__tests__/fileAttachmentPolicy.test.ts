import {
  FileAttachmentError,
  type FileAttachmentTarget,
  type FileAttachmentFact as ManagedFileFact,
} from '@/shared/contracts/fileAttachment';
import { FileEntryIdSchema } from '@/shared/data/types/file';

import {
  documentImageCountLimit,
  fileAttachmentMode,
  validateFileAttachments,
  IMAGE_CONTEXT_TOKEN_RESERVE,
  MAX_IMAGE_ATTACHMENT_BYTES,
  MIN_TEXT_CONTEXT_TOKEN_RESERVE,
} from '../fileAttachmentPolicy';

const MODEL: FileAttachmentTarget = {
  purpose: 'chat',
  acceptsImages: true,
  canReferenceUnsupportedFiles: true,
  maxInputTokens: 120_000,
};

describe('attachment source byte limits', () => {
  test('a reference still requires valid file facts and cannot become a painting input', () => {
    const file = { ...imageFact(0, 10), name: 'data.bin', mediaType: 'application/octet-stream' };
    expect(fileAttachmentMode(file, MODEL)).toBe('reference');
    expect(() => validateFileAttachments([{ ...file, size: -1 }], MODEL)).toThrow(
      new FileAttachmentError({
        code: 'unavailable',
        fileEntryId: file.fileEntryId,
        name: file.name,
      }),
    );
    expect(() => validateFileAttachments([file], { ...MODEL, purpose: 'painting' })).toThrow(
      new FileAttachmentError({
        code: 'unsupported-type',
        fileEntryId: file.fileEntryId,
        name: file.name,
      }),
    );
  });

  test('large text is a reference only for standard chat', () => {
    const file = { ...imageFact(0, 5 * 1024 * 1024), name: 'notes.txt', mediaType: 'text/plain' };
    expect(fileAttachmentMode(file, MODEL)).toBe('text');
    file.size++;
    expect(fileAttachmentMode(file, MODEL)).toBe('reference');
    expect(() => validateFileAttachments([file], MODEL)).not.toThrow();
    expect(() =>
      validateFileAttachments([file], { ...MODEL, canReferenceUnsupportedFiles: false }),
    ).toThrow(FileAttachmentError);
  });

  test.each([
    ['recording.mp3', 'audio/mpeg', 100 * 1024 * 1024],

    ['report.pdf', 'application/pdf', 50 * 1024 * 1024],
    [
      'report.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      20 * 1024 * 1024,
    ],
    ['photo.png', 'image/png', 30 * 1024 * 1024],
  ] as const)('admits %s at its ceiling and rejects one extra byte', (name, mediaType, limit) => {
    const file = { ...imageFact(0, limit), name, mediaType };
    expect(() => validateFileAttachments([file], MODEL)).not.toThrow();
    expect(() => validateFileAttachments([{ ...file, size: limit + 1 }], MODEL)).toThrow(
      new FileAttachmentError({
        code: 'file-bytes',
        fileEntryId: file.fileEntryId,
        name,
        limit,
      }),
    );
  });
});

describe('image attachment limits', () => {
  test('classifies RTF as a document before generic text while leaving CSV as text', () => {
    expect(fileAttachmentMode({ mediaType: 'text/rtf', name: 'document.rtf' })).toBe('document');
    expect(fileAttachmentMode({ mediaType: 'text/csv', name: 'data.csv' })).toBe('text');
  });

  test('bounds chat images only per file: the Runtime prices the rest into the context', () => {
    const many = Array.from({ length: 30 }, (_, index) =>
      imageFact(index, MAX_IMAGE_ATTACHMENT_BYTES),
    );

    expect(findImageAttachmentLimit(many, MODEL)).toBeNull();
    expect(findImageAttachmentLimit(many, { ...MODEL, maxInputTokens: 2_000 })).toBeNull();
    expect(findImageAttachmentLimit([imageFact(0, MAX_IMAGE_ATTACHMENT_BYTES + 1)], MODEL)).toBe(
      'file-bytes',
    );
  });

  test('applies a declared reference limit, as painting models set one', () => {
    const painting: FileAttachmentTarget = {
      purpose: 'painting',
      acceptsImages: true,
      maxImages: 2,
    };

    expect(findImageAttachmentLimit([imageFact(0, 1), imageFact(1, 1)], painting)).toBeNull();
    expect(
      findImageAttachmentLimit([imageFact(0, 1), imageFact(1, 1), imageFact(2, 1)], painting),
    ).toBe('count');
  });

  test('sizes the document-image budget by the context reserve', () => {
    expect(
      documentImageCountLimit({
        maxInputTokens: MIN_TEXT_CONTEXT_TOKEN_RESERVE + 3 * IMAGE_CONTEXT_TOKEN_RESERVE,
      }),
    ).toBe(3);
    expect(documentImageCountLimit({ maxInputTokens: 500 })).toBe(0);
    expect(documentImageCountLimit({ maxImages: 2, maxInputTokens: 120_000 })).toBe(2);
    expect(documentImageCountLimit({})).toBe(Infinity);
  });
});

function imageFact(index: number, size: number): ManagedFileFact {
  return {
    fileEntryId: FileEntryIdSchema.parse(
      `00000000-0000-7000-8000-${String(index + 1).padStart(12, '0')}`,
    ),
    mediaType: 'image/png',
    name: `image-${index}.png`,
    size,
  };
}

function findImageAttachmentLimit(files: readonly ManagedFileFact[], target: FileAttachmentTarget) {
  try {
    validateFileAttachments(files, target);
    return null;
  } catch (error) {
    if (error instanceof FileAttachmentError) return error.issue.code;
    throw error;
  }
}

test('audio references are admitted for text chat but never painting input', () => {
  const file = { ...imageFact(0, 100), mediaType: 'audio/mp4', name: 'meeting.m4a' };
  expect(fileAttachmentMode(file)).toBe('audio');
  expect(() =>
    validateFileAttachments([file], { purpose: 'chat', acceptsImages: false }),
  ).not.toThrow();
  expect(() =>
    validateFileAttachments([file], { purpose: 'painting', acceptsImages: true }),
  ).toThrow(FileAttachmentError);
});
