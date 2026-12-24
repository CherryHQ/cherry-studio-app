import { loggerService } from '@logger';
import type { SQLiteDatabase } from 'expo-sqlite';

import { toSearchableText } from '@/backend/data/services/utils/searchSnippet';

import { AGENT_SESSION_MESSAGE_FTS_STATEMENTS } from './schemas';

export const CUSTOM_SQL_JOURNAL_KEY = 'custom-sql:agent-session-message-fts';
export const customSqlStatements: string[] = [...AGENT_SESSION_MESSAGE_FTS_STATEMENTS];

const SEARCHABLE_TEXT_BACKFILL_BATCH_SIZE = 200;
const logger = loggerService.withContext('DbService');

export async function checkpointWal(db: Pick<SQLiteDatabase, 'execAsync'>): Promise<void> {
  try {
    await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // A failed checkpoint must not change the migration outcome.
  }
}

export async function runSqliteTransaction(
  sqlite: Pick<SQLiteDatabase, 'execAsync'>,
  fn: () => Promise<void>,
): Promise<void> {
  await sqlite.execAsync('BEGIN IMMEDIATE');
  try {
    await fn();
    await sqlite.execAsync('COMMIT');
  } catch (error) {
    try {
      await sqlite.execAsync('ROLLBACK');
    } catch {
      // SQLite may have already aborted the active transaction (e.g. SQLITE_FULL/NOMEM).
    }
    throw error;
  }
}

/** A false result keeps a working legacy index and leaves the upgrade unjournaled. */
export async function installMessageSearch(
  db: Pick<SQLiteDatabase, 'execAsync' | 'getFirstAsync'>,
): Promise<boolean> {
  const table = await db.getFirstAsync<{ sql: string }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'agent_session_message_fts'",
  );
  const install = async () => {
    for (const statement of customSqlStatements) {
      // react-doctor-disable-next-line async-await-in-loop -- install the virtual table before its triggers
      await db.execAsync(statement);
    }
  };
  if (table && /\bdetail\s*=\s*none\b/i.test(table.sql)) {
    // A changed trigger or a missing journal does not require rebuilding the index again.
    await runSqliteTransaction(db, install);
    return true;
  }

  try {
    await runSqliteTransaction(db, async () => {
      // IF NOT EXISTS cannot change the options of an existing FTS5 table.
      if (table) await db.execAsync('DROP TABLE agent_session_message_fts');
      await install();
      // A database missing its insert trigger can have unassigned search IDs.
      // Preserve every assigned ID, even when a row's physical rowid has changed.
      await db.execAsync(`UPDATE agent_session_message
        SET fts_rowid = rowid + (SELECT COALESCE(MAX(fts_rowid), 0) FROM agent_session_message)
        WHERE fts_rowid IS NULL`);
      await db.execAsync(
        "INSERT INTO agent_session_message_fts(agent_session_message_fts) VALUES ('rebuild')",
      );
    });
    return true;
  } catch (error) {
    if (!table) throw error;
    // Rollback restores the old index. Refresh its triggers as a previous schema
    // migration may have removed the legacy UPDATE OF data trigger.
    await runSqliteTransaction(db, install);
    logger.warn('Failed to compact message search index', error as Error);
    return false;
  } finally {
    // A restored database with existing messages may also have had no index at all.
    await checkpointWal(db);
  }
}

/**
 * Rewrites settled rows whose `searchable_text` may still hold source Markdown
 * as visible plain text; the update trigger re-indexes each changed row. Text
 * without any Markdown marker is already plain, so only marked rows are read.
 * Runs in small committed batches so the JS thread and WAL stay bounded;
 * recomputing from stored text parts makes repeated or resumed runs idempotent.
 */
export async function backfillSearchableText(
  sqlite: Pick<SQLiteDatabase, 'execAsync' | 'getAllAsync' | 'runAsync'>,
): Promise<void> {
  const markerCondition = ['*', '[', '<', '#', '`', '~', '\r']
    .map(() => 'instr(searchable_text, ?) > 0')
    .join(' OR ');
  let afterRowid = 0;

  for (;;) {
    // react-doctor-disable-next-line async-await-in-loop -- paginated rowid batches keep transactions small and resumable
    const rows = await sqlite.getAllAsync<{ id: string; rowid: number; searchableText: string }>(
      `SELECT rowid, id, searchable_text AS searchableText FROM agent_session_message
       WHERE rowid > ? AND status NOT IN ('pending', 'streaming') AND (${markerCondition})
       ORDER BY rowid LIMIT ?`,
      afterRowid,
      '*',
      '[',
      '<',
      '#',
      '`',
      '~',
      '\r',
      SEARCHABLE_TEXT_BACKFILL_BATCH_SIZE,
    );
    if (rows.length === 0) break;

    const placeholders = rows.map(() => '?').join(', ');
    // react-doctor-disable-next-line async-await-in-loop -- reads parts per batch sequentially with pagination
    const partRows = await sqlite.getAllAsync<{ messageId: string; payload: string }>(
      `SELECT message_id AS messageId, payload FROM agent_session_message_part
       WHERE message_id IN (${placeholders}) AND type = 'text'
       ORDER BY message_id, seq`,
      ...rows.map((row) => row.id),
    );
    const partsByMessage = new Map<string, { payload: string }[]>();
    for (const part of partRows) {
      const list = partsByMessage.get(part.messageId);
      if (list) list.push(part);
      else partsByMessage.set(part.messageId, [part]);
    }

    const updates: { rowid: number; searchableText: string }[] = [];
    for (const row of rows) {
      const searchableText = readSearchableText(partsByMessage.get(row.id) ?? []);
      if (searchableText !== undefined && searchableText !== row.searchableText) {
        updates.push({ rowid: row.rowid, searchableText });
      }
    }

    if (updates.length > 0) {
      // react-doctor-disable-next-line async-await-in-loop -- commit each batch separately to bound WAL growth
      await runSqliteTransaction(sqlite, async () => {
        for (const update of updates) {
          // react-doctor-disable-next-line async-await-in-loop -- sequential SQLite writes within one transaction
          await sqlite.runAsync(
            'UPDATE agent_session_message SET searchable_text = ? WHERE rowid = ?',
            update.searchableText,
            update.rowid,
          );
        }
      });
    }

    if (rows.length < SEARCHABLE_TEXT_BACKFILL_BATCH_SIZE) break;
    afterRowid = rows[rows.length - 1]!.rowid;
  }
}

/** Unreadable data keeps its current value instead of failing startup. */
function readSearchableText(rows: { payload: string }[]): string | undefined {
  if (rows.length === 0) return undefined;
  try {
    const parts = rows.map(({ payload }) => JSON.parse(payload));
    return toSearchableText(
      parts.filter((part) => part?.type === 'text' && typeof part.text === 'string'),
    );
  } catch {
    return undefined;
  }
}
