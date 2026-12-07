import type { ExportSignature, ExportWatermark } from '@/shared/contracts/fileExport';
import { FileEntrySchema } from '@/shared/data/types/file';

import { shareFile, shareFiles, shareTextFile } from '../shareFile';

const mockCopy = jest.fn();
const mockShare = jest.fn();
const mockShareMultiple = jest.fn();
const mockAvailable = jest.fn();
const mockCreateDirectory = jest.fn();
const mockRelease = jest.fn();
const mockPrepareExport = jest.fn();
const mockWrite = jest.fn();
const mockWriteAsync = jest.fn();
const mockBytes = jest.fn();
const mockDeleteFile = jest.fn();
const mockDeleteDirectory = jest.fn();
const mockFileMeta = new Map<string, { exists: boolean; size?: number }>();

jest.mock('expo-crypto', () => ({ randomUUID: () => 'text-export' }));

jest.mock('../prepareImageExport', () => ({
  prepareFileExport: (...args: unknown[]) => mockPrepareExport(...args),
}));

jest.mock('expo-file-system', () => ({
  Directory: jest.fn((...parts: string[]) => ({
    create: (options: unknown) => mockCreateDirectory(options),
    exists: true,
    delete: () => mockDeleteDirectory(parts.join('/')),
    uri: parts.join('/'),
  })),
  File: jest.fn((base: string | { uri: string }, name?: string) => {
    const uri = [typeof base === 'string' ? base : base.uri, name].filter(Boolean).join('/');
    return {
      get exists() {
        return mockFileMeta.get(uri)?.exists ?? false;
      },
      get size() {
        return mockFileMeta.get(uri)?.size;
      },
      bytes: () => mockBytes(uri),
      copy: (destination: unknown, options: unknown) => mockCopy(destination, options),
      delete: () => mockDeleteFile(uri),
      write: (bytes: Uint8Array) => mockWriteAsync(uri, bytes),
      writeSync: (text: string) => mockWrite(text),
      uri,
    };
  }),
  Paths: { cache: 'file:///cache' },
}));
jest.mock('react-native-share', () => ({
  __esModule: true,
  default: { open: (options: unknown) => mockShareMultiple(options) },
}));
jest.mock('expo-sharing', () => ({
  isAvailableAsync: () => mockAvailable(),
  shareAsync: (uri: string, options: unknown) => mockShare(uri, options),
}));

const entry = FileEntrySchema.parse({
  createdAt: 1,
  filename: '笔记.md',
  id: '00000000-0000-7000-8000-000000000001',
  mediaType: 'text/markdown',
  provenance: 'generated',
  size: 2_000_000,
  updatedAt: 2,
});
const signature: ExportSignature = {
  background: '#ffffff',
  foreground: '#000000',
  brandName: 'Cherry Studio',
  brandColor: '#ff5757',
  downloadLabel: 'Scan to download the mobile app',
  downloadLinkLabel: 'Download the mobile app',
  downloadUrl: 'https://example.com/mobile',
  qrCodeDataUrl: 'data:image/png;base64,AQ==',
  logoDataUrl: 'data:image/png;base64,AA==',
};

const watermark: ExportWatermark = { kind: 'cherry', signature };

beforeEach(() => {
  jest.clearAllMocks();
  mockFileMeta.clear();
  mockAvailable.mockResolvedValue(true);
  mockCopy.mockResolvedValue(undefined);
  mockBytes.mockRejectedValue(new Error('bytes not mocked'));
  mockWriteAsync.mockResolvedValue(undefined);
  mockShare.mockResolvedValue(undefined);
  mockPrepareExport.mockImplementation(async ({ entry, uri }) => ({
    uri,
    filename: entry.filename,
    mediaType: entry.mediaType,
    release: mockRelease,
  }));
});

it('shares generated text verbatim and retains its delivery copy after cleaning the source', async () => {
  const text = '# Conversation\n\nSaved reasoning and response.';
  mockShare.mockImplementationOnce(async () => {
    expect(mockDeleteDirectory).not.toHaveBeenCalled();
  });

  await shareTextFile(async () => ({
    text,
    filename: 'Conversation.md',
    mediaType: 'text/markdown',
  }));

  expect(mockWrite).toHaveBeenCalledWith(text);
  expect(mockPrepareExport).not.toHaveBeenCalled();
  expect(mockShare).toHaveBeenCalledWith(
    expect.stringMatching(/\/FileExports\/generated-[a-f0-9]+\/temporary\/Conversation\.md$/),
    { dialogTitle: 'Conversation.md', mimeType: 'text/markdown' },
  );
  expect(mockDeleteDirectory).toHaveBeenCalledWith('file:///cache/TextExports/text-export');
});

it('does not read or generate a text export when system sharing is unavailable', async () => {
  mockAvailable.mockResolvedValueOnce(false);
  const source = jest.fn(async () => ({
    text: 'content',
    filename: 'chat.md',
    mediaType: 'text/markdown',
  }));

  await expect(shareTextFile(source)).rejects.toThrow('unavailable');

  expect(source).not.toHaveBeenCalled();
  expect(mockWrite).not.toHaveBeenCalled();
  expect(mockShare).not.toHaveBeenCalled();
});

