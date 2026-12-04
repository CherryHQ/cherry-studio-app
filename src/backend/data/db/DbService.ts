import { loggerService } from '@logger';
import { drizzle, type ExpoSQLiteDatabase } from 'drizzle-orm/expo-sqlite';
import * as SQLite from 'expo-sqlite';

import { BaseService, Injectable } from '@/backend/core/lifecycle';
import {
  assertStorageDatabaseExists,
  databaseDirectory,
} from '@/backend/data/storage/storagePaths';
import { startStartupStage } from '@/shared/core/logger/startupDiagnostics';

import { backfillSearchableText, CUSTOM_SQL_JOURNAL_KEY, customSqlStatements } from './customSql';
import { applyDatabaseMigrations, type DatabaseMigrationProgress } from './migrationRunner';
import { migrations } from './migrations';
import { type DatabaseSchema, schema } from './schemas';
import { seedDatabase } from './seeding';
import { hashObject } from './seeding/hashObject';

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

export type Database = ExpoSQLiteDatabase<DatabaseSchema>;

@Injectable('DbService')
export class DbService extends BaseService {
  private connection: { db: Database; sqlite: SQLite.SQLiteDatabase } | null = null;
  private disposed = false;
  private writeTail: Promise<void> = Promise.resolve();
  private activeReads = 0;
  private pendingWrites = 0;
  private readIdleResolvers: (() => void)[] = [];
  private readGateResolvers: (() => void)[] = [];
  private readonly migrationProgressListeners = new Set<
    (progress: DatabaseMigrationProgress) => void
  >();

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
    this.assertOpen();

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

  protected override onStop(): void {
    if (this.disposed) {
      return;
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

  getDb(): Database {
    return this.db;
  }

  getSqlite(): SQLite.SQLiteDatabase {
    return this.sqlite;
  }

  private get db(): Database {
    return this.openConnection.db;
  }

  private get sqlite(): SQLite.SQLiteDatabase {
    return this.openConnection.sqlite;
  }

  private get openConnection(): { db: Database; sqlite: SQLite.SQLiteDatabase } {
    this.assertOpen();

    if (!this.connection) {
      throw new Error('Database service has not been initialized');
    }

    return this.connection;
  }

  /**
   * Run async read-only queries with reader-writer isolation from `withWriteTx`.
   * Never call this from inside `withWriteTx` or another `withRead`; use `getSqlite()` directly there.
   */
  async withRead<TValue>(
    fn: (sqlite: SQLite.SQLiteDatabase) => Promise<TValue>,
    signal?: AbortSignal,
  ): Promise<TValue> {
    signal?.throwIfAborted();
    this.assertOpen();
    while (this.pendingWrites > 0) {
      // react-doctor-disable-next-line async-await-in-loop -- wait until queued write transactions drain
      await this.waitForReadGate(signal);
      signal?.throwIfAborted();
      this.assertOpen();
    }
    this.activeReads += 1;
    try {
      return await fn(this.sqlite);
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

  async withWriteTx<TValue>(fn: (tx: Database) => Promise<TValue>): Promise<TValue> {
    this.assertOpen();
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
      this.assertOpen();
      return await this.runExclusiveWriteTx(fn);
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
  ): Promise<TValue> {
    // Keep write transactions on the long-lived connection. Expo's
    // withExclusiveTransactionAsync opens and closes a temporary connection,
    // which can crash on physical iOS devices when FTS5 tables are present.
    await this.sqlite.execAsync('BEGIN IMMEDIATE');

    try {
      const result = await fn(this.db);
      await this.sqlite.execAsync('COMMIT');
      return result;
    } catch (error) {
      try {
        await this.sqlite.execAsync('ROLLBACK');
      } catch (rollbackError) {
        logger.warn('Failed to roll back database transaction', rollbackError as Error);
      }
      throw error;
    }
  }

  private async configurePragmas(): Promise<void> {
    // Cascades and restrictions depend on foreign keys, so a failure fails startup; the
    // performance settings below may degrade.
    this.sqlite.execSync('PRAGMA foreign_keys = ON');
    try {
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
    const version = (customSqlVersion ??= hashObject(customSqlStatements));
    if (this.readCustomSqlJournalVersion() === version) {
      return;
    }

    for (const statement of customSqlStatements) {
      // react-doctor-disable-next-line async-await-in-loop -- FTS statements must apply in order
      await this.sqlite.execAsync(statement);
    }
    // Rows indexed by an older trigger body, including restored backups, may
    // still hold source Markdown. A failure only degrades search, so startup
    // continues and the unjournaled run repeats on the next launch.
    try {
      await backfillSearchableText(this.sqlite);
    } catch (error) {
      logger.warn('Failed to backfill searchable message text', error as Error);
      return;
    }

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

  private assertOpen(): void {
    if (this.disposed) {
      throw new Error('Database service has been disposed');
    }
  }
}

function createDrizzleDatabase(sqlite: SQLite.SQLiteDatabase): Database {
  return drizzle(sqlite, { casing: 'snake_case', schema });
}
