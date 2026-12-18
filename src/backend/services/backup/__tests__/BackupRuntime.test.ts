import { File, Paths } from 'expo-file-system';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { DbService } from '@/backend/data/db/DbService';
import { FileDownloadError } from '@/backend/services/download';
import { hashLocalFile } from '@/backend/services/file/fileHash';
import { BackupError, type BackupState } from '@/shared/contracts/backup';

import { packBackup, unpackBackup } from '../backupArchive';
import { BACKUP_LIMITS } from '../backupFormat';
import { captureResources } from '../backupResources';
import { BackupRuntime } from '../BackupRuntime';
import { createRemoteBackupTransport } from '../cloud/RemoteBackupTransport';

jest.mock('../../../../../modules/backup-storage', () => ({
  getBackupStorage: () => ({ processId: () => '10000000-0000-4000-8000-000000000001' }),
}));
jest.mock('@/backend/data/storage/storagePaths', () => ({
  backupStorageNative: () => ({ processId: () => '10000000-0000-4000-8000-000000000001' }),
  getStorageBoot: () => ({ restartRequired: false }),
  takeStorageOutcome: () => undefined,
  databaseDirectory: () => ({ uri: 'file:///storage/database' }),
  storageDirectory: () => ({ uri: 'file:///storage' }),
}));
jest.mock('@/backend/data/db/backupDatabase', () => ({
  bundledBackupVersion: async () => ({
    migrations: [{ when: 1789461429602, sha256: 'a'.repeat(64) }],
  }),
  captureDatabase: async () => {},
  normalizeBackupDatabase: async () => {},
  withBackupDatabase: async () => {},
}));
jest.mock('@/backend/services/file/fileHash', () => ({ hashLocalFile: jest.fn() }));
jest.mock('../backupArchive', () => ({
  ...jest.requireActual<typeof import('../backupArchive')>('../backupArchive'),
  packBackup: jest.fn(),
  unpackBackup: jest.fn(),
}));
jest.mock('../backupResources', () => ({
  ...jest.requireActual<typeof import('../backupResources')>('../backupResources'),
  captureResources: jest.fn(),
  validateResourceReferences: jest.fn(async () => {}),
}));
const mockSecureStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked-this-device-only',
  getItemAsync: jest.fn(async (key: string) => mockSecureStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockSecureStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockSecureStore.delete(key);
  }),
}));
jest.mock('../cloud/RemoteBackupTransport', () => ({
  createRemoteBackupTransport: jest.fn(),
}));
jest.mock('expo-file-system', () => {
  class Entry {
    uri: string;
    exists = false;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    get size() {
      return mockFileSizes.get(this.uri) ?? 0;
    }
    writeSync(data: string) {
      mockFileSizes.set(this.uri, new TextEncoder().encode(data).length);
    }
    create() {
      this.exists = true;
    }
    delete() {
      mockDeleteWorkDirectory(this.uri);
      this.exists = false;
    }
  }
  return {
    Directory: Entry,
    File: Entry,
    Paths: { cache: 'file:///cache/', availableDiskSpace: 2 ** 40 },
  };
});

const mockFileSizes = new Map<string, number>();
const mockDeleteWorkDirectory = jest.fn<void, [string]>();

afterEach(() => {
  jest.restoreAllMocks();
  mockDeleteWorkDirectory.mockReset();
});

test('publishes progress through its own state rather than the lifecycle state', async () => {
  const runtime = new BackupRuntime({} as DbService);
  const phases: string[] = [];
  runtime.subscribe(() => phases.push(runtime.getState().phase));

  await expect(runtime.prepareRestore('file:///picked/backup.zip')).rejects.toMatchObject({
    code: 'invalid',
  });

  expect(phases).toEqual(['validating', 'idle']);
  expect(runtime.getState()).toEqual({ phase: 'idle', completed: 0, total: 0 });
});

function backupDatabase(): DbService {
  return { withRead: (read) => read({} as ReturnType<DbService['getSqlite']>) } as DbService;
}

