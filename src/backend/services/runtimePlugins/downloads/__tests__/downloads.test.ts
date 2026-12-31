import { createRuntimeDownloads } from '..';
import {
  bundle,
  bundleUri,
  catalogPin,
  catalogText,
  createDisk,
  directory,
  objectUri,
} from '../../__tests__/_files';
import { nodeRelease } from '../../__tests__/_fixtures';

jest.mock('expo-file-system/legacy', () => ({
  makeDirectoryAsync: jest.fn(async () => {}),
  deleteAsync: jest.fn(),
  moveAsync: jest.fn(),
  getInfoAsync: jest.fn(),
  readAsStringAsync: jest.fn(),
  createDownloadResumable: jest.fn(),
}));
jest.mock('@/backend/services/file/hash', () => ({ hashLocalFile: jest.fn() }));

const archive = nodeRelease.packages[0]!;
const uri = objectUri(archive.sha256);
const signal = new AbortController().signal;
const getRegion = jest.fn(async () => 'GLOBAL' as const);
const create = () => createRuntimeDownloads({ bundle, directory, getRegion });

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
    const storage = createRuntimeDownloads({ bundle, directory, getRegion: async () => region });
    const progress = jest.fn();
    await expect(storage.acquire(archive, signal, progress)).resolves.toBe(uri);
    expect(disk.requests).toEqual(
      [first, second].map(
        (source) =>
          `https://${source}.com/CherryHQ/cherry-studio-app/releases/download/runtime-1/node.apk`,
      ),
    );
    expect(progress).toHaveBeenCalledWith({ status: 'verifying' });
    expect(disk.contents.get(uri)?.digest).toBe(archive.sha256);
  },
);

test.each([
  ['GLOBAL', 'community', 'dl-cdn.alpinelinux.org', 'mirrors.tuna.tsinghua.edu.cn'],
  ['CN', 'main', 'mirrors.tuna.tsinghua.edu.cn', 'dl-cdn.alpinelinux.org'],
  [null, 'main', 'mirrors.tuna.tsinghua.edu.cn', 'dl-cdn.alpinelinux.org'],
] as const)(
  'routes pinned Alpine packages for %s and verifies failover bytes',
  async (region, repo, first, second) => {
    const disk = createDisk();
    disk.receive.mockResolvedValueOnce({ bytes: archive.bytes, digest: '0'.repeat(64) });
    const storage = createRuntimeDownloads({ bundle, directory, getRegion: async () => region });
    await storage.acquire(
      { ...archive, tag: 'alpine-v3.24-' + repo, name: 'libstdc++-1.apk' },
      signal,
    );
    expect(disk.requests).toEqual(
      [first, second].map(
        (host) => `https://${host}/alpine/v3.24/${repo}/aarch64/libstdc%2B%2B-1.apk`,
      ),
    );
    expect(disk.contents.get(uri)?.digest).toBe(archive.sha256);
  },
);

test('a verified catalog and asset survive restart with no egress lookup, an interrupted file is never reused', async () => {
  const disk = createDisk();
  const original = create();
  disk.contents.set(uri + '.part', { bytes: 10, digest: archive.sha256 });
  expect(await original.inspect(archive, signal)).toBeNull();
  const catalog = await original.readCatalog(catalogPin, signal);
  expect(catalog?.releases).toHaveLength(3);
  await original.acquire(archive, signal);
  await original.dispose();
  const next = create();
  getRegion.mockClear();
  expect(await next.readCatalog(catalogPin, signal)).toEqual(catalog);
  expect(await next.acquire(archive, signal)).toBe(uri);
  disk.contents.set(uri, { bytes: 10, digest: 'f'.repeat(64) });
  expect(await next.inspect(archive, signal)).toBeNull();
  expect(getRegion).not.toHaveBeenCalled();
  expect(disk.requests).toHaveLength(1);
  await next.acquire(archive, signal);
  expect(disk.requests).toHaveLength(2);
});

