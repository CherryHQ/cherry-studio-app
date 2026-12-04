import { LifecycleState } from '@/backend/core/lifecycle';

import { DbService } from '../DbService';
import { applyDatabaseMigrations } from '../migrationRunner';
import { migrations } from '../migrations';
import { hashObject } from '../seeding/hashObject';

const mockOpenDatabaseSync = jest.fn();
const mockCloseSync = jest.fn();

jest.mock('expo-sqlite', () => ({
  openDatabaseSync: (...args: unknown[]) => mockOpenDatabaseSync(...args),
}));
jest.mock('../migrationRunner', () => ({ applyDatabaseMigrations: jest.fn() }));
jest.mock('../seeding/hashObject', () => ({ hashObject: jest.fn(() => 'ddl-hash') }));
jest.mock('../seeding', () => ({ seedDatabase: jest.fn() }));
jest.mock('../customSql', () => ({
  CUSTOM_SQL_JOURNAL_KEY: 'custom-sql:agent-session-message-fts',
  backfillSearchableText: jest.fn(),
  customSqlStatements: [],
}));
jest.mock('@/backend/data/storage/storagePaths', () => ({
  assertStorageDatabaseExists: jest.fn(),
  databaseDirectory: () => 'file:///test/SQLite',
}));

describe('DbService connection lifecycle', () => {
  beforeEach(() => {
    jest.mocked(applyDatabaseMigrations).mockReset().mockResolvedValue(undefined);
    mockOpenDatabaseSync.mockReset().mockReturnValue({
      closeSync: mockCloseSync,
      execAsync: jest.fn(async () => {}),
      execSync: jest.fn(),
      getFirstSync: jest.fn(() => ({ value: JSON.stringify({ version: 'unused' }) })),
      runAsync: jest.fn(async () => ({ changes: 0, lastInsertRowId: 0 })),
      runSync: jest.fn(),
    });
    mockCloseSync.mockReset();
  });

  test('memoizes the custom DDL hash across service generations', async () => {
    await new DbService()._doInit();
    await new DbService()._doInit();

    expect(hashObject).toHaveBeenCalledTimes(1);
  });

  test('skips the migration runner when the on-disk journal covers the bundled migrations', async () => {
    const getFirstSync = jest.fn().mockReturnValueOnce({
      created_at: migrations.journal.entries.at(-1)!.when,
    });
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), getFirstSync });

    await new DbService()._doInit();

    expect(applyDatabaseMigrations).not.toHaveBeenCalled();
  });

  test.each(['stale', 'missing', 'unreadable'] as const)(
    'runs the async migration runner when the on-disk journal is %s',
    async (journal) => {
      const getFirstSync = jest.fn().mockImplementationOnce(() => {
        if (journal === 'unreadable') throw new Error('no such table: __drizzle_migrations');
        return journal === 'missing' ? null : { created_at: 1 };
      });
      mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), getFirstSync });

      const service = new DbService();
      const events: { completed: number; total: number }[] = [];
      const unsubscribe = service.subscribeMigrationProgress((progress) => events.push(progress));
      jest.mocked(applyDatabaseMigrations).mockImplementationOnce(async (_db, _bundle, options) => {
        options?.onProgress?.({ completed: 1, total: 2 });
        unsubscribe();
        options?.onProgress?.({ completed: 2, total: 2 });
      });

      await service._doInit();

      expect(applyDatabaseMigrations).toHaveBeenCalledWith(expect.anything(), migrations, {
        onProgress: expect.any(Function),
      });
      expect(events).toEqual([{ completed: 1, total: 2 }]);
    },
  );

  test('emits a done migration progress signal when migrations finish or throw', async () => {
    const getFirstSync = jest.fn().mockReturnValueOnce({ created_at: 1 });
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), getFirstSync });

    const service = new DbService();
    const events: { completed: number; total: number; done?: boolean }[] = [];
    service.subscribeMigrationProgress((progress) => events.push(progress));
    jest.mocked(applyDatabaseMigrations).mockImplementationOnce(async (_db, _bundle, options) => {
      options?.onProgress?.({ completed: 0, total: 0 });
    });

    await service._doInit();
    expect(events).toEqual([
      { completed: 0, total: 0 },
      { completed: 1, total: 1, done: true },
    ]);

    const getFirstSyncFail = jest.fn().mockReturnValueOnce({ created_at: 1 });
    mockOpenDatabaseSync.mockReturnValue({
      ...mockOpenDatabaseSync(),
      getFirstSync: getFirstSyncFail,
    });
    const failingService = new DbService();
    const failEvents: { completed: number; total: number; done?: boolean }[] = [];
    failingService.subscribeMigrationProgress((progress) => failEvents.push(progress));
    jest.mocked(applyDatabaseMigrations).mockRejectedValueOnce(new Error('SQLITE_FULL'));

    await expect(failingService._doInit()).rejects.toThrow('SQLITE_FULL');
    expect(failEvents).toEqual([{ completed: 1, total: 1, done: true }]);
  });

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

  test('runs async reads concurrently while isolating them from write transactions', async () => {
    const execAsync = jest.fn(async () => {});
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), execAsync });
    const service = new DbService();
    await service._doInit();

    const firstRead = Promise.withResolvers<void>();
    const secondRead = Promise.withResolvers<void>();
    const events: string[] = [];

    const r1 = service.withRead(async () => {
      events.push('r1:start');
      await firstRead.promise;
      events.push('r1:end');
    });
    const r2 = service.withRead(async () => {
      events.push('r2:start');
      await secondRead.promise;
      events.push('r2:end');
    });

    await Promise.resolve();
    expect(events).toEqual(['r1:start', 'r2:start']);

    const writeEntered = Promise.withResolvers<void>();
    const releaseWrite = Promise.withResolvers<void>();
    const write = service.withWriteTx(async () => {
      events.push('write:body');
      writeEntered.resolve();
      await releaseWrite.promise;
    });

    await Promise.resolve();
    expect(execAsync).not.toHaveBeenCalled();

    const queuedRead = service.withRead(async () => {
      events.push('r3:run');
    });
    await Promise.resolve();
    expect(events).not.toContain('r3:run');

    firstRead.resolve();
    secondRead.resolve();
    await Promise.all([r1, r2]);
    await writeEntered.promise;
    expect(execAsync).toHaveBeenCalledWith('BEGIN IMMEDIATE');
    expect(events).not.toContain('r3:run');

    releaseWrite.resolve();
    await Promise.all([write, queuedRead]);
    expect(execAsync).toHaveBeenCalledWith('COMMIT');
    expect(events.indexOf('write:body')).toBeLessThan(events.indexOf('r3:run'));
  });

  test('rejects parked readers cleanly when stopped during an active write transaction', async () => {
    mockOpenDatabaseSync.mockReturnValue({
      ...mockOpenDatabaseSync(),
      execAsync: jest.fn(async () => {}),
    });
    const service = new DbService();
    await service._doInit();

    const writeEntered = Promise.withResolvers<void>();
    const releaseWrite = Promise.withResolvers<void>();
    const write = service.withWriteTx(async () => {
      writeEntered.resolve();
      await releaseWrite.promise;
    });
    await writeEntered.promise;

    const parkedRead = expect(service.withRead(async () => 'unreachable')).rejects.toThrow(
      'Database service has been disposed',
    );
    const writeOutcome = expect(write).rejects.toThrow('Database service has been disposed');
    await service._doStop();
    releaseWrite.resolve();

    await Promise.all([writeOutcome, parkedRead]);
  });

  test('rejects pre-aborted and parked reads immediately without waiting for pending writes or disposal', async () => {
    mockOpenDatabaseSync.mockReturnValue({
      ...mockOpenDatabaseSync(),
      execAsync: jest.fn(async () => {}),
    });
    const service = new DbService();
    await service._doInit();

    const writeEntered = Promise.withResolvers<void>();
    const releaseWrite = Promise.withResolvers<void>();
    const write = service.withWriteTx(async () => {
      writeEntered.resolve();
      await releaseWrite.promise;
    });
    await writeEntered.promise;

    const readFn = jest.fn(async () => 'unreachable');
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(service.withRead(readFn, preAborted.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });

    const controller = new AbortController();
    const parked = service.withRead(readFn, controller.signal);
    const parkedOutcome = expect(parked).rejects.toMatchObject({ name: 'AbortError' });
    await Promise.resolve();
    controller.abort();
    await parkedOutcome;

    await service._doStop();
    releaseWrite.resolve();
    await expect(write).rejects.toThrow('Database service has been disposed');
    await expect(parked).rejects.toMatchObject({ name: 'AbortError' });
    expect(readFn).not.toHaveBeenCalled();
  });
});
