import { migrate } from 'drizzle-orm/expo-sqlite/migrator';

import { LifecycleState } from '@/backend/core/lifecycle';

import { DbService } from '../DbService';
import { migrations } from '../migrations';
import { hashObject } from '../seeding/hashObject';

const mockOpenDatabaseSync = jest.fn();
const mockCloseSync = jest.fn();

jest.mock('expo-sqlite', () => ({
  openDatabaseSync: (...args: unknown[]) => mockOpenDatabaseSync(...args),
}));
jest.mock('drizzle-orm/expo-sqlite/migrator', () => ({ migrate: jest.fn() }));
jest.mock('../seeding/hashObject', () => ({ hashObject: jest.fn(() => 'ddl-hash') }));
jest.mock('../seeding', () => ({ seedDatabase: jest.fn() }));
jest.mock('../customSql', () => ({ backfillSearchableText: jest.fn(), customSqlStatements: [] }));
jest.mock('@/backend/data/storage/storagePaths', () => ({
  assertStorageDatabaseExists: jest.fn(),
  databaseDirectory: () => 'file:///test/SQLite',
}));

describe('DbService connection lifecycle', () => {
  beforeEach(() => {
    jest.mocked(migrate).mockClear();
    mockOpenDatabaseSync.mockReset().mockReturnValue({
      closeSync: mockCloseSync,
      execSync: jest.fn(),
      getFirstSync: jest.fn(() => ({ value: JSON.stringify({ version: 'unused' }) })),
      runSync: jest.fn(),
    });
    mockCloseSync.mockReset();
  });

  test('memoizes the custom DDL hash across service generations', async () => {
    await new DbService()._doInit();
    await new DbService()._doInit();

    expect(hashObject).toHaveBeenCalledTimes(1);
  });

  test('skips the Drizzle migrator when the on-disk journal covers the bundled migrations', async () => {
    const getFirstSync = jest.fn().mockReturnValueOnce({
      created_at: migrations.journal.entries.at(-1)!.when,
    });
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), getFirstSync });

    await new DbService()._doInit();

    expect(migrate).not.toHaveBeenCalled();
  });

  test.each(['stale', 'missing', 'unreadable'] as const)(
    'runs the Drizzle migrator when the on-disk journal is %s',
    async (journal) => {
      const getFirstSync = jest.fn().mockImplementationOnce(() => {
        if (journal === 'unreadable') throw new Error('no such table: __drizzle_migrations');
        return journal === 'missing' ? null : { created_at: 1 };
      });
      mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), getFirstSync });

      await new DbService()._doInit();

      expect(migrate).toHaveBeenCalledWith(expect.anything(), migrations);
    },
  );

  test('opens without the pre-close finalize walk that double-frees FTS5 statements', async () => {
    const service = new DbService();

    await service._doInit();

    expect(mockOpenDatabaseSync).toHaveBeenCalledWith(
      'cherry.db',
      expect.objectContaining({ finalizeUnusedStatementsBeforeClosing: false }),
      'file:///test/SQLite',
    );
  });

  test('enables foreign keys even when the journal mode cannot change', async () => {
    const execSync = jest.fn((sql: string) => {
      if (sql.includes('journal_mode')) throw new Error('database is locked');
    });
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), execSync });

    await new DbService()._doInit();

    expect(execSync).toHaveBeenCalledWith('PRAGMA foreign_keys = ON');
  });

  test('fails startup when foreign keys cannot be enabled', async () => {
    const execSync = jest.fn((sql: string) => {
      if (sql.includes('foreign_keys')) throw new Error('disk I/O error');
    });
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), execSync });

    await expect(new DbService()._doInit()).rejects.toThrow('disk I/O error');
  });

  test('stops cleanly when SQLite refuses to close over unfinalized statements', async () => {
    mockCloseSync.mockImplementation(() => {
      throw new Error('unable to close due to unfinalized statements or unfinished backups');
    });
    const service = new DbService();
    await service._doInit();

    await expect(service._doStop()).resolves.toBeUndefined();

    expect(mockCloseSync).toHaveBeenCalledTimes(1);
    expect(service.state).toBe(LifecycleState.Stopped);
    expect(() => service.getSqlite()).toThrow('Database service has been disposed');
  });
});
