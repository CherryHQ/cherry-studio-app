import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite';

import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { JsonValue } from '@earendil-works/chord/json';
import type { SqliteExecutor, SqliteValue } from '@earendil-works/chord/sqlite';
import { createModels } from '@earendil-works/pi-ai/models';
import {
  createRegistry,
  defineDoc,
  Harness,
  SessionFailed,
  StorageRequestError,
  UserEntry,
  type ConversationId,
  type Cursor,
  type EntryId,
  type EntryRecord,
  type StorageWrite,
  type StoredDocument,
  type SubmissionId,
  type TaskId,
} from '@earendil-works/pi-durable';
import {
  applySqliteMigrations,
  SQLITE_MIGRATIONS,
  SqliteStorage,
} from '@earendil-works/pi-durable/storage/sqlite';
import { commitWrites, registerStorageConformance } from '@earendil-works/pi-durable/testing';
import type { SQLiteDatabase } from 'expo-sqlite';

import { AgentSqlDatabase } from '@/backend/data/db/AgentSqlDatabase';

import { isStorageOutOfMemoryError } from '../../durableTypes';

registerStorageConformance(
  { describe, expect: (actual) => expect(actual), it },
  'SQLite with a 1 KiB read budget',
  async (run) => {
    const raw = new DatabaseSync(':memory:');
    const storage = await SqliteStorage.open(createTrackedSqlite(raw, 1024).db);
    try {
      await run(storage);
    } finally {
      await storage.close(BACKGROUND_CONTEXT);
    }
  },
);

type QueryRecord = {
  method: 'get' | 'all';
  sql: string;
  rowCount: number;
  payloadBytes: number;
};

function payloadColumnBytes(row: Record<string, SQLOutputValue>): number {
  const column = row.record ?? row.content;
  return typeof column === 'string' ? Buffer.byteLength(column, 'utf8') : 0;
}

