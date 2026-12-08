import { File } from 'expo-file-system';

import { cleanupStorageAfterBoot, databaseDirectory } from '../storagePaths';

const mockDocumentUri = 'file:///data/user/0/app/files';
const mockExisting = new Set<string>();
const mockReadControl = jest.fn<string | null, []>();
const mockWriteControl = jest.fn();

jest.mock('expo-file-system', () => {
  const join = (...parts: (string | { uri: string })[]) => {
    const uri = parts
      .map((part) => (typeof part === 'string' ? part : part.uri))
      .reduce((base, part) => (base ? `${base.replace(/\/$/, '')}/${part}` : part), '');
    // Android rejects plain paths: java.lang.IllegalArgumentException: URI is not absolute.
    if (!uri.startsWith('file://')) throw new Error('URI is not absolute');
    return uri;
  };
  class MockDirectory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(...parts);
    }
    get exists() {
      return mockExisting.has(this.uri);
    }
    list() {
      return [];
    }
    delete() {
      mockExisting.delete(this.uri);
    }
  }
  class MockFile extends MockDirectory {}
  return {
    Directory: MockDirectory,
    File: MockFile,
    Paths: {
      document: new MockDirectory('file:///data/user/0/app/files'),
      cache: new MockDirectory('file:///cache'),
    },
  };
});

jest.mock('../../../../../modules/backup-storage', () => ({
  getBackupStorage: () => ({
    processId: () => '10000000-0000-4000-8000-000000000002',
    readControl: () => mockReadControl(),
    writeControl: (...args: unknown[]) => mockWriteControl(...args),
  }),
}));

beforeEach(() => {
  mockExisting.clear();
  mockReadControl
    .mockReset()
    .mockReturnValue(
      JSON.stringify({ version: 1, current: '20000000-0000-4000-8000-000000000001' }),
    );
  mockWriteControl.mockClear();
});

test.each([
  ['legacy', `${mockDocumentUri}/SQLite`],
  [
    '20000000-0000-4000-8000-000000000001',
    `${mockDocumentUri}/stores/20000000-0000-4000-8000-000000000001/database`,
  ],
])('reads the existing %s database through a file URI', (storageId, directory) => {
  mockExisting.add(`${directory}/cherry.db`);

  expect(new File(databaseDirectory(storageId), 'cherry.db').exists).toBe(true);
});

test('cleanup after a restore removes the legacy database through file URIs', () => {
  const legacyDatabase = `${mockDocumentUri}/SQLite/cherry.db`;
  const legacySsh = `${mockDocumentUri}/ssh`;
  mockExisting.add(legacyDatabase);
  mockExisting.add(legacySsh);

  expect(() => cleanupStorageAfterBoot()).not.toThrow();
  expect(mockExisting.has(legacyDatabase)).toBe(false);
  expect(mockExisting.has(legacySsh)).toBe(false);
  expect(mockWriteControl).toHaveBeenCalledTimes(1);
});

test('clean boot without stale files skips persisting cleanupProcessId', () => {
  jest.isolateModules(() => {
    const { cleanupStorageAfterBoot: freshCleanup } =
      jest.requireActual<typeof import('../storagePaths')>('../storagePaths');
    expect(() => freshCleanup()).not.toThrow();
  });
  expect(mockWriteControl).not.toHaveBeenCalled();
});

test.each(['{', 'null', '[]'])(
  'refuses corrupt storage control before opening or rewriting it (%s)',
  (raw) => {
    mockReadControl.mockReturnValue(raw);
    jest.isolateModules(() => {
      const { getStorageBoot } =
        jest.requireActual<typeof import('../storagePaths')>('../storagePaths');
      expect(getStorageBoot).toThrow(expect.objectContaining({ code: 'storage' }));
    });
    expect(mockWriteControl).not.toHaveBeenCalled();
  },
);
