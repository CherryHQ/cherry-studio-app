import { DatabaseSync } from 'node:sqlite';

import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import * as fc from 'fast-check';

import { fastCheckParams } from '@/shared/utils/__tests__/_fastCheck';

import { createTestDb } from '../../__tests__/_testDb';
import { applyMoves, computeNewOrderKey, insertWithOrderKey, resetOrder } from '../orderKey';

const items = sqliteTable('order_fixture', {
  id: text().primaryKey(),
  orderKey: text().notNull(),
});
const options = { pkColumn: items.id };
const operation = fc.record({
  kind: fc.constantFrom('prepend', 'append', 'insert', 'move', 'rebalance'),
  from: fc.nat(63),
  to: fc.nat(63),
});

const repeatedInsertions = [
  { kind: 'append' as const, from: 0, to: 0 },
  { kind: 'append' as const, from: 0, to: 0 },
  ...Array.from({ length: 60 }, () => ({ kind: 'insert' as const, from: 0, to: 0 })),
  { kind: 'move' as const, from: 0, to: 61 },
  { kind: 'rebalance' as const, from: 0, to: 0 },
];

test('fractional keys reflect list order through insertions, moves, and rebalancing', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    const { database } = createTestDb(sqlite);
    sqlite.exec(
      'CREATE TABLE order_fixture (id TEXT PRIMARY KEY NOT NULL, order_key TEXT NOT NULL)',
    );
    const orderedRows = sqlite.prepare(
      'SELECT id, order_key FROM order_fixture ORDER BY order_key',
    );
    const insertRow = sqlite.prepare('INSERT INTO order_fixture (id, order_key) VALUES (?, ?)');

    await fc.assert(
      fc.asyncProperty(fc.array(operation, { minLength: 1, maxLength: 64 }), async (operations) => {
        sqlite.exec('DELETE FROM order_fixture');
        const expectedOrder: string[] = [];
        for (const [step, { kind, from, to }] of operations.entries()) {
          const id = `item-${step}`;
          if (kind === 'rebalance') {
            await resetOrder(database, items, options);
          } else if (kind === 'move') {
            if (expectedOrder.length === 0) continue;
            const [movedId] = expectedOrder.splice(from % expectedOrder.length, 1);
            const destination = to % (expectedOrder.length + 1);
            const nextId = expectedOrder[destination];
            const anchor = nextId ? { before: nextId } : ({ position: 'last' } as const);
            await applyMoves(database, items, [{ id: movedId!, anchor }], options);
            expectedOrder.splice(destination, 0, movedId!);
          } else if (kind === 'insert' && expectedOrder.length >= 2) {
            const destination = 1 + (to % (expectedOrder.length - 1));
            const nextId = expectedOrder[destination]!;
            const key = await computeNewOrderKey(database, items, { before: nextId }, options);
            insertRow.run(id, key);
            expectedOrder.splice(destination, 0, id);
          } else {
            const position = kind === 'prepend' ? 'first' : 'last';
            await insertWithOrderKey(database, items, { id }, { ...options, position });
            expectedOrder.splice(position === 'first' ? 0 : expectedOrder.length, 0, id);
          }

          // The independent list model preserves every unmoved pair in its original order.
          const actual = orderedRows.all() as { id: string; order_key: string }[];
          const keys = actual.map((row) => row.order_key);
          expect(actual.map((row) => row.id)).toEqual(expectedOrder);
          expect(new Set(keys).size).toBe(expectedOrder.length);
          expect(keys.every((key, index) => index === 0 || keys[index - 1]! < key)).toBe(true);
          expect(keys.every((key) => key.length <= (kind === 'rebalance' ? 3 : 16))).toBe(true);
        }
      }),
      {
        ...fastCheckParams(30007, 80),
        examples: [[repeatedInsertions]],
      },
    );
  } finally {
    sqlite.close();
  }
});
