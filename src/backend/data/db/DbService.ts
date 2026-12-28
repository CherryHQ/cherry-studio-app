import { loggerService } from '@logger';
import { drizzle, type ExpoSQLiteDatabase } from 'drizzle-orm/expo-sqlite';
import * as SQLite from 'expo-sqlite';

import { BaseService, Injectable } from '@/backend/core/lifecycle';
import {
  assertStorageDatabaseExists,
  databaseDirectory,
} from '@/backend/data/storage/storagePaths';
import { reportAppFailure } from '@/shared/core/logger/appFailureReporting';
import { startStartupStage } from '@/shared/core/logger/startupDiagnostics';
import { fnv1a32HexOfJson } from '@/shared/utils/fnv1a';

import {
  backfillSearchableText,
  CUSTOM_SQL_JOURNAL_KEY,
  customSqlStatements,
  installMessageSearch,
} from './customSql';
import { applyDatabaseMigrations, type DatabaseMigrationProgress } from './migrationRunner';
import { migrations } from './migrations';
import { type DatabaseSchema, schema } from './schemas';
import { seedDatabase } from './seeding';

const databaseName = 'cherry.db';
// app_state journal key for the custom (FTS) DDL; mirrors SeedRunner's `seed:` journal.
let customSqlVersion: string | undefined;

/**
 * Before closing, expo-sqlite by default walks `sqlite3_next_stmt` and
 * finalizes every statement on the connection. That walk cannot tell app
 * statements from the ones FTS5 owns internally, so FTS5 finalizes them a
 * second time while the connection closes — a native use-after-free that
 * killed the app on physical iOS devices. See expo/expo#38168.
 */
const openDatabaseOptions: SQLite.SQLiteOpenOptions = {
  finalizeUnusedStatementsBeforeClosing: false,
};

const logger = loggerService.withContext('DbService');
const DEFAULT_STOP_DRAIN_TIMEOUT_MS = 1000;

export type Database = ExpoSQLiteDatabase<DatabaseSchema>;
type DbConnection = { db: Database; sqlite: SQLite.SQLiteDatabase };

@Injectable('DbService')
export class DbService extends BaseService {
  private connection: DbConnection | null = null;
  private stopping = false;
  private disposed = false;
  private failure: Error | null = null;
  private writeTail: Promise<void> = Promise.resolve();
  private activeReads = 0;
  private pendingWrites = 0;
  private retryWalTruncation = false;
  private readIdleResolvers: (() => void)[] = [];
  private readGateResolvers: (() => void)[] = [];
  private readonly migrationProgressListeners = new Set<
    (progress: DatabaseMigrationProgress) => void
  >();

  constructor(private readonly stopDrainTimeoutMs = DEFAULT_STOP_DRAIN_TIMEOUT_MS) {
    super();
  }

  subscribeMigrationProgress(listener: (progress: DatabaseMigrationProgress) => void): () => void {
    this.migrationProgressListeners.add(listener);
    return () => {
      this.migrationProgressListeners.delete(listener);
    };
  }

  private emitMigrationProgress(progress: DatabaseMigrationProgress): void {
    for (const listener of this.migrationProgressListeners) {
      try {
        listener(progress);
      } catch {
        // Progress observers must not interrupt database initialization.
      }
    }
  }

  /**
   * The connection is opened here, not in the constructor.
   *
   * Construction has to stay free of resource claims for host replacement to be
   * safe: React builds the incoming generation during render, before the
   * outgoing one's cleanup runs, so a connection opened in the constructor would
   * briefly have two live handles on `cherry.db`. `application.install()`
   * serializes disposal ahead of `start()`, and this hook runs inside `start()`.
   */
  protected override async onInit(): Promise<void> {
    this.assertAcceptingWork();

    let finish = startStartupStage('startup.database.open');
    try {
      assertStorageDatabaseExists();
      const sqlite = SQLite.openDatabaseSync(
        databaseName,
        openDatabaseOptions,
        databaseDirectory(),
      );
      this.connection = { db: createDrizzleDatabase(sqlite), sqlite };
      finish();

      finish = startStartupStage('startup.database.configure');
      await this.configurePragmas();
      finish();
      finish = startStartupStage('startup.database.migrate');
      if (!this.hasCurrentMigrations()) {
        try {
          await applyDatabaseMigrations(this.sqlite, migrations, {
            onProgress: (progress) => this.emitMigrationProgress(progress),
          });
        } finally {
          this.emitMigrationProgress({ completed: 1, total: 1, done: true });
        }
      }
      finish();
      finish = startStartupStage('startup.database.custom_migrate');
      await this.runCustomMigrations();
      finish();
      finish = startStartupStage('startup.database.seed');
      await seedDatabase(this);
      finish();
    } catch (error) {
      finish('failed');
      throw error;
    }
  }

