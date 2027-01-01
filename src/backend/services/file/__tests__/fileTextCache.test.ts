import { Directory, File, Paths } from 'expo-file-system';
import { deleteAsync, getInfoAsync, readDirectoryAsync } from 'expo-file-system/legacy';

import type { FileEntryId } from '@/shared/data/types/file';

import type { ExtractResult } from '../../../../../modules/pdf-text-extractor';
import {
  deleteFileTextCache,
  deleteFileTextCaches,
  fileTextCacheFile,
  readFileTextCache,
  resetFileTextCacheForRestore,
  writeFileTextCache,
} from '../textExtraction/cache';

const mockFiles = new Map<string, { content: string; size: number; time: number }>();
const mockDirectories = new Set<string>();
let mockTime = 1;
jest.mock('expo-file-system', () => {
  const join = (parts: (string | { uri: string })[]) =>
    parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    get name() {
      return this.uri.split('/').at(-1)!;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    get size() {
      return mockFiles.get(this.uri)?.size ?? 0;
    }
    get modificationTime() {
      return mockFiles.get(this.uri)?.time ?? null;
    }
    text() {
      return Promise.resolve(mockFiles.get(this.uri)!.content);
    }
    writeSync(content: string) {
      this.save(content);
    }
    async write(content: string) {
      this.save(content);
    }
    private save(content: string) {
      mockFiles.set(this.uri, {
        content,
        size: Buffer.byteLength(content),
        time: mockTime++,
      });
    }
    delete() {
      mockFiles.delete(this.uri);
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    get exists() {
      return mockDirectories.has(this.uri);
    }
    create() {
      mockDirectories.add(this.uri);
    }
    list() {
      return [...mockFiles.keys()]
        .filter((key) => key.startsWith(this.uri + '/'))
        .map((key) => new File(key));
    }
    delete() {
      this.list().forEach((file) => file.delete());
      mockDirectories.delete(this.uri);
    }
  }
  return { Directory, File, Paths: { cache: 'file:///cache' } };
});

jest.mock('expo-file-system/legacy', () => ({
  readDirectoryAsync: jest.fn(async (uri: string) =>
    [...mockFiles.keys()]
      .filter((path) => path.startsWith(`${uri}/`))
      .map((path) => path.slice(uri.length + 1)),
  ),
  getInfoAsync: jest.fn(async (uri: string) => {
    const file = mockFiles.get(uri);
    return file
      ? { exists: true, isDirectory: false, uri, size: file.size, modificationTime: file.time }
      : { exists: false, isDirectory: false, uri };
  }),
  deleteAsync: jest.fn(async (uri: string) => {
    mockFiles.delete(uri);
  }),
}));
const result: ExtractResult = {
  text: '扫描文字',
  totalPages: 3,
  extractedPages: 3,
  isTruncated: false,
  extractionError: false,
  ocrError: false,
  ocrUnavailable: false,
  unrecognizedPages: [1],
};
const source = () => new File('file:///documents/00000000-0000-7000-8000-000000000001.pdf');
beforeEach(() => {
  resetFileTextCacheForRestore();
  jest.clearAllMocks();
  mockFiles.clear();
  mockDirectories.clear();
  mockTime = 1;
});
afterEach(() => jest.restoreAllMocks());

test('persists the complete extraction result across reader instances without device paths', async () => {
  source().writeSync('pdf bytes');
  const cache = fileTextCacheFile(source(), 'zh-CN');
  const write = cache.write.bind(cache);
  jest.spyOn(cache, 'write').mockImplementationOnce(async (...args) => {
    await new Promise(setImmediate);
    await write(...args);
  });
  await writeFileTextCache(cache, result);
  await expect(readFileTextCache(new File(cache.uri))).resolves.toEqual(result);
  expect(await cache.text()).not.toContain('file:///');
  const relocated = new File('file:///new-sandbox/00000000-0000-7000-8000-000000000001.pdf');
  mockFiles.set(relocated.uri, mockFiles.get(source().uri)!);
  expect(fileTextCacheFile(relocated, 'zh-CN').uri).toBe(cache.uri);
});

test('persists optional native structured tables alongside extracted text', async () => {
  source().writeSync('pdf bytes');
  const cache = fileTextCacheFile(source(), 'zh-CN');
  const structured: ExtractResult = {
    ...result,
    tables: [
      [
        ['Item', 'Amount'],
        ['Tea', '18.00'],
      ],
    ],
  };
  await writeFileTextCache(cache, structured);
  await expect(readFileTextCache(new File(cache.uri))).resolves.toEqual(structured);
});

test('invalidates a replaced source and rejects truncated cache writes', async () => {
  source().writeSync('pdf bytes');
  const original = fileTextCacheFile(source(), 'zh-CN');
  await writeFileTextCache(original, result);
  source().writeSync('replacement');
  expect(fileTextCacheFile(source(), 'zh-CN').uri).not.toBe(original.uri);
  // Recognition languages follow the app language.
  expect(fileTextCacheFile(source(), 'ru-RU').uri).not.toBe(
    fileTextCacheFile(source(), 'zh-CN').uri,
  );
  expect(fileTextCacheFile(source(), 'zh-CN', 'image').uri).not.toBe(
    fileTextCacheFile(source(), 'zh-CN', 'pdf').uri,
  );
  await expect(readFileTextCache(fileTextCacheFile(source(), 'zh-CN'))).resolves.toBeUndefined();
  original.writeSync('{"text":');
  await expect(readFileTextCache(original)).resolves.toBeUndefined();
});

test('never persists parser or recognition engine failures', async () => {
  const cache = fileTextCacheFile(source(), 'zh-CN');
  await writeFileTextCache(cache, { ...result, extractionError: true });
  expect(cache.exists).toBe(false);
  await writeFileTextCache(cache, { ...result, ocrError: true });
  expect(cache.exists).toBe(false);
});

test('writes small results asynchronously without allocating a UTF-8 buffer', async () => {
  const cache = fileTextCacheFile(source(), 'zh-CN');
  const encode = jest.spyOn(TextEncoder.prototype, 'encode');
  const write = jest.spyOn(cache, 'write');
  const writeSync = jest.spyOn(cache, 'writeSync');
  await writeFileTextCache(cache, result);
  expect(write).toHaveBeenCalledWith(JSON.stringify(result));
  expect(writeSync).not.toHaveBeenCalled();
  expect(encode).not.toHaveBeenCalled();
});

test('keeps successful extraction independent of write and prune failures', async () => {
  const cache = fileTextCacheFile(source(), 'zh-CN');
  jest.spyOn(cache, 'write').mockRejectedValueOnce(new Error('disk full'));
  await expect(writeFileTextCache(cache, result)).resolves.toBeUndefined();
  expect(readDirectoryAsync).not.toHaveBeenCalled();

  jest.mocked(readDirectoryAsync).mockRejectedValueOnce(new Error('scan failed'));
  await expect(writeFileTextCache(cache, result)).resolves.toBeUndefined();
  await expect(readFileTextCache(cache)).resolves.toEqual(result);
});

test('evicts old disk entries on the first write and after the cooldown', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
  const folder = new Directory(Paths.cache, 'PdfText');
  folder.create();
  const older = new File(folder, 'old.json');
  const newer = new File(folder, 'newer.json');
  mockFiles.set(older.uri, { content: '{}', size: 40 * 1024 * 1024, time: 1 });
  mockFiles.set(newer.uri, { content: '{}', size: 40 * 1024 * 1024, time: 2 });
  mockTime = 3;
  const cache = fileTextCacheFile(source(), 'zh-CN');
  await writeFileTextCache(cache, result);
  await new Promise(setImmediate);
  expect(older.exists).toBe(false);
  expect(newer.exists).toBe(true);
  expect(readDirectoryAsync).toHaveBeenCalledTimes(1);
  expect(getInfoAsync).toHaveBeenCalledWith(older.uri);
  expect(deleteAsync).toHaveBeenCalledWith(older.uri, { idempotent: true });

  mockFiles.set(older.uri, { content: '{}', size: 40 * 1024 * 1024, time: 1 });
  now.mockReturnValue(1_299_999);
  await writeFileTextCache(cache, result);
  expect(older.exists).toBe(true);
  expect(readDirectoryAsync).toHaveBeenCalledTimes(1);

  now.mockReturnValue(1_300_000);
  await writeFileTextCache(cache, result);
  await new Promise(setImmediate);
  expect(older.exists).toBe(false);
  expect(newer.exists).toBe(true);
  expect(readDirectoryAsync).toHaveBeenCalledTimes(2);
});