it('shares a copy with the display filename and original media type, independent of the viewer limit', async () => {
  await shareFile({ entry, uri: 'file:///managed/id.md' }, { watermark });
  expect(mockCopy).toHaveBeenCalledWith(
    expect.objectContaining({
      uri: `file:///cache/FileExports/${entry.id}/2/笔记.md`,
    }),
    { overwrite: true },
  );
  expect(mockShare).toHaveBeenCalledWith(`file:///cache/FileExports/${entry.id}/2/笔记.md`, {
    dialogTitle: '笔记.md',
    mimeType: 'text/markdown',
  });
});

it('does not present a partial export when copying fails', async () => {
  mockCopy.mockRejectedValueOnce(new Error('out of space'));
  await expect(shareFile({ entry, uri: 'file:///managed/id.md' }, { watermark })).rejects.toThrow(
    'out of space',
  );
  expect(mockShare).not.toHaveBeenCalled();
  expect(mockRelease).toHaveBeenCalledTimes(1);
});

it('delivers the signed PNG copy with a matching filename and MIME type', async () => {
  const imageEntry = FileEntrySchema.parse({
    ...entry,
    filename: '作品.jpg',
    mediaType: 'image/jpeg',
  });
  mockPrepareExport.mockResolvedValueOnce({
    uri: 'file:///signed.png',
    filename: '作品.png',
    mediaType: 'image/png',
    release: mockRelease,
  });
  await shareFile({ entry: imageEntry, uri: 'file:///managed/original.jpg' }, { watermark });
  expect(mockShare).toHaveBeenCalledWith(
    expect.stringMatching(
      new RegExp(`^file:///cache/FileExports/${entry.id}/2-[0-9a-f]{8}/作品\\.png$`),
    ),
    {
      dialogTitle: '作品.png',
      mimeType: 'image/png',
    },
  );
  expect(mockRelease).toHaveBeenCalledTimes(1);
});

it('reuses one signed copy per revision and treatment instead of adding one per share', async () => {
  const imageEntry = FileEntrySchema.parse({
    ...entry,
    filename: '作品.png',
    mediaType: 'image/png',
  });
  mockPrepareExport.mockImplementation(async () => ({
    uri: 'file:///signed.png',
    filename: '作品.png',
    mediaType: 'image/png',
    release: mockRelease,
  }));
  const file = { entry: imageEntry, uri: 'file:///managed/original.png' };
  const otherWatermark: ExportWatermark = {
    kind: 'cherry',
    signature: { ...signature, downloadLabel: 'Scannen zum Herunterladen' },
  };
  await shareFile(file, { watermark });
  await shareFile(file, { watermark });
  await shareFile(file, { watermark: otherWatermark });
  await shareFile({ ...file, entry: { ...imageEntry, updatedAt: 3 } }, { watermark });
  const [first, second, otherTreatment, otherRevision] = mockShare.mock.calls.map(([uri]) => uri);
  expect(second).toBe(first);
  expect(otherTreatment).not.toBe(first);
  expect(otherRevision).not.toBe(first);
});

it('does not share the unmarked original after signature generation fails', async () => {
  mockPrepareExport.mockRejectedValueOnce(new Error('Cannot render signature'));
  await expect(shareFile({ entry, uri: 'file:///managed/id.md' }, { watermark })).rejects.toThrow(
    'Cannot render signature',
  );
  expect(mockCopy).not.toHaveBeenCalled();
  expect(mockShare).not.toHaveBeenCalled();
});

it('shares all pages in order through one chooser without re-encoding them', async () => {
  const files = [1, 2, 3].map((index) => ({
    entry: FileEntrySchema.parse({
      ...entry,
      id: `00000000-0000-7000-8000-${String(index).padStart(12, '0')}`,
      filename: `conversation-${index}.png`,
      mediaType: 'image/png',
      provenance: 'document-export',
    }),
    uri: `file:///managed/${index}.png`,
  }));
  await shareFiles(async () => files, { watermark });
  expect(mockCopy).toHaveBeenCalledTimes(3);
  expect(mockShare).not.toHaveBeenCalled();
  expect(mockShareMultiple).toHaveBeenCalledWith({
    urls: files.map(({ entry }) => `file:///cache/FileExports/${entry.id}/2/${entry.filename}`),
    type: 'image/png',
    failOnCancel: false,
    useInternalStorage: true,
  });
});

it('never opens a partial multi-image share if a later page copy fails', async () => {
  mockCopy.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('No space'));
  const file = { entry, uri: 'file:///managed/page.png' };
  await expect(shareFiles([file, file], { watermark })).rejects.toThrow('No space');
  expect(mockShareMultiple).not.toHaveBeenCalled();
  expect(mockShare).not.toHaveBeenCalled();
});

