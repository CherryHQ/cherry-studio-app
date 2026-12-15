import * as FileSystem from 'expo-file-system/legacy';

import { hashLocalFile } from '@/backend/services/file/fileHash';

import { downloadFile } from '../downloadFile';

jest.mock('expo-file-system/legacy', () => ({
  makeDirectoryAsync: jest.fn(async () => {}),
  deleteAsync: jest.fn(async () => {}),
  moveAsync: jest.fn(async () => {}),
  getInfoAsync: jest.fn(),
  createDownloadResumable: jest.fn(),
}));
jest.mock('@/backend/services/file/fileHash', () => ({ hashLocalFile: jest.fn() }));

const destination = 'file:///models/model.onnx';
const digest = 'a'.repeat(64);
const task = { downloadAsync: jest.fn(), cancelAsync: jest.fn(async () => {}) };
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const options = (signal = new AbortController().signal) => ({
  url: 'https://example.com/model.onnx',
  destination,
  sha256: digest,
  bytes: 100,
  maxBytes: 100,
  timeoutMs: 60_000,
  signal,
});

beforeEach(() => {
  jest.clearAllMocks();
  task.downloadAsync.mockResolvedValue({ status: 200 });
  task.cancelAsync.mockImplementation(async () => {});
  jest.mocked(hashLocalFile).mockResolvedValue(digest);
  jest
    .mocked(FileSystem.getInfoAsync)
    .mockImplementation(async (uri) =>
      uri === destination
        ? { exists: false, isDirectory: false, uri }
        : { exists: true, isDirectory: false, uri, size: 100, modificationTime: 1 },
    );
  jest
    .mocked(FileSystem.createDownloadResumable)
    .mockReturnValue(task as unknown as FileSystem.DownloadResumable);
});

test('publishes a verified file only after hashing, and joins native cleanup', async () => {
  let finishHash!: (value: string) => void;
  jest.mocked(hashLocalFile).mockImplementation(
    () =>
      new Promise((resolve) => {
        finishHash = resolve;
      }),
  );
  let finishCleanup!: () => void;
  task.cancelAsync.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishCleanup = resolve;
      }),
  );
  const progress: string[] = [];
  let settled = false;
  const work = downloadFile({
    ...options(),
    onProgress: (value) => progress.push(value.status),
  }).then(() => {
    settled = true;
  });
  await flush();
  expect(progress).toEqual(['verifying']);
  expect(FileSystem.moveAsync).not.toHaveBeenCalled();
  finishHash(digest);
  await flush();
  expect(FileSystem.moveAsync).toHaveBeenCalledWith({
    from: `${destination}.part`,
    to: destination,
  });
  expect(settled).toBe(false);
  finishCleanup();
  await work;
});

test('hash mismatch cannot replace an installed asset', async () => {
  jest.mocked(hashLocalFile).mockResolvedValue('b'.repeat(64));
  await expect(downloadFile(options())).rejects.toMatchObject({ code: 'verification' });
  expect(FileSystem.moveAsync).not.toHaveBeenCalled();
  expect(FileSystem.deleteAsync).not.toHaveBeenCalledWith(destination, expect.anything());
  expect(FileSystem.deleteAsync).toHaveBeenCalledWith(`${destination}.part`, { idempotent: true });
});

test('exact length is checked even when the response is successful', async () => {
  jest.mocked(FileSystem.getInfoAsync).mockResolvedValue({
    exists: true,
    isDirectory: false,
    uri: destination,
    size: 99,
    modificationTime: 1,
  });
  await expect(downloadFile(options())).rejects.toMatchObject({ code: 'verification' });
  expect(FileSystem.moveAsync).not.toHaveBeenCalled();
});

test('cached files must pass checksum verification before reuse', async () => {
  jest.mocked(FileSystem.getInfoAsync).mockResolvedValue({
    exists: true,
    isDirectory: false,
    uri: destination,
    size: 100,
    modificationTime: 1,
  });
  await expect(downloadFile(options())).resolves.toBe(destination);
  expect(hashLocalFile).toHaveBeenCalledWith(destination, expect.any(AbortSignal));
  expect(FileSystem.createDownloadResumable).not.toHaveBeenCalled();
});