test('refuses capture before freezing or draining the Agent when a storage owner is busy', async () => {
  const runtime = new BackupRuntime({} as DbService);
  const quiesce = jest.fn();
  const resume = jest.fn();
  runtime.configure(() => true, resume, quiesce);

  await expect(runtime.createBackup()).rejects.toMatchObject({ code: 'busy' });
  expect(quiesce).not.toHaveBeenCalled();
  expect(resume).not.toHaveBeenCalled();
  expect(storageMutationGate.isFrozen).toBe(false);
  expect(runtime.getState().phase).toBe('idle');
});

test('keeps a fixed two-pass byte scale across hashing and packing with percentage deduplication', async () => {
  const runtime = new BackupRuntime(backupDatabase());
  runtime.configure(
    () => false,
    () => {},
  );
  const states: BackupState[] = [];
  runtime.subscribe(() => states.push(runtime.getState()));
  const payloadBytes = 256 * 1024;
  const attachmentPath = 'files/10000000-0000-4000-8000-000000000001.png';
  let attachmentUri = '';
  jest.mocked(captureResources).mockImplementation(async (_source, target) => {
    mockFileSizes.set(new File(target, 'database', 'cherry.db').uri, 64 * 1024);
    attachmentUri = new File(target, 'files', '10000000-0000-4000-8000-000000000001.png').uri;
    mockFileSizes.set(attachmentUri, 192 * 1024);
    return {
      paths: ['database/cherry.db', attachmentPath],
      counts: { sessions: 0, messages: 0, files: 1, pluginConnections: 0 },
    };
  });
  const hashStarts: number[] = [];
  jest.mocked(hashLocalFile).mockImplementation(async () => {
    hashStarts.push(runtime.getState().completed);
    // Later metadata changes must not alter the inventory or manifest's pinned sizes.
    mockFileSizes.set(attachmentUri, 1);
    return 'a'.repeat(64);
  });
  const packedCompleted: number[] = [];
  jest
    .mocked(packBackup)
    .mockImplementation(async (_root, manifest, _output, _signal, progress) => {
      expect(manifest.formatVersion).toBe(3);
      expect(manifest.entries.map(({ size }) => size)).toEqual([64 * 1024, 192 * 1024]);
      const before = states.length;
      for (const done of [0, 0, 1]) progress(done, payloadBytes);
      expect(states).toHaveLength(before);
      packedCompleted.push(runtime.getState().completed);
      progress(128 * 1024, payloadBytes);
      packedCompleted.push(runtime.getState().completed);
      progress(payloadBytes, payloadBytes);
      packedCompleted.push(runtime.getState().completed);
    });

  await runtime.createBackup();

  expect(hashStarts).toEqual([0, 64 * 1024]);
  expect(packedCompleted).toEqual([256 * 1024, 384 * 1024, 512 * 1024]);
  const packing = states.filter(({ phase }) => phase === 'packing');
  expect(packing.map(({ completed }) => completed)).toEqual([
    0,
    64 * 1024,
    256 * 1024,
    384 * 1024,
    512 * 1024,
  ]);
  for (const [index, state] of packing.entries()) {
    expect(state.total).toBe(512 * 1024);
    expect(state.completed).toBeGreaterThanOrEqual(index === 0 ? 0 : packing[index - 1]!.completed);
    expect(state.completed).toBeLessThanOrEqual(state.total);
  }
  expect(states[0]).toEqual({ phase: 'capturing', completed: 0, total: 0 });
  expect(states.at(-1)).toMatchObject({ phase: 'exported', completed: 0, total: 0 });
});

test.each([0, 1])('handles a zero-byte inventory with pack total %i', async (packTotal) => {
  const runtime = new BackupRuntime(backupDatabase());
  runtime.configure(
    () => false,
    () => {},
  );
  const states: BackupState[] = [];
  runtime.subscribe(() => states.push(runtime.getState()));
  jest.mocked(captureResources).mockImplementation(async (_source, target) => {
    mockFileSizes.set(new File(target, 'database', 'cherry.db').uri, 0);
    return {
      paths: ['database/cherry.db'],
      counts: { sessions: 0, messages: 0, files: 0, pluginConnections: 0 },
    };
  });
  jest.mocked(hashLocalFile).mockResolvedValue('a'.repeat(64));
  jest
    .mocked(packBackup)
    .mockImplementation(async (_root, _manifest, _output, _signal, progress) => {
      progress(0, packTotal);
    });

  if (packTotal === 0) await expect(runtime.createBackup()).resolves.toHaveProperty('uri');
  else await expect(runtime.createBackup()).rejects.toMatchObject({ code: 'invalid' });

  expect(states.filter(({ phase }) => phase === 'packing')).toEqual([
    { phase: 'packing', completed: 0, total: 0 },
  ]);
  expect(states.at(-1)).toMatchObject({
    phase: packTotal === 0 ? 'exported' : 'idle',
    completed: 0,
    total: 0,
  });
});

