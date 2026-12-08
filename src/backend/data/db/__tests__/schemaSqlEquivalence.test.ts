import { DatabaseSync } from 'node:sqlite';

import { getTableName, is, SQL } from 'drizzle-orm';
import { CasingCache } from 'drizzle-orm/casing';
import { getTableConfig, SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';

import { applyMigrations } from '@/backend/data/services/__tests__/_testDb';

import { schema } from '../schemas';

const casing = new CasingCache('snake_case');
const dialect = new SQLiteSyncDialect({ casing: 'snake_case' });
const columnName = casing.getColumnCasing.bind(casing);
const tables = Object.values(schema).map(getTableConfig);

function sortByName<T extends { name: string }>(items: T[]): T[] {
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

type ForeignKey = {
  table: string;
  from: string[];
  to: (string | null)[];
  onDelete: string;
  onUpdate: string;
};

function sortForeignKeys(keys: ForeignKey[]): ForeignKey[] {
  return keys.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

type NamedIndex = {
  name: string;
  unique: boolean;
  columns: string[];
  descendingColumns: string[];
  predicate: string | null;
};

// 0019 and its resumable runner own these partial indexes outside the generated
// Drizzle snapshots. Declaring them there would require reconciling the existing
// indexes with Drizzle Kit's next generated migration.
const migrationOwnedIndexes: Partial<Record<string, NamedIndex[]>> = {
  agent_session_message: [
    {
      name: 'agent_session_message_reply_idx',
      unique: false,
      columns: ['session_id', 'reply_id'],
      descendingColumns: [],
      predicate: 'reply_id IS NOT NULL',
    },
    {
      name: 'agent_session_message_pending_reply_idx',
      unique: false,
      columns: ['session_id', 'reply_id', 'created_at'],
      descendingColumns: ['created_at'],
      predicate:
        "role = 'assistant' AND status IN ('pending', 'streaming') AND reply_id IS NOT NULL",
    },
  ],
  agent_session_message_part: [
    {
      name: 'agent_session_message_part_approval_requested_idx',
      unique: false,
      columns: ['session_id', 'message_id'],
      descendingColumns: [],
      predicate:
        "type = 'dynamic-tool' AND json_valid(payload) = 1\n    AND json_extract(payload, '$.state') = 'awaiting-approval'",
    },
  ],
};

function readForeignKeys(database: DatabaseSync, table: string): ForeignKey[] {
  const rows = database
    .prepare('SELECT * FROM pragma_foreign_key_list(?) ORDER BY id, seq')
    .all(table) as {
    id: number;
    table: string;
    from: string;
    to: string | null;
    on_delete: string;
    on_update: string;
  }[];
  const keys = new Map<number, ForeignKey>();
  for (const row of rows) {
    const key = keys.get(row.id) ?? {
      table: row.table,
      from: [],
      to: [],
      onDelete: row.on_delete,
      onUpdate: row.on_update,
    };
    key.from.push(row.from);
    key.to.push(row.to);
    keys.set(row.id, key);
  }
  return sortForeignKeys([...keys.values()]);
}

let sqlite: DatabaseSync;

beforeAll(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  applyMigrations(sqlite);
});

afterAll(() => sqlite.close());

test('the migrated database and Drizzle declare the same user tables', () => {
  const rows = sqlite
    .prepare(`
      SELECT master.name
      FROM sqlite_master AS master
      JOIN pragma_table_list AS tables ON tables.name = master.name AND tables.schema = 'main'
      WHERE master.type = 'table' AND tables.type = 'table'
        AND master.name NOT GLOB 'sqlite_*' AND master.name != '__drizzle_migrations'
    `)
    .all() as { name: string }[];
  expect(rows.map((row) => row.name).sort()).toEqual(tables.map((table) => table.name).sort());
});

test.each(tables)('$name has the same columns and primary key', (table) => {
  const columns = sqlite.prepare('SELECT * FROM pragma_table_info(?)').all(table.name) as {
    name: string;
    notnull: number;
    pk: number;
  }[];
  expect(
    sortByName(columns.map((column) => ({ name: column.name, notNull: !!column.notnull }))),
  ).toEqual(
    sortByName(
      table.columns.map((column) => ({ name: columnName(column), notNull: column.notNull })),
    ),
  );

  const primaryKey = [
    ...table.columns.filter((column) => column.primary),
    ...table.primaryKeys.flatMap((key) => key.columns),
  ].map(columnName);
  expect(
    columns
      .filter((column) => column.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((column) => column.name),
  ).toEqual(primaryKey);
});

test.each(tables)('$name has the same named indexes', (table) => {
  const indexes = sqlite
    .prepare(`
      SELECT indexes.name, indexes."unique", indexes.partial, master.sql
      FROM pragma_index_list(?) AS indexes
      JOIN sqlite_master AS master ON master.name = indexes.name AND master.type = 'index'
      WHERE indexes.origin = 'c'
    `)
    .all(table.name) as { name: string; unique: number; partial: number; sql: string }[];

  const actual = indexes.map((index) => {
    const columns = sqlite
      .prepare(`
        SELECT info.name, extended."desc" AS descending
        FROM pragma_index_info(?) AS info
        JOIN pragma_index_xinfo(?) AS extended USING (seqno)
        ORDER BY info.seqno
      `)
      .all(index.name, index.name);
    return {
      name: index.name,
      unique: !!index.unique,
      columns: columns.map((column) => column.name),
      descendingColumns: columns.filter((column) => column.descending).map((column) => column.name),
      predicate: index.partial ? index.sql.match(/\sWHERE\s+([\s\S]+)$/i)?.[1] : null,
    };
  });
  const expected: NamedIndex[] = [
    ...table.indexes.map(({ config }) => ({
      name: config.name,
      unique: config.unique,
      columns: config.columns.map((column) => {
        if (is(column, SQL)) throw new Error(`Index ${config.name} needs an expression comparison`);
        return columnName(column);
      }),
      descendingColumns: [],
      predicate: config.where ? dialect.sqlToQuery(config.where).sql : null,
    })),
    // Drizzle Kit emits named .unique() declarations as CREATE UNIQUE INDEX.
    ...table.uniqueConstraints.map((constraint) => {
      const name = constraint.getName();
      if (!name) throw new Error(`Unique constraint on ${table.name} must have a name`);
      return {
        name,
        unique: true,
        columns: constraint.columns.map(columnName),
        descendingColumns: [],
        predicate: null,
      };
    }),
    ...(migrationOwnedIndexes[table.name] ?? []),
  ];
  expect(sortByName(actual)).toEqual(sortByName(expected));
});

test.each(tables)('$name has the same foreign keys and referential actions', (table) => {
  const expected = table.foreignKeys.map((key) => {
    const reference = key.reference();
    return {
      table: getTableName(reference.foreignTable),
      from: reference.columns.map(columnName),
      to: reference.foreignColumns.map(columnName),
      onDelete: (key.onDelete ?? 'no action').toUpperCase(),
      onUpdate: (key.onUpdate ?? 'no action').toUpperCase(),
    };
  });
  expect(readForeignKeys(sqlite, table.name)).toEqual(sortForeignKeys(expected));
});