test('caller-validated archives bypass hash reuse and still enforce the byte ceiling', async () => {
  const { sha256: _sha256, ...base } = options();
  await expect(downloadFile({ ...base, validation: 'caller' })).resolves.toBe(destination);
  expect(hashLocalFile).not.toHaveBeenCalled();
  expect(FileSystem.createDownloadResumable).toHaveBeenCalledTimes(1);
  expect(FileSystem.moveAsync).toHaveBeenCalledWith({
    from: `${destination}.part`,
    to: destination,
  });

  task.downloadAsync.mockImplementationOnce(async () => {
    const callback = jest.mocked(FileSystem.createDownloadResumable).mock.calls.at(-1)![3]!;
    callback({ totalBytesWritten: 101, totalBytesExpectedToWrite: -1 });
    return { status: 200 };
  });
  await expect(downloadFile({ ...base, validation: 'caller' })).rejects.toMatchObject({
    code: 'download',
    reason: 'oversized',
  });
});

test('retains the HTTP status of a rejected transfer', async () => {
  task.downloadAsync.mockResolvedValue({ status: 403 });
  await expect(downloadFile(options())).rejects.toMatchObject({
    code: 'download',
    statusCode: 403,
  });
  expect(FileSystem.moveAsync).not.toHaveBeenCalled();
});

test('cancellation keeps a late successful transfer from publishing and excludes concurrent writers', async () => {
  const controller = new AbortController();
  let finish!: (value: { status: number }) => void;
  task.downloadAsync.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const work = downloadFile(options(controller.signal));
  const rejected = expect(work).rejects.toMatchObject({ name: 'AbortError' });
  await flush();
  await expect(downloadFile(options())).rejects.toMatchObject({ code: 'busy' });
  controller.abort();
  finish({ status: 200 });
  await rejected;
  expect(FileSystem.moveAsync).not.toHaveBeenCalled();
  expect(task.cancelAsync).toHaveBeenCalledTimes(1);
  task.downloadAsync.mockResolvedValue({ status: 200 });
  await expect(downloadFile(options())).resolves.toBe(destination);
});

test('oversized progress aborts a native transfer before it can publish', async () => {
  task.downloadAsync.mockImplementation(async () => {
    const callback = jest.mocked(FileSystem.createDownloadResumable).mock.calls[0][3]!;
    callback({ totalBytesWritten: 101, totalBytesExpectedToWrite: -1 });
    return { status: 200 };
  });
  await expect(downloadFile(options())).rejects.toMatchObject({
    code: 'download',
    reason: 'oversized',
  });
  expect(FileSystem.moveAsync).not.toHaveBeenCalled();
});

test('an exact-length overrun below the cap keeps its existing download error', async () => {
  task.downloadAsync.mockImplementation(async () => {
    const callback = jest.mocked(FileSystem.createDownloadResumable).mock.calls[0][3]!;
    callback({ totalBytesWritten: 101, totalBytesExpectedToWrite: 101 });
    return { status: 200 };
  });
  await expect(downloadFile({ ...options(), maxBytes: 150 })).rejects.toMatchObject({
    code: 'download',
    reason: undefined,
  });
  expect(FileSystem.moveAsync).not.toHaveBeenCalled();
});

test('reports oversized when the completed partial file exceeds the cap without progress events', async () => {
  jest
    .mocked(FileSystem.getInfoAsync)
    .mockResolvedValueOnce({
      exists: false,
      isDirectory: false,
      uri: destination,
    })
    .mockResolvedValueOnce({
      exists: true,
      isDirectory: false,
      uri: `${destination}.part`,
      size: 101,
      modificationTime: 1,
    });
  await expect(downloadFile(options())).rejects.toMatchObject({
    code: 'download',
    reason: 'oversized',
  });
  expect(FileSystem.moveAsync).not.toHaveBeenCalled();
});