test('cancels during inventory yield before hashing or determinate progress', async () => {
  jest.useFakeTimers();
  let sizes: jest.SpyInstance | undefined;
  try {
    const runtime = new BackupRuntime(backupDatabase());
    runtime.configure(
      () => false,
      () => {},
    );
    const states: BackupState[] = [];
    runtime.subscribe(() => states.push(runtime.getState()));
    jest.mocked(captureResources).mockImplementation(async () => {
      sizes = jest.spyOn(File.prototype, 'size', 'get');
      return {
        paths: Array.from(
          { length: 129 },
          (_, index) => `files/10000000-0000-4000-8000-${String(index).padStart(12, '0')}.png`,
        ),
        counts: { sessions: 0, messages: 0, files: 129, pluginConnections: 0 },
      };
    });
    jest.mocked(hashLocalFile).mockClear();
    jest.mocked(packBackup).mockClear();
    setTimeout(() => runtime.cancel(), 0);
    const creating = runtime.createBackup();
    const rejected = expect(creating).rejects.toMatchObject({ code: 'cancelled' });
    await jest.runAllTimersAsync();
    await rejected;
    expect(sizes).toHaveBeenCalledTimes(64);
    expect(hashLocalFile).not.toHaveBeenCalled();
    expect(packBackup).not.toHaveBeenCalled();
    expect(states.map(({ phase }) => phase)).toEqual(['capturing', 'idle']);
  } finally {
    sizes?.mockRestore();
    jest.useRealTimers();
  }
});

