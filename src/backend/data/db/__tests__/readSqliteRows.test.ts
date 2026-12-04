import { sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { createSqliteRowDecoder, readSqliteRows } from '../readSqliteRows';

const exampleTable = sqliteTable('example', {
  id: text().notNull(),
  count: integer().notNull(),
  enabled: integer({ mode: 'boolean' }).notNull(),
  hidden: integer({ mode: 'boolean' }).notNull(),
  options: text({ mode: 'json' }).$type<{ names: string[] }>(),
  nullableBoolean: integer({ mode: 'boolean' }),
  nullableJson: text({ mode: 'json' }).$type<string[]>(),
});
const decodeRow = createSqliteRowDecoder(exampleTable);

test('decodes SQLite driver values using the selected column mappings', () => {
  const row = {
    id: 'plain',
    count: 5,
    enabled: 1,
    hidden: 0,
    options: '{"names":["a"]}',
    nullableBoolean: null,
    nullableJson: null,
  };
  expect(decodeRow(row)).toEqual({
    ...row,
    enabled: true,
    hidden: false,
    options: { names: ['a'] },
  });
  expect(row.options).toBe('{"names":["a"]}');
  expect(decodeRow({ ...row, nullableJson: undefined }).nullableJson).toBeUndefined();
});

describe('asynchronous search reads', () => {
  test('passes bound values to the native async reader', async () => {
    const getAllAsync = jest.fn().mockResolvedValue([{ id: 'message-1' }]);
    await expect(
      readSqliteRows({ getAllAsync }, sql`SELECT id FROM messages WHERE text = ${"a'b"}`),
    ).resolves.toEqual([{ id: 'message-1' }]);
    expect(getAllAsync).toHaveBeenCalledWith('SELECT id FROM messages WHERE text = ?', ["a'b"]);
  });

  test('does not issue a cancelled read', async () => {
    const controller = new AbortController();
    const getAllAsync = jest.fn();
    controller.abort();
    await expect(
      readSqliteRows({ getAllAsync }, sql`SELECT 1`, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(getAllAsync).not.toHaveBeenCalled();
  });

  test('discards a result cancelled while the native statement was running', async () => {
    const controller = new AbortController();
    const getAllAsync = jest.fn(async () => {
      controller.abort();
      return [];
    });
    await expect(
      readSqliteRows({ getAllAsync }, sql`SELECT 1`, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});
