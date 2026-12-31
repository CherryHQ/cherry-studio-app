import { DatabaseSync } from 'node:sqlite';

import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import { CacheService, createInMemoryBackendCacheStorage } from '@/backend/data/cache';
import type { PreferenceService } from '@/backend/data/preference';

import { agentSessionService } from '../agentSession';
import { ModelService } from '../model';
import { ProviderService } from '../provider';
import { createTestDb, type TestDb } from './_testDb';

describe('AgentSessionService persistence', () => {
  let sqlite: DatabaseSync;
  let testDb: TestDb;

  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    testDb = createTestDb(sqlite);
    const cacheService = new CacheService(createInMemoryBackendCacheStorage());
    await cacheService._doInit();
    await installTestHost({
      CacheService: cacheService,
      DbService: testDb.dbService,
      PreferenceService: { get: jest.fn(async () => null) } as unknown as PreferenceService,
    });
    insertAgent(sqlite, 'agent-1');
    insertAgent(sqlite, 'agent-2');
  });

  afterEach(async () => {
    await uninstallTestHost();
    sqlite.close();
  });

  test('tool lists separate deleted, hidden and active sessions and compare saved model overrides', async () => {
    for (const id of ['visible', 'trash', 'hidden']) {
      insertSession(sqlite, {
        agentId: id === 'hidden' ? 'agent-2' : 'agent-1',
        id,
        lastActivityAt: 100,
      });
    }
    sqlite.exec(
      "UPDATE agent_session SET deleted_at=130 WHERE id='trash'; UPDATE agent SET deleted_at=125 WHERE id='agent-2'",
    );
    const rows = await agentSessionService.listForTools({ limit: 10, from: 100, before: 101 });
    expect(rows.items.map((row) => row.id)).toEqual(['visible']);
    expect((await agentSessionService.listForTools({ limit: 10, before: 100 })).items).toEqual([]);
    expect(
      (await agentSessionService.listForTools({ limit: 10, trash: true, from: 130 })).items.map(
        (row) => row.id,
      ),
    ).toEqual(['trash']);
    await expect(agentSessionService.setModel('visible', null, 'old::value')).rejects.toThrow();
    await expect(agentSessionService.setModel('visible', null, null)).resolves.toMatchObject({
      id: 'visible',
    });
  });

  test('lists by recency with stable cursor pagination and an optional agent filter', async () => {
    insertSession(sqlite, { agentId: 'agent-1', id: 'session-a', lastActivityAt: 100 });
    insertSession(sqlite, { agentId: 'agent-1', id: 'session-b', lastActivityAt: 300 });
    insertSession(sqlite, { agentId: 'agent-2', id: 'session-c', lastActivityAt: 300 });

    const first = await agentSessionService.listByCursor({ limit: 2 });
    expect(first.items.map((session) => session.id)).toEqual(['session-c', 'session-b']);
    expect(first.nextCursor).toBeDefined();

    const second = await agentSessionService.listByCursor({ cursor: first.nextCursor, limit: 2 });
    expect(second.items.map((session) => session.id)).toEqual(['session-a']);
    expect(second.nextCursor).toBeUndefined();

    await expect(agentSessionService.listByCursor({ agentId: 'agent-1' })).resolves.toMatchObject({
      items: [{ id: 'session-b' }, { id: 'session-a' }],
    });
  });

  test('keeps historical sessions readable after their Agent is soft-deleted', async () => {
    insertSession(sqlite, { agentId: 'agent-1', id: 'session-a', lastActivityAt: 100 });
    sqlite.prepare('UPDATE agent SET deleted_at = 200 WHERE id = ?').run('agent-1');

    await expect(agentSessionService.getById('session-a')).resolves.toMatchObject({
      agentId: 'agent-1',
      id: 'session-a',
      lastActivityAt: '1970-01-01T00:00:00.100Z',
    });
    await expect(agentSessionService.listByCursor({ agentId: 'agent-1' })).resolves.toMatchObject({
      items: [{ id: 'session-a' }],
    });
  });

  test('rejects an unknown session', async () => {
    await expect(agentSessionService.getById('missing')).rejects.toMatchObject({
      details: { id: 'missing', resource: 'AgentSession' },
    });
  });

  test('saves an override on one conversation and clears it when its model is deleted', async () => {
    const defaultModel = 'provider::default';
    const selectedModel = 'provider::selected';
    sqlite.exec(`INSERT INTO user_provider (provider_id, name, order_key, created_at, updated_at)
                 VALUES ('provider', 'Provider', 'a0', 1, 1)`);
    const insertModel = sqlite.prepare(`INSERT INTO user_model
      (id, provider_id, model_id, name, preset_model_id, order_key, created_at, updated_at)
      VALUES (?, 'provider', ?, ?, ?, ?, 1, 1)`);
    insertModel.run(defaultModel, 'default', 'Default', 'default', 'a0');
    insertModel.run(selectedModel, 'selected', 'Selected', 'selected', 'a1');
    sqlite.prepare('UPDATE agent SET model = ? WHERE id = ?').run(defaultModel, 'agent-1');
    insertSession(sqlite, { agentId: 'agent-1', id: 'session-a', lastActivityAt: 100 });
    insertSession(sqlite, { agentId: 'agent-1', id: 'session-b', lastActivityAt: 200 });

    await agentSessionService.setModel('session-a', selectedModel);
    await expect(agentSessionService.getById('session-a')).resolves.toMatchObject({
      model: selectedModel,
      lastActivityAt: '1970-01-01T00:00:00.100Z',
    });
    expect((await agentSessionService.getById('session-b')).model).toBeUndefined();
    expect(sqlite.prepare('SELECT model FROM agent WHERE id = ?').get('agent-1')?.model).toBe(
      defaultModel,
    );

    sqlite.prepare('DELETE FROM user_model WHERE id = ?').run(selectedModel);
    expect((await agentSessionService.getById('session-a')).model).toBeUndefined();
  });

  test('authorizes single-model managed Agents and bumps session updatedAt on model or provider removal', async () => {
    const defaultModel = 'provider::default';
    const otherModel = 'provider::selected';
    sqlite.exec(`INSERT INTO user_provider (provider_id, name, order_key, created_at, updated_at)
                 VALUES ('provider', 'Provider', 'a0', 1, 1), ('other', 'Other', 'a1', 1, 1)`);
    const insertModel = sqlite.prepare(`INSERT INTO user_model
      (id, provider_id, model_id, name, preset_model_id, order_key, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, 1)`);
    insertModel.run(defaultModel, 'provider', 'default', 'Default', 'default', 'a0');
    insertModel.run(otherModel, 'provider', 'selected', 'Selected', 'selected', 'a1');
    insertModel.run('other::m', 'other', 'm', 'Other', 'm', 'a0');
    sqlite
      .prepare(
        'UPDATE agent SET managed_remote_id = ?, allowed_model_ids = ?, model = ? WHERE id = ?',
      )
      .run('remote-1', JSON.stringify([defaultModel]), defaultModel, 'agent-1');
    insertSession(sqlite, { agentId: 'agent-1', id: 'session-a', lastActivityAt: 100 });
    insertSession(sqlite, { agentId: 'agent-2', id: 'session-b', lastActivityAt: 100 });

    await expect(agentSessionService.setModel('session-a', defaultModel)).resolves.toMatchObject({
      model: defaultModel,
    });
    await expect(agentSessionService.setModel('session-a', otherModel)).rejects.toMatchObject({
      code: 'INVALID_OPERATION',
    });

    await agentSessionService.setModel('session-b', otherModel);
    const beforeModelDelete = Date.parse(
      (await agentSessionService.getById('session-b')).updatedAt,
    );
    await new ModelService().deleteByKey('provider', 'selected');
    const afterModelDelete = await agentSessionService.getById('session-b');
    expect(afterModelDelete.model).toBeUndefined();
    expect(Date.parse(afterModelDelete.updatedAt)).toBeGreaterThan(beforeModelDelete);

    await agentSessionService.setModel('session-b', 'other::m');
    const beforeProviderDelete = Date.parse(
      (await agentSessionService.getById('session-b')).updatedAt,
    );
    await new ProviderService(async () => {}).delete('other');
    const afterProviderDelete = await agentSessionService.getById('session-b');
    expect(afterProviderDelete.model).toBeUndefined();
    expect(Date.parse(afterProviderDelete.updatedAt)).toBeGreaterThan(beforeProviderDelete);
  });

  test('paginates root families by their latest activity and loads only direct children', async () => {
    for (const [id, lastActivityAt, forkedFromSessionId] of [
      ['main', 100, null],
      ['other', 200, null],
      ['fork', 300, 'main'],
      ['nested', 400, 'fork'],
    ] as const)
      insertSession(sqlite, { id, lastActivityAt, agentId: 'agent-1', forkedFromSessionId });
    insertSession(sqlite, { id: 'another-agent', lastActivityAt: 500, agentId: 'agent-2' });

    const first = await agentSessionService.listByCursor({
      groupBy: 'root',
      agentId: 'agent-1',
      limit: 1,
    });
    expect(first.items.map(({ id, hasChildren }) => ({ id, hasChildren }))).toEqual([
      { id: 'main', hasChildren: true },
    ]);
    const next = await agentSessionService.listByCursor({
      groupBy: 'root',
      agentId: 'agent-1',
      limit: 1,
      cursor: first.nextCursor,
    });
    expect(next.items.map(({ id }) => id)).toEqual(['other']);
    expect(next.nextCursor).toBeUndefined();

    const children = await agentSessionService.listByCursor({ parentSessionId: 'main', limit: 1 });
    expect(
      children.items.map(({ id, hasChildren, forkedFromSessionId }) => ({
        id,
        hasChildren,
        forkedFromSessionId,
      })),
    ).toEqual([{ id: 'fork', hasChildren: true, forkedFromSessionId: 'main' }]);
    expect(children.nextCursor).toBeUndefined();
    const grandchildren = await agentSessionService.listByCursor({ parentSessionId: 'fork' });
    expect(grandchildren.items.map(({ id, hasChildren }) => ({ id, hasChildren }))).toEqual([
      { id: 'nested', hasChildren: false },
    ]);
    expect((await agentSessionService.listByCursor()).items).toHaveLength(5);
  });

  test('reads indexed root recency after rewinds and after middle and root deletions', async () => {
    for (const [id, lastActivityAt, forkedFromSessionId] of [
      ['main', 10, null],
      ['other', 40, null],
      ['middle', 15, 'main'],
      ['leaf', 60, 'middle'],
      ['sibling', 20, 'main'],
      ['grandchild', 30, 'sibling'],
    ] as const)
      insertSession(sqlite, { id, lastActivityAt, agentId: 'agent-1', forkedFromSessionId });
    const prepare = jest.spyOn(sqlite, 'prepare');
    const listRoots = async (agentId?: string) => {
      const { items } = await agentSessionService.listByCursor({ groupBy: 'root', agentId });
      return items.map(({ id }) => id);
    };
    try {
      expect(await listRoots()).toEqual(['main', 'other']);
      sqlite.exec("UPDATE agent_session SET last_activity_at = 35 WHERE id = 'leaf'");
      expect(await listRoots('agent-1')).toEqual(['other', 'main']);
      sqlite.exec("DELETE FROM agent_session WHERE id = 'middle'");
      expect(await listRoots()).toEqual(['other', 'leaf', 'main']);
      sqlite.exec("DELETE FROM agent_session WHERE id = 'main'");
      expect(await listRoots()).toEqual(['other', 'leaf', 'sibling']);
      sqlite.exec("UPDATE agent_session SET last_activity_at = 45 WHERE id = 'grandchild'");
      expect(await listRoots()).toEqual(['sibling', 'other', 'leaf']);
      const statements = prepare.mock.calls.map(([statement]) => statement);
      expect(statements).toHaveLength(5);
      for (const statement of statements) {
        expect(statement).toContain('family_last_activity_at');
        expect(statement).not.toMatch(/session_roots|WITH RECURSIVE/);
      }
    } finally {
      prepare.mockRestore();
    }
  });

  test('keeps sibling pagination stable when replies change activity ordering', async () => {
    insertSession(sqlite, { agentId: 'agent-1', id: 'root', lastActivityAt: 1 });
    for (const id of ['child-a', 'child-b', 'child-c']) {
      insertSession(sqlite, {
        agentId: 'agent-1',
        id,
        lastActivityAt: 2,
        forkedFromSessionId: 'root',
      });
    }
    const first = await agentSessionService.listByCursor({ parentSessionId: 'root', limit: 1 });
    expect(first.items.map(({ id }) => id)).toEqual(['child-a']);
    sqlite.prepare('UPDATE agent_session SET last_activity_at = 999 WHERE id = ?').run('child-a');
    const second = await agentSessionService.listByCursor({
      parentSessionId: 'root',
      limit: 1,
      cursor: first.nextCursor,
    });
    expect(second.items.map(({ id }) => id)).toEqual(['child-b']);
    const third = await agentSessionService.listByCursor({
      parentSessionId: 'root',
      limit: 1,
      cursor: second.nextCursor,
    });
    expect(third.items.map(({ id }) => id)).toEqual(['child-c']);
    expect(third.nextCursor).toBeUndefined();
  });

  test('reads the complete selected path in root-first order and handles a deleted origin', async () => {
    for (const [id, forkedFromSessionId] of [
      ['root', null],
      ['child', 'root'],
      ['leaf', 'child'],
    ] as const)
      insertSession(sqlite, { agentId: 'agent-1', id, lastActivityAt: 1, forkedFromSessionId });
    expect(
      (await agentSessionService.getPath('leaf')).map(
        ({ id, hasChildren, forkedFromSessionId }) => ({ id, hasChildren, forkedFromSessionId }),
      ),
    ).toEqual([
      { id: 'root', hasChildren: true, forkedFromSessionId: null },
      { id: 'child', hasChildren: true, forkedFromSessionId: 'root' },
      { id: 'leaf', hasChildren: false, forkedFromSessionId: 'child' },
    ]);
    sqlite.prepare('DELETE FROM agent_session WHERE id = ?').run('root');
    expect((await agentSessionService.getPath('leaf')).map(({ id }) => id)).toEqual([
      'child',
      'leaf',
    ]);
    expect(
      (await agentSessionService.listByCursor({ groupBy: 'root' })).items.map(({ id }) => id),
    ).toEqual(['child']);
    await expect(agentSessionService.getPath('missing')).rejects.toMatchObject({
      details: { id: 'missing', resource: 'AgentSession' },
    });
  });

  test('searches titles across agents with literal wildcards and cursor pagination', async () => {
    insertSession(sqlite, { agentId: 'agent-1', id: '计划 100%_a', lastActivityAt: 100 });
    insertSession(sqlite, { agentId: 'agent-2', id: '计划 100%_b', lastActivityAt: 200 });
    insertSession(sqlite, { agentId: 'agent-2', id: '计划 100xx', lastActivityAt: 300 });
    const first = await agentSessionService.listByCursor({ q: '  100%_  ', limit: 1 });
    expect(first.items.map((session) => session.id)).toEqual(['计划 100%_b']);
    const second = await agentSessionService.listByCursor({
      q: '100%_',
      limit: 1,
      cursor: first.nextCursor,
    });
    expect(second.items.map((session) => session.id)).toEqual(['计划 100%_a']);
    expect(second.nextCursor).toBeUndefined();
  });

  test('routes async catalog and path reads through DbService.withRead', async () => {
    insertSession(sqlite, { agentId: 'agent-1', id: 'root', lastActivityAt: 100 });
    insertSession(sqlite, {
      agentId: 'agent-1',
      id: 'child',
      lastActivityAt: 200,
      forkedFromSessionId: 'root',
    });

    const getSqlite = jest.spyOn(testDb.dbService, 'getSqlite');
    const withRead = jest.spyOn(testDb.dbService, 'withRead');
    try {
      await agentSessionService.listByCursor({ limit: 10 });
      await agentSessionService.getPath('child');

      expect(withRead).toHaveBeenCalledTimes(2);
      expect(getSqlite).toHaveBeenCalledTimes(2);
    } finally {
      withRead.mockRestore();
      getSqlite.mockRestore();
    }
  });

  test('excludes trashed sessions from reads, paths, and pagination until restored', async () => {
    insertSession(sqlite, { agentId: 'agent-1', id: 'root', lastActivityAt: 100 });
    insertSession(sqlite, {
      agentId: 'agent-1',
      id: 'child',
      lastActivityAt: 200,
      forkedFromSessionId: 'root',
    });

    sqlite.prepare('UPDATE agent_session SET deleted_at = 500 WHERE id = ?').run('child');

    await expect(agentSessionService.getById('child')).rejects.toMatchObject({
      details: { id: 'child', resource: 'AgentSession' },
    });
    await expect(agentSessionService.getPath('child')).rejects.toMatchObject({
      details: { id: 'child', resource: 'AgentSession' },
    });
    expect(
      (await agentSessionService.getPath('root')).map(({ id, hasChildren }) => ({
        id,
        hasChildren,
      })),
    ).toEqual([{ id: 'root', hasChildren: false }]);
    expect(
      (await agentSessionService.listByCursor({ groupBy: 'root' })).items.map(
        ({ id, hasChildren }) => ({ id, hasChildren }),
      ),
    ).toEqual([{ id: 'root', hasChildren: false }]);
    expect(
      (await agentSessionService.listByCursor({ parentSessionId: 'root' })).items.map(
        ({ id }) => id,
      ),
    ).toEqual([]);
    expect((await agentSessionService.listByCursor({})).items.map(({ id }) => id)).toEqual([
      'root',
    ]);

    sqlite.prepare('UPDATE agent_session SET deleted_at = NULL WHERE id = ?').run('child');

    expect((await agentSessionService.getById('child')).id).toBe('child');
    expect(
      (await agentSessionService.getPath('child')).map(({ id, hasChildren }) => ({
        id,
        hasChildren,
      })),
    ).toEqual([
      { id: 'root', hasChildren: true },
      { id: 'child', hasChildren: false },
    ]);
    expect(
      (await agentSessionService.listByCursor({ parentSessionId: 'root' })).items.map(
        ({ id }) => id,
      ),
    ).toEqual(['child']);
  });
});

function insertAgent(database: DatabaseSync, id: string): void {
  database
    .prepare(
      `INSERT INTO agent (id, name, order_key, created_at, updated_at)
       VALUES (?, ?, ?, 1, 1)`,
    )
    .run(id, id, id);
}

function insertSession(
  database: DatabaseSync,
  values: {
    agentId: string;
    id: string;
    lastActivityAt: number;
    forkedFromSessionId?: string | null;
  },
): void {
  database
    .prepare(
      `INSERT INTO agent_session (
        id, agent_id, name, is_name_manually_edited,
        last_activity_at, created_at, updated_at, forked_from_session_id
      ) VALUES (?, ?, ?, 0, ?, ?, ?, ?)`,
    )
    .run(
      values.id,
      values.agentId,
      values.id,
      values.lastActivityAt,
      values.lastActivityAt,
      values.lastActivityAt,
      values.forkedFromSessionId ?? null,
    );
}
