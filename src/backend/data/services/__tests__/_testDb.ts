/**
 * Shared in-memory DB harness: node:sqlite over the real generated migrations
 * plus a duck-typed DbService.
 *
 * The duck `withWriteTx` replicates the REAL DbService write-tail
 * serialization (DbService.ts:68-106), not just BEGIN/COMMIT: transactional
 * post-commit contracts (e.g. the job runtime's enqueueTx) depend on write
 * transactions queuing globally, and concurrent transactions would otherwise
 * nest BEGIN IMMEDIATE and throw.
 */
import { readFileSync } from 'node:fs';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';

import { drizzle } from 'drizzle-orm/sqlite-proxy';

import type { Database, DbService } from '@/backend/data/db/DbService';
import { schema } from '@/backend/data/db/schemas';

type MigrationJournal = { entries: { tag: string }[] };

export function applyMigrations(database: DatabaseSync, start = 0, end?: number): void {
  const directory = `${process.cwd()}/migrations/sqlite-drizzle`;
  const journal = JSON.parse(
    readFileSync(`${directory}/meta/_journal.json`, 'utf8'),
  ) as MigrationJournal;
  for (const { tag } of journal.entries.slice(start, end)) {
    const migration = readFileSync(`${directory}/${tag}.sql`, 'utf8');
    for (const statement of migration.split('--> statement-breakpoint')) {
      if (statement.trim()) {
        database.exec(statement);
      }
    }
  }
}

export type TestDb = {
  database: Database;
  dbService: DbService;
  /** Makes the next withWriteTx call reject before executing (one-shot). */
  failNextWriteTx: (error: Error) => void;
  /** Fails and rolls back a future transaction after its callback succeeds. */
  failWriteTxCommit: (error: Error, successfulCommitsBeforeFailure?: number) => void;
  sqlite: DatabaseSync;
};

export function createTestDb(sqlite: DatabaseSync): TestDb {
  sqlite.exec('PRAGMA foreign_keys = ON');
  applyMigrations(sqlite);
  const database = drizzle(
    async (sql, params, method) => {
      const statement = sqlite.prepare(sql);
      if (method === 'run') {
        statement.run(...params);
        return { rows: [] };
      }
      // Preserve duplicate column names in joins; Drizzle maps columns by position.
      statement.setReturnArrays(true);
      if (method === 'get') {
        const row = statement.get(...params) as unknown as unknown[] | undefined;
        return { rows: row ?? [] };
      }
      const rows = statement.all(...params) as unknown as unknown[][];
      return { rows };
    },
    undefined as never,
    { casing: 'snake_case', schema },
  ) as unknown as Database;

  let writeTail: Promise<void> = Promise.resolve();
  let pendingFailure: Error | null = null;
  let pendingCommitFailure: { error: Error; remaining: number } | null = null;
  const withWriteTx = async <T>(fn: (tx: Database) => Promise<T>): Promise<T> => {
    const previous = writeTail;
    let release: () => void = () => {};
    writeTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      if (pendingFailure) {
        const failure = pendingFailure;
        pendingFailure = null;
        throw failure;
      }
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(database);
        if (pendingCommitFailure) {
          if (pendingCommitFailure.remaining === 0) {
            const failure = pendingCommitFailure.error;
            pendingCommitFailure = null;
            throw failure;
          }
          pendingCommitFailure.remaining -= 1;
        }
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    } finally {
      release();
    }
  };

  const dbService = {
    getDb: () => database,
    getSqlite: () => ({
      getAllAsync: async (sql: string, params: SQLInputValue[]) =>
        sqlite.prepare(sql).all(...params),
    }),
    withRead: async <TValue>(fn: (reader: unknown) => Promise<TValue>) => fn(dbService.getSqlite()),
    withReadDb: async <TValue>(fn: (db: Database) => Promise<TValue>) => fn(database),
    waitForQueuedWrites: () => writeTail,
    withWriteTx,
  } as unknown as DbService;
  return {
    database,
    dbService,
    failNextWriteTx: (error) => {
      pendingFailure = error;
    },
    failWriteTxCommit: (error, successfulCommitsBeforeFailure = 0) => {
      pendingCommitFailure = { error, remaining: successfulCommitsBeforeFailure };
    },
    sqlite,
  };
}

/** Store protocol fixtures in the current schema, including intentionally malformed payloads. */
export function replaceMessageParts(
  sqlite: DatabaseSync,
  messageId: string,
  parts: readonly unknown[],
): void {
  sqlite.prepare('DELETE FROM agent_session_message_part WHERE message_id = ?').run(messageId);
  const insert = sqlite.prepare(`
    INSERT INTO agent_session_message_part
      (id, message_id, session_id, seq, type, payload, created_at, updated_at)
    SELECT lower(hex(randomblob(16))), id, session_id, ?, ?, ?, created_at, updated_at
    FROM agent_session_message WHERE id = ?
  `);
  for (const [index, part] of parts.entries()) {
    const type =
      typeof part === 'object' && part !== null && 'type' in part && typeof part.type === 'string'
        ? part.type
        : '';
    insert.run(index, type, JSON.stringify(part), messageId);
  }
}
