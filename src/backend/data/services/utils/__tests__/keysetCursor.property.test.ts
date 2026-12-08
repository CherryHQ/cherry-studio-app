import { DatabaseSync } from 'node:sqlite';

import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import * as fc from 'fast-check';

import { fastCheckParams } from '@/shared/utils/__tests__/_fastCheck';

import { createTestDb, type TestDb } from '../../__tests__/_testDb';
import {
  asNumericKey,
  decodeListCursor,
  encodeCursor,
  keysetOrdering,
  parseCursor,
} from '../keysetCursor';

const propertyOptions = fastCheckParams(342019, 80);
const unicode = fc.string({ unit: 'binary', minLength: 1, maxLength: 24 });
const cursorId = fc.tuple(unicode, unicode).map(([left, right]) => `${left}:${right}`);
const asStringKey = (key: string) => key;

test('finite numeric cursor keys and colon-containing IDs round-trip', () => {
  fc.assert(
    fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), cursorId, (key, id) => {
      const raw = encodeCursor(key, id);
      // The wire format uses String(number), so negative zero is canonicalized to positive zero.
      const expected = { key: Object.is(key, -0) ? 0 : key, id };
      expect(parseCursor(raw, asNumericKey)).toEqual(expected);
      expect(decodeListCursor(raw, asNumericKey, 'property-test')).toEqual(expected);
    }),
    {
      ...propertyOptions,
      examples: [
        [-0, 'zero:id'],
        [0, 'zero:id'],
        [-1.25, 'negative:decimal'],
      ],
    },
  );
});

test('Unicode string cursor keys and colon-containing IDs round-trip', () => {
  fc.assert(
    fc.property(unicode, cursorId, (key, id) => {
      const raw = encodeCursor(key, id);
      expect(parseCursor(raw, asStringKey)).toEqual({ key, id });
      expect(decodeListCursor(raw, asStringKey, 'property-test')).toEqual({ key, id });
    }),
    { ...propertyOptions, examples: [['路径:/💬%:例', 'id:二:🐈']] },
  );
});

test('rejects malformed percent escapes without throwing for either key type', () => {
  const malformed = fc.constantFrom('%', '%F', '%G0', '%C3%28', '%ED%A0%80', '%F0%9F');
  fc.assert(
    fc.property(unicode, malformed, cursorId, (prefix, escape, id) => {
      const raw = `${encodeURIComponent(prefix)}${escape}:${id}`;
      expect(parseCursor(raw, asNumericKey)).toBeNull();
      expect(parseCursor(raw, asStringKey)).toBeNull();
    }),
    propertyOptions,
  );
  fc.assert(
    fc.property(fc.string({ unit: 'binary', maxLength: 64 }), (raw) => {
      expect(() => parseCursor(raw, asNumericKey)).not.toThrow();
      expect(() => parseCursor(raw, asStringKey)).not.toThrow();
    }),
    propertyOptions,
  );
});

test('a whitespace-only numeric cursor falls back to the first page', () => {
  expect(asNumericKey(' \t\n')).toBeNull();
  expect(parseCursor('%20:row:1', asNumericKey)).toBeNull();
  expect(decodeListCursor('%20:row:1', asNumericKey, 'property-test')).toBeNull();
  expect(decodeListCursor(undefined, asNumericKey, 'property-test')).toBeNull();
});

const rows = sqliteTable('keyset_fixture', {
  id: text().primaryKey(),
  key: integer('sort_key').notNull(),
});
type Row = typeof rows.$inferSelect;

const directions = ['asc', 'desc'] as const;
const directionPairs = directions.flatMap((major) => directions.map((tie) => ({ major, tie })));

let sqlite: DatabaseSync;
let database: TestDb['database'];
let insert: ReturnType<DatabaseSync['prepare']>;

beforeAll(() => {
  sqlite = new DatabaseSync(':memory:');
  ({ database } = createTestDb(sqlite));
  sqlite.exec(
    'CREATE TABLE keyset_fixture (id TEXT PRIMARY KEY NOT NULL, sort_key INTEGER NOT NULL)',
  );
  insert = sqlite.prepare('INSERT INTO keyset_fixture (id, sort_key) VALUES (?, ?)');
});

afterAll(() => {
  sqlite.close();
});

test.each(directionPairs)(
  'SQLite keyset pages match ORDER BY $major, $tie',
  async ({ major, tie }) => {
    const fullOrder = sqlite.prepare(
      `SELECT id, sort_key AS key FROM keyset_fixture ORDER BY sort_key ${major}, id ${tie}`,
    );
    const ordering = keysetOrdering(rows.key, rows.id, { major, tie });
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: -2, max: 2 }), { minLength: 8, maxLength: 35 }),
        fc.integer({ min: 1, max: 12 }),
        async (keys, pageSize) => {
          sqlite.exec('DELETE FROM keyset_fixture');
          for (const [index, key] of keys.entries()) insert.run(`id:${index}`, key);
          const expected = fullOrder.all();
          const pages: Row[] = [];
          let cursor: Row | null = null;

          // Even a broken cursor predicate has a finite number of attempts.
          for (let pageIndex = 0; pageIndex <= keys.length; pageIndex++) {
            const page: Row[] = await database
              .select()
              .from(rows)
              .where(cursor ? ordering.where(cursor) : undefined)
              .orderBy(...ordering.orderBy)
              .limit(pageSize);
            if (page.length === 0) break;
            pages.push(...page);
            const last = page.at(-1)!;
            cursor = decodeListCursor(
              encodeCursor(last.key, last.id),
              asNumericKey,
              'property-test',
            );
            expect(cursor).not.toBeNull();
          }

          expect(pages).toEqual(expected);
          expect(new Set(pages.map((row) => row.id)).size).toBe(expected.length);
        },
      ),
      { ...fastCheckParams(342019, 60), examples: [[Array<number>(12).fill(0), 1]] },
    );
  },
);
