import { Image } from 'expo-image';

import { FileEntrySchema } from '@/shared/data/types/file';

import { imageThumbnailCacheKey } from '../filePreviewCache';
import {
  createInternalEntryWithPreview,
  getTrashedImagePreviewUri,
  resolveCachedFilePreviewUris,
  resolveFilePreviewUris,
} from '../filePreviewStorage';
import { createInternalEntry, type CreateInternalEntryInput } from '../fileStorage';

jest.mock('../fileStorage', () => ({
  ...jest.requireActual('../fileStorage'),
  createInternalEntry: jest.fn(),
}));

jest.mock('expo-image', () => ({ Image: { loadAsync: jest.fn() } }));

jest.mock('expo-file-system', () => {
  const directories = new Set<string>();
  const files = new Set<string>();
  const fileSizes = new Map<string, number>();
  const base64Contents = new Map<string, string>();
  const openFailures = new Map<string, Error>();
  const joinUri = (parts: (string | { uri: string })[], isDirectory: boolean) => {
    const [first, ...rest] = parts.map((part) => (typeof part === 'string' ? part : part.uri));
    let uri = first?.replace(/\/+$/, '') ?? '';
    for (const part of rest) {
      uri += `/${part.replace(/^\/+|\/+$/g, '')}`;
    }
    return isDirectory ? `${uri}/` : uri;
  };

  class MockDirectory {
    readonly uri: string;

    constructor(...parts: (string | { uri: string })[]) {
      this.uri = joinUri(parts, true);
    }

    get exists() {
      return directories.has(this.uri);
    }

    create() {
      directories.add(this.uri);
    }
  }

  class MockFile {
    readonly uri: string;

    constructor(...parts: (string | { uri: string })[]) {
      this.uri = joinUri(parts, false);
    }

    get exists() {
      return files.has(this.uri);
    }

    get size() {
      return fileSizes.has(this.uri) ? fileSizes.get(this.uri) : files.has(this.uri) ? 1024 : 0;
    }

    async base64() {
      const error = openFailures.get(this.uri);
      if (error) {
        throw error;
      }
      return base64Contents.get(this.uri) ?? '';
    }

    open() {
      const error = openFailures.get(this.uri);
      if (error) {
        throw error;
      }
      const size = this.size ?? 0;
      return {
        close: jest.fn(),
        readBytesSync: (length: number) => new Uint8Array(Math.min(length, size)),
      };
    }

    delete() {
      files.delete(this.uri);
      fileSizes.delete(this.uri);
    }

    async move(destination: MockFile) {
      const size = fileSizes.get(this.uri);
      files.delete(this.uri);
      fileSizes.delete(this.uri);
      files.add(destination.uri);
      if (size !== undefined) fileSizes.set(destination.uri, size);
    }
  }

  return {
    Directory: MockDirectory,
    File: MockFile,
    FileMode: { ReadOnly: 'r', WriteOnly: 'w' },
    Paths: { cache: { uri: 'file:///cache/' }, document: { uri: 'file:///documents/' } },
    testState: { base64Contents, directories, fileSizes, files, openFailures },
  };
});

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: jest.fn() },
  SaveFormat: { WEBP: 'webp' },
}));

const mockLoggerWarn = jest.fn();
jest.mock('@/shared/core/logger/LoggerService', () => ({
  loggerService: { withContext: () => ({ warn: (...args: unknown[]) => mockLoggerWarn(...args) }) },
}));

const entry = FileEntrySchema.parse({
  createdAt: 1,
  filename: 'photo.jpg',
  id: '00000000-0000-7000-8000-000000000001',
  mediaType: 'image/jpeg',
  provenance: 'imported',
  size: 1024,
  updatedAt: 42,
});
const sourceUri = `file:///documents/Data/Files/${entry.id}.jpg`;
const temporaryUri = 'file:///cache/manipulator/photo.webp';
const { testState } = jest.requireMock<{
  testState: {
    base64Contents: Map<string, string>;
    directories: Set<string>;
    fileSizes: Map<string, number>;
    files: Set<string>;
    openFailures: Map<string, Error>;
  };
}>('expo-file-system');
const { ImageManipulator } = jest.requireMock<{
  ImageManipulator: { manipulate: jest.Mock };
}>('expo-image-manipulator');

