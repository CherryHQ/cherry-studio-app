import { createHash } from 'node:crypto';

import { fromByteArray } from 'base64-js';

import {
  peekCachedRemoteAvatarUri,
  readCachedRemoteAvatarUri,
  resolveRemoteAvatarUri,
  subscribeCachedRemoteAvatarUri,
} from '../remoteAvatarCache';

const mockFiles = new Map<string, Uint8Array>();
jest.mock('expo-file-system', () => {
  class Directory {
    readonly uri: string;
    constructor(parent: string, name: string) {
      this.uri = `${parent}/${name}`;
    }
    create() {}
  }
  class File {
    uri: string;
    constructor(parent: Directory, name: string) {
      this.uri = `${parent.uri}/${name}`;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    get size() {
      return mockFiles.get(this.uri)?.byteLength ?? 0;
    }
    async bytes() {
      return mockFiles.get(this.uri)!;
    }
    create() {
      mockFiles.set(this.uri, new Uint8Array());
    }
    async write(bytes: Uint8Array) {
      mockFiles.set(this.uri, bytes);
    }
    async move(destination: File) {
      mockFiles.set(destination.uri, mockFiles.get(this.uri)!);
      this.delete();
      this.uri = destination.uri;
    }
    delete() {
      if (!mockFiles.delete(this.uri)) throw new Error('File does not exist');
    }
  }
  return { Directory, File, Paths: { cache: 'file:///cache' } };
});

const path = (digest: string, ext: 'webp' | 'png' = 'webp') =>
  `file:///cache/RemoteAgentAvatars/${digest}.${ext}`;

function avatar(
  content: string | Uint8Array,
  mediaType: 'image/webp' | 'image/png' = 'image/webp',
) {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  return {
    bytes,
    result: {
      digest: createHash('sha256').update(bytes).digest('hex'),
      mediaType,
      dataBase64: fromByteArray(bytes),
      byteLength: bytes.byteLength,
    },
  };
}

beforeEach(() => mockFiles.clear());

it('persists verified bytes by digest and resolves a memory hit synchronously', async () => {
  const { bytes, result } = avatar('fetched avatar');
  const fetchAvatar = jest.fn(async () => result);
  const { digest } = result;
  expect(peekCachedRemoteAvatarUri(digest)).toBeUndefined();
  await expect(resolveRemoteAvatarUri(digest, fetchAvatar)).resolves.toBe(path(digest));
  expect(mockFiles).toEqual(new Map([[path(digest), bytes]]));

  expect(peekCachedRemoteAvatarUri(digest)).toBe(path(digest));
  await expect(resolveRemoteAvatarUri(digest, fetchAvatar)).resolves.toBe(path(digest));
  expect(fetchAvatar).toHaveBeenCalledTimes(1);
});

it('reuses a verified file on disk before fetching and warms the memory lookup', async () => {
  const { bytes, result } = avatar('disk avatar', 'image/png');
  const uri = path(result.digest, 'png');
  mockFiles.set(uri, bytes);
  const fetchAvatar = jest.fn();
  await expect(resolveRemoteAvatarUri(result.digest, fetchAvatar)).resolves.toBe(uri);
  expect(fetchAvatar).not.toHaveBeenCalled();
  expect(peekCachedRemoteAvatarUri(result.digest)).toBe(uri);
});

it('reads a verified cached file passively without opening a remote fetch, deduplicates concurrent reads, and notifies subscribers', async () => {
  const { bytes, result } = avatar('passive disk avatar', 'image/webp');
  const uri = path(result.digest, 'webp');
  mockFiles.set(uri, bytes);
  const listener = jest.fn();
  const stop = subscribeCachedRemoteAvatarUri(result.digest, listener);
  expect(peekCachedRemoteAvatarUri(result.digest)).toBeUndefined();
  const [first, second] = await Promise.all([
    readCachedRemoteAvatarUri(result.digest),
    readCachedRemoteAvatarUri(result.digest),
  ]);
  expect(first).toBe(uri);
  expect(second).toBe(uri);
  expect(peekCachedRemoteAvatarUri(result.digest)).toBe(uri);
  expect(listener).toHaveBeenCalledTimes(1);
  stop();
  await expect(readCachedRemoteAvatarUri('../invalid')).resolves.toBeUndefined();
});

it('shares one fetch per digest even when the first caller cancels its wait', async () => {
  const { result } = avatar('shared avatar');
  const controller = new AbortController();
  const fetchAvatar = jest.fn(async () => result);
  const first = resolveRemoteAvatarUri(result.digest, fetchAvatar, controller.signal);
  const second = resolveRemoteAvatarUri(result.digest, fetchAvatar);
  controller.abort();
  await expect(first).resolves.toBeUndefined();
  await expect(second).resolves.toBe(path(result.digest));
  expect(fetchAvatar).toHaveBeenCalledTimes(1);
});

it('rejects a digest mismatch without storing bytes and allows a later retry', async () => {
  const { result } = avatar('real bytes');
  const altered = avatar('fake bytes');
  const fetchAvatar = jest
    .fn(async () => result)
    .mockResolvedValueOnce({
      ...result,
      dataBase64: altered.result.dataBase64,
    });
  await expect(resolveRemoteAvatarUri(result.digest, fetchAvatar)).resolves.toBeUndefined();
  expect(mockFiles.size).toBe(0);
  expect(peekCachedRemoteAvatarUri(result.digest)).toBeUndefined();

  await expect(resolveRemoteAvatarUri(result.digest, fetchAvatar)).resolves.toBe(
    path(result.digest),
  );
});

it('replaces a corrupted disk entry only after verifying the fetched bytes', async () => {
  const { bytes, result } = avatar('replacement bytes');
  const uri = path(result.digest);
  mockFiles.set(uri, new Uint8Array(bytes.byteLength));
  const fetchAvatar = jest.fn(async () => result);
  await expect(resolveRemoteAvatarUri(result.digest, fetchAvatar)).resolves.toBe(uri);
  expect(fetchAvatar).toHaveBeenCalledTimes(1);
  expect(mockFiles.get(uri)).toEqual(bytes);
});

it('falls back for invalid digests, invalid lengths, and failed requests', async () => {
  const { result } = avatar('unavailable avatar');
  const fetchAvatar = jest.fn().mockRejectedValue(new Error('Unavailable'));
  await expect(resolveRemoteAvatarUri('../invalid', fetchAvatar)).resolves.toBeUndefined();
  expect(fetchAvatar).not.toHaveBeenCalled();
  await expect(resolveRemoteAvatarUri(result.digest, fetchAvatar)).resolves.toBeUndefined();
  expect(fetchAvatar).toHaveBeenCalledTimes(1);

  const oversized = avatar(new Uint8Array(45_001)).result;
  for (const invalid of [oversized, { ...result, byteLength: result.byteLength + 1 }]) {
    await expect(
      resolveRemoteAvatarUri(invalid.digest, async () => invalid),
    ).resolves.toBeUndefined();
  }
  expect(mockFiles.size).toBe(0);
});

it('returns undefined without caching when the fetcher reports the avatar capability unavailable and allows later retry', async () => {
  const { result } = avatar('eventually available');
  const fetchAvatar = jest.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(result);

  await expect(resolveRemoteAvatarUri(result.digest, fetchAvatar)).resolves.toBeUndefined();
  expect(mockFiles.size).toBe(0);
  expect(peekCachedRemoteAvatarUri(result.digest)).toBeUndefined();

  await expect(resolveRemoteAvatarUri(result.digest, fetchAvatar)).resolves.toBe(
    path(result.digest),
  );
  expect(fetchAvatar).toHaveBeenCalledTimes(2);
});

it('isolates in-flight fetches when dedupe is disabled while sharing verified results once cached', async () => {
  const { result } = avatar('multi desktop avatar');
  const slowUnavailable = Promise.withResolvers<undefined>();
  const abortedController = new AbortController();
  const fetchA = jest.fn(() => slowUnavailable.promise);
  const fetchB = jest.fn(async () => result);

  const pendingA = resolveRemoteAvatarUri(result.digest, fetchA, abortedController.signal, {
    dedupe: false,
  });
  abortedController.abort();
  const pendingB = resolveRemoteAvatarUri(result.digest, fetchB, undefined, { dedupe: false });

  await expect(pendingA).resolves.toBeUndefined();
  await expect(pendingB).resolves.toBe(path(result.digest));
  expect(fetchB).toHaveBeenCalledTimes(1);

  slowUnavailable.resolve(undefined);
  expect(peekCachedRemoteAvatarUri(result.digest)).toBe(path(result.digest));
});

it('coordinates corrupted disk cleanup across unshared fetches without throwing when both recover', async () => {
  const { bytes, result } = avatar('corrupted recovery');
  const uri = path(result.digest);
  mockFiles.set(uri, new Uint8Array(bytes.byteLength));
  const fetchA = jest.fn(async () => result);
  const fetchB = jest.fn(async () => result);

  const [resolvedA, resolvedB] = await Promise.all([
    resolveRemoteAvatarUri(result.digest, fetchA, undefined, { dedupe: false }),
    resolveRemoteAvatarUri(result.digest, fetchB, undefined, { dedupe: false }),
  ]);

  expect(resolvedA).toBe(uri);
  expect(resolvedB).toBe(uri);
  expect(mockFiles.get(uri)).toEqual(bytes);
});