test.each([
  Object.assign(new Error('IO failure'), { code: 'ENOSPC' }),
  new Error('No space left on device'),
  new Error('The disk is full'),
])('reports disk-space errors from the native transfer (%s)', async (error) => {
  task.downloadAsync.mockRejectedValueOnce(error);
  await expect(downloadFile(options())).rejects.toMatchObject({
    code: 'download',
    reason: 'disk-space',
  });
  expect(FileSystem.moveAsync).not.toHaveBeenCalled();
  expect(FileSystem.deleteAsync).toHaveBeenCalledWith(`${destination}.part`, { idempotent: true });
});

test.each(['invalid', 'http://example.com/model', 'https://user:secret@example.com/model'])(
  'rejects an invalid source before touching storage: %s',
  async (url) => {
    await expect(downloadFile({ ...options(), url })).rejects.toMatchObject({
      code: 'invalid-request',
    });
    expect(FileSystem.makeDirectoryAsync).not.toHaveBeenCalled();
  },
);

test('forwards headers and allows http only when allowHttp is explicitly enabled', async () => {
  const { sha256: _sha256, ...base } = options();
  await expect(
    downloadFile({
      ...base,
      url: 'http://nas.local:5005/cherry-mobile/backup.zip',
      allowHttp: true,
      headers: { Authorization: 'Basic dXNlcjpwYXNz' },
      validation: 'caller',
    }),
  ).resolves.toBe(destination);

  expect(FileSystem.createDownloadResumable).toHaveBeenCalledWith(
    'http://nas.local:5005/cherry-mobile/backup.zip',
    `${destination}.part`,
    { headers: { Authorization: 'Basic dXNlcjpwYXNz' } },
    expect.any(Function),
  );
});

test('preserves strict RFC 9110 Retry-After duration on HTTP 429 failures without hiding status codes', async () => {
  const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 14, 12, 0, 0));
  try {
    task.downloadAsync.mockResolvedValueOnce({
      status: 429,
      headers: { 'Retry-After': '5' },
    });
    await expect(downloadFile(options())).rejects.toMatchObject({
      code: 'download',
      statusCode: 429,
      retryAfterMs: 5_000,
    });

    // Preserve > 60s server delays so callers can fail fast instead of retrying early.
    task.downloadAsync.mockResolvedValueOnce({
      status: 429,
      headers: { 'retry-after': '120' },
    });
    await expect(downloadFile(options())).rejects.toMatchObject({
      code: 'download',
      statusCode: 429,
      retryAfterMs: 120_000,
    });

    // Valid future HTTP-date.
    task.downloadAsync.mockResolvedValueOnce({
      status: 429,
      headers: { 'Retry-After': 'Mon, 14 Dec 2026 12:00:45 GMT' },
    });
    await expect(downloadFile(options())).rejects.toMatchObject({
      code: 'download',
      statusCode: 429,
      retryAfterMs: 45_000,
    });

    // Past HTTP-date clamps to 0 ms.
    task.downloadAsync.mockResolvedValueOnce({
      status: 429,
      headers: { 'Retry-After': 'Mon, 14 Dec 2026 11:59:00 GMT' },
    });
    await expect(downloadFile(options())).rejects.toMatchObject({
      code: 'download',
      statusCode: 429,
      retryAfterMs: 0,
    });

    // Negative, NaN, ISO-8601, and non-string header values fall back to undefined while keeping statusCode 429.
    for (const invalidHeader of ['-1', 'NaN', '2099-01-01T00:00:00Z', 5, null, ['10']]) {
      task.downloadAsync.mockResolvedValueOnce({
        status: 429,
        headers: { 'Retry-After': invalidHeader as unknown as string },
      });
      await expect(downloadFile(options())).rejects.toMatchObject({
        code: 'download',
        statusCode: 429,
        retryAfterMs: undefined,
      });
    }
  } finally {
    nowSpy.mockRestore();
  }
});
