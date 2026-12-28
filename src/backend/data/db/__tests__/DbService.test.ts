import { installLogWriter, type LogRecord } from '@logger';

import { LifecycleState } from '@/backend/core/lifecycle';
import { installAppFailureReporter } from '@/shared/core/logger/appFailureReporting';
import { fnv1a32HexOfJson } from '@/shared/utils/fnv1a';

import { CUSTOM_SQL_JOURNAL_KEY, installMessageSearch } from '../customSql';
import { DbService } from '../DbService';
import { applyDatabaseMigrations } from '../migrationRunner';
import { migrations } from '../migrations';

const mockOpenDatabaseSync = jest.fn();
const mockCloseSync = jest.fn();

jest.mock('expo-sqlite', () => ({
  openDatabaseSync: (...args: unknown[]) => mockOpenDatabaseSync(...args),
}));
jest.mock('../migrationRunner', () => ({ applyDatabaseMigrations: jest.fn() }));
jest.mock('@/shared/utils/fnv1a', () => ({ fnv1a32HexOfJson: jest.fn(() => 'ddl-hash') }));
jest.mock('../seeding', () => ({ seedDatabase: jest.fn() }));
jest.mock('../customSql', () => ({
  CUSTOM_SQL_JOURNAL_KEY: 'custom-sql:agent-session-message-fts',
  backfillSearchableText: jest.fn(),
  customSqlStatements: [],
  installMessageSearch: jest.fn(),
}));
jest.mock('@/backend/data/storage/storagePaths', () => ({
  assertStorageDatabaseExists: jest.fn(),
  databaseDirectory: () => 'file:///test/SQLite',
}));

