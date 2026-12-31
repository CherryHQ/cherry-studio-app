import { videoFileStorage } from '../videoFileStorage';

const mockWrite = jest.fn();
const mockOpen = jest.fn();
const mockRemove = jest.fn();
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  FileMode: { ReadOnly: 'r' },
  File: class {
    readonly uri = 'file:///cache/movie.mp4';
    readonly exists = true;
    write = mockWrite;
    open = mockOpen;
    delete = mockRemove;
  },
}));
jest.mock('@/backend/data/db/schemas', () => ({ createOrderedUuid: () => 'movie' }));
jest.mock('@/backend/data/services/fileEntry', () => ({ fileEntryService: {} }));
jest.mock('@/backend/services/download', () => ({}));
jest.mock('@/backend/services/file/media', () => ({ inspectVideoFile: jest.fn() }));
jest.mock('@/backend/services/file/storage', () => ({
  createInternalEntry: async () => ({ id: 'stored' }),
}));

test('an authenticated download finishes writing before probing or removing its cache file', async () => {
  let begin!: () => void;
  let finish!: () => void;
  const started = new Promise<void>((resolve) => {
    begin = resolve;
  });
  mockWrite.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
        begin();
      }),
  );
  mockOpen.mockReturnValue({
    readBytesSync: () => new TextEncoder().encode('0000ftypmp42'),
    close() {},
  });
  const operation = videoFileStorage.store(
    { kind: 'private', read: async () => new Uint8Array([1]) },
    'Sun',
    1,
    async () => undefined,
    new AbortController().signal,
  );
  await started;
  expect(mockOpen).not.toHaveBeenCalled();
  expect(mockRemove).not.toHaveBeenCalled();
  finish();
  await expect(operation).resolves.toBe('stored');
  expect(mockOpen).toHaveBeenCalledTimes(1);
  expect(mockRemove).toHaveBeenCalledTimes(1);
});