test.each([NaN, Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
  'rejects invalid captured size %p before hashing or determinate progress',
  async (size) => {
    const runtime = new BackupRuntime(backupDatabase());
    runtime.configure(
      () => false,
      () => {},
    );
    const states: BackupState[] = [];
    runtime.subscribe(() => states.push(runtime.getState()));
    jest.mocked(captureResources).mockImplementation(async (_source, target) => {
      mockFileSizes.set(new File(target, 'database', 'cherry.db').uri, size);
      return {
        paths: ['database/cherry.db'],
        counts: { sessions: 0, messages: 0, files: 0, pluginConnections: 0 },
      };
    });
    jest.mocked(hashLocalFile).mockClear();
    await expect(runtime.createBackup()).rejects.toMatchObject({ code: 'invalid' });
    expect(hashLocalFile).not.toHaveBeenCalled();
    expect(states.map(({ phase }) => phase)).toEqual(['capturing', 'idle']);
  },
);

test.each([false, true])(
  'reports a successful upload and attempts cleanup (cleanup fails: %s)',
  async (cleanupFails) => {
    mockSecureStore.clear();
    if (cleanupFails) {
      mockDeleteWorkDirectory.mockImplementation((uri) => {
        if (uri.includes('/cloud-export-')) throw new Error('Cleanup failed');
      });
    }
    const runtime = new BackupRuntime(backupDatabase());
    runtime.configure(
      () => false,
      () => {},
    );

    await expect(runtime.uploadBackupToCloud('webdav')).rejects.toMatchObject({
      code: 'cloud-config',
    });

    await runtime.saveWebDavConfig({
      url: 'https://dav.example.com/dav',
      username: 'alice',
      password: 'secret',
      path: '/cherry-mobile',
    });

    jest.mocked(captureResources).mockImplementation(async (_source, target) => {
      mockFileSizes.set(new File(target, 'database', 'cherry.db').uri, 1024);
      return {
        paths: ['database/cherry.db'],
        counts: { sessions: 2, messages: 5, files: 0, pluginConnections: 0 },
      };
    });
    jest.mocked(hashLocalFile).mockResolvedValue('a'.repeat(64));
    let archiveUri = '';
    jest
      .mocked(packBackup)
      .mockImplementation(async (_root, _manifest, output, _signal, progress) => {
        output.create();
        mockFileSizes.set(output.uri, 4096);
        archiveUri = output.uri;
        progress(1024, 1024);
      });

    const uploadBackup = jest.fn(
      async (
        _filename: string,
        _file: File,
        _signal: AbortSignal,
        onProgress: (sent: number, total: number) => void,
      ) => {
        onProgress(2048, 4096);
        onProgress(4096, 4096);
      },
    );
    jest.mocked(createRemoteBackupTransport).mockReturnValue({
      testConnection: jest.fn(),
      listBackups: jest.fn(),
      uploadBackup,
      downloadBackup: jest.fn(),
      deleteBackup: jest.fn(),
    });

    const states: BackupState[] = [];
    runtime.subscribe(() => states.push(runtime.getState()));

    const result = await runtime.uploadBackupToCloud('webdav');
    expect(result).toEqual({
      filename: expect.stringMatching(/^cherry-mobile-.*\.zip$/),
      bytes: 4096,
    });
    expect(uploadBackup).toHaveBeenCalledTimes(1);
    expect(mockDeleteWorkDirectory).toHaveBeenCalledWith(expect.stringContaining('/cloud-export-'));
    expect(archiveUri).toContain('cloud-export-');
    expect(states.map(({ phase }) => phase)).toEqual([
      'capturing',
      'packing',
      'packing',
      'packing',
      'uploading',
      'uploading',
      'uploading',
      'idle',
    ]);
    const settings = await runtime.getCloudSettings();
    expect(settings.webdav?.lastBackupAt).toEqual(expect.any(String));
  },
);

test('downloads and validates cloud backup for restore, rejecting invalid names and oversized archives', async () => {
  mockSecureStore.clear();
  const runtime = new BackupRuntime(backupDatabase());
  runtime.configure(
    () => false,
    () => {},
  );

  await expect(runtime.prepareRestoreFromCloud('s3', '../evil.zip')).rejects.toMatchObject({
    code: 'invalid',
  });

  await runtime.saveS3Config({
    endpoint: 'https://s3.example.com',
    region: 'us-east-1',
    bucket: 'backups',
    accessKeyId: 'ak',
    secretAccessKey: 'sk',
    root: 'cherry-mobile',
  });

  await expect(
    runtime.prepareRestoreFromCloud('s3', 'cherry-mobile-1.zip', 2 * 1024 * 1024 * 1024),
  ).rejects.toMatchObject({ code: 'too-large' });

  const downloadBackup = jest.fn(
    async (
      _filename: string,
      destination: File,
      _signal: AbortSignal,
      onProgress: (received: number, total: number) => void,
    ) => {
      onProgress(512, 1024);
      onProgress(1024, 1024);
      destination.create();
      mockFileSizes.set(destination.uri, 1024);
    },
  );
  jest.mocked(createRemoteBackupTransport).mockReturnValue({
    testConnection: jest.fn(),
    listBackups: jest.fn(),
    uploadBackup: jest.fn(),
    downloadBackup,
    deleteBackup: jest.fn(),
  });
  jest.mocked(unpackBackup).mockResolvedValue({
    product: 'cherry-mobile',
    formatVersion: 3,
    id: '10000000-0000-4000-8000-000000000001',
    createdAt: '2026-12-09T10:00:00.000Z',
    appVersion: '0.7.0',
    platform: 'ios',
    migrations: [{ when: 1789461429602, sha256: 'a'.repeat(64) }],
    counts: { sessions: 3, messages: 12, files: 1, pluginConnections: 0 },
    entries: [{ path: 'database/cherry.db', size: 512, sha256: 'a'.repeat(64) }],
  });

  const phases: BackupState['phase'][] = [];
  runtime.subscribe(() => phases.push(runtime.getState().phase));
  mockDeleteWorkDirectory.mockImplementation((uri) => {
    if (uri.includes('/cloud-download-')) throw new Error('Cleanup failed');
  });

  await runtime.prepareRestoreFromCloud('s3', 'cherry-mobile-1.zip', 1024);

  expect(mockDeleteWorkDirectory).toHaveBeenCalledWith(expect.stringContaining('/cloud-download-'));
  expect(phases).toEqual(['downloading', 'downloading', 'downloading', 'validating', 'ready']);
  expect(runtime.getState()).toMatchObject({
    phase: 'ready',
    preview: {
      id: '10000000-0000-4000-8000-000000000001',
      sessions: 3,
      messages: 12,
      files: 1,
      bytes: 1024,
    },
  });

  downloadBackup.mockRejectedValueOnce(new BackupError('cloud-auth'));
  runtime.cancel();
  await expect(
    runtime.prepareRestoreFromCloud('s3', 'cherry-mobile-1.zip', 1024),
  ).rejects.toMatchObject({ code: 'cloud-auth' });
  expect(runtime.getState()).toEqual({ phase: 'idle', completed: 0, total: 0 });
});

test('rejects list, delete, and restore using a stale destination revision', async () => {
  mockSecureStore.clear();
  const runtime = new BackupRuntime({} as DbService);
  const input = { url: 'https://dav.example.com/dav', username: 'alice', path: '/old' };
  const old = await runtime.saveWebDavConfig(input);
  const current = await runtime.saveWebDavConfig({ ...input, path: '/new' });
  const createTransport = jest.mocked(createRemoteBackupTransport);
  createTransport.mockClear();
  const filename = 'cherry-mobile-1.zip';

  await expect(runtime.listCloudBackups('webdav', undefined, old.revision)).rejects.toMatchObject({
    code: 'cloud-config',
  });
  await expect(
    runtime.deleteCloudBackup('webdav', filename, undefined, old.revision),
  ).rejects.toMatchObject({ code: 'cloud-config' });
  await expect(
    runtime.prepareRestoreFromCloud('webdav', filename, null, old.revision),
  ).rejects.toMatchObject({ code: 'cloud-config' });
  expect(createTransport).not.toHaveBeenCalled();

  const deleteBackup = jest.fn(async () => {});
  createTransport.mockReturnValue({
    testConnection: jest.fn(),
    listBackups: jest.fn(),
    uploadBackup: jest.fn(),
    downloadBackup: jest.fn(),
    deleteBackup,
  });
  await runtime.deleteCloudBackup('webdav', filename, undefined, current.revision);
  expect(deleteBackup).toHaveBeenCalledWith(filename, undefined);
});

const diskReserve = 32 * 1024 * 1024;
const archiveLimit = BACKUP_LIMITS.archiveBytes;

test.each([
  { budget: 0, reason: 'oversized', errorCode: 'disk-space' },
  { budget: 1024, reason: 'oversized', errorCode: 'disk-space' },
  { budget: archiveLimit + 1, reason: 'oversized', errorCode: 'too-large' },
  { budget: archiveLimit + 1, reason: 'disk-space', errorCode: 'disk-space' },
] as const)(
  'caps an unknown-size download at budget $budget and maps $reason to $errorCode',
  async ({ budget, reason, errorCode }) => {
    mockSecureStore.clear();
    jest.replaceProperty(Paths, 'availableDiskSpace', diskReserve + budget);
    const runtime = new BackupRuntime({} as DbService);
    const { revision } = await runtime.saveS3Config({
      endpoint: 'https://s3.example.com',
      region: 'us-east-1',
      bucket: 'backup',
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      root: '/',
    });
    const downloadBackup = jest
      .fn()
      .mockRejectedValue(new FileDownloadError('download', undefined, reason));
    jest.mocked(createRemoteBackupTransport).mockReturnValue({
      testConnection: jest.fn(),
      listBackups: jest.fn(),
      uploadBackup: jest.fn(),
      downloadBackup,
      deleteBackup: jest.fn(),
    });

    const filename = 'cherry-mobile-1.zip';
    await expect(
      runtime.prepareRestoreFromCloud('s3', filename, null, revision),
    ).rejects.toMatchObject({ code: errorCode });
    if (budget === 0) {
      expect(downloadBackup).not.toHaveBeenCalled();
    } else {
      expect(downloadBackup).toHaveBeenCalledWith(
        filename,
        expect.any(File),
        expect.any(AbortSignal),
        expect.any(Function),
        Math.min(archiveLimit, budget),
      );
    }
  },
);