function createTrackedSqlite(raw: DatabaseSync, maxPayloadReadBytes?: number) {
  const queries: QueryRecord[] = [];
  const writes: { sql: string; parameters: number; characters: number }[] = [];
  let closed = 0;

  const makeExecutor = (): SqliteExecutor => ({
    async exec(sql) {
      raw.exec(sql);
    },
    async run(sql, ...params) {
      writes.push({
        sql,
        parameters: params.length,
        characters: params.reduce<number>(
          (sum, value) => sum + (typeof value === 'string' ? value.length : 0),
          0,
        ),
      });
      raw.prepare(sql).run(...(params as SQLInputValue[]));
    },
    async runCounted(sql, ...params) {
      return Number(raw.prepare(sql).run(...(params as SQLInputValue[])).changes);
    },
    async get<Row extends object>(sql: string, ...params: unknown[]) {
      const row = raw.prepare(sql).get(...(params as SQLInputValue[])) as
        | Record<string, SQLOutputValue>
        | undefined;
      queries.push({
        method: 'get',
        sql,
        rowCount: row ? 1 : 0,
        payloadBytes: row ? payloadColumnBytes(row) : 0,
      });
      return row as Row | undefined;
    },
    async all<Row extends object>(sql: string, ...params: unknown[]) {
      const rows = raw.prepare(sql).all(...(params as SQLInputValue[])) as Record<
        string,
        SQLOutputValue
      >[];
      const payloadBytes = rows.reduce((sum, row) => sum + payloadColumnBytes(row), 0);
      queries.push({
        method: 'all',
        sql,
        rowCount: rows.length,
        payloadBytes,
      });
      return rows as Row[];
    },
  });

  const executor = makeExecutor();
  const db = {
    ...executor,
    ...(maxPayloadReadBytes !== undefined ? { maxPayloadReadBytes } : {}),
    async transaction<T>(callback: (tx: SqliteExecutor) => Promise<T>) {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const result = await callback(makeExecutor());
        raw.exec('COMMIT');
        return result;
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
    async close() {
      closed++;
      raw.close();
    },
  };

  return {
    db,
    queries,
    writes,
    clearQueries: () => {
      queries.length = 0;
    },
    closeCount: () => closed,
  };
}

function harnessOptions(registry = createRegistry()) {
  return {
    models: createModels({
      authContext: { env: async () => undefined, fileExists: async () => false },
    }),
    registry,
  };
}

function makeUserEntry(label: string, paddingBytes: number, timestamp: number) {
  return {
    kind: UserEntry.kind,
    model: [
      {
        role: 'user' as const,
        content: `${label}:${'x'.repeat(paddingBytes)}`,
        timestamp,
      },
    ],
  };
}

async function scanAllPages(
  storage: SqliteStorage,
  conversationId: ConversationId,
  order: 'ascending' | 'descending',
  limit: number,
  bounds: { minEntryId?: number; maxEntryId?: number } = {},
): Promise<EntryRecord[]> {
  const collected: EntryRecord[] = [];
  let cursor: Record<string, never> | Record<string, number | string> | undefined;
  do {
    const page = await storage.scanEntries(
      {
        conversationId,
        order,
        ...(bounds.minEntryId !== undefined ? { minEntryId: bounds.minEntryId as never } : {}),
        ...(bounds.maxEntryId !== undefined ? { maxEntryId: bounds.maxEntryId as never } : {}),
      },
      limit,
      cursor,
      BACKGROUND_CONTEXT,
    );
    collected.push(...page.items);
    cursor = page.next as typeof cursor;
  } while (cursor !== undefined);
  return collected;
}

describe('SqliteStorage schema v2 to v3 migration', () => {
  const v2Migrations = SQLITE_MIGRATIONS.slice(0, 2);

  test('reads migrated task kinds, request IDs, and singleton and keyed document addresses', async () => {
    const raw = new DatabaseSync(':memory:');
    const tracked = createTrackedSqlite(raw, 1024);
    await applySqliteMigrations(tracked.db, v2Migrations);
    expect(raw.prepare('SELECT version FROM durable_schema').get()).toEqual({ version: 2 });
    raw.exec(`
      INSERT INTO conversations (id, record) VALUES (2, '{"id":2,"ownership":{"kind":"ownerless"}}');
      INSERT INTO tasks (id, conversation_id, kind, status, abort_requested, background, record)
        VALUES (3, 2, '"pi.tool"', 'pending', 0, 0,
          '{"id":3,"conversationId":2,"kind":"pi.tool","version":1,"input":null,"background":false,"abortRequested":false,"state":{"status":"pending","checkpoint":null}}');
      INSERT INTO submissions (id, conversation_id, request_id, status, record)
        VALUES (4, 2, '"req-1"', 'queued',
          '{"id":4,"conversationId":2,"requestId":"req-1","type":"input","status":"queued"}');
      INSERT INTO documents (id, kind, family, key_value, scope_kind, owner_id, created_at, record)
        VALUES (5, '"cherry.session"', 0, '""', 'session', 0, 1,
            '{"id":5,"kind":"cherry.session","scope":{"kind":"session"},"createdAt":1}'),
          (6, '"cherry.session"', 1, '"key-1"', 'session', 0, 1,
            '{"id":6,"kind":"cherry.session","key":"key-1","scope":{"kind":"session"},"createdAt":1}');
    `);

    const storage = await SqliteStorage.open(tracked.db);
    try {
      expect(raw.prepare('SELECT version FROM durable_schema').get()).toEqual({ version: 3 });

      const conversationId = 2 as ConversationId;
      await expect(
        storage.submissionByRequest(conversationId, 'req-1', BACKGROUND_CONTEXT),
      ).resolves.toMatchObject({ id: 4, requestId: 'req-1' });
      const tasks = await storage.scanTasks(
        { conversationId, kind: 'pi.tool' },
        2,
        undefined,
        BACKGROUND_CONTEXT,
      );
      expect(tasks.items.map((task) => task.id)).toEqual([3]);

      const address = { kind: 'cherry.session', scope: { kind: 'session' as const } };
      const documents = await storage.scanDocuments(
        { ...address, at: 'current' },
        2,
        undefined,
        BACKGROUND_CONTEXT,
      );
      expect(documents.items.map((document) => document.id)).toEqual([5, 6]);
      await expect(storage.findDocument(address, 'current', BACKGROUND_CONTEXT)).resolves.toEqual(
        documents.items[0],
      );
      await expect(
        storage.findDocument({ ...address, key: 'key-1' }, 'current', BACKGROUND_CONTEXT),
      ).resolves.toEqual(documents.items[1]);
    } finally {
      await storage.close(BACKGROUND_CONTEXT);
    }
  });

  test.each([
    { label: 'a lone surrogate', requestId: '\ud800' },
    { label: 'a NUL', requestId: 'req\u0000-1' },
  ])('rejects $label in an indexed string and rolls back the migration', async ({ requestId }) => {
    const raw = new DatabaseSync(':memory:');
    const tracked = createTrackedSqlite(raw, 1024);
    const encodedRequestId = JSON.stringify(requestId);
    await applySqliteMigrations(tracked.db, v2Migrations);
    raw
      .prepare(
        "INSERT INTO submissions (id, conversation_id, request_id, status, record) VALUES (3, 2, ?, 'queued', '{}')",
      )
      .run(encodedRequestId);
    // Leave the in-memory database open once so the failed open's rollback can be inspected.
    const close = jest.spyOn(tracked.db, 'close').mockResolvedValueOnce(undefined);
    try {
      await expect(SqliteStorage.open(tracked.db)).rejects.toThrow(
        'an indexed string holds a lone surrogate or NUL, which plain text cannot keep',
      );
      expect(close).toHaveBeenCalledTimes(1);
      expect(raw.prepare('SELECT version FROM durable_schema').get()).toEqual({ version: 2 });
      expect(raw.prepare('SELECT request_id FROM submissions').get()).toEqual({
        request_id: encodedRequestId,
      });
    } finally {
      await tracked.db.close();
    }
  });
});

describe('SqliteStorage payload byte budget', () => {
  test('isolates an oversized conversation read within a shared Harness', async () => {
    const raw = new DatabaseSync(':memory:');
    const { db } = createTrackedSqlite(raw, 1024);
    const storage = await SqliteStorage.open(db);
    const harness = await Harness.open(storage, harnessOptions(), BACKGROUND_CONTEXT);
    try {
      const ownerless = { ownership: { kind: 'ownerless' as const } };
      const oversized = await harness.createConversation(ownerless, BACKGROUND_CONTEXT);
      const healthy = await harness.createConversation(ownerless, BACKGROUND_CONTEXT);
      for (const conversation of [oversized, healthy])
        await conversation.commit(
          (tx) => tx.appendEntry(conversation.id, makeUserEntry('First', 400, 1)),
          BACKGROUND_CONTEXT,
        );

      const all = db.all.bind(db);
      const error = new AggregateError([], 'NativeDatabase rejected the read');
      error.errors.push(error, new Error('CursorWindowAllocationException'));
      db.all = async (sql, ...params) => {
        if (sql.includes('octet_length(record)') && params[0] === oversized.id) throw error;
        return all(sql, ...params);
      };

      const read = oversized.entries({}, 16, undefined, BACKGROUND_CONTEXT);
      await expect(read).rejects.toBeInstanceOf(StorageRequestError);
      await expect(read).rejects.toMatchObject({ cause: error });
      expect(await read.catch(isStorageOutOfMemoryError)).toBe(true);

      expect((await healthy.entries({}, 16, undefined, BACKGROUND_CONTEXT)).items).toHaveLength(1);
      const second = await healthy.commit(
        (tx) => tx.appendEntry(healthy.id, makeUserEntry('Second', 400, 2)),
        BACKGROUND_CONTEXT,
      );
      expect((await healthy.entries({}, 16, undefined, BACKGROUND_CONTEXT)).items[0]).toEqual(
        second,
      );
    } finally {
      await harness.close(BACKGROUND_CONTEXT);
    }
  });

  test.each(['auto-rollback', 'rollback failure'] as const)(
    'handles a transactional conversation read OOM with %s',
    async (rollback) => {
      const raw = new DatabaseSync(':memory:');
      const { db } = createTrackedSqlite(raw);
      const oom = new Error('SQLITE_NOMEM');
      const rollbackError = new Error('SQLITE_BUSY during rollback');
      const execAsync = jest.fn(async (sql: string) => {
        if (sql === 'ROLLBACK' && rollback === 'rollback failure') throw rollbackError;
        await db.exec(sql);
      });
      const all = jest.fn(db.all);
      const database = new AgentSqlDatabase({
        execAsync,
        getAllAsync: (sql: string, params: SqliteValue[]) => all(sql, ...params),
        getFirstAsync: async (sql: string, params: SqliteValue[]) =>
          (await db.get(sql, ...params)) ?? null,
        runAsync: async (sql: string, params: SqliteValue[]) => ({
          changes: await db.runCounted(sql, ...params),
        }),
        closeAsync: db.close,
      } as unknown as SQLiteDatabase);
      const budget = jest.spyOn(database, 'maxPayloadReadBytes', 'get').mockReturnValue(1024);
      const storage = await SqliteStorage.open(database);
      const harness = await Harness.open(storage, harnessOptions(), BACKGROUND_CONTEXT);
      try {
        const options = { ownership: { kind: 'ownerless' as const } };
        const oversized = await harness.createConversation(options, BACKGROUND_CONTEXT);
        const healthy = await harness.createConversation(options, BACKGROUND_CONTEXT);
        all.mockImplementationOnce(async (sql, ...params) => {
          expect(sql).toContain('octet_length(record)');
          expect(params).toContain(oversized.id);
          expect(raw.isTransaction).toBe(true);
          if (rollback === 'auto-rollback') raw.exec('ROLLBACK');
          throw oom;
        });
        const read = harness.commit(
          (tx) => tx.scanTasks({ conversationId: oversized.id }, 16),
          BACKGROUND_CONTEXT,
        );
        if (rollback === 'auto-rollback') {
          await expect(read).rejects.toBeInstanceOf(StorageRequestError);
          await expect(read).rejects.toMatchObject({ cause: oom });
          await expect(database.get('SELECT 1 AS value')).resolves.toEqual({ value: 1 });
          const entry = await healthy.commit(
            (tx) => tx.appendEntry(healthy.id, makeUserEntry('Healthy', 0, 1)),
            BACKGROUND_CONTEXT,
          );
          await expect(
            healthy.entries({}, 16, undefined, BACKGROUND_CONTEXT),
          ).resolves.toMatchObject({
            items: [entry],
          });
        } else {
          await expect(read).rejects.toBeInstanceOf(AggregateError);
          await expect(read).rejects.toMatchObject({
            errors: [oom, rollbackError],
            durableConnectionFailed: true,
          });
          const failure = await read.catch((error: unknown) => error);
          const next = healthy.entries({}, 16, undefined, BACKGROUND_CONTEXT);
          await expect(next).rejects.toBeInstanceOf(SessionFailed);
          await expect(next).rejects.toMatchObject({ cause: failure });
        }
        expect(execAsync).toHaveBeenLastCalledWith(
          rollback === 'auto-rollback' ? 'COMMIT' : 'ROLLBACK',
        );
      } finally {
        budget.mockRestore();
        await harness.close(BACKGROUND_CONTEXT).catch(() => undefined);
      }
    },
  );

  test.each(['global task scan', 'commit'] as const)(
    'a SQLite OOM during a %s still fails the shared Harness',
    async (operation) => {
      const { db } = createTrackedSqlite(new DatabaseSync(':memory:'), 1024);
      const storage = await SqliteStorage.open(db);
      const harness = await Harness.open(storage, harnessOptions(), BACKGROUND_CONTEXT);
      try {
        const conversation = await harness.createConversation(
          { ownership: { kind: 'ownerless' } },
          BACKGROUND_CONTEXT,
        );
        const error = new Error('SQLITE_NOMEM');
        if (operation === 'global task scan') {
          const transaction = db.transaction.bind(db);
          jest.spyOn(db, 'transaction').mockImplementationOnce((read) => {
            return transaction((tx) =>
              read({
                ...tx,
                all: async () => {
                  throw error;
                },
              }),
            );
          });
          await expect(
            harness.commit((tx) => tx.scanTasks({}, 16), BACKGROUND_CONTEXT),
          ).rejects.toBe(error);
        } else {
          jest.spyOn(db, 'transaction').mockRejectedValueOnce(error);
          await expect(
            conversation.commit(
              (tx) => tx.appendEntry(conversation.id, makeUserEntry('New', 0, 1)),
              BACKGROUND_CONTEXT,
            ),
          ).rejects.toBe(error);
        }
        const read = conversation.entries({}, 16, undefined, BACKGROUND_CONTEXT);
        await expect(read).rejects.toBeInstanceOf(SessionFailed);
        await expect(read).rejects.toMatchObject({ cause: error });
      } finally {
        await harness.close(BACKGROUND_CONTEXT).catch(() => undefined);
      }
    },
  );

  test.each(['tasks', 'submissions'] as const)(
    'fills filtered %s pages across byte chunks in both cursor orders',
    async (table) => {
      const budget = 4000;
      const raw = new DatabaseSync(':memory:');
      const tracked = createTrackedSqlite(raw, budget);
      const storage = await SqliteStorage.open(tracked.db);
      const conversationId = 2 as ConversationId;
      const otherConversationId = 3 as ConversationId;
      const records: StorageWrite[] = Array.from({ length: 9 }, (_, index) => {
        const owner = index === 1 ? otherConversationId : conversationId;
        const payload = '界'.repeat(index === 5 ? 1800 : index === 4 ? 600 : 190);
        if (table === 'tasks')
          return {
            type: 'task',
            value: {
              id: (index + 4) as TaskId<JsonValue>,
              conversationId: owner,
              kind: index === 2 ? 'other' : 'budget.test',
              version: 1,
              input: payload,
              state: { status: index === 6 ? 'running' : 'pending', checkpoint: null },
              abortRequested: index === 7,
              background: index === 8,
            },
          };
        return {
          type: 'submission',
          value:
            index === 2 || index >= 6
              ? {
                  id: (index + 4) as SubmissionId,
                  conversationId: owner,
                  type: 'input',
                  status: 'queued',
                }
              : {
                  id: (index + 4) as SubmissionId,
                  conversationId: owner,
                  type: 'input',
                  status: 'unanswered',
                  reason: 'test',
                  detail: payload,
                },
        };
      });
      const scan = (order?: 'ascending' | 'descending', cursor?: Cursor) =>
        table === 'tasks'
          ? storage.scanTasks(
              {
                conversationId,
                kind: 'budget.test',
                status: 'pending',
                abortRequested: false,
                background: false,
                ...(order ? { order } : {}),
              },
              3,
              cursor,
              BACKGROUND_CONTEXT,
            )
          : storage.scanSubmissions(
              { conversationId, status: 'unanswered', ...(order ? { order } : {}) },
              3,
              cursor,
              BACKGROUND_CONTEXT,
            );
      try {
        await commitWrites(
          storage,
          [
            { type: 'conversation', value: { id: conversationId } },
            { type: 'conversation', value: { id: otherConversationId } },
            ...records,
          ],
          BACKGROUND_CONTEXT,
        );
        tracked.clearQueries();
        for (const order of ['ascending', 'descending'] as const) {
          const ids = order === 'ascending' ? [4, 7, 8, 9] : [9, 8, 7, 4];
          const first = await scan(order);
          expect(first.items.map(({ id }) => id)).toEqual(ids.slice(0, 3));
          expect(first.next).toEqual({ after: ids[2], order });
          const last = await scan(undefined, first.next);
          expect(last.items.map(({ id }) => id)).toEqual(ids.slice(3));
          expect(last.next).toBeUndefined();
        }
        const legacy = await scan(undefined, { after: 4 });
        expect(legacy.items.map(({ id }) => id)).toEqual([7, 8, 9]);
        expect(legacy.next).toBeUndefined();
        await expect(scan('descending', { after: 4, order: 'ascending' })).rejects.toThrow(
          'the query asks for descending',
        );
        const reads = tracked.queries.filter(
          ({ method, sql }) => method === 'all' && sql.includes(table),
        );
        expect(reads.some(({ rowCount }) => rowCount > 1)).toBe(true);
        expect(
          reads.some(({ rowCount, payloadBytes }) => rowCount === 1 && payloadBytes > budget),
        ).toBe(true);
        for (const { rowCount, payloadBytes } of reads)
          if (rowCount > 1) expect(payloadBytes + rowCount * 512).toBeLessThanOrEqual(budget);

        const transaction = tracked.db.transaction.bind(tracked.db);
        let finishRead!: () => void;
        const paused = new Promise<void>((resolve) => {
          finishRead = resolve;
        });
        const snapshot = jest
          .spyOn(tracked.db, 'transaction')
          .mockImplementationOnce(async (read) => {
            await paused;
            return transaction(read);
          });
        const reading = scan('descending');
        const closing = storage.close(BACKGROUND_CONTEXT);
        try {
          expect(snapshot).toHaveBeenCalledTimes(1);
          expect(tracked.closeCount()).toBe(0);
        } finally {
          finishRead();
          const [result] = await Promise.all([reading, closing]);
          expect(result.items.map(({ id }) => id)).toEqual([9, 8, 7]);
        }
      } finally {
        await storage.close(BACKGROUND_CONTEXT);
      }
    },
  );

  test('splits bound inserts by combined text and parameter count and persists oversized rows', async () => {
    const raw = new DatabaseSync(':memory:');
    const tracked = createTrackedSqlite(raw);
    const storage = await SqliteStorage.open(tracked.db);
    const conversationId = 2 as ConversationId;
    const budget = 512 * 1024;
    const entries = [
      ...Array.from({ length: 33 }, () => 9000),
      ...Array.from({ length: 7 }, () => 150_000),
      budget + 1,
    ].map(
      (characters, index): EntryRecord => ({
        id: (index + 3) as EntryId,
        conversationId,
        kind: 'test.large',
        data: '界'.repeat(characters),
      }),
    );
    try {
      await commitWrites(
        storage,
        [
          { type: 'conversation', value: { id: conversationId } },
          ...entries.map((value) => ({ type: 'entry' as const, value })),
        ],
        BACKGROUND_CONTEXT,
      );
      const inserts = tracked.writes.filter(
        ({ sql }) => sql.startsWith('INSERT INTO entries ') && sql.includes(' VALUES'),
      );
      const oversized = inserts.filter(({ characters }) => characters > budget);
      expect(oversized).toHaveLength(1);
      expect(oversized[0]?.parameters).toBe(5);
      expect(inserts.reduce((total, { parameters }) => total + parameters, 0)).toBe(
        entries.length * 5,
      );
      for (const { parameters } of inserts) expect(parameters).toBeLessThanOrEqual(100);
      expect(await storage.entry(conversationId, entries.at(-1)!.id, BACKGROUND_CONTEXT)).toEqual(
        expect.objectContaining({ entry: entries.at(-1) }),
      );
    } finally {
      await storage.close(BACKGROUND_CONTEXT);
    }
  });

  test('chunks descending and ascending entry scans in single-query CTEs across forks and matches unbounded reads', async () => {
    const raw = new DatabaseSync(':memory:');
    const writerDb = createTrackedSqlite(raw);
    const writerStorage = await SqliteStorage.open(writerDb.db);
    const harness = await Harness.open(writerStorage, harnessOptions(), BACKGROUND_CONTEXT);

    let parentId!: ConversationId;
    let forkId!: ConversationId;
    const parentEntryIds: number[] = [];
    const childEntryIds: number[] = [];

    await harness.commit(async (tx) => {
      const parent = await tx.createConversation({ ownership: { kind: 'ownerless' } });
      parentId = parent.id;
      for (let i = 0; i < 6; i++) {
        const padding = i === 2 ? 4200 : 900;
        const entry = await tx.appendEntry(parentId, makeUserEntry(`p-${i}`, padding, i));
        parentEntryIds.push(entry.id);
      }
    }, BACKGROUND_CONTEXT);

    await harness.commit(async (tx) => {
      const fork = await tx.forkConversation(parentId, parentEntryIds[3]! as never, {
        ownership: { kind: 'ownerless' },
      });
      forkId = fork.id;
      // Append parent entries after fork cutoff to verify fork upper bound clipping.
      await tx.appendEntry(parentId, makeUserEntry('p-after-fork', 900, 100));
      for (let i = 0; i < 5; i++) {
        const padding = i === 1 ? 4500 : 1000;
        const entry = await tx.appendEntry(forkId, makeUserEntry(`c-${i}`, padding, 200 + i));
        childEntryIds.push(entry.id);
      }
    }, BACKGROUND_CONTEXT);

    const budget = 3500;
    const unboundedDb = createTrackedSqlite(raw);
    const unbounded = await SqliteStorage.open(unboundedDb.db);
    const boundedDb = createTrackedSqlite(raw, budget);
    const bounded = await SqliteStorage.open(boundedDb.db);

    try {
      // Unbounded mode issues zero octet_length queries.
      unboundedDb.clearQueries();
      const expectedDesc = await scanAllPages(unbounded, forkId, 'descending', 3);
      const expectedAsc = await scanAllPages(unbounded, forkId, 'ascending', 3);
      const expectedAllDesc = await scanAllPages(unbounded, forkId, 'descending', 20);
      expect(unboundedDb.queries.some((q) => q.sql.includes('octet_length'))).toBe(false);
      expect(expectedAllDesc).toHaveLength(9);

      // Bounded descending scan: paginated (limit 3) and single-page full fork scan (limit 20).
      boundedDb.clearQueries();
      const actualDesc = await scanAllPages(bounded, forkId, 'descending', 3);
      expect(actualDesc).toEqual(expectedDesc);

      const descBudgetedQueries = boundedDb.queries.filter(
        (q) => q.method === 'all' && q.sql.includes('octet_length'),
      );
      expect(descBudgetedQueries.length).toBeGreaterThan(0);
      expect(descBudgetedQueries.some((q) => q.rowCount === 1 && q.payloadBytes > budget)).toBe(
        true,
      );
      for (const query of descBudgetedQueries) {
        if (query.rowCount > 1) expect(query.payloadBytes).toBeLessThanOrEqual(budget);
      }

      // Bounded full scan across parent + child segments.
      boundedDb.clearQueries();
      const actualAllDesc = await scanAllPages(bounded, forkId, 'descending', 20);
      expect(actualAllDesc).toEqual(expectedAllDesc);
      for (const query of boundedDb.queries) {
        if (query.method === 'all' && query.sql.includes('octet_length') && query.rowCount > 1) {
          expect(query.payloadBytes).toBeLessThanOrEqual(budget);
        }
      }

      // Bounded ascending scan across fork segments and oversized entries.
      boundedDb.clearQueries();
      const actualAsc = await scanAllPages(bounded, forkId, 'ascending', 3);
      expect(actualAsc).toEqual(expectedAsc);
      const ascBudgetedQueries = boundedDb.queries.filter(
        (q) => q.method === 'all' && q.sql.includes('octet_length'),
      );
      expect(ascBudgetedQueries.length).toBeGreaterThan(0);
      expect(ascBudgetedQueries.some((q) => q.rowCount === 1 && q.payloadBytes > budget)).toBe(
        true,
      );
      for (const query of ascBudgetedQueries) {
        if (query.rowCount > 1) expect(query.payloadBytes).toBeLessThanOrEqual(budget);
      }

      // Small entries fitting within budget run 1 single all() query total (no extra probe).
      const generousDb = createTrackedSqlite(raw, 64 * 1024);
      const generous = await SqliteStorage.open(generousDb.db);
      generousDb.clearQueries();
      const childOnly = await generous.scanEntries(
        { conversationId: forkId, minEntryId: childEntryIds[0]! as never },
        10,
        undefined,
        BACKGROUND_CONTEXT,
      );
      expect(childOnly.items).toHaveLength(5);
      const childOnlyAllQueries = generousDb.queries.filter((q) => q.method === 'all');
      expect(childOnlyAllQueries).toHaveLength(1);
      expect(childOnlyAllQueries[0]?.sql).toContain('octet_length');

      // fetchLimit <= 1 skips octet_length (child has 5 entries, parent boundary check has remaining = 1).
      generousDb.clearQueries();
      const boundaryPage = await generous.scanEntries(
        { conversationId: forkId },
        5,
        undefined,
        BACKGROUND_CONTEXT,
      );
      expect(boundaryPage.items).toHaveLength(5);
      expect(boundaryPage.next).toBeDefined();
      const entryAllQueries = generousDb.queries.filter((q) => q.method === 'all');
      expect(entryAllQueries).toHaveLength(2);
      expect(entryAllQueries[0]?.sql).toContain('octet_length');
      expect(entryAllQueries[1]?.sql).not.toContain('octet_length');
      expect(entryAllQueries[1]?.rowCount).toBe(1);
    } finally {
      await harness.close(BACKGROUND_CONTEXT).catch(() => undefined);
      if (raw.isOpen) raw.close();
    }
  });

  test('streams materializeDocument deltas within budget, skips empty tails, and preserves version boundary errors', async () => {
    const raw = new DatabaseSync(':memory:');
    const GrowingDoc = defineDoc<{ items: string[] }>({
      kind: 'test.growing-doc',
      version: 1,
      scope: 'session',
      checkpointWhen: () => false,
      initial: () => ({ items: [] }),
    });
    const EmptyTailDoc = defineDoc<{ label: string }>({
      kind: 'test.empty-tail-doc',
      version: 1,
      scope: 'session',
      checkpointWhen: () => false,
      initial: () => ({ label: 'initial' }),
    });

    const writerDb = createTrackedSqlite(raw);
    const writerStorage = await SqliteStorage.open(writerDb.db);
    const harness = await Harness.open(writerStorage, harnessOptions(), BACKGROUND_CONTEXT);

    await harness.commit(async (tx) => {
      await tx.doc(EmptyTailDoc);
      const doc = await tx.doc(GrowingDoc);
      doc.items.push(`seed:${'a'.repeat(400)}`);
    }, BACKGROUND_CONTEXT);

    for (let i = 0; i < 8; i++) {
      await harness.commit(async (tx) => {
        const doc = await tx.doc(GrowingDoc);
        const size = i === 4 ? 4200 : 700;
        doc.items.push(`delta-${i}:${'d'.repeat(size)}`);
      }, BACKGROUND_CONTEXT);
    }

    const emptyMeta = await writerStorage.findDocument(
      { kind: EmptyTailDoc.definition.kind, scope: { kind: 'session' } },
      'current',
      BACKGROUND_CONTEXT,
    );
    const growingMeta = await writerStorage.findDocument(
      { kind: GrowingDoc.definition.kind, scope: { kind: 'session' } },
      'current',
      BACKGROUND_CONTEXT,
    );
    expect(emptyMeta).toBeDefined();
    expect(growingMeta).toBeDefined();

    const budget = 3000;
    const unboundedDb = createTrackedSqlite(raw);
    const unbounded = await SqliteStorage.open(unboundedDb.db);
    const generousDb = createTrackedSqlite(raw, 64 * 1024);
    const generous = await SqliteStorage.open(generousDb.db);
    const boundedDb = createTrackedSqlite(raw, budget);
    const bounded = await SqliteStorage.open(boundedDb.db);

    try {
      // Unbounded read issues zero octet_length queries.
      unboundedDb.clearQueries();
      const expected = await unbounded.document(growingMeta!.id, 'current', BACKGROUND_CONTEXT);
      expect(expected).toBeDefined();
      expect(expected!.deltasSinceBase).toBe(8);
      expect(unboundedDb.queries.some((q) => q.sql.includes('octet_length'))).toBe(false);

      // 0 deltas after base runs 1 query returning 0 rows.
      boundedDb.clearQueries();
      const emptyDoc = await bounded.document(emptyMeta!.id, 'current', BACKGROUND_CONTEXT);
      expect(emptyDoc).toMatchObject({
        deltasSinceBase: 0,
        value: { label: 'initial' },
      });
      const emptyTailAllQueries = boundedDb.queries.filter((q) => q.method === 'all');
      expect(emptyTailAllQueries).toHaveLength(1);
      expect(emptyTailAllQueries[0]?.rowCount).toBe(0);

      // Small deltas fitting within budget run 1 single all() query.
      generousDb.clearQueries();
      const generousDoc = await generous.document(growingMeta!.id, 'current', BACKGROUND_CONTEXT);
      expect(generousDoc).toEqual(expected);
      expect(generousDb.queries.filter((q) => q.method === 'all')).toHaveLength(1);

      // Large deltas stream across multiple bounded queries + oversized delta as a 1-row CTE result.
      boundedDb.clearQueries();
      const actual: StoredDocument | undefined = await bounded.document(
        growingMeta!.id,
        'current',
        BACKGROUND_CONTEXT,
      );
      expect(actual).toEqual(expected);

      const revisionAllQueries = boundedDb.queries.filter(
        (q) => q.method === 'all' && q.sql.includes('octet_length'),
      );
      expect(revisionAllQueries.length).toBeGreaterThan(1);
      expect(revisionAllQueries.some((q) => q.rowCount === 1 && q.payloadBytes > budget)).toBe(
        true,
      );
      for (const query of revisionAllQueries) {
        if (query.rowCount > 1) expect(query.payloadBytes).toBeLessThanOrEqual(budget);
      }

      // Version boundary mismatch still rejects under bounded replay.
      raw
        .prepare(
          `UPDATE document_revisions SET version = 99
           WHERE document_id = ? AND seq = (SELECT MAX(seq) FROM document_revisions WHERE document_id = ?)`,
        )
        .run(growingMeta!.id, growingMeta!.id);

      await expect(
        bounded.document(growingMeta!.id, 'current', BACKGROUND_CONTEXT),
      ).rejects.toThrow('crosses a stored version boundary without a base');
    } finally {
      await harness.close(BACKGROUND_CONTEXT).catch(() => undefined);
      if (raw.isOpen) raw.close();
    }
  });

  test('honors db.maxPayloadReadBytes, allows options override, and rejects invalid budgets while closing db', async () => {
    const raw = new DatabaseSync(':memory:');
    const writerDb = createTrackedSqlite(raw);
    const writer = await SqliteStorage.open(writerDb.db);
    const harness = await Harness.open(writer, harnessOptions(), BACKGROUND_CONTEXT);
    let conversationId!: ConversationId;
    await harness.commit(async (tx) => {
      const conversation = await tx.createConversation({ ownership: { kind: 'ownerless' } });
      conversationId = conversation.id;
      await tx.appendEntry(conversationId, makeUserEntry('a', 1500, 1));
      await tx.appendEntry(conversationId, makeUserEntry('b', 1500, 2));
      await tx.appendEntry(conversationId, makeUserEntry('c', 1500, 3));
    }, BACKGROUND_CONTEXT);

    // Honors db.maxPayloadReadBytes when options.maxPayloadReadBytes is omitted.
    const defaultDb = createTrackedSqlite(raw, 2500);
    const fromDb = await SqliteStorage.open(defaultDb.db);
    defaultDb.clearQueries();
    await fromDb.scanEntries({ conversationId }, 10, undefined, BACKGROUND_CONTEXT);
    expect(defaultDb.queries.some((q) => q.sql.includes('octet_length'))).toBe(true);

    // options.maxPayloadReadBytes overrides db.maxPayloadReadBytes (single-row budget runs 1 row per query).
    const overrideDb = createTrackedSqlite(raw, 64 * 1024);
    const fromOptions = await SqliteStorage.open(overrideDb.db, { maxPayloadReadBytes: 100 });
    overrideDb.clearQueries();
    const rows = await fromOptions.scanEntries(
      { conversationId },
      10,
      undefined,
      BACKGROUND_CONTEXT,
    );
    expect(rows.items).toHaveLength(3);
    const entryQueries = overrideDb.queries.filter(
      (q) => q.method === 'all' && q.sql.includes('octet_length'),
    );
    expect(entryQueries.map((q) => q.rowCount)).toEqual([1, 1, 1]);

    await harness.close(BACKGROUND_CONTEXT).catch(() => undefined);
    if (raw.isOpen) raw.close();

    // Invalid budgets reject with RangeError and close db.
    for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const invalidRaw = new DatabaseSync(':memory:');
      const tracked = createTrackedSqlite(invalidRaw, invalid);
      await expect(SqliteStorage.open(tracked.db)).rejects.toThrow(RangeError);
      expect(tracked.closeCount()).toBe(1);
    }

    for (const invalid of [0, -5, Number.NaN, Number.NEGATIVE_INFINITY]) {
      const invalidRaw = new DatabaseSync(':memory:');
      const tracked = createTrackedSqlite(invalidRaw, 4096);
      await expect(
        SqliteStorage.open(tracked.db, { maxPayloadReadBytes: invalid }),
      ).rejects.toThrow(RangeError);
      expect(tracked.closeCount()).toBe(1);
    }
  });
});