  private hasCurrentMigrations(): boolean {
    const latest = migrations.journal.entries.at(-1);
    if (!latest) return false;
    try {
      const row = this.sqlite.getFirstSync<{ created_at: number | string }>(
        'SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1',
      );
      const createdAt = row !== null ? Number(row.created_at) : Number.NaN;
      return Number.isFinite(createdAt) && createdAt >= latest.when;
    } catch {
      // A new database has no migration journal yet.
      return false;
    }
  }

  protected override async onStop(): Promise<void> {
    if (this.stopping || this.disposed) {
      return;
    }

    // Seal new admission immediately so parked readers and queued writes reject
    // instead of starting work after stop begins, while already-running queries
    // get a brief window to settle before closing SQLite.
    this.stopping = true;
    this.flushResolvers(this.readGateResolvers);

    if (this.activeReads > 0 || this.pendingWrites > 0) {
      await this.waitForInFlightDrain();
    }

    const connection = this.connection;
    this.connection = null;
    this.disposed = true;
    this.flushResolvers(this.readGateResolvers);
    this.flushResolvers(this.readIdleResolvers);
    this.migrationProgressListeners.clear();

    try {
      connection?.sqlite.closeSync();
    } catch (error) {
      // The patched Drizzle session finalizes each statement after it runs, but
      // with the pre-close walk disabled SQLite still refuses to close while
      // any statement remains (SQLITE_BUSY). Leaking one handle at teardown is
      // the accepted cost; a rejected onStop would leave the service stuck in
      // Stopping.
      logger.warn('Failed to close database connection', error as Error);
    }
  }

