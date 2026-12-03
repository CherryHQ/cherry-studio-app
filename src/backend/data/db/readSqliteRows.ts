import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';

// The dialect only compiles SQL. Execution deliberately uses Expo's async API;
// Drizzle's expo-sqlite driver executes reads synchronously even when awaited.
const DIALECT = new SQLiteSyncDialect({ casing: 'snake_case' });

/** Alias keyed results to their TypeScript field names instead of SQLite column names. */
export function sqliteSelection(fields: Record<string, SQLWrapper>): SQL {
  return sql.join(
    Object.entries(fields).map(([key, field]) => sql`${field} AS ${sql.identifier(key)}`),
    sql`, `,
  );
}

type SqliteValue<T> = T extends boolean ? T | number : T extends object ? T | string : T;
export type SqliteRow<TRow> = { [Key in keyof TRow]: SqliteValue<TRow[Key]> };

export function parseSqliteJson<T>(value: T | string): T {
  return typeof value === 'string' ? (JSON.parse(value) as T) : value;
}

export async function readSqliteRows<TRow>(
  sqlite: Pick<SQLiteDatabase, 'getAllAsync'>,
  query: SQL,
  signal?: AbortSignal,
): Promise<TRow[]> {
  signal?.throwIfAborted();
  const compiled = DIALECT.sqlToQuery(query);
  // Drizzle's generic SQL type erases the SQLite bind-value types at this driver boundary.
  const rows = await sqlite.getAllAsync<TRow>(compiled.sql, compiled.params as SQLiteBindValue[]);
  signal?.throwIfAborted();
  return rows;
}
