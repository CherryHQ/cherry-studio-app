import { fileLibraryService } from '@/backend/data/services/FileLibraryService';
import { FileEntrySchema } from '@/shared/data/types/file';
import { MAX_IMAGE_ATTACHMENT_BYTES } from '@/shared/utils/fileAttachmentPolicy';

import * as aiContentMetadata from '../aiContentMetadata';
import { fileContent } from '../fileContent';
import { createInternalEntryWithPreview } from '../filePreviewStorage';
import { readFileUriBytes, resolveFileEntry } from '../fileStorage';
import {
  discardNormalizedImage,
  IMPORTED_IMAGE_MAX_DIMENSION,
  normalizeImportedImage,
} from '../importedImageNormalization';
import { renderEditedImage } from '../renderEditedImage';

const mockHashLocalFile = jest.fn();
jest.mock('../fileHash', () => ({
  ...jest.requireActual('../fileHash'),
  hashLocalFile: (...args: unknown[]) => mockHashLocalFile(...args),
}));

const FILE_ID = '00000000-0000-7000-8000-000000000001';
const mockSize = { value: 8 };

jest.mock('expo-file-system', () => ({
  File: jest.fn(() => ({
    get size() {
      return mockSize.value;
    },
  })),
}));
jest.mock('@/backend/data/services/FileEntryService', () => ({ fileEntryService: {} }));
jest.mock('../documentText', () => ({
  DocumentTextError: class extends Error {},
  readDocumentUriText: jest.fn(),
}));
jest.mock('../fileStorage', () => ({ resolveFileEntry: jest.fn(), readFileUriBytes: jest.fn() }));
jest.mock('../filePreviewStorage', () => ({ createInternalEntryWithPreview: jest.fn() }));
jest.mock('../renderEditedImage', () => ({ renderEditedImage: jest.fn() }));
jest.mock('../importedImageNormalization', () => ({
  ...jest.requireActual('../importedImageNormalization'),
  discardNormalizedImage: jest.fn(),
  normalizeImportedImage: jest.fn(),
}));

function resolvedFile(mediaType = 'text/plain', provenance = 'imported', filename = 'notes.txt') {
  return {
    entry: FileEntrySchema.parse({
      id: FILE_ID,
      filename,
      mediaType,
      size: 1,
      provenance,
      createdAt: 1,
      updatedAt: 1,
    }),
    uri: `file:///managed/${filename}`,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSize.value = 8;
  jest.mocked(normalizeImportedImage).mockReset();
  jest.mocked(resolveFileEntry).mockResolvedValue(resolvedFile());
  jest.mocked(readFileUriBytes).mockResolvedValue(new TextEncoder().encode('hello'));
});