test('hard deletion removes only that entry; restore clears derived text and resets pruning', async () => {
  const cache = fileTextCacheFile(source(), 'zh-CN');
  const other = fileTextCacheFile(new File('file:///documents/other.pdf'), 'zh-CN');
  await writeFileTextCache(cache, result);
  await writeFileTextCache(other, result);
  deleteFileTextCache({ id: '00000000-0000-7000-8000-000000000001' as FileEntryId });
  expect(cache.exists).toBe(false);
  expect(other.exists).toBe(true);
  resetFileTextCacheForRestore();
  expect(other.exists).toBe(false);
  await writeFileTextCache(cache, result);
  expect(readDirectoryAsync).toHaveBeenCalledTimes(2);
});

test('scans once to delete cache variants for multiple exact entry prefixes', () => {
  const folder = new Directory(Paths.cache, 'PdfText');
  folder.create();
  const matching = ['first.pdf.en.json', 'first.pdf.zh.json', 'legacy.id.png.en.json'];
  const preserved = [
    'first-extra.pdf.en.json',
    'first',
    'legacy.idx.png.en.json',
    'other.pdf.en.json',
  ];
  for (const name of [...matching, ...preserved]) {
    mockFiles.set(new File(folder, name).uri, { content: '{}', size: 2, time: 1 });
  }
  const list = jest.spyOn(Directory.prototype, 'list');

  deleteFileTextCaches([{ id: 'first' }, { id: 'legacy.id' }]);

  expect(list).toHaveBeenCalledTimes(1);
  expect([...mockFiles.keys()]).toEqual(preserved.map((name) => new File(folder, name).uri));
});

