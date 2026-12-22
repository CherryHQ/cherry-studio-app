import { Paths } from 'expo-file-system';
import { getInfoAsync, readDirectoryAsync } from 'expo-file-system/legacy';

import { getBackupStorage } from '../../../../../modules/backup-storage';
import { createExpoStorageFileSystem, measureDirectoryTree } from '../storageFileSystem';

jest.mock('../../../../../modules/backup-storage', () => ({ getBackupStorage: jest.fn() }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' }, info: jest.fn() },
}));
jest.mock('expo-file-system/legacy', () => ({
  readDirectoryAsync: jest.fn(),
  getInfoAsync: jest.fn(),
}));

const root = 'file:///documents/Data/Files';

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(Paths.info)
    .mockImplementation((uri) => ({ exists: true, isDirectory: uri === root }));
});

test('the Expo adapter propagates enumeration errors instead of returning an empty listing', async () => {
  const failure = new Error('Cannot list directory');
  jest.mocked(readDirectoryAsync).mockRejectedValue(failure);
  const fs = createExpoStorageFileSystem();
  await expect(fs.list(root)).rejects.toBe(failure);
});

test('only passes cache-relative components to native unlink and uses its confirmed size', () => {
  const unlinkCacheFile = jest.fn(() => 72);
  jest.mocked(getBackupStorage).mockReturnValue({
    processId: jest.fn(),
    readControl: jest.fn(),
    writeControl: jest.fn(),
    sealDirectory: jest.fn(),
    unlinkCacheFile,
  });
  const fs = createExpoStorageFileSystem();
  expect(fs.deleteFile!('file:///cache/PdfText/copy%20%231.json')).toBe(72);
  expect(unlinkCacheFile).toHaveBeenCalledWith(['PdfText', 'copy #1.json']);
  expect(() => fs.deleteFile!('file:///documents/SQLite/cherry.db')).toThrow();
  expect(() => fs.deleteFile!('file:///cache/%2e%2e/secret')).toThrow();
  expect(unlinkCacheFile).toHaveBeenCalledTimes(1);
});

test('has no recursive fallback on clients without native cache unlink', () => {
  jest.mocked(getBackupStorage).mockReturnValue(null);
  expect(createExpoStorageFileSystem().deleteFile).toBeUndefined();
});

test('sizes large flat directories in bounded batches and escapes native file names', async () => {
  const names = Array.from({ length: 81 }, (_, index) => `copy #${index}.pdf`);
  jest.mocked(readDirectoryAsync).mockResolvedValue(names);
  let active = 0;
  let peak = 0;
  jest.mocked(getInfoAsync).mockImplementation(async (uri) => {
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    return { exists: true, isDirectory: false, uri, size: 5, modificationTime: 0 } as const;
  });

  const measurement = await measureDirectoryTree(createExpoStorageFileSystem(), root);
  expect(measurement).toMatchObject({ bytes: 405, itemCount: 81 });
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThan(names.length);
  expect(getInfoAsync).toHaveBeenCalledWith(`${root}/copy%20%230.pdf`);
});

test('cancelling during a batch prevents further file reads', async () => {
  const controller = new AbortController();
  const names = Array.from({ length: 200 }, (_, index) => `${index}.txt`);
  jest.mocked(readDirectoryAsync).mockResolvedValue(names);
  jest.mocked(getInfoAsync).mockImplementation(async (uri) => {
    controller.abort();
    return { exists: true, isDirectory: false, uri, size: 1, modificationTime: 0 } as const;
  });

  const scan = measureDirectoryTree(createExpoStorageFileSystem(), root, {
    signal: controller.signal,
  });
  await expect(scan).rejects.toBeDefined();
  expect(jest.mocked(getInfoAsync).mock.calls.length).toBeGreaterThan(0);
  expect(jest.mocked(getInfoAsync).mock.calls.length).toBeLessThan(names.length);
});