describe('fileContent attachment boundary', () => {
  test('places new imports in the bound workspace', async () => {
    const folderId = '00000000-0000-7000-8000-000000000009';
    jest.spyOn(fileLibraryService, 'workspace').mockResolvedValue({ id: folderId } as never);
    jest.mocked(createInternalEntryWithPreview).mockResolvedValue(resolvedFile().entry);
    await fileContent.createInternalEntry({
      uri: 'file:///picker/file',
      name: 'notes.txt',
      workspaceSessionId: 'session',
    });
    expect(createInternalEntryWithPreview).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ folderId, provenance: 'imported' }),
      undefined,
    );
    jest.restoreAllMocks();
  });

  test.each(['session', 'draft'] as const)(
    'copies outside attachments with their origin and reuses workspace entries for a %s',
    async (target) => {
      jest.mocked(resolveFileEntry).mockResolvedValue(resolvedFile('image/png', 'generated'));
      const folderId = '00000000-0000-7000-8000-000000000009';
      jest.spyOn(fileLibraryService, 'workspace').mockResolvedValue({ id: folderId } as never);
      jest
        .spyOn(fileLibraryService, 'resolveDirectory')
        .mockResolvedValue({ id: folderId } as never);
      const address = target === 'session' ? { sessionId: 'session' } : { folderId };
      const contains = jest.spyOn(fileLibraryService, 'contains').mockResolvedValue(false);
      jest
        .spyOn(fileLibraryService, 'fileForEntry')
        .mockResolvedValue({ name: 'Renamed.txt' } as never);
      jest.mocked(createInternalEntryWithPreview).mockResolvedValue(resolvedFile().entry);
      await fileContent.prepareWorkspaceAttachment({ fileEntryId: FILE_ID, ...address });
      expect(createInternalEntryWithPreview).toHaveBeenCalledWith(
        {},
        expect.objectContaining({
          folderId,
          name: 'Renamed.txt',
          provenance: 'generated',
          uri: resolvedFile().uri,
        }),
      );
      expect(normalizeImportedImage).not.toHaveBeenCalled();
      jest.mocked(createInternalEntryWithPreview).mockClear();
      contains.mockResolvedValue(true);
      await expect(
        fileContent.prepareWorkspaceAttachment({ fileEntryId: FILE_ID, ...address }),
      ).resolves.toEqual(resolvedFile('image/png', 'generated'));
      expect(createInternalEntryWithPreview).not.toHaveBeenCalled();
      jest.restoreAllMocks();
    },
  );

  test('stores the normalized image instead of the picked original, then discards it', async () => {
    const normalized = {
      mediaType: 'image/jpeg',
      name: 'photo.jpg',
      uri: 'file:///cache/encoded.jpg',
    };
    jest.mocked(normalizeImportedImage).mockResolvedValue(normalized);
    jest.mocked(createInternalEntryWithPreview).mockRejectedValue(new Error('disk full'));
    await expect(
      fileContent.createInternalEntry({
        uri: 'file:///picker/photo.png',
        name: 'photo.png',
        mediaType: 'image/png',
      }),
    ).rejects.toThrow('disk full');
    expect(createInternalEntryWithPreview).toHaveBeenCalledWith(
      {},
      { ...normalized, provenance: 'imported', aiContentLabel: null, source: 'uri' },
      undefined,
    );
    expect(discardNormalizedImage).toHaveBeenCalledWith(normalized);
  });

  const cameraImport = {
    uri: 'file:///picker/raw-camera.heic',
    name: 'Image',
    crop: { x: 0.25, y: 0, width: 0.5, height: 1 },
  };

  test('rejects a crop outside the full frame before rendering or importing', async () => {
    await expect(
      fileContent.createInternalEntry({
        ...cameraImport,
        crop: { ...cameraImport.crop, width: 1 },
      }),
    ).rejects.toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ path: ['crop'] })]),
    });
    expect(renderEditedImage).not.toHaveBeenCalled();
    expect(normalizeImportedImage).not.toHaveBeenCalled();
    expect(createInternalEntryWithPreview).not.toHaveBeenCalled();
  });

  test.each(['success', 'import failure', 'cleanup failure'])(
    'imports only the rendered JPEG and releases it on %s',
    async (outcome) => {
      const folderId = '00000000-0000-7000-8000-000000000009';
      const workspace = jest
        .spyOn(fileLibraryService, 'workspace')
        .mockResolvedValue({ id: folderId } as never);
      const rendered = { uri: 'file:///cache/cropped.jpg', release: jest.fn() };
      const managed = resolvedFile('image/jpeg', 'imported', 'Image.jpg');
      jest.mocked(renderEditedImage).mockResolvedValueOnce(rendered);
      jest.mocked(resolveFileEntry).mockResolvedValueOnce(managed);
      jest.mocked(createInternalEntryWithPreview).mockImplementationOnce(async () => {
        expect(rendered.release).not.toHaveBeenCalled();
        if (outcome === 'import failure') throw new Error('disk full');
        return managed.entry;
      });
      if (outcome === 'cleanup failure') {
        rendered.release.mockImplementation(() => {
          throw new Error('cleanup failed');
        });
      }

      try {
        const result = fileContent.createInternalEntry({
          ...cameraImport,
          name: outcome === 'success' ? 'Image' : 'Image.heic',
          workspaceSessionId: 'session',
        });
        if (outcome === 'import failure') await expect(result).rejects.toThrow('disk full');
        else await expect(result).resolves.toEqual(managed);

        expect(renderEditedImage).toHaveBeenCalledWith(
          cameraImport.uri,
          'image/jpeg',
          {
            rotation: 0,
            crop: cameraImport.crop,
          },
          undefined,
          { maxDimension: IMPORTED_IMAGE_MAX_DIMENSION },
        );
        const expected = {
          folderId,
          mediaType: 'image/jpeg',
          name: outcome === 'success' ? 'Image' : 'Image.jpg',
          uri: rendered.uri,
        };
        expect(jest.mocked(normalizeImportedImage).mock.calls).toEqual([[expected]]);
        expect(createInternalEntryWithPreview).toHaveBeenCalledTimes(1);
        expect(createInternalEntryWithPreview).toHaveBeenCalledWith(
          {},
          expect.objectContaining({ ...expected, provenance: 'imported' }),
          undefined,
        );
        expect(rendered.release).toHaveBeenCalledTimes(1);
      } finally {
        workspace.mockRestore();
      }
    },
  );

  test('preserves source AI content metadata across cropped image rendering and normalization', async () => {
    const label = {
      Label: '1' as const,
      ContentProducer: 'VendorA',
      ProduceID: 'prod-1',
      ReservedCode1: '',
      ContentPropagator: 'VendorA',
      PropagateID: 'prop-1',
      ReservedCode2: '',
    };
    const readAiSpy = jest
      .spyOn(aiContentMetadata, 'readSourceAiContent')
      .mockResolvedValueOnce(label);
    const rendered = { uri: 'file:///cache/cropped.jpg', release: jest.fn() };
    const normalized = {
      mediaType: 'image/jpeg',
      name: 'Image.jpg',
      uri: 'file:///cache/encoded.jpg',
    };
    const managed = resolvedFile('image/jpeg', 'imported', 'Image.jpg');
    jest.mocked(renderEditedImage).mockResolvedValueOnce(rendered);
    jest.mocked(normalizeImportedImage).mockResolvedValueOnce(normalized);
    jest.mocked(resolveFileEntry).mockResolvedValueOnce(managed);
    jest.mocked(createInternalEntryWithPreview).mockResolvedValueOnce(managed.entry);

    await fileContent.createInternalEntry({ ...cameraImport, mediaType: 'image/heic' });

    expect(readAiSpy).toHaveBeenCalledTimes(1);
    expect(readAiSpy).toHaveBeenCalledWith(
      { uri: cameraImport.uri, mediaType: 'image/heic' },
      undefined,
    );
    expect(createInternalEntryWithPreview).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        ...normalized,
        aiContentLabel: label,
        provenance: 'imported',
        source: 'uri',
      }),
      undefined,
    );
    readAiSpy.mockRestore();
  });

  test('imports without parsing, then resolves library metadata and text on submission', async () => {
    jest.mocked(createInternalEntryWithPreview).mockResolvedValue(resolvedFile().entry);
    await fileContent.createInternalEntry({
      uri: 'file:///picker/file',
      name: 'picker-name',
      mediaType: 'application/octet-stream',
    });
    expect(readFileUriBytes).not.toHaveBeenCalled();
    const prepared = await fileContent.prepareAttachments({
      fileEntryIds: [FILE_ID],
      target: { purpose: 'chat', acceptsImages: false },
    });
    expect(prepared).toEqual([
      {
        ...resolvedFile(),
        content: { kind: 'text', text: 'hello' },
        report: {
          mode: 'text',
          sourceTruncated: false,
          requestTruncated: false,
          includedCharacters: 5,
        },
      },
    ]);
    expect(createInternalEntryWithPreview).toHaveBeenCalledTimes(1);
  });

  test('uses actual managed size when a stored image size is stale', async () => {
    jest.mocked(resolveFileEntry).mockResolvedValue(resolvedFile('image/png'));
    mockSize.value = MAX_IMAGE_ATTACHMENT_BYTES + 1;
    await expect(
      fileContent.prepareAttachments({
        fileEntryIds: [FILE_ID],
        target: { purpose: 'painting', acceptsImages: true },
      }),
    ).rejects.toMatchObject({ issue: { code: 'file-bytes', limit: MAX_IMAGE_ATTACHMENT_BYTES } });
    expect(readFileUriBytes).not.toHaveBeenCalled();
  });

  test('redacts failed native resolution and preserves cancellation', async () => {
    jest.mocked(resolveFileEntry).mockRejectedValue(new Error('file:///private/device/path'));
    await expect(
      fileContent.prepareAttachments({
        fileEntryIds: [FILE_ID],
        target: { purpose: 'chat', acceptsImages: true },
      }),
    ).rejects.toMatchObject({
      issue: { code: 'unavailable', fileEntryId: FILE_ID },
      message: 'Attachment "": unavailable',
    });
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    await expect(
      fileContent.prepareAttachments({
        fileEntryIds: [FILE_ID],
        target: { purpose: 'chat', acceptsImages: true },
        signal: controller.signal,
      }),
    ).rejects.toThrow('cancelled');
  });
});

describe('managed-file hashing', () => {
  test('hashes the resolved managed URI and reports an unresolvable entry', async () => {
    const signal = new AbortController().signal;
    mockHashLocalFile.mockResolvedValue('a'.repeat(64));
    expect(await fileContent.hashFile(FILE_ID, signal)).toBe('a'.repeat(64));
    expect(mockHashLocalFile).toHaveBeenCalledWith('file:///managed/notes.txt', signal);
    jest.mocked(resolveFileEntry).mockResolvedValueOnce(null);
    await expect(fileContent.hashFile(FILE_ID, signal)).rejects.toMatchObject({
      code: 'RESOURCE_UNAVAILABLE',
    });
  });
});
