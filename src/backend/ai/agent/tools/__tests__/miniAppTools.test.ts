import { DatabaseSync } from 'node:sqlite';

import { createTestDb } from '@/backend/data/services/__tests__/_testDb';
import { createMiniAppsModule } from '@/backend/services/miniApps';
import {
  MiniAppMutationToolResultSchema,
  MiniAppUndoToolResultSchema,
} from '@/shared/contracts/miniApps';

import { createMiniAppTools } from '../miniAppTools';
import { assertPortableToolSchema } from '../runtimeToolSchema';

function createToolsHarness() {
  const sqlite = new DatabaseSync(':memory:');
  const { dbService } = createTestDb(sqlite);
  let tick = 1_700_000_000_000;
  let seq = 0;

  const miniApps = createMiniAppsModule({
    db: dbService,
    files: {
      resolve: async () => null,
      readText: async () => '',
    },
    now: () => {
      tick += 10;
      return tick;
    },
    createId: () => {
      seq += 1;
      return `tool-id-${seq}`;
    },
  });

  const tools = Object.fromEntries(
    createMiniAppTools(miniApps).map((tool) => [tool.providerName, tool]),
  );

  return { sqlite, miniApps, tools };
}

const SIGNAL = new AbortController().signal;

describe('Mini App built-in Agent tools', () => {
  test('exports 4 tools with portable JSON schemas', () => {
    const { sqlite, tools } = createToolsHarness();
    try {
      expect(Object.keys(tools).sort()).toEqual([
        'miniapp_list',
        'miniapp_mutate',
        'miniapp_query',
        'miniapp_undo',
      ]);
      for (const tool of Object.values(tools)) {
        expect(() => assertPortableToolSchema(tool.inputSchema, tool.providerName)).not.toThrow();
      }
      expect(tools.miniapp_list!.approval).toBe('auto');
      expect(tools.miniapp_query!.approval).toBe('auto');
      expect(tools.miniapp_mutate!.approval).toBe('ask');
      expect(tools.miniapp_undo!.approval).toBe('ask');
    } finally {
      sqlite.close();
    }
  });

  test('lists, mutates with receipt, queries, and undoes Mini App data end-to-end', async () => {
    const { sqlite, miniApps, tools } = createToolsHarness();
    try {
      const app = await miniApps.saveHtml({
        name: 'Expense Ledger',
        icon: 'database',
        tone: 'amber',
        html: '<html><body>Ledger</body></html>',
      });

      const listRes = await tools.miniapp_list!.execute({
        callId: 'c1',
        input: { search: 'expense' },
        signal: SIGNAL,
      });
      expect(listRes.value).toMatchObject({
        status: 'ok',
        count: 1,
        apps: [expect.objectContaining({ id: app.id, name: 'Expense Ledger' })],
      });

      const mutateRes = await tools.miniapp_mutate!.execute({
        callId: 'c2',
        input: {
          app_id: app.id,
          operation: 'table_insert',
          table: 'items',
          row_id: 'row-1',
          data_json: JSON.stringify({ title: 'Lunch', amount: 18 }),
          summary: 'Logged Lunch ($18)',
        },
        signal: SIGNAL,
      });

      const parsedReceipt = MiniAppMutationToolResultSchema.parse(mutateRes.value);
      expect(parsedReceipt).toMatchObject({
        status: 'ok',
        appId: app.id,
        appName: 'Expense Ledger',
        appIcon: 'database',
        appTone: 'amber',
        opKind: 'table.insert',
        summary: 'Logged Lunch ($18)',
        affectedCount: 1,
        undoable: true,
        table: 'items',
        rowId: 'row-1',
      });

      const queryRes = await tools.miniapp_query!.execute({
        callId: 'c3',
        input: {
          app_id: app.id,
          operation: 'table_query',
          table: 'items',
          where_json: JSON.stringify([{ field: 'amount', op: 'gte', value: 10 }]),
        },
        signal: SIGNAL,
      });
      expect(queryRes.value).toMatchObject({
        status: 'ok',
        appId: app.id,
        result: {
          kind: 'table.query',
          table: 'items',
          total: 1,
          rows: [expect.objectContaining({ id: 'row-1', data: { title: 'Lunch', amount: 18 } })],
        },
      });

      const undoRes = await tools.miniapp_undo!.execute({
        callId: 'c4',
        input: { app_id: app.id, mutation_id: parsedReceipt.mutationId! },
        signal: SIGNAL,
      });
      const parsedUndo = MiniAppUndoToolResultSchema.parse(undoRes.value);
      expect(parsedUndo).toEqual({
        status: 'ok',
        appId: app.id,
        appName: 'Expense Ledger',
        undone: true,
        mutationId: parsedReceipt.mutationId,
        summary: 'Logged Lunch ($18)',
        opKind: 'table.insert',
      });

      const afterUndo = await tools.miniapp_query!.execute({
        callId: 'c5',
        input: { app_id: app.id, operation: 'table_get', table: 'items', row_id: 'row-1' },
        signal: SIGNAL,
      });
      expect(afterUndo.value).toMatchObject({
        status: 'ok',
        result: { kind: 'table.get', row: null },
      });
    } finally {
      sqlite.close();
    }
  });

  test('returns structured errors for invalid JSON payloads or unknown Mini Apps', async () => {
    const { sqlite, miniApps, tools } = createToolsHarness();
    try {
      const app = await miniApps.saveHtml({ name: 'Counter', html: '<p>0</p>' });

      const badJson = await tools.miniapp_mutate!.execute({
        callId: 'c1',
        input: {
          app_id: app.id,
          operation: 'kv_set',
          key: 'count',
          value_json: '{bad json',
        },
        signal: SIGNAL,
      });
      expect(badJson.value).toMatchObject({ status: 'error', code: 'miniapp_error' });

      const missing = await tools.miniapp_query!.execute({
        callId: 'c2',
        input: { app_id: 'does-not-exist', operation: 'tables_list' },
        signal: SIGNAL,
      });
      expect(missing.value).toMatchObject({ status: 'error', code: 'miniapp_not_found' });
    } finally {
      sqlite.close();
    }
  });
});
