import { Paths } from 'expo-file-system';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { peekDatabaseDirectory } from '@/backend/data/storage/storagePaths';

import { collectDiagnosticStorageSummary } from '../systemInfo';

const mockFiles = new Map<string, number>();

jest.mock('@/backend/data/storage/storagePaths', () => ({
  peekDatabaseDirectory: jest.fn<string | undefined, []>(() => 'file:///documents/SQLite'),
}));

jest.mock('expo-file-system', () => ({
  File: class {
    readonly uri: string;
    constructor(dir: string, name: string) {
      this.uri = `${dir}/${name}`;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    get size() {
      return mockFiles.get(this.uri) ?? 0;
    }
  },
  Paths: {
    availableDiskSpace: 3 * 1024 * 1024 * 1024,
  },
}));

beforeEach(() => {
  mockFiles.clear();
  jest.mocked(peekDatabaseDirectory).mockReturnValue('file:///documents/SQLite');
  (Paths as { availableDiskSpace: number }).availableDiskSpace = 3 * 1024 * 1024 * 1024;
});

test('buckets available disk space and SQLite/WAL file sizes without exposing exact bytes', () => {
  mockFiles.set('file:///documents/SQLite/cherry.db', 15 * 1024 * 1024);
  mockFiles.set('file:///documents/SQLite/cherry.db-wal', 256 * 1024);
  mockFiles.set('file:///documents/SQLite/pi-agent.db', 250 * 1024 * 1024);

  const summary = collectDiagnosticStorageSummary();
  expect(summary).toEqual({
    availableDiskSpaceBucket: '2GB-10GB',
    databases: {
      'cherry.db': '10MB-50MB',
      'cherry.db-wal': '<1MB',
      'pi-agent.db': '>=200MB',
      'pi-agent.db-wal': 'missing',
    },
    storageFrozen: storageMutationGate.isFrozen,
  });
});

test('degrades cleanly to unknown buckets without mutating boot state when storage boot is uninitialized', () => {
  (Paths as { availableDiskSpace: number }).availableDiskSpace = 40 * 1024 * 1024;
  jest.mocked(peekDatabaseDirectory).mockReturnValueOnce(undefined);

  expect(collectDiagnosticStorageSummary()).toEqual({
    availableDiskSpaceBucket: '<100MB',
    databases: {
      'cherry.db': 'unknown',
      'cherry.db-wal': 'unknown',
      'pi-agent.db': 'unknown',
      'pi-agent.db-wal': 'unknown',
    },
    storageFrozen: false,
  });
});