  private async waitForInFlightDrain(): Promise<void> {
    const drainReads =
      this.activeReads > 0
        ? new Promise<void>((resolve) => this.readIdleResolvers.push(resolve))
        : Promise.resolve();
    const drain = Promise.all([drainReads, this.writeTail]).then(() => undefined);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        logger.warn(
          `Timed out draining database operations during stop (activeReads=${this.activeReads}, pendingWrites=${this.pendingWrites})`,
        );
        resolve();
      }, this.stopDrainTimeoutMs);
    });

    try {
      await Promise.race([drain, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Native statements inside an existing transaction or read only. Standalone queries use withRead. */
  getSqlite(): SQLite.SQLiteDatabase {
    return this.sqlite;
  }

  private get sqlite(): SQLite.SQLiteDatabase {
    return this.openConnection.sqlite;
  }

  private get openConnection(): DbConnection {
    this.assertOpen();

    if (!this.connection) {
      throw new Error('Database service has not been initialized');
    }

    return this.connection;
  }

  /**
   * Run async read-only queries with reader-writer isolation from `withWriteTx`.
   * Never call this from inside `withWriteTx` or another `withRead`/`withReadDb`; use `getSqlite()` directly there.
   */
  async withRead<TValue>(
    fn: (sqlite: SQLite.SQLiteDatabase) => Promise<TValue>,
    signal?: AbortSignal,
  ): Promise<TValue> {
    return this.withReadConnection(({ sqlite }) => fn(sqlite), signal);
  }

  /**
   * Run async Drizzle read-only queries with reader-writer isolation from `withWriteTx`.
   * Never call this from inside `withWriteTx` or another `withRead`/`withReadDb`; use the
   * transaction or `db` parameter directly there.
   */
  async withReadDb<TValue>(
    fn: (db: Database) => Promise<TValue>,
    signal?: AbortSignal,
  ): Promise<TValue> {
    return this.withReadConnection(({ db }) => fn(db), signal);
  }

  private async withReadConnection<TValue>(
    fn: (connection: DbConnection) => Promise<TValue>,
    signal?: AbortSignal,
  ): Promise<TValue> {
    signal?.throwIfAborted();
    this.assertAcceptingWork();
    while (this.pendingWrites > 0) {
      // react-doctor-disable-next-line async-await-in-loop -- wait until queued write transactions drain
      await this.waitForReadGate(signal);
      signal?.throwIfAborted();
      this.assertAcceptingWork();
    }
    const connection = this.openConnection;
    this.activeReads += 1;
    try {
      return await fn(connection);
    } finally {
      this.activeReads -= 1;
      if (this.activeReads === 0) this.flushResolvers(this.readIdleResolvers);
    }
  }

  private waitForReadGate(signal?: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const wake = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        const index = this.readGateResolvers.indexOf(wake);
        if (index !== -1) this.readGateResolvers.splice(index, 1);
        try {
          signal?.throwIfAborted();
          resolve();
        } catch (error) {
          reject(error);
        }
      };
      this.readGateResolvers.push(wake);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /**
   * Detached work can wait for writes already queued to commit or roll back without taking a lock.
   * Never await this from a transaction or read callback. Later reads still need their own gate.
   */
  waitForQueuedWrites(): Promise<void> {
    return this.writeTail;
  }

  async withWriteTx<TValue>(
    fn: (tx: Database) => Promise<TValue>,
    options?: { truncateWal?: boolean },
  ): Promise<TValue> {
    this.assertAcceptingWork();
    this.pendingWrites += 1;

    const previous = this.writeTail;
    let release: () => void = () => {};
    this.writeTail = new Promise<void>((resolve) => {
      release = resolve;
    });

    try {
      await previous;
      while (this.activeReads > 0) {
        // react-doctor-disable-next-line async-await-in-loop -- wait until active async reads drain before BEGIN IMMEDIATE
        await new Promise<void>((resolve) => this.readIdleResolvers.push(resolve));
      }
      this.assertAcceptingWork();
      return await this.runExclusiveWriteTx(fn, options?.truncateWal);
    } finally {
      this.pendingWrites -= 1;
      if (this.pendingWrites === 0) this.flushResolvers(this.readGateResolvers);
      release();
    }
  }

  private flushResolvers(resolvers: (() => void)[]): void {
    if (resolvers.length === 0) return;
    const queued = resolvers.splice(0);
    for (const resolve of queued) resolve();
  }

  private async runExclusiveWriteTx<TValue>(
    fn: (tx: Database) => Promise<TValue>,
    truncateWal = false,
  ): Promise<TValue> {
    const { db, sqlite } = this.openConnection;
    // Keep write transactions on the long-lived connection. Expo's
    // withExclusiveTransactionAsync opens and closes a temporary connection,
    // which can crash on physical iOS devices when FTS5 tables are present.
    await sqlite.execAsync('BEGIN IMMEDIATE');

    try {
      const result = await fn(db);
      this.assertOpen();
      await sqlite.execAsync('COMMIT');
      return result;
    } catch (error) {
      if (this.disposed) {
        throw error;
      }
      try {
        await sqlite.execAsync('ROLLBACK');
      } catch (rollbackError) {
        // SQLite can auto-roll back a transaction (e.g. on SQLITE_NOMEM); only poison
        // when the transaction may still be active on this connection.
        if (isNoActiveTransactionRollbackError(rollbackError)) {
          throw error;
        }
        const failure = new AggregateError(
          [error, rollbackError],
          'Database transaction failed and could not be rolled back',
        );
        this.failure = failure;
        logger.error(
          'Failed to roll back database transaction; poisoning connection',
          rollbackError as Error,
          { operation: 'db.transaction.rollback_failed' },
        );
        reportAppFailure(failure, {
          module: 'DbService',
          operation: 'db.connection.poisoned',
        });
        throw failure;
      }
      throw error;
    } finally {
      // A bulk write can leave a large WAL even after rollback. Keep the write gate
      // until SQLite finishes the checkpoint on this same connection.
      if (
        (truncateWal || this.retryWalTruncation) &&
        !this.stopping &&
        !this.disposed &&
        !this.failure
      ) {
        this.retryWalTruncation = false;
        try {
          const row = await sqlite.getFirstAsync<{ busy: number }>(
            'PRAGMA wal_checkpoint(TRUNCATE)',
          );
          // A reader on another connection can pin the WAL. Retry once at the next write.
          this.retryWalTruncation = truncateWal && row?.busy === 1;
        } catch {
          // Maintenance cannot undo a commit or replace the transaction's original error.
        }
      }
    }
  }

  private async configurePragmas(): Promise<void> {
    // Cascades and restrictions depend on foreign keys, so a failure fails startup; the
    // performance settings below may degrade.
    this.sqlite.execSync('PRAGMA foreign_keys = ON');
    try {
      this.sqlite.execSync('PRAGMA busy_timeout = 5000');
      this.sqlite.execSync('PRAGMA journal_mode = WAL');
      this.sqlite.execSync('PRAGMA synchronous = NORMAL');
    } catch (error) {
      logger.warn('Failed to configure database PRAGMAs', error as Error);
    }
  }

  private async runCustomMigrations(): Promise<void> {
    // The statements DROP + CREATE triggers, i.e. they write sqlite_master on the
    // startup critical path. Journal a content hash so unchanged DDL is skipped;
    // an unreadable journal falls through to running them (today's behavior).
    const version = (customSqlVersion ??= fnv1a32HexOfJson(customSqlStatements));
    if (this.readCustomSqlJournalVersion() === version) {
      return;
    }

    const indexIsCurrent = await installMessageSearch(this.sqlite);
    // Rows indexed by an older trigger body, including restored backups, may
    // still hold source Markdown. A failure only degrades search, so startup
    // continues and the unjournaled run repeats on the next launch.
    try {
      await backfillSearchableText(this.sqlite);
    } catch (error) {
      logger.warn('Failed to backfill searchable message text', error as Error);
      return;
    }

    if (!indexIsCurrent) return;
    const now = Date.now();
    await this.sqlite.runAsync(
      `INSERT INTO app_state (key, value, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      CUSTOM_SQL_JOURNAL_KEY,
      JSON.stringify({ version }),
      'Journal for the custom FTS DDL run by DbService',
      now,
      now,
    );
  }

  private readCustomSqlJournalVersion(): string | null {
    try {
      const row = this.sqlite.getFirstSync<{ value: string }>(
        'SELECT value FROM app_state WHERE key = ?',
        CUSTOM_SQL_JOURNAL_KEY,
      );
      if (!row) {
        return null;
      }
      const parsed = JSON.parse(row.value) as { version?: string };
      return parsed.version ?? null;
    } catch (error) {
      logger.warn('Failed to read custom SQL journal; re-running custom DDL', error as Error);
      return null;
    }
  }

  private assertAcceptingWork(): void {
    if (this.stopping || this.disposed) {
      throw new Error('Database service has been disposed');
    }
    if (this.failure) {
      throw this.failure;
    }
  }

  private assertOpen(): void {
    if (this.disposed) {
      throw new Error('Database service has been disposed');
    }
    if (this.failure) {
      throw this.failure;
    }
  }
}

function isNoActiveTransactionRollbackError(error: unknown): boolean {
  const pattern = /cannot rollback\s*-\s*no transaction is active/i;
  const seen = new Set<object>();
  let current = error;
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    const { message, cause } = current as { message?: unknown; cause?: unknown };
    if (typeof message === 'string' && pattern.test(message)) return true;
    current = cause;
  }
  return typeof current === 'string' && pattern.test(current);
}

function createDrizzleDatabase(sqlite: SQLite.SQLiteDatabase): Database {
  return drizzle(sqlite, { casing: 'snake_case', schema });
}
