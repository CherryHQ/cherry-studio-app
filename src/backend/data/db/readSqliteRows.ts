import {
  Column,
  getTableColumns,
  type InferSelectModel,
  type SQL,
  type SQLWrapper,
  sql,
  type Table,
} from 'drizzle-orm';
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

/** Decode aliased native rows with the same column mapping as a Drizzle select. */
export function createSqliteRowDecoder<TTable extends Table>(table: TTable) {
  const mappedColumns = Object.entries(getTableColumns(table)).filter(
    ([, column]) => column.mapFromDriverValue !== Column.prototype.mapFromDriverValue,
  );
  return (row: Record<string, unknown>): InferSelectModel<TTable> => {
    const decoded = { ...row };
    for (const [key, column] of mappedColumns) {
      const value = row[key];
      if (value !== null && value !== undefined) decoded[key] = column.mapFromDriverValue(value);
    }
    return decoded as InferSelectModel<TTable>;
  };
}

export async function readSqliteRows<TRow = Record<string, unknown>>(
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
