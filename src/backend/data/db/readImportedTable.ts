import { deserializeDatabaseAsync } from 'expo-sqlite';

/** Isolated snapshot of an imported file. No app database connection, paths, user SQL or views. */
export async function readImportedTable(
  bytes: Uint8Array,
  table: string | undefined,
  signal: AbortSignal,
  visit: (row: unknown) => void,
) {
  signal.throwIfAborted();
  const db = await deserializeDatabaseAsync(bytes, { useNewConnection: true });
  try {
    await db.execAsync(
      'PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA cell_size_check=ON;',
    );
    const entries = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM main.sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND sql LIKE 'CREATE TABLE %' ORDER BY name LIMIT 101",
    );
    const tables = entries.slice(0, 100).map((e) => e.name);
    if (table === undefined) return { tables, truncated: entries.length > 100 };
    if (!tables.includes(table)) throw new Error('Unknown table.');
    const columns = await db.getAllAsync<{ hidden: number }>(
      'SELECT hidden FROM pragma_table_xinfo(?)',
      table,
    );
    if (!columns.length || columns.length > 256 || columns.some((c) => c.hidden !== 0))
      throw new Error('Only ordinary tables are supported.');
    const name = table.replaceAll('"', '""');
    for await (const row of db.getEachAsync(`SELECT * FROM main."${name}"`)) {
      signal.throwIfAborted();
      visit(row);
    }
    return { table };
  } finally {
    await db.closeAsync();
  }
}
