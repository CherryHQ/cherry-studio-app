import { createRuntimeDownloads } from '..';
import { catalogPin, catalogText, createDisk, directory, objectUri } from '../../__tests__/_files';
import { base } from '../../__tests__/_fixtures';

jest.mock('expo-file-system/legacy', () => ({
  makeDirectoryAsync: jest.fn(async () => {}),
  deleteAsync: jest.fn(),
  moveAsync: jest.fn(),
  getInfoAsync: jest.fn(),
  readAsStringAsync: jest.fn(),
  createDownloadResumable: jest.fn(),
}));
jest.mock('@/backend/services/file/hash', () => ({ hashLocalFile: jest.fn() }));

const { kernel } = base;
const uri = objectUri(kernel.sha256);
const signal = new AbortController().signal;
const getRegion = jest.fn(async () => 'GLOBAL' as const);
const create = () => createRuntimeDownloads({ directory, getRegion });

beforeEach(() => jest.clearAllMocks());

test.each([
  ['GLOBAL', 'github', 'gitcode'],
  ['CN', 'gitcode', 'github'],
  [null, 'gitcode', 'github'],
] as const)(
  'routes %s through the shared regional order, verifying the same pin after failover',
  async (region, first, second) => {
    const disk = createDisk();
    disk.receive.mockResolvedValueOnce({ bytes: 10, digest: '0'.repeat(64) });
    const storage = createRuntimeDownloads({ directory, getRegion: async () => region });
    const progress = jest.fn();
    await expect(storage.acquire(kernel, signal, progress)).resolves.toBe(uri);
    expect(disk.requests).toEqual(
      [first, second].map(
        (source) =>
          `https://${source}.com/CherryHQ/cherry-studio-app/releases/download/runtime-1/kernel.wasm`,
      ),
    );
    expect(progress).toHaveBeenCalledWith({ status: 'verifying', source: second });
    expect(disk.contents.get(uri)?.digest).toBe(kernel.sha256);
  },
);

test('a verified catalog and asset survive restart with no egress lookup, an interrupted file is never reused', async () => {
  const disk = createDisk();
  const original = create();
  disk.contents.set(uri + '.part', { bytes: 10, digest: kernel.sha256 });
  expect(await original.inspect(kernel, signal)).toBeNull();
  const catalog = await original.readCatalog(catalogPin, 'download', signal);
  expect(catalog?.releases).toHaveLength(3);
  await original.acquire(kernel, signal);
  await original.dispose();
  const next = create();
  getRegion.mockClear();
  expect(await next.readCatalog(catalogPin, 'offline', signal)).toEqual(catalog);
  expect(await next.acquire(kernel, signal)).toBe(uri);
  disk.contents.set(uri, { bytes: 10, digest: 'f'.repeat(64) });
  expect(await next.inspect(kernel, signal)).toBeNull();
  expect(getRegion).not.toHaveBeenCalled();
  expect(disk.requests).toHaveLength(2);
  await next.acquire(kernel, signal);
  expect(disk.requests).toHaveLength(3);
});

test('neither a mirror nor a partial transfer can authorize a different catalog', async () => {
  const disk = createDisk();
  disk.receive.mockResolvedValue({ bytes: catalogPin.bytes, digest: 'b'.repeat(64), text: '{}' });
  const storage = create();
  await expect(storage.readCatalog(catalogPin, 'download', signal)).rejects.toMatchObject({
    code: 'verification',
  });
  expect(disk.contents.size).toBe(0);
  expect(await storage.readCatalog(catalogPin, 'offline', signal)).toBeNull();
});

test('two consumers share one transfer when one cancels, even with the same progress callback', async () => {
  const disk = createDisk();
  const storage = create();
  const first = new AbortController();
  const callback = jest.fn();
  const a = storage.acquire(kernel, first.signal, callback);
  const b = storage.acquire(kernel, signal, callback);
  first.abort(new Error('first left'));
  await expect(a).rejects.toThrow('first left');
  await expect(b).resolves.toBe(uri);
  expect(disk.requests).toHaveLength(1);
  expect(callback).toHaveBeenCalledTimes(2);
});

test('last cancellation joins native cleanup before retry and never switches mirrors', async () => {
  const disk = createDisk();
  const storage = create();
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const cancelled = Promise.withResolvers<void>();
  disk.receive.mockImplementationOnce(async () => {
    started.resolve();
    await cancelled.promise;
    throw new Error('stopped');
  });
  disk.cancel.mockImplementationOnce(async () => cancelled.resolve());
  const result = storage.acquire(kernel, controller.signal);
  await started.promise;
  controller.abort(new Error('stop'));
  await expect(result).rejects.toThrow('stop');
  expect(disk.requests).toHaveLength(1);
  expect(disk.cancel).toHaveBeenCalledTimes(1);
  expect(await storage.acquire(kernel, signal)).toBe(uri);
  expect(disk.requests).toHaveLength(2);
});

test('a full disk fails once and closing the owner prevents new work', async () => {
  const disk = createDisk();
  const storage = create();
  disk.receive.mockRejectedValueOnce(new Error('ENOSPC'));
  await expect(storage.acquire(kernel, signal)).rejects.toMatchObject({ reason: 'disk-space' });
  await storage.dispose();
  await expect(storage.acquire(kernel, signal)).rejects.toThrow('stopped');
  expect(disk.requests).toHaveLength(1);
});

test('checks the actual catalog text before resolving tools, even after a successful file hash', async () => {
  const disk = createDisk();
  disk.contents.set(objectUri(catalogPin.sha256), {
    bytes: catalogPin.bytes,
    digest: catalogPin.sha256,
    text: catalogText.replace('node', 'evil'),
  });
  await expect(create().readCatalog(catalogPin, 'offline', signal)).rejects.toMatchObject({
    code: 'verification',
  });
  expect(disk.requests).toHaveLength(0);
});

test('disposing the generation during IP resolution prevents a late transfer', async () => {
  const disk = createDisk();
  const started = Promise.withResolvers<void>();
  const location = Promise.withResolvers<'CN'>();
  const storage = createRuntimeDownloads({
    directory,
    getRegion: () => {
      started.resolve();
      return location.promise;
    },
  });
  const pending = storage.acquire(kernel, signal);
  const rejected = expect(pending).rejects.toThrow();
  await started.promise;
  await storage.dispose();
  location.resolve('CN');
  await rejected;
  expect(disk.requests).toHaveLength(0);
});
