import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import { customSqlStatements } from '@/backend/data/db/customSql';
import type { DbService } from '@/backend/data/db/DbService';
import { createServiceTestDatabase } from '@/backend/data/serviceTestDatabase';

import { ContentSearchService } from '../contentSearch';
import { EntitySearchService } from '../entitySearch';

jest.mock('uuid', () => ({
  v4: () => '11111111-1111-4111-8111-111111111111',
  v7: () => '22222222-2222-4222-8222-222222222222',
}));
jest.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({ debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() }),
  },
}));

afterEach(uninstallTestHost);

describe('EntitySearchService', () => {
  test('aggregates the agent and session entity groups in stable order', async () => {
    const getAllAsync = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'agent-1', name: 'Needle Agent', updatedAt: 100 }])
      .mockResolvedValueOnce([
        {
          agentId: 'agent-1',
          agentName: 'Needle Agent',
          id: 'session-1',
          lastActivityAt: 250,
          title: 'Needle Session',
          updatedAt: 300,
        },
      ]);
    const sqliteReader = { getAllAsync };
    await installTestHost({
      DbService: {
        getSqlite: () => sqliteReader,
        withRead: async <T>(callback: (reader: typeof sqliteReader) => Promise<T>) =>
          callback(sqliteReader),
      } as unknown as DbService,
    });
    const service = new EntitySearchService();

    const result = await service.search({ q: 'Needle' });

    expect(result.groups.map((group) => group.type)).toEqual(['agent', 'session']);
    expect(result.groups.map((group) => group.items[0]?.id)).toEqual(['agent-1', 'session-1']);
  });

  test('searches real SQLite with literal LIKE characters, filters, and stable ordering', async () => {
    const { dbService, sqlite } = createServiceTestDatabase();
    try {
      await installTestHost({ DbService: dbService });
      const agent = sqlite.prepare(
        'INSERT INTO agent (id, name, order_key, created_at, updated_at, deleted_at) VALUES (?, ?, ?, 1, ?, ?)',
      );
      const literal = '%_\\';
      agent.run('b', literal + ' Agent B', 'a0', 100, null);
      agent.run('a', literal + ' Agent A', 'a1', 100, null);
      agent.run('first', literal + ' First Agent', 'a2', 200, null);
      agent.run('deleted', literal + ' Deleted Agent', 'a3', 300, 400);
      agent.run('old', literal + ' Old Agent', 'a4', 50, null);
      agent.run('decoy', 'xy\\ Agent', 'a5', 500, null);
      const session = sqlite.prepare(
        'INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?)',
      );
      session.run('b', 'a', literal + ' Session B', 200, 150);
      session.run('a', 'a', literal + ' Session A', 200, 130);
      session.run('first', 'a', literal + ' First Session', 300, 100);
      session.run('old', 'a', literal + ' Old Session', 500, 50);
      session.run('decoy', 'a', 'xy\\ Session', 600, 100);
      session.run('other', 'b', literal + ' Other Session', 900, 100);
      session.run('orphan-title', 'deleted', literal + ' Historical Session', 1000, 110);

      const service = new EntitySearchService();
      const query = { q: literal, updatedAtFrom: new Date(100).toISOString() };
      const { groups } = await service.search({ ...query, agentId: 'a' });
      expect(groups[0]?.items.map((item) => item.id)).toEqual(['first', 'a', 'b']);
      expect(groups[1]?.items.map((item) => item.id)).toEqual(['first', 'a', 'b']);
      expect(groups[1]?.items[0]).toMatchObject({
        title: literal + ' First Session',
        subtitle: literal + ' Agent A',
        updatedAt: new Date(100).toISOString(),
        lastActivityAt: new Date(300).toISOString(),
      });
      const scoped = await service.search({ ...query, types: ['session'], limitPerType: 1 });
      expect(scoped.groups[0]?.items).toEqual([
        expect.objectContaining({ id: 'orphan-title', subtitle: undefined }),
      ]);
    } finally {
      await uninstallTestHost();
      sqlite.close();
    }
  });
});

