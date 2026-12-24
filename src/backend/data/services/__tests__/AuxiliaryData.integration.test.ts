import { randomUUID as mockRandomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { drizzle } from 'drizzle-orm/sqlite-proxy';

import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import { customSqlStatements, installMessageSearch } from '@/backend/data/db/customSql';
import type { Database, DbService } from '@/backend/data/db/DbService';
import { schema } from '@/backend/data/db/schemas';

import { contentSearchService } from '../ContentSearchService';
import { entitySearchService } from '../EntitySearchService';
import { toSearchableText } from '../utils/searchSnippet';
import { replaceMessageParts } from './_testDb';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));
jest.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({ debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() }),
  },
}));
jest.mock('fractional-indexing', () => ({
  generateKeyBetween: (lower: null | string) => `${lower ?? 'a'}0`,
  generateNKeysBetween: (lower: null | string, _upper: null | string, count: number) => {
    const keys: string[] = [];
    let previous = lower ?? 'a';
    for (let index = 0; index < count; index += 1) {
      previous = `${previous}0`;
      keys.push(previous);
    }
    return keys;
  },
}));

type MigrationJournal = { entries: { tag: string }[] };

describe('auxiliary Data API integration', () => {
  let sqlite: DatabaseSync;
  let dbService: DbService;
  let asyncReads: { query: string; params: SQLInputValue[] }[];

  beforeEach(async () => {
    asyncReads = [];
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec('PRAGMA foreign_keys = ON');
    applyMigrations(sqlite);
    for (const statement of customSqlStatements) sqlite.exec(statement);

    const database = drizzle(
      async (query, params, method) => {
        const statement = sqlite.prepare(query);
        if (method === 'run') {
          statement.run(...params);
          return { rows: [] };
        }
        if (method === 'get') {
          const row = statement.get(...params) as Record<string, unknown> | undefined;
          return { rows: row ? hybridRow(row) : [] };
        }
        const rows = statement.all(...params) as Record<string, unknown>[];
        return { rows: rows.map(hybridRow) };
      },
      undefined as never,
      { casing: 'snake_case', schema },
    ) as unknown as Database;
    const sqliteReader = {
      getAllAsync: async (query: string, params: SQLInputValue[]) => {
        asyncReads.push({ query, params });
        return sqlite.prepare(query).all(...params);
      },
    };
    dbService = {
      withReadDb: async <T>(callback: (db: Database) => Promise<T>) => callback(database),
      getSqlite: () => sqliteReader,
      withRead: async <T>(callback: (reader: typeof sqliteReader) => Promise<T>) =>
        callback(sqliteReader),
      withWriteTx: async <T>(callback: (tx: Database) => Promise<T>) => {
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          const result = await callback(database);
          sqlite.exec('COMMIT');
          return result;
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      },
    } as unknown as DbService;
    // Data services resolve `DbService` from `application`, so the fake is
    // installed as a host override instead of being passed to constructors.
    await installTestHost({ DbService: dbService });
  });

  afterEach(async () => {
    await uninstallTestHost();
    sqlite.close();
  });

  test('persists an Agent Session and reads it through entity and content search', async () => {
    const now = Date.now();
    const agentId = mockRandomUUID();
    const sessionId = mockRandomUUID();
    const turnId = mockRandomUUID();
    const userMessageId = mockRandomUUID();
    const assistantMessageId = mockRandomUUID();
    sqlite
      .prepare(
        'INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(agentId, 'Needle Agent', 'a0', now, now);
    sqlite
      .prepare(
        'INSERT INTO agent_session (id, agent_id, name, is_name_manually_edited, last_activity_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(sessionId, agentId, 'Needle Session', 1, now, now, now);
    sqlite
      .prepare(
        'INSERT INTO agent_session_message (id, session_id, turn_id, role, data, status, searchable_text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(userMessageId, sessionId, turnId, 'user', '{}', 'success', 'first question', now, now);
    sqlite
      .prepare(
        'INSERT INTO agent_session_message (id, session_id, turn_id, role, data, status, searchable_text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        assistantMessageId,
        sessionId,
        turnId,
        'assistant',
        '{}',
        'success',
        'needle answer',
        now + 1,
        now + 1,
      );

    replaceMessageParts(sqlite, userMessageId, [
      { id: 'question-0', text: 'first question', type: 'text', state: 'done' },
    ]);
    replaceMessageParts(sqlite, assistantMessageId, [
      { id: 'answer-0', text: '**needle** answer', type: 'text', state: 'done' },
    ]);
    const entityResult = await entitySearchService.search({
      q: 'Needle',
      types: ['session'],
    });
    expect(entityResult.groups[0]?.items[0]).toMatchObject({
      id: sessionId,
      subtitle: 'Needle Agent',
      title: 'Needle Session',
      type: 'session',
    });

    const contentResult = await contentSearchService.search({
      q: 'needle',
    });
    expect(contentResult.items).toEqual([
      expect.objectContaining({
        messageId: assistantMessageId,
        sessionId,
        snippet: 'needle answer',
      }),
    ]);

    const persistedRows = sqlite
      .prepare(
        'SELECT id, turn_id AS turnId FROM agent_session_message WHERE session_id = ? ORDER BY created_at, id',
      )
      .all(sessionId) as { id: string; turnId: null | string }[];
    expect(persistedRows.map((row) => row.id)).toEqual([userMessageId, assistantMessageId]);
    expect(persistedRows[0]?.turnId).toBe(turnId);
    expect(persistedRows[1]?.turnId).toBe(turnId);
  });
  test.each([
    ['<View>', '```tsx\n<View>hello</View>\n```'],
    ['List<T>', '`List<T>`'],
    ['100%_', 'progress: 100%_done'],
    ['计划', '今天的计划'],
    ['支持多模态', '支持**多模态**输入'],
    ['支持多模态', '支持[多模态](https://example.com)输入'],
    ['CherryStudio', 'Cherry`Studio`'],
    ['支持多模态', '支持<span>多模态</span>输入'],
  ])('finds literal visible content for %s', async (q, text) => {
    insertSearchMessages(sqlite, [
      { id: 'visible', text, createdAt: 1 },
      { id: 'hidden-system', text, createdAt: 2, role: 'system' },
    ]);
    const result = await contentSearchService.search({ q });
    expect(result.items.map((item) => item.messageId)).toEqual(['visible']);
    expect(result.items[0]?.snippet).toContain(q);
  });

  test('still requires visible matches for every term after admitting Markdown candidates', async () => {
    insertSearchMessages(sqlite, [
      { id: 'visible', text: '支持**多模态**输入，结果准确', createdAt: 1 },
      { id: 'missing-term', text: '支持**多模态**输入', createdAt: 2 },
      { id: 'hidden-url', text: '[链接](https://example.com/支持多模态/结果准确)', createdAt: 3 },
    ]);
    const result = await contentSearchService.search({ q: '支持多模态 结果准确' });
    expect(result.items.map((item) => item.messageId)).toEqual(['visible']);
  });

  test('narrows indexed terms through the trigram index instead of scanning it', async () => {
    insertSearchMessages(sqlite, [
      { id: 'match', text: '支持**多模态**输入', createdAt: 1 },
      {
        id: 'markdown-noise',
        text: '**unrelated** `code` [link](https://example.com)',
        createdAt: 2,
      },
    ]);
    const result = await contentSearchService.search({ q: '支持多模态' });
    expect(result.items.map((item) => item.messageId)).toEqual(['match']);
    const ftsRead = asyncReads.find(({ query }) => query.includes('agent_session_message_fts'));
    if (!ftsRead) throw new Error('indexed search should read through the FTS table');
    const plan = sqlite.prepare(`EXPLAIN QUERY PLAN ${ftsRead.query}`).all(...ftsRead.params) as {
      detail: string;
    }[];
    // `INDEX 0:` alone is a full virtual-table scan; `L` marks a LIKE constraint
    // the trigram tokenizer answers from the index.
    expect(plan.map(({ detail }) => detail)).toContainEqual(
      expect.stringMatching(/^SCAN fts VIRTUAL TABLE INDEX 0:L/),
    );
  });

  test('preserves visible hits, snippets and cursors when a positional index is upgraded', async () => {
    sqlite.exec(`DROP TABLE agent_session_message_fts;
      CREATE VIRTUAL TABLE agent_session_message_fts USING fts5(
        searchable_text, content='agent_session_message', content_rowid='fts_rowid', tokenize='trigram'
      )`);
    insertSearchMessages(sqlite, [
      { id: 'older', text: '中文🙂 CherryStudio **计划** 100%_', createdAt: 1 },
      { id: 'newer', text: '今天的计划 中文🙂 Cherry`Studio` 100%_', createdAt: 2 },
      { id: 'hidden', text: '中文🙂 CherryStudio 计划 100%_', createdAt: 3, role: 'system' },
      { id: 'partial', text: '中文🙂 [无关](https://CherryStudio.example)', createdAt: 4 },
    ]);
    const query = { q: 'cherrystudio 中文🙂 计划', limit: 1 };
    const first = await contentSearchService.search(query);
    const next = { ...query, cursor: first.nextCursor };
    const second = await contentSearchService.search(next);
    expect(first.items.map((item) => item.messageId)).toEqual(['newer']);
    expect(second.items.map((item) => item.messageId)).toEqual(['older']);
    const literal = await contentSearchService.search({ q: '100%_' });
    expect(literal.items.map((item) => item.messageId)).toEqual(['newer', 'older']);

    await expect(
      installMessageSearch({
        execAsync: async (sql) => sqlite.exec(sql),
        getFirstAsync: async <T>(sql: string) =>
          (sqlite.prepare(sql).get() as T | undefined) ?? null,
      }),
    ).resolves.toBe(true);
    await expect(contentSearchService.search(query)).resolves.toEqual(first);
    await expect(contentSearchService.search(next)).resolves.toEqual(second);
    await expect(contentSearchService.search({ q: '100%_' })).resolves.toEqual(literal);
  });

  test('continues a short-word search beyond a full batch with no matches', async () => {
    insertSearchMessages(sqlite, [
      { id: 'old-match', text: '明天的计划', createdAt: 0 },
      ...Array.from({ length: 500 }, (_, index) => ({
        id: `noise-${index}`,
        text: 'unrelated message',
        createdAt: index + 1,
      })),
    ]);
    const first = await contentSearchService.search({ q: '计划' });
    expect(first.items).toEqual([]);
    expect(first.nextCursor).toBeDefined();
    const second = await contentSearchService.search({ q: '计划', cursor: first.nextCursor });
    expect(second.items.map((item) => item.messageId)).toEqual(['old-match']);
    expect(second.nextCursor).toBeUndefined();
  });
});

function insertSearchMessages(
  sqlite: DatabaseSync,
  messages: { id: string; text: string; createdAt: number; role?: string }[],
) {
  sqlite.exec(`INSERT INTO agent (id, name, order_key, created_at, updated_at)
    VALUES ('search-agent', 'Search Agent', 'a0', 1, 1);
    INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
    VALUES ('search-session', 'search-agent', 'Search Session', 1, 1, 1);`);
  const statement = sqlite.prepare(`INSERT INTO agent_session_message
    (id, session_id, role, data, status, searchable_text, created_at, updated_at)
    VALUES (?, 'search-session', ?, ?, 'success', ?, ?, ?)`);
  for (const message of messages) {
    const parts = [{ id: message.id, type: 'text', state: 'done', text: message.text }] as const;
    statement.run(
      message.id,
      message.role ?? 'assistant',
      '{}',
      toSearchableText(parts),
      message.createdAt,
      message.createdAt,
    );
    replaceMessageParts(sqlite, message.id, parts);
  }
}

function applyMigrations(database: DatabaseSync): void {
  const directory = `${process.cwd()}/migrations/sqlite-drizzle`;
  const journal = JSON.parse(
    readFileSync(`${directory}/meta/_journal.json`, 'utf8'),
  ) as MigrationJournal;
  for (const { tag } of journal.entries) {
    const migration = readFileSync(`${directory}/${tag}.sql`, 'utf8');
    for (const statement of migration.split('--> statement-breakpoint')) {
      if (statement.trim()) database.exec(statement);
    }
  }
}

function hybridRow(row: Record<string, unknown>): unknown[] {
  return Object.assign(Object.values(row), row);
}
