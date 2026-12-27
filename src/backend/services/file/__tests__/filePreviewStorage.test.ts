import { Image } from 'expo-image';

import { FileEntrySchema } from '@/shared/data/types/file';

import { renderMedia } from '../media';
import {
  createInternalEntryWithPreview,
  getTrashedImagePreviewUri,
  resolveCachedFilePreviewUris,
  resolveFilePreviewUris,
} from '../preview';
import {
  deleteFilePreview,
  imageThumbnailCacheKey,
  videoPosterCacheKey,
} from '../preview/filePreviewCache';
import { createInternalEntry, type CreateInternalEntryInput } from '../storage';

jest.mock('../media', () => ({ renderMedia: jest.fn() }));

jest.mock('../storage', () => ({
  ...jest.requireActual('../storage'),
  createInternalEntry: jest.fn(),
}));

jest.mock('expo-image', () => ({ Image: { loadAsync: jest.fn() } }));

jest.mock('expo-file-system', () => {
  const directories = new Set<string>();
  const emptyFiles = new Set<string>();
  const files = new Set<string>();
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
      return emptyFiles.has(this.uri) ? 0 : 1024;
    }

    delete() {
      files.delete(this.uri);
      emptyFiles.delete(this.uri);
    }

    async move(destination: MockFile) {
      files.delete(this.uri);
      files.add(destination.uri);
    }
  }

  return {
    Directory: MockDirectory,
    File: MockFile,
    Paths: { cache: { uri: 'file:///cache/' }, document: { uri: 'file:///documents/' } },
    testState: { directories, emptyFiles, files },
  };
});

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: jest.fn() },
  SaveFormat: { WEBP: 'webp' },
}));

jest.mock('@/shared/core/logger/LoggerService', () => ({
  loggerService: { withContext: () => ({ warn: jest.fn() }) },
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
  testState: { directories: Set<string>; emptyFiles: Set<string>; files: Set<string> };
}>('expo-file-system');
const { ImageManipulator } = jest.requireMock<{
  ImageManipulator: { manipulate: jest.Mock };
}>('expo-image-manipulator');

describe('filePreviewStorage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    testState.directories.clear();
    testState.emptyFiles.clear();
    testState.files.clear();
  });

  it('reuses the retained thumbnail for the matching deletion timestamp even without the original', async () => {
    const thumbnailUri = `file:///cache/FilePreviewImages/${imageThumbnailCacheKey(entry)}`;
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

  it.each([false, true])('caches bounded WebP (empty cache: %s)', async (isEmpty) => {
    const thumbnailUri = `file:///cache/FilePreviewImages/${imageThumbnailCacheKey(entry)}`;
    testState.files.add(sourceUri);
    testState.files.add(temporaryUri);
    if (isEmpty) {
      testState.files.add(thumbnailUri);
      testState.emptyFiles.add(thumbnailUri);
    }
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
    expect(testState.files.has(thumbnailUri)).toBe(false);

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
      previewUri: thumbnailUri,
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

    it.each(['imported', 'generated'] as const)('keeps %s copies', async (provenance) => {
      const copiedEntry = { ...entry, provenance };
      jest.mocked(createInternalEntry).mockResolvedValueOnce(copiedEntry);

      await expect(
        createInternalEntryWithPreview(entries, {
          mediaType: entry.mediaType,
          provenance,
          source: 'uri',
          uri: 'file:///picker/photo.jpg',
        }),
      ).resolves.toEqual(copiedEntry);

      expect(Image.loadAsync).not.toHaveBeenCalled();
      expect(entries.delete).not.toHaveBeenCalled();
      expect(testState.files.has(sourceUri)).toBe(true);
    });
  });

  it('uses the original SVG without attempting a bitmap decode', async () => {
    const svg = { ...entry, filename: 'diagram.svg', mediaType: 'image/svg+xml' };
    const uri = `file:///documents/Data/Files/${svg.id}.svg`;
    testState.files.add(uri);
    jest.mocked(createInternalEntry).mockResolvedValueOnce(svg);

    await createInternalEntryWithPreview(
      { create: jest.fn(), delete: jest.fn() },
      {
        data: Uint8Array.of(60, 115, 118, 103),
        mediaType: svg.mediaType,
        name: svg.filename,
        provenance: svg.provenance,
        source: 'bytes',
      },
    );

    await expect(resolveFilePreviewUris(svg)).resolves.toEqual({ previewUri: uri, uri });
    expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
    expect(Image.loadAsync).not.toHaveBeenCalled();
  });

  it('shares a single frame extraction and never substitutes a stale poster for a missing file', async () => {
    const video = { ...entry, filename: 'clip.mp4', mediaType: 'video/mp4' };
    const uri = 'file:///documents/Data/Files/' + video.id + '.mp4';
    const previewUri = 'file:///cache/FilePreviewImages/' + videoPosterCacheKey(video);
    testState.files.add(uri);
    jest.mocked(renderMedia).mockImplementationOnce(async (_job, output) => {
      testState.files.add(output);
    });
    const result = await Promise.all([
      resolveFilePreviewUris(video),
      resolveFilePreviewUris(video),
    ]);
    expect(result).toEqual([
      { uri, previewUri },
      { uri, previewUri },
    ]);
    expect(renderMedia).toHaveBeenCalledTimes(1);
    expect(renderMedia).toHaveBeenCalledWith(
      expect.objectContaining({ seconds: 0, edge: 512, sources: [uri] }),
      expect.any(String),
      expect.anything(),
    );
    testState.files.delete(uri);
    expect(resolveCachedFilePreviewUris(video)).toEqual({ uri: undefined, previewUri: undefined });
    deleteFilePreview(video);
    expect(testState.files.has(previewUri)).toBe(false);
  });

  it('keeps a playable original but never treats a video file as a poster when decoding fails', async () => {
    const video = { ...entry, filename: 'clip.mp4', mediaType: 'video/mp4' };
    const uri = 'file:///documents/Data/Files/' + video.id + '.mp4';
    testState.files.add(uri);
    jest.mocked(renderMedia).mockRejectedValueOnce(new Error('unavailable'));
    await expect(resolveFilePreviewUris(video)).resolves.toEqual({ uri, previewUri: undefined });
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
});
