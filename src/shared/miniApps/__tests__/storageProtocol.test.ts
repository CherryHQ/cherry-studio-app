import {
  createInMemoryMiniAppStorageAdapter,
  createMiniAppStorageController,
  MINI_APP_MAX_BRIDGE_MESSAGE_BYTES,
  MiniAppProtocolError,
  utf8ByteLength,
} from '../index';

describe('MiniAppStorageController', () => {
  function setup() {
    let clock = 1_000;
    const adapter = createInMemoryMiniAppStorageAdapter({
      now: () => {
        clock += 10;
        return clock;
      },
    });
    const storage = createMiniAppStorageController(adapter);
    return { storage };
  }

  test('isolates KV and tables strictly by appId', async () => {
    const { storage } = setup();
    await storage.mutate(
      'app-a',
      { kind: 'kv.set', key: 'token', value: 'secret-a' },
      { actor: 'app' },
    );
    await storage.mutate(
      'app-a',
      { kind: 'table.insert', table: 'notes', id: 'n1', data: { text: 'Private A' } },
      { actor: 'app' },
    );

    const kvB = await storage.query('app-b', { kind: 'kv.get', key: 'token' });
    expect(kvB).toEqual({ kind: 'kv.get', key: 'token', found: false, value: null });

    const tablesB = await storage.query('app-b', { kind: 'tables.list' });
    expect(tablesB).toEqual({ kind: 'tables.list', tables: [] });

    const rowsB = await storage.query('app-b', { kind: 'table.list', table: 'notes' });
    expect(rowsB).toEqual({ kind: 'table.list', table: 'notes', rows: [], total: 0 });
  });

  test('records deterministic undo inverses for KV and table mutations and blocks double undo', async () => {
    const { storage } = setup();

    // 1. Insert new KV -> undo deletes it
    const m1 = await storage.mutate(
      'app-1',
      { kind: 'kv.set', key: 'goal', value: 10 },
      { actor: 'agent', summary: 'Set daily goal to 10' },
    );
    expect(m1.mutationId).toBeTruthy();

    // 2. Overwrite KV -> undo restores previous value 10
    const m2 = await storage.mutate(
      'app-1',
      { kind: 'kv.set', key: 'goal', value: 25 },
      { actor: 'agent', summary: 'Raise goal to 25' },
    );
    expect(await storage.query('app-1', { kind: 'kv.get', key: 'goal' })).toMatchObject({
      found: true,
      value: 25,
    });

    await expect(storage.undo('app-1', m1.mutationId!)).rejects.toMatchObject({
      code: 'not_latest',
    });
    expect(await storage.query('app-1', { kind: 'kv.get', key: 'goal' })).toMatchObject({
      value: 25,
    });

    const undo2 = await storage.undo('app-1', m2.mutationId!);
    expect(undo2).toMatchObject({ undone: true, mutationId: m2.mutationId });
    expect(await storage.query('app-1', { kind: 'kv.get', key: 'goal' })).toMatchObject({
      found: true,
      value: 10,
    });

    // Double undo rejects with already_undone
    await expect(storage.undo('app-1', m2.mutationId!)).rejects.toMatchObject({
      code: 'already_undone',
    });

    // Undo latest remaining mutation (m1) removes key cleanly
    const undo1 = await storage.undo('app-1');
    expect(undo1).toMatchObject({ undone: true, mutationId: m1.mutationId });
    expect(await storage.query('app-1', { kind: 'kv.get', key: 'goal' })).toMatchObject({
      found: false,
      value: null,
    });
  });

  test('uses bounded pages for multibyte KV and table data and stores only operation metadata', async () => {
    const { storage } = setup();
    const value = '水'.repeat(70_000);
    for (const key of ['a', 'b', 'c']) {
      await storage.mutate('app-1', { kind: 'kv.set', key, value }, { actor: 'app' });
      await storage.mutate(
        'app-1',
        { kind: 'table.insert', id: key, table: 't', data: { value } },
        { actor: 'app' },
      );
    }
    const first = await storage.query('app-1', { kind: 'kv.list' });
    expect(utf8ByteLength(JSON.stringify(first))).toBeLessThan(MINI_APP_MAX_BRIDGE_MESSAGE_BYTES);
    expect(first).toMatchObject({ total: 3, entries: [{ key: 'a' }, { key: 'b' }] });
    expect(await storage.query('app-1', { kind: 'kv.list', offset: 2 })).toMatchObject({
      total: 3,
      entries: [{ key: 'c' }],
    });
    const page = await storage.query('app-1', { kind: 'table.list', table: 't' });
    expect(page.kind === 'table.list' && page.rows).toHaveLength(2);
    expect(page).toMatchObject({ total: 3 });
    const [latest] = await storage.listMutations('app-1');
    expect(latest?.op).toEqual({ kind: 'table.insert', table: 't' });
    expect(latest?.summary).toBe('');
  });

  test('supports table insert, shallow-merge update, structured query, delete, clear, and full undo', async () => {
    const { storage } = setup();
    await storage.mutate(
      'app-1',
      {
        kind: 'table.insert',
        table: 'expenses',
        id: 'e1',
        data: { title: 'Matcha Latte', category: 'drink', amount: 6 },
      },
      { actor: 'app' },
    );
    await storage.mutate(
      'app-1',
      {
        kind: 'table.insert',
        table: 'expenses',
        id: 'e2',
        data: { title: 'Ramen Bowl', category: 'food', amount: 18 },
      },
      { actor: 'app' },
    );

    const updated = await storage.mutate(
      'app-1',
      { kind: 'table.update', table: 'expenses', id: 'e2', patch: { amount: 20 } },
      { actor: 'agent' },
    );
    expect(updated.row?.data).toEqual({ title: 'Ramen Bowl', category: 'food', amount: 20 });

    const queried = await storage.query('app-1', {
      kind: 'table.query',
      table: 'expenses',
      query: {
        where: [
          { field: 'title', op: 'contains', value: 'ramen' },
          { field: 'amount', op: 'gte', value: 15 },
        ],
        orderBy: 'amount',
        orderDirection: 'desc',
      },
    });
    expect(queried.kind).toBe('table.query');
    if (queried.kind === 'table.query') {
      expect(queried.total).toBe(1);
      expect(queried.rows[0]?.id).toBe('e2');
    }

    const cleared = await storage.mutate(
      'app-1',
      { kind: 'table.clear', table: 'expenses' },
      { actor: 'user' },
    );
    expect(cleared.affectedCount).toBe(2);
    expect(await storage.query('app-1', { kind: 'table.list', table: 'expenses' })).toMatchObject({
      total: 0,
    });

    // Undoing table.clear restores every removed row
    await storage.undo('app-1', cleared.mutationId!);
    const restored = await storage.query('app-1', { kind: 'table.list', table: 'expenses' });
    expect(restored).toMatchObject({ total: 2 });

    // Cross-app undo rejects
    await expect(storage.undo('app-2', updated.mutationId!)).rejects.toBeInstanceOf(
      MINI_APP_MAX_BRIDGE_MESSAGE_BYTES,
      MiniAppProtocolError,
      utf8ByteLength,
    );
  });
});