it('cancellation after copying stops delivery without deleting files another receiver may still use', async () => {
  const controller = new AbortController();
  mockCopy.mockImplementationOnce(async () => controller.abort());
  await expect(
    shareFiles([{ entry, uri: 'file:///managed/page.png' }], {
      watermark,
      signal: controller.signal,
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(mockShare).not.toHaveBeenCalled();
  expect(mockShareMultiple).not.toHaveBeenCalled();
});

it('checks availability before generating or persisting a file', async () => {
  mockAvailable.mockResolvedValueOnce(false);
  const generate = jest.fn();
  await expect(shareFile(generate, { watermark })).rejects.toMatchObject({ code: 'unavailable' });
  expect(generate).not.toHaveBeenCalled();
  expect(mockPrepareExport).not.toHaveBeenCalled();
  expect(mockShare).not.toHaveBeenCalled();
});

it('delivers finalized temporary output without applying another watermark', async () => {
  await shareFile(
    { uri: 'file:///temporary/page.png', filename: 'Conversation-001.png', mediaType: 'image/png' },
    { watermark },
  );
  expect(mockPrepareExport).not.toHaveBeenCalled();
  expect(mockCopy).toHaveBeenCalledTimes(1);
  expect(mockShare).toHaveBeenCalledWith(
    expect.stringMatching(
      /\/FileExports\/generated-[0-9a-f]{64}\/temporary\/Conversation-001\.png$/,
    ),
    { dialogTitle: 'Conversation-001.png', mimeType: 'image/png' },
  );
});

it.each(['prepare', 'copy'])(
  'cancellation during %s releases prepared bytes without opening the sheet',
  async (stage) => {
    const controller = new AbortController();
    if (stage === 'prepare') {
      mockPrepareExport.mockImplementationOnce(async ({ entry, uri }) => {
        controller.abort();
        return { uri, filename: entry.filename, mediaType: entry.mediaType, release: mockRelease };
      });
    } else {
      mockCopy.mockImplementationOnce(async () => controller.abort());
    }
    await expect(
      shareFile({ entry, uri: 'file:///managed/id.md' }, { watermark, signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(mockShare).not.toHaveBeenCalled();
  },
);

it('replaces a stale 0-byte cached image export instead of reusing it', async () => {
  const imageEntry = FileEntrySchema.parse({
    ...entry,
    filename: 'generated.png',
    mediaType: 'image/png',
  });
  const exportedUri = `file:///cache/FileExports/${imageEntry.id}/2/generated.png`;
  mockFileMeta.set('file:///managed/generated.png', { exists: true, size: 128 });
  mockFileMeta.set(exportedUri, { exists: true, size: 0 });
  mockCopy.mockImplementationOnce(async () => {
    mockFileMeta.set(exportedUri, { exists: true, size: 128 });
  });

  await shareFile({ entry: imageEntry, uri: 'file:///managed/generated.png' }, { watermark });

  expect(mockDeleteFile).toHaveBeenCalledWith(exportedUri);
  expect(mockCopy).toHaveBeenCalledTimes(1);
  expect(mockShare).toHaveBeenCalledWith(exportedUri, {
    dialogTitle: 'generated.png',
    mimeType: 'image/png',
  });
});

it('recovers when File.copy fails on a readable image by writing its bytes to cache', async () => {
  const imageEntry = FileEntrySchema.parse({
    ...entry,
    filename: 'generated.png',
    mediaType: 'image/png',
  });
  const exportedUri = `file:///cache/FileExports/${imageEntry.id}/2/generated.png`;
  const payload = new Uint8Array([137, 80, 78, 71]);
  mockFileMeta.set('file:///managed/generated.png', { exists: true, size: payload.length });
  mockCopy.mockRejectedValueOnce(
    Object.assign(new Error('Copy permission failed'), { code: 'ERR_FILE_SYSTEM_READ_PERMISSION' }),
  );
  mockBytes.mockResolvedValueOnce(payload);
  mockWriteAsync.mockImplementationOnce(async (uri: string, bytes: Uint8Array) => {
    mockFileMeta.set(uri, { exists: true, size: bytes.length });
  });

  await shareFile({ entry: imageEntry, uri: 'file:///managed/generated.png' }, { watermark });

  expect(mockBytes).toHaveBeenCalledWith('file:///managed/generated.png');
  expect(mockWriteAsync).toHaveBeenCalledWith(exportedUri, payload);
  expect(mockShare).toHaveBeenCalledWith(exportedUri, {
    dialogTitle: 'generated.png',
    mimeType: 'image/png',
  });
});

it('rejects a 0-byte source image instead of opening a dead share sheet', async () => {
  const imageEntry = FileEntrySchema.parse({
    ...entry,
    filename: 'empty.png',
    mediaType: 'image/png',
  });
  mockFileMeta.set('file:///managed/empty.png', { exists: true, size: 0 });

  await expect(
    shareFile({ entry: imageEntry, uri: 'file:///managed/empty.png' }, { watermark }),
  ).rejects.toThrow(/empty/i);
  expect(mockCopy).not.toHaveBeenCalled();
  expect(mockShare).not.toHaveBeenCalled();
});