describe('filePreviewStorage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    testState.base64Contents.clear();
    testState.directories.clear();
    testState.fileSizes.clear();
    testState.files.clear();
    testState.openFailures.clear();
  });

  it('reuses the retained image thumbnail for the matching deletion timestamp', async () => {
    const thumbnailUri = `file:///cache/FilePreviewImages/${imageThumbnailCacheKey(entry)}`;
    testState.files.add(sourceUri);
    testState.files.add(thumbnailUri);
    const entries = { findTrashedById: jest.fn().mockResolvedValue(entry) };

    await expect(getTrashedImagePreviewUri(entries, entry.id, 123)).resolves.toBe(thumbnailUri);
    expect(entries.findTrashedById).toHaveBeenCalledWith(entry.id, 123);
    expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
  });

  it('falls back to retained image bytes without writing a new trash preview', async () => {
    testState.files.add(sourceUri);
    const entries = { findTrashedById: jest.fn().mockResolvedValue(entry) };

    await expect(getTrashedImagePreviewUri(entries, entry.id, 123)).resolves.toBe(sourceUri);
    expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
  });

  it('does not expose a preview for a restored, re-deleted, or permanently removed entry', async () => {
    testState.files.add(sourceUri);
    const entries = { findTrashedById: jest.fn().mockResolvedValue(null) };

    await expect(getTrashedImagePreviewUri(entries, entry.id, 123)).resolves.toBeUndefined();
    expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
  });

  it('keeps non-image trash on the metadata icon without parsing the file', async () => {
    const entries = {
      findTrashedById: jest.fn().mockResolvedValue({ ...entry, mediaType: 'application/pdf' }),
    };

    await expect(getTrashedImagePreviewUri(entries, entry.id, 123)).resolves.toBeUndefined();
    expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
  });

  it('generates and caches a bounded WebP thumbnail', async () => {
    testState.files.add(sourceUri);
    testState.files.add(temporaryUri);
    const sourceImage = { height: 3000, release: jest.fn(), width: 4000 };
    const outputImage = {
      release: jest.fn(),
      saveAsync: jest.fn(async () => ({ uri: temporaryUri })),
    };
    const sourceContext = { release: jest.fn(), renderAsync: jest.fn(async () => sourceImage) };
    const outputContext = {
      release: jest.fn(),
      renderAsync: jest.fn(async () => outputImage),
      resize: jest.fn(),
    };
    ImageManipulator.manipulate
      .mockReturnValueOnce(sourceContext)
      .mockReturnValueOnce(outputContext);

    expect(resolveCachedFilePreviewUris(entry)).toEqual({
      previewUri: undefined,
      uri: sourceUri,
    });

    const first = await resolveFilePreviewUris(entry);
    const second = await resolveFilePreviewUris(entry);

    // Bound the decode itself; resizing a full-resolution bitmap is too late.
    expect(ImageManipulator.manipulate).toHaveBeenNthCalledWith(1, sourceUri, {
      maxHeight: 512,
      maxWidth: 512,
    });
    expect(outputContext.resize).toHaveBeenCalledWith({ height: 384, width: 512 });
    expect(outputImage.saveAsync).toHaveBeenCalledWith({ compress: 0.78, format: 'webp' });
    expect(first).toEqual({
      previewUri: `file:///cache/FilePreviewImages/${imageThumbnailCacheKey(entry)}`,
      uri: sourceUri,
    });
    expect(second).toEqual(first);
    expect(ImageManipulator.manipulate).toHaveBeenCalledTimes(2);
  });

  it('returns the original URI when thumbnail generation fails', async () => {
    testState.files.add(sourceUri);
    const sourceContext = {
      release: jest.fn(),
      renderAsync: jest.fn(async () => {
        throw new Error('decode failed');
      }),
    };
    ImageManipulator.manipulate.mockReturnValue(sourceContext);

    await expect(resolveFilePreviewUris(entry)).resolves.toEqual({
      previewUri: sourceUri,
      uri: sourceUri,
    });
  });

  it('removes an imported entry, bytes, and preview when cancelled during thumbnail generation', async () => {
    const controller = new AbortController();
    const cancelled = new Error('cancelled');
    const entries = { create: jest.fn(), delete: jest.fn() };
    jest.mocked(createInternalEntry).mockResolvedValueOnce(entry);
    testState.files.add(sourceUri);
    testState.files.add(temporaryUri);
    const sourceImage = { height: 3000, width: 4000, release: jest.fn() };
    const outputImage = {
      release: jest.fn(),
      saveAsync: jest.fn(async () => ({ uri: temporaryUri })),
    };
    ImageManipulator.manipulate
      .mockReturnValueOnce({
        release: jest.fn(),
        renderAsync: async () => {
          controller.abort(cancelled);
          return sourceImage;
        },
      })
      .mockReturnValueOnce({
        release: jest.fn(),
        resize: jest.fn(),
        renderAsync: async () => outputImage,
      });
    const input: CreateInternalEntryInput = {
      mediaType: entry.mediaType,
      provenance: 'imported',
      source: 'uri',
      uri: 'file:///staged/photo.jpg',
    };

    await expect(createInternalEntryWithPreview(entries, input, controller.signal)).rejects.toBe(
      cancelled,
    );

    expect(createInternalEntry).toHaveBeenCalledWith(entries, input, controller.signal);
    expect(entries.delete).toHaveBeenCalledWith(entry.id);
    expect(testState.files.size).toBe(0);
    expect(sourceImage.release).toHaveBeenCalledTimes(1);
    expect(outputImage.release).toHaveBeenCalledTimes(1);
  });

  describe('new image outputs', () => {
    const generatedEntry = { ...entry, provenance: 'generated' as const };
    const input: CreateInternalEntryInput = {
      data: 'encoded-image',
      mediaType: entry.mediaType,
      provenance: 'generated',
      source: 'base64',
    };
    const entries = { create: jest.fn(), delete: jest.fn() };

    beforeEach(() => {
      jest.mocked(createInternalEntry).mockResolvedValue(generatedEntry);
      testState.files.add(sourceUri);
      ImageManipulator.manipulate.mockReturnValue({
        release: jest.fn(),
        renderAsync: jest.fn().mockRejectedValue(new Error('Thumbnail source cannot be decoded')),
      });
    });

    it('rejects an unreadable generated image and removes its entry and stored bytes', async () => {
      const error = new Error('Image cannot be decoded');
      jest.mocked(Image.loadAsync).mockRejectedValueOnce(error);

      await expect(createInternalEntryWithPreview(entries, input)).rejects.toBe(error);

      expect(entries.delete).toHaveBeenCalledWith(entry.id);
      expect(testState.files.has(sourceUri)).toBe(false);
    });

    it('discards an unreadable downloaded image before reporting a usable entry', async () => {
      const error = new Error('Image cannot be decoded');
      jest.mocked(Image.loadAsync).mockRejectedValueOnce(error);
      jest.mocked(createInternalEntry).mockResolvedValueOnce(entry);

      await expect(
        createInternalEntryWithPreview(entries, {
          data: Uint8Array.of(0xff, 0xd8, 0xff),
          mediaType: entry.mediaType,
          name: entry.filename,
          provenance: 'imported',
          source: 'bytes',
        }),
      ).rejects.toBe(error);

      expect(entries.delete).toHaveBeenCalledWith(entry.id);
      expect(testState.files.has(sourceUri)).toBe(false);
    });

    it('keeps the original when the renderer can display it despite the thumbnail failure', async () => {
      const release = jest.fn();
      jest.mocked(Image.loadAsync).mockResolvedValueOnce({ release } as never);

      await expect(createInternalEntryWithPreview(entries, input)).resolves.toEqual(generatedEntry);

      expect(Image.loadAsync).toHaveBeenCalledWith(sourceUri, { maxHeight: 512, maxWidth: 512 });
      expect(release).toHaveBeenCalledTimes(1);
      expect(entries.delete).not.toHaveBeenCalled();
      expect(testState.files.has(sourceUri)).toBe(true);
    });

    it('uses a successful thumbnail without decoding the generated image again', async () => {
      testState.files.add(`file:///cache/FilePreviewImages/${imageThumbnailCacheKey(entry)}`);

      await expect(createInternalEntryWithPreview(entries, input)).resolves.toEqual(generatedEntry);

      expect(Image.loadAsync).not.toHaveBeenCalled();
      expect(entries.delete).not.toHaveBeenCalled();
    });

    it('preserves imported files when a thumbnail cannot be generated', async () => {
      jest.mocked(createInternalEntry).mockResolvedValueOnce(entry);

      await expect(
        createInternalEntryWithPreview(entries, {
          mediaType: entry.mediaType,
          provenance: 'imported',
          source: 'uri',
          uri: 'file:///picker/photo.jpg',
        }),
      ).resolves.toEqual(entry);

      expect(Image.loadAsync).not.toHaveBeenCalled();
      expect(entries.delete).not.toHaveBeenCalled();
      expect(testState.files.has(sourceUri)).toBe(true);
    });
  });

  it('does not thumbnail documents', async () => {
    const document = FileEntrySchema.parse({
      ...entry,
      filename: 'notes.txt',
      mediaType: 'text/plain',
      provenance: 'imported',
    });
    const documentUri = `file:///documents/Data/Files/${document.id}.txt`;
    testState.files.add(documentUri);

    await expect(resolveFilePreviewUris(document)).resolves.toEqual({
      previewUri: documentUri,
      uri: documentUri,
    });
    expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
  });

  it('passes SVG images through without calling ImageManipulator', async () => {
    const svg = FileEntrySchema.parse({
      ...entry,
      filename: 'diagram.svg',
      mediaType: 'image/svg+xml',
      provenance: 'generated',
    });
    const svgUri = `file:///documents/Data/Files/${svg.id}.svg`;
    testState.files.add(svgUri);

    await expect(resolveFilePreviewUris(svg)).resolves.toEqual({
      previewUri: svgUri,
      uri: svgUri,
    });
    expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
  });

  it('recovers from ERR_FILE_SYSTEM_READ_PERMISSION by decoding a bounded data URI from file bytes', async () => {
    const generated = { ...entry, provenance: 'generated' as const };
    testState.files.add(sourceUri);
    testState.fileSizes.set(sourceUri, 1024);
    testState.base64Contents.set(sourceUri, 'AQIDBA==');
    testState.files.add(temporaryUri);

    const permissionError = Object.assign(new Error('File cannot be read'), {
      code: 'ERR_FILE_SYSTEM_READ_PERMISSION',
    });
    const failedUrlContext = {
      release: jest.fn(),
      renderAsync: jest.fn().mockRejectedValue(permissionError),
    };
    const recoveredSourceImage = { height: 1024, release: jest.fn(), width: 1024 };
    const recoveredOutputImage = {
      release: jest.fn(),
      saveAsync: jest.fn(async () => ({ uri: temporaryUri })),
    };
    const recoveredDataContext = {
      release: jest.fn(),
      renderAsync: jest.fn(async () => recoveredSourceImage),
    };
    const outputContext = {
      release: jest.fn(),
      renderAsync: jest.fn(async () => recoveredOutputImage),
      resize: jest.fn(),
    };
    ImageManipulator.manipulate
      .mockReturnValueOnce(failedUrlContext)
      .mockReturnValueOnce(recoveredDataContext)
      .mockReturnValueOnce(outputContext);

    const resolved = await resolveFilePreviewUris(generated);

    expect(ImageManipulator.manipulate).toHaveBeenNthCalledWith(
      2,
      'data:image/jpeg;base64,AQIDBA==',
      { maxHeight: 512, maxWidth: 512 },
    );
    expect(resolved).toEqual({
      previewUri: `file:///cache/FilePreviewImages/${imageThumbnailCacheKey(generated)}`,
      uri: sourceUri,
    });
    expect(failedUrlContext.release).toHaveBeenCalledTimes(1);
    expect(recoveredDataContext.release).toHaveBeenCalledTimes(1);
    expect(recoveredSourceImage.release).toHaveBeenCalledTimes(1);
  });

  it('returns undefined instead of silently falling back to an unreadable raw URI', async () => {
    const generated = { ...entry, provenance: 'generated' as const };
    testState.files.add(sourceUri);
    const permissionError = Object.assign(new Error('Permission denied'), {
      code: 'ERR_FILE_SYSTEM_READ_PERMISSION',
    });
    ImageManipulator.manipulate.mockReturnValue({
      release: jest.fn(),
      renderAsync: jest.fn(async () => {
        // Simulate file becoming unreadable during thumbnail read (e.g. iOS file protection).
        testState.openFailures.set(sourceUri, permissionError);
        throw permissionError;
      }),
    });

    await expect(resolveFilePreviewUris(generated)).resolves.toEqual({
      previewUri: undefined,
      uri: sourceUri,
    });
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      expect.any(String),
      permissionError,
      expect.objectContaining({
        errorCode: 'ERR_FILE_SYSTEM_READ_PERMISSION',
        id: generated.id,
        mediaType: generated.mediaType,
        provenance: generated.provenance,
        readable: false,
      }),
    );
  });

  it('evicts a 0-byte cached thumbnail and regenerates it', async () => {
    const thumbnailUri = `file:///cache/FilePreviewImages/${imageThumbnailCacheKey(entry)}`;
    testState.files.add(sourceUri);
    testState.files.add(thumbnailUri);
    testState.fileSizes.set(thumbnailUri, 0);
    testState.files.add(temporaryUri);

    expect(resolveCachedFilePreviewUris(entry)).toEqual({
      previewUri: undefined,
      uri: sourceUri,
    });
    expect(testState.files.has(thumbnailUri)).toBe(false);
  });

  it('rejects an unreadable generated image created from a local URI', async () => {
    const generated = { ...entry, provenance: 'generated' as const };
    const entries = { create: jest.fn(), delete: jest.fn() };
    jest.mocked(createInternalEntry).mockResolvedValueOnce(generated);
    testState.files.add(sourceUri);
    ImageManipulator.manipulate.mockReturnValue({
      release: jest.fn(),
      renderAsync: jest.fn().mockRejectedValue(new Error('decode failed')),
    });
    const decodeError = new Error('Image cannot be decoded');
    jest.mocked(Image.loadAsync).mockRejectedValueOnce(decodeError);

    await expect(
      createInternalEntryWithPreview(entries, {
        mediaType: generated.mediaType,
        provenance: 'generated',
        source: 'uri',
        uri: 'file:///staged/generated.jpg',
      }),
    ).rejects.toBe(decodeError);

    expect(entries.delete).toHaveBeenCalledWith(generated.id);
    expect(testState.files.has(sourceUri)).toBe(false);
  });
});