describe('DbService connection lifecycle', () => {
  beforeEach(() => {
    jest.mocked(installMessageSearch).mockReset().mockResolvedValue(true);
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

    expect(fnv1a32HexOfJson).toHaveBeenCalledTimes(1);
  });

  test('only journals a completed search upgrade and skips it on subsequent launches', async () => {
    const sqlite = mockOpenDatabaseSync();
    jest.mocked(installMessageSearch).mockResolvedValueOnce(false);
    await new DbService()._doInit();
    expect(sqlite.runAsync).not.toHaveBeenCalled();
    await new DbService()._doInit();
    expect(sqlite.runAsync).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO app_state'),
      CUSTOM_SQL_JOURNAL_KEY,
      JSON.stringify({ version: 'ddl-hash' }),
      expect.any(String),
      expect.any(Number),
      expect.any(Number),
    );
    sqlite.getFirstSync.mockReturnValue({ value: JSON.stringify({ version: 'ddl-hash' }) });
    await new DbService()._doInit();
    expect(installMessageSearch).toHaveBeenCalledTimes(2);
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

  test('records database stages in order without forcing log writes during startup', async () => {
    const stages: string[] = [];
    const writer = Object.assign(
      (record: LogRecord) => {
        if (record.module === 'Startup') stages.push(`${record.operation}:${record.outcome}`);
      },
      { flush: jest.fn() },
    );
    const dispose = installLogWriter(writer);
    try {
      await new DbService()._doInit();

      expect(stages).toEqual(
        ['open', 'configure', 'migrate', 'custom_migrate', 'seed'].flatMap((stage) => [
          `startup.database.${stage}:started`,
          `startup.database.${stage}:completed`,
        ]),
      );
      expect(writer.flush).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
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

  test('sets a five-second busy timeout when opening the primary database', async () => {
    const execSync = jest.fn();
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), execSync });

    await new DbService()._doInit();

    expect(execSync).toHaveBeenCalledWith('PRAGMA busy_timeout = 5000');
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
    const service = new DbService(25);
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
    const service = new DbService(25);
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

  test('truncates the WAL after a bulk commit before admitting the next read or write', async () => {
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const events: string[] = [];
    const getFirstAsync = jest.fn(async (sql: string) => {
      events.push(sql);
      entered.resolve();
      await resume.promise;
      return { busy: 0 };
    });
    const execAsync = async (sql: string) => {
      events.push(sql);
    };
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), execAsync, getFirstAsync });
    const service = new DbService();
    await service._doInit();

    const write = service.withWriteTx(async () => 'saved', { truncateWal: true });
    await entered.promise;
    const read = service.withRead(async () => events.push('read'));
    const next = service.withWriteTx(async () => events.push('write'));
    await Promise.resolve();
    expect(events).toEqual(['BEGIN IMMEDIATE', 'COMMIT', 'PRAGMA wal_checkpoint(TRUNCATE)']);
    resume.resolve();
    await expect(write).resolves.toBe('saved');
    await Promise.all([read, next]);
    expect(events.slice(3)).toEqual(['BEGIN IMMEDIATE', 'write', 'COMMIT', 'read']);
    expect(getFirstAsync).toHaveBeenCalledTimes(1);
  });

  test('retries a busy checkpoint once after the next transaction without changing normal writes', async () => {
    const getFirstAsync = jest.fn().mockResolvedValue({ busy: 1 });
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), getFirstAsync });
    const service = new DbService();
    await service._doInit();
    await service.withWriteTx(async () => {});
    expect(getFirstAsync).not.toHaveBeenCalled();
    await service.withWriteTx(async () => {}, { truncateWal: true });
    expect(getFirstAsync).toHaveBeenCalledTimes(1);
    await service.withWriteTx(async () => {});
    await service.withWriteTx(async () => {});
    expect(getFirstAsync).toHaveBeenCalledTimes(2);
  });

  test('checkpoint failures preserve both committed results and the original rollback error', async () => {
    const events: string[] = [];
    const getFirstAsync = async (sql: string) => {
      events.push(sql);
      throw new Error('checkpoint failed');
    };
    const execAsync = async (sql: string) => {
      events.push(sql);
    };
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), execAsync, getFirstAsync });
    const service = new DbService();
    await service._doInit();
    await expect(service.withWriteTx(async () => 42, { truncateWal: true })).resolves.toBe(42);
    const failure = new Error('cancelled');
    await expect(
      service.withWriteTx(
        async () => {
          throw failure;
        },
        { truncateWal: true },
      ),
    ).rejects.toBe(failure);
    expect(events).toEqual([
      'BEGIN IMMEDIATE',
      'COMMIT',
      'PRAGMA wal_checkpoint(TRUNCATE)',
      'BEGIN IMMEDIATE',
      'ROLLBACK',
      'PRAGMA wal_checkpoint(TRUNCATE)',
    ]);
  });

  test('poisons the connection when ROLLBACK fails so subsequent operations cannot corrupt transactions', async () => {
    const rollbackError = new Error('disk I/O error during rollback');
    const execAsync = jest.fn(async (sql: string) => {
      if (sql === 'ROLLBACK') throw rollbackError;
    });
    const getFirstAsync = jest.fn();
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), execAsync, getFirstAsync });
    const service = new DbService();
    await service._doInit();
    const reported = jest.fn();
    const removeReporter = installAppFailureReporter(reported);
    try {
      const txFailure = new Error('constraint failed');
      const firstWrite = service.withWriteTx(
        async () => {
          throw txFailure;
        },
        { truncateWal: true },
      );
      const queuedWrite = service.withWriteTx(async () => 'never-runs');

      await expect(firstWrite).rejects.toThrow(
        'Database transaction failed and could not be rolled back',
      );
      await expect(queuedWrite).rejects.toThrow(
        'Database transaction failed and could not be rolled back',
      );
      await expect(service.withWriteTx(async () => 'never-runs')).rejects.toThrow(
        'Database transaction failed and could not be rolled back',
      );
      await expect(service.withRead(async () => 'never-runs')).rejects.toThrow(
        'Database transaction failed and could not be rolled back',
      );
      await expect(service.withReadDb(async () => 'never-runs')).rejects.toThrow(
        'Database transaction failed and could not be rolled back',
      );
      expect(() => service.getSqlite()).toThrow(
        'Database transaction failed and could not be rolled back',
      );
      expect(reported).toHaveBeenCalledTimes(1);
      expect(reported).toHaveBeenCalledWith(expect.any(AggregateError), {
        module: 'DbService',
        operation: 'db.connection.poisoned',
      });
      // BEGIN IMMEDIATE was called only once — never retried on the poisoned connection.
      expect(execAsync.mock.calls.filter(([sql]) => sql === 'BEGIN IMMEDIATE')).toHaveLength(1);
      expect(getFirstAsync).not.toHaveBeenCalled();

      // Stopping a poisoned service still closes the underlying connection cleanly.
      await expect(service._doStop()).resolves.toBeUndefined();
      expect(mockCloseSync).toHaveBeenCalledTimes(1);
    } finally {
      removeReporter();
    }
  });

  test('does not poison the connection when SQLite already auto-rolled back the transaction', async () => {
    let failRollback = true;
    const execAsync = jest.fn(async (sql: string) => {
      if (sql === 'ROLLBACK' && failRollback) {
        failRollback = false;
        throw new Error('cannot rollback - no transaction is active');
      }
    });
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), execAsync });
    const service = new DbService();
    await service._doInit();

    await expect(
      service.withWriteTx(async () => {
        throw new Error('out of memory');
      }),
    ).rejects.toThrow('out of memory');

    await expect(service.withWriteTx(async () => 'recovered')).resolves.toBe('recovered');
  });

  test('detached work waits for queued writes through rollback without taking another lock', async () => {
    const events: string[] = [];
    const execAsync = async (sql: string) => {
      events.push(sql);
    };
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), execAsync });
    const service = new DbService();
    await service._doInit();
    const first = service.withWriteTx(async () => {
      throw new Error('rollback');
    });
    const waiting = service.waitForQueuedWrites().then(() => events.push('settled'));
    const later = service.withWriteTx(async () => {});

    await Promise.all([expect(first).rejects.toThrow('rollback'), waiting, later]);
    expect(events).toEqual(['BEGIN IMMEDIATE', 'ROLLBACK', 'settled', 'BEGIN IMMEDIATE', 'COMMIT']);
  });

  test('gates Drizzle reads through withReadDb with the same reader-writer isolation as withRead', async () => {
    const execAsync = jest.fn(async () => {});
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), execAsync });
    const service = new DbService();
    await service._doInit();

    const releaseRead = Promise.withResolvers<void>();
    const events: string[] = [];
    let receivedDb: unknown;

    const read = service.withReadDb(async (db) => {
      receivedDb = db;
      events.push('readDb:start');
      await releaseRead.promise;
      events.push('readDb:end');
      return 'ok';
    });
    await Promise.resolve();
    expect(receivedDb).toBeDefined();

    const write = service.withWriteTx(async (tx) => {
      expect(tx).toBe(receivedDb);
      events.push('write:run');
    });
    const queuedRead = service.withReadDb(async () => {
      events.push('readDb2:run');
    });

    await Promise.resolve();
    expect(events).toEqual(['readDb:start']);

    releaseRead.resolve();
    await Promise.all([read, write, queuedRead]);
    expect(events).toEqual(['readDb:start', 'readDb:end', 'write:run', 'readDb2:run']);
  });

  test('drains in-flight reads and writes before closing SQLite during stop', async () => {
    const execAsync = jest.fn(async () => {});
    mockOpenDatabaseSync.mockReturnValue({ ...mockOpenDatabaseSync(), execAsync });
    const service = new DbService(500);
    await service._doInit();

    const writeEntered = Promise.withResolvers<void>();
    const releaseWrite = Promise.withResolvers<void>();
    const write = service.withWriteTx(async () => {
      writeEntered.resolve();
      await releaseWrite.promise;
      return 'committed';
    });
    await writeEntered.promise;

    const stopPromise = service._doStop();
    await Promise.resolve();

    // Connection has not closed yet while the active write is draining,
    // and new work is rejected immediately.
    expect(mockCloseSync).not.toHaveBeenCalled();
    await expect(service.withReadDb(async () => 'nope')).rejects.toThrow(
      'Database service has been disposed',
    );

    releaseWrite.resolve();
    await expect(write).resolves.toBe('committed');
    await stopPromise;
    expect(execAsync).toHaveBeenCalledWith('COMMIT');
    expect(mockCloseSync).toHaveBeenCalledTimes(1);
    expect(service.state).toBe(LifecycleState.Stopped);
  });
});