describe('ContentSearchService', () => {
  test('history limits both date-only and keyword matches to settled turns on the selected branch before paging', async () => {
    const { dbService, sqlite } = createServiceTestDatabase();
    try {
      await installTestHost({ DbService: dbService });
      for (const statement of customSqlStatements) sqlite.exec(statement);
      sqlite.exec(`
        INSERT INTO agent (id,name,order_key,created_at,updated_at) VALUES ('a','Agent','a0',1,1);
        INSERT INTO agent_session (id,agent_id,name,last_activity_at,created_at,updated_at) VALUES ('s','a','Session',900,1,900);
      `);
      const insert = sqlite.prepare(`INSERT INTO agent_session_message
        (id,session_id,parent_id,turn_id,role,data,status,searchable_text,created_at,updated_at)
        VALUES (?,'s',?,?,?,'{}',?,'needle',?,?)`);
      insert.run('question', null, 't', 'user', 'success', 100, 100);
      insert.run('hidden', 'question', 't', 'assistant', 'success', 120, 120);
      insert.run('selected', 'question', 't', 'assistant', 'success', 130, 130);
      insert.run('pending', 'selected', 'new', 'user', 'success', 140, 140);
      insert.run('streaming', 'pending', 'new', 'assistant', 'streaming', 150, 150);
      sqlite.exec("UPDATE agent_session SET active_node_id='streaming' WHERE id='s'");
      const service = new ContentSearchService();
      for (const q of ['', 'needle']) {
        const query = { q, createdAtFrom: new Date(100).toISOString(), before: 200, limit: 1 };
        const result = await service.searchVisible(query);
        expect(result.items.map((row) => row.messageId)).toEqual(['selected']);
        expect(result.nextCursor).toBeDefined();
        const next = await service.searchVisible({ ...query, cursor: result.nextCursor });
        expect(next.items.map((row) => row.messageId)).toEqual(['question']);
        expect(
          (await service.searchVisible({ ...query, before: 130, role: 'assistant' })).items,
        ).toEqual([]);
      }
    } finally {
      sqlite.close();
    }
  });

  test('returns snippets only for user and assistant messages even when system text matches', async () => {
    const message = {
      agentId: 'agent-1',
      agentName: 'Needle Agent',
      searchableText: 'needle session',
      sessionId: 'session-1',
      sessionTitle: 'Session',
    };
    const all = jest
      .fn()
      .mockResolvedValueOnce([
        { ...message, createdAt: 400, id: 'message-3', role: 'system' },
        { ...message, createdAt: 300, id: 'message-1', role: 'assistant' },
        { ...message, createdAt: 200, id: 'message-2', role: 'user' },
      ])
      .mockResolvedValueOnce([]);
    const withRead = jest.fn(
      async (fn: (reader: { getAllAsync: typeof all }) => Promise<unknown>) =>
        fn({ getAllAsync: all }),
    );
    await installTestHost({
      DbService: { withRead } as unknown as DbService,
    });
    const service = new ContentSearchService();

    const result = await service.search({ limit: 3, q: 'needle' });

    expect(withRead).toHaveBeenCalledTimes(1);
    expect(result.items).toMatchObject([
      {
        messageId: 'message-1',
        role: 'assistant',
        sessionId: 'session-1',
        snippet: 'needle session',
      },
      { messageId: 'message-2', role: 'user', sessionId: 'session-1', snippet: 'needle session' },
    ]);
  });

  test('rejects a malformed cursor as a field validation error', async () => {
    await installTestHost({
      DbService: {
        withRead: jest.fn(async (fn: (reader: { getAllAsync: jest.Mock }) => Promise<unknown>) =>
          fn({ getAllAsync: jest.fn() }),
        ),
      } as unknown as DbService,
    });
    const service = new ContentSearchService();

    await expect(
      service.search({
        cursor: 'not-a-cursor',
        q: 'needle',
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: {
        fieldErrors: {
          cursor: ['must be a valid search cursor'],
        },
      },
    });
  });
});