test('an unbundled catalog or Linux file cannot be supplied by the object cache or a mirror', async () => {
  const disk = createDisk();
  for (const missing of bundle.digests) {
    const storage = createRuntimeDownloads({
      directory,
      getRegion,
      bundle: { ...bundle, digests: bundle.digests.filter((d) => d !== missing) },
    });
    disk.contents.set(objectUri(missing), disk.contents.get(bundleUri(missing))!);
    await expect(storage.readCatalog(catalogPin, signal)).rejects.toMatchObject({
      code: 'verification',
    });
  }
  expect(disk.requests).toEqual([]);
  expect(getRegion).not.toHaveBeenCalled();
});

test('queued archives use no native slot after cancellation and can be retried', async () => {
  const disk = createDisk();
  const storage = create();
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  disk.receive.mockImplementation(async (digest) => {
    if (disk.requests.length === 3) started.resolve();
    await gate.promise;
    return { bytes: 10, digest };
  });
  const archives = ['6', '7', '8', '9'].map((id) => ({
    ...archive,
    name: id + '.apk',
    sha256: id.repeat(64),
  }));
  const active = archives.slice(0, 3).map((file) => storage.acquire(file, signal));
  await started.promise;
  const controller = new AbortController();
  const queued = storage.acquire(archives[3]!, controller.signal);
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort(new Error('left queue'));
  gate.resolve();
  await expect(queued).rejects.toThrow('left queue');
  await Promise.all(active);
  expect(disk.requests).toHaveLength(3);
  await expect(storage.acquire(archives[3]!, signal)).resolves.toBe(objectUri(archives[3]!.sha256));
  expect(disk.requests).toHaveLength(4);
});

test('two consumers share one transfer when one cancels, even with the same progress callback', async () => {
  const disk = createDisk();
  const storage = create();
  const first = new AbortController();
  const callback = jest.fn();
  const a = storage.acquire(archive, first.signal, callback);
  const b = storage.acquire(archive, signal, callback);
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
  const result = storage.acquire(archive, controller.signal);
  await started.promise;
  controller.abort(new Error('stop'));
  await expect(result).rejects.toThrow('stop');
  expect(disk.requests).toHaveLength(1);
  expect(disk.cancel).toHaveBeenCalledTimes(1);
  expect(await storage.acquire(archive, signal)).toBe(uri);
  expect(disk.requests).toHaveLength(2);
});

test('a full disk fails once and closing the owner prevents new work', async () => {
  const disk = createDisk();
  const storage = create();
  disk.receive.mockRejectedValueOnce(new Error('ENOSPC'));
  await expect(storage.acquire(archive, signal)).rejects.toMatchObject({ reason: 'disk-space' });
  await storage.dispose();
  await expect(storage.acquire(archive, signal)).rejects.toThrow('stopped');
  expect(disk.requests).toHaveLength(1);
});

test('checks the actual catalog text before resolving tools, even after a successful file hash', async () => {
  const disk = createDisk();
  disk.contents.set(bundleUri(catalogPin.sha256), {
    bytes: catalogPin.bytes,
    digest: catalogPin.sha256,
    text: catalogText.replace('node', 'evil'),
  });
  await expect(create().readCatalog(catalogPin, signal)).rejects.toMatchObject({
    code: 'verification',
  });
  expect(disk.requests).toHaveLength(0);
});

test('disposing the generation during IP resolution prevents a late transfer', async () => {
  const disk = createDisk();
  const started = Promise.withResolvers<void>();
  const location = Promise.withResolvers<'CN'>();
  const storage = createRuntimeDownloads({
    bundle,
    directory,
    getRegion: () => {
      started.resolve();
      return location.promise;
    },
  });
  const pending = storage.acquire(archive, signal);
  const rejected = expect(pending).rejects.toThrow();
  await started.promise;
  await storage.dispose();
  location.resolve('CN');
  await rejected;
  expect(disk.requests).toHaveLength(0);
});
