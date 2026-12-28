import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { FileUploadSelection, PhotoUploadSelection } from '@/frontend/hooks/file';
import { DataApiErrorFactory } from '@/shared/data/api/errors';

import { useUploadLibraryFiles } from '../useUploadLibraryFiles';

const mockPickFiles = jest.fn<Promise<FileUploadSelection[]>, []>();
const mockPickPhotos = jest.fn<Promise<PhotoUploadSelection[]>, []>();
const mockCreateInternalEntry = jest.fn();
const mockToastShow = jest.fn();

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ createInternalEntry: mockCreateInternalEntry }),
}));

jest.mock('@/frontend/hooks/file', () => ({
  useFileUploadPicker: () => mockPickFiles,
  usePhotoUploadPicker: () => mockPickPhotos,
}));

jest.mock('@/frontend/i18n', () => ({
  useI18n: () => ({
    format: { number: (value: number) => String(value) },
    t: (key: string, values?: Record<string, string | number>) =>
      values ? `${key}:${JSON.stringify(values)}` : key,
  }),
}));

let current: ReturnType<typeof useUploadLibraryFiles>;
let renderer: ReactTestRenderer;

function Probe({ targetFolderId }: { targetFolderId: string | null }) {
  const result = useUploadLibraryFiles(targetFolderId);
  useEffect(() => {
    current = result;
  }, [result]);
  return null;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

beforeEach(async () => {
  jest.clearAllMocks();
  await act(async () => {
    renderer = create(<Probe targetFolderId={null} />);
  });
});

afterEach(async () => {
  await act(async () => renderer.unmount());
});

it('imports picked files sequentially into the snapshotted folder, sanitizes metadata, and reports progress', async () => {
  await act(async () => renderer.update(<Probe targetFolderId="folder-1" />));
  const first = deferred<unknown>();
  const second = deferred<unknown>();
  mockPickFiles.mockResolvedValueOnce([
    { mediaType: 'text/plain; charset=utf-8', name: 'notes.txt', uri: 'file:///cache/notes.txt' },
    { mediaType: '*/*', name: 'nested/bad.bin', uri: 'file:///cache/bad.bin' },
  ]);
  mockCreateInternalEntry.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

  let uploadPromise!: Promise<void>;
  await act(async () => {
    uploadPromise = current.uploadFiles();
    await Promise.resolve();
  });

  // Folder changes mid-upload keep the snapshotted destination, and overlapping calls are ignored.
  await act(async () => renderer.update(<Probe targetFolderId="folder-2" />));
  expect(current.isUploading).toBe(true);
  expect(current.progress).toEqual({ completed: 0, total: 2 });
  await act(async () => {
    await current.uploadPhotos();
  });
  expect(mockPickPhotos).not.toHaveBeenCalled();

  expect(mockCreateInternalEntry).toHaveBeenNthCalledWith(1, {
    folderId: 'folder-1',
    mediaType: 'text/plain',
    name: 'notes.txt',
    uri: 'file:///cache/notes.txt',
  });

  await act(async () => {
    first.resolve({});
    await first.promise;
  });
  expect(current.progress).toEqual({ completed: 1, total: 2 });
  expect(mockCreateInternalEntry).toHaveBeenNthCalledWith(2, {
    folderId: 'folder-1',
    uri: 'file:///cache/bad.bin',
  });

  await act(async () => {
    second.resolve({});
    await uploadPromise;
  });
  expect(current.isUploading).toBe(false);
  expect(current.progress).toBeNull();
  expect(mockToastShow).toHaveBeenCalledWith({ label: 'library.changed', variant: 'success' });
});

it('imports selected photos through the shared photo picker', async () => {
  mockPickPhotos.mockResolvedValueOnce([
    { id: '1', name: 'IMG_001.HEIC', uri: 'file:///cache/ImagePicker/1.heic' },
    { id: '2', mediaType: 'image/jpeg', name: 'Image', uri: 'file:///cache/ImagePicker/2.jpg' },
  ]);
  mockCreateInternalEntry.mockResolvedValue({});

  await act(async () => {
    await current.uploadPhotos();
  });

  expect(mockCreateInternalEntry).toHaveBeenNthCalledWith(1, {
    folderId: null,
    mediaType: 'image/heic',
    name: 'IMG_001.HEIC',
    uri: 'file:///cache/ImagePicker/1.heic',
  });
  expect(mockCreateInternalEntry).toHaveBeenNthCalledWith(2, {
    folderId: null,
    mediaType: 'image/jpeg',
    name: 'Image',
    uri: 'file:///cache/ImagePicker/2.jpg',
  });
  expect(mockToastShow).toHaveBeenCalledWith({ label: 'library.changed', variant: 'success' });
});

it('replaces generic octet-stream types with image extension types and omits generic non-image types', async () => {
  mockPickFiles.mockResolvedValueOnce([
    { mediaType: 'application/octet-stream', name: 'photo.jpg', uri: 'file:///cache/photo.jpg' },
    { mediaType: 'application/octet-stream', name: 'notes.pdf', uri: 'file:///cache/notes.pdf' },
  ]);
  mockCreateInternalEntry.mockResolvedValue({});

  await act(async () => {
    await current.uploadFiles();
  });

  expect(mockCreateInternalEntry).toHaveBeenNthCalledWith(1, {
    folderId: null,
    mediaType: 'image/jpeg',
    name: 'photo.jpg',
    uri: 'file:///cache/photo.jpg',
  });
  expect(mockCreateInternalEntry).toHaveBeenNthCalledWith(2, {
    folderId: null,
    name: 'notes.pdf',
    uri: 'file:///cache/notes.pdf',
  });
});

it('handles cancellation, picker errors, partial failures, and missing destination folders', async () => {
  mockPickFiles.mockResolvedValueOnce([]);
  await act(async () => {
    await current.uploadFiles();
  });
  expect(mockToastShow).not.toHaveBeenCalled();

  mockPickPhotos.mockRejectedValueOnce(new Error('picker unavailable'));
  await act(async () => {
    await current.uploadPhotos();
  });
  expect(mockToastShow).toHaveBeenLastCalledWith({
    label: 'library.actionFailed',
    variant: 'danger',
  });

  mockPickFiles.mockResolvedValueOnce([
    { name: 'ok.pdf', uri: 'file:///cache/ok.pdf' },
    { name: 'bad.pdf', uri: 'file:///cache/bad.pdf' },
  ]);
  mockCreateInternalEntry.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('copy failed'));
  await act(async () => {
    await current.uploadFiles();
  });
  expect(mockToastShow).toHaveBeenLastCalledWith({
    label: 'library.upload.partialFailed:{"failed":"1","uploaded":"1"}',
    variant: 'danger',
  });

  await act(async () => renderer.update(<Probe targetFolderId="deleted-folder" />));
  mockPickFiles.mockResolvedValueOnce([
    { name: 'a.pdf', uri: 'file:///cache/a.pdf' },
    { name: 'b.pdf', uri: 'file:///cache/b.pdf' },
  ]);
  mockCreateInternalEntry.mockReset();
  mockCreateInternalEntry.mockRejectedValueOnce(
    DataApiErrorFactory.notFound('FileFolder', 'deleted-folder'),
  );
  await act(async () => {
    await current.uploadFiles();
  });
  expect(mockCreateInternalEntry).toHaveBeenCalledTimes(1);
  expect(mockToastShow).toHaveBeenLastCalledWith({
    label: 'library.actionFailed',
    variant: 'danger',
  });
});

it('completes in-flight imports without notifying after unmount', async () => {
  const pending = deferred<unknown>();
  mockPickFiles.mockResolvedValueOnce([{ name: 'later.pdf', uri: 'file:///cache/later.pdf' }]);
  mockCreateInternalEntry.mockReturnValueOnce(pending.promise);

  let uploadPromise!: Promise<void>;
  await act(async () => {
    uploadPromise = current.uploadFiles();
    await Promise.resolve();
  });
  await act(async () => renderer.unmount());
  await act(async () => {
    pending.resolve({});
    await uploadPromise;
  });

  expect(mockCreateInternalEntry).toHaveBeenCalledTimes(1);
  expect(mockToastShow).not.toHaveBeenCalled();
});