test('skips the filesystem for an empty batch and skips listing a missing cache directory', () => {
  const exists = jest.spyOn(Directory.prototype, 'exists', 'get');
  const list = jest.spyOn(Directory.prototype, 'list');
  deleteFileTextCaches([]);
  expect(exists).not.toHaveBeenCalled();

  deleteFileTextCaches([{ id: 'first' }]);
  expect(exists).toHaveBeenCalledTimes(1);
  expect(list).not.toHaveBeenCalled();
});

test('continues deleting matching files after an unlink fails and rethrows the first error', () => {
  const folder = new Directory(Paths.cache, 'PdfText');
  folder.create();
  const files = ['first.pdf.en.json', 'first.pdf.zh.json', 'second.pdf.en.json'].map(
    (name) => new File(folder, name),
  );
  for (const file of files) {
    mockFiles.set(file.uri, { content: '{}', size: 2, time: 1 });
  }
  const failure = new Error('first unlink failed');
  jest
    .spyOn(File.prototype, 'delete')
    .mockImplementationOnce(() => {
      throw failure;
    })
    .mockImplementationOnce(() => {
      throw new Error('second unlink failed');
    });

  expect(() => deleteFileTextCaches([{ id: 'first' }, { id: 'second' }])).toThrow(failure);
  expect(files.map((file) => file.exists)).toEqual([true, true, false]);
});
