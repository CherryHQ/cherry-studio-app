import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import {
  backfillSearchableText,
  CUSTOM_SQL_JOURNAL_KEY,
  customSqlStatements,
  installMessageSearch,
} from '../customSql';
import {
  applyDatabaseMigrations,
  type DatabaseMigrationProgress,
  hasHeavyPendingMigrations,
  type MigrationSqliteClient,
} from '../migrationRunner';
import { migrations } from '../migrations';

function createAsyncAdapter(raw: DatabaseSync): MigrationSqliteClient {
  return {
    execAsync: async (sql: string) => {
      raw.exec(sql);
    },
    runAsync: async (sql: string, ...params: unknown[]) => {
      const bound = (
        params.length === 1 && Array.isArray(params[0]) ? params[0] : params
      ) as SQLInputValue[];
      const result = raw.prepare(sql).run(...bound);
      return {
        changes: Number(result.changes),
        lastInsertRowId: Number(result.lastInsertRowid),
      };
    },
    getAllAsync: async <T>(sql: string, ...params: unknown[]) => {
      const bound = (
        params.length === 1 && Array.isArray(params[0]) ? params[0] : params
      ) as SQLInputValue[];
      return raw.prepare(sql).all(...bound) as T[];
    },
    getFirstAsync: async <T>(sql: string, ...params: unknown[]) => {
      const bound = (
        params.length === 1 && Array.isArray(params[0]) ? params[0] : params
      ) as SQLInputValue[];
      return (raw.prepare(sql).get(...bound) as T | undefined) ?? null;
    },
  } as unknown as MigrationSqliteClient;
}

function wrapRunAsync(
  adapter: MigrationSqliteClient,
  onRun: (sql: string, params: unknown[]) => void,
): MigrationSqliteClient {
  const originalRun = adapter.runAsync as (sql: string, ...params: unknown[]) => Promise<unknown>;
  return {
    ...adapter,
    runAsync: (async (sql: string, ...params: unknown[]) => {
      onRun(sql, params);
      return originalRun.call(adapter, sql, ...params);
    }) as MigrationSqliteClient['runAsync'],
  };
}

function create0017Database(raw: DatabaseSync) {
  raw.exec('PRAGMA foreign_keys = ON');
  return applyDatabaseMigrations(createAsyncAdapter(raw), migrations, { targetCount: 18 });
}

describe('resumable async migrationRunner', () => {
  test('upgrades a populated 0017 database through 0020 with monotonic progress and strict integrity', async () => {
    const raw = new DatabaseSync(':memory:');
    try {
      await create0017Database(raw);
      raw.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
          VALUES ('agent', 'Agent', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, forked_from_session_id, last_activity_at, created_at, updated_at)
          VALUES ('root', 'agent', NULL, 10, 1, 10),
                 ('fork', 'agent', 'root', 30, 2, 30),
                 ('empty', 'agent', NULL, 5, 3, 5);
      `);
      const insertMsg = raw.prepare(`
        INSERT INTO agent_session_message
          (id, session_id, parent_id, turn_id, siblings_group_id, role, data, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 0, ?, ?, 'success', ?, ?)
      `);
      const bigOutput = {
        value: { stdout: 'z'.repeat(40_000), exitCode: 0, status: 'done' },
        artifacts: null,
      };
      for (let index = 0; index < 12; index += 1) {
        const sid = index < 6 ? 'root' : 'fork';
        const prev = index === 0 || index === 6 ? null : `m-${index - 1}`;
        const role = index % 2 === 0 ? 'user' : 'assistant';
        const parts =
          index === 3
            ? [
                {
                  id: 'tool-big',
                  type: 'dynamic-tool',
                  toolCallId: 'call-big',
                  toolRef: { source: 'builtin', capabilityId: 'run_js' },
                  toolName: 'run_js',
                  title: 'run_js',
                  state: 'output-available',
                  output: bigOutput,
                },
              ]
            : index === 5
              ? [
                  {
                    id: 'tool-adapt',
                    type: 'dynamic-tool',
                    toolCallId: 'call-adapt',
                    toolRef: { source: 'builtin', capabilityId: 'adapt_skill' },
                    toolName: 'adapt_skill',
                    title: 'adapt_skill',
                    state: 'output-available',
                    output: bigOutput,
                  },
                ]
              : [{ id: `p-${index}`, type: 'text', text: `Message ${index}`, state: 'done' }];
        insertMsg.run(
          `m-${index}`,
          sid,
          prev,
          `t-${Math.floor(index / 2)}`,
          role,
          JSON.stringify({ parts }),
          100 + index,
          100 + index,
        );
      }

      const progressEvents: DatabaseMigrationProgress[] = [];
      await applyDatabaseMigrations(createAsyncAdapter(raw), migrations, {
        messageBatchRows: 3,
        messageBatchBytes: 1024,
        sessionBatchSize: 1,
        sessionBatchMessages: 4,
        onProgress: (progress) => progressEvents.push(progress),
      });

      expect(raw.prepare('SELECT count(*) AS count FROM __drizzle_migrations').get()).toEqual({
        count: migrations.journal.entries.length,
      });
      expect(
        raw.prepare("SELECT key FROM app_state WHERE key LIKE 'migration-progress:%'").all(),
      ).toEqual([]);

      // Big run_js output was offloaded with artifacts normalized to [], while adapt_skill stayed inline.
      expect(raw.prepare('SELECT count(*) AS count FROM agent_session_tool_output').get()).toEqual({
        count: 1,
      });
      const bigPart = JSON.parse(
        (
          raw
            .prepare("SELECT payload FROM agent_session_message_part WHERE message_id = 'm-3'")
            .get() as { payload: string }
        ).payload,
      );
      expect(bigPart.output.artifacts).toEqual([]);
      expect(bigPart.output.$deferredToolResult.messageId).toBe('m-3');
      const adaptPart = JSON.parse(
        (
          raw
            .prepare("SELECT payload FROM agent_session_message_part WHERE message_id = 'm-5'")
            .get() as { payload: string }
        ).payload,
      );
      expect(adaptPart.output).toEqual(bigOutput);

      // Timeline positions, reply links, and family metadata match full migration semantics.
      expect(
        raw
          .prepare(
            "SELECT id, pos, reply_id FROM agent_session_message WHERE session_id = 'root' ORDER BY pos",
          )
          .all(),
      ).toEqual([
        { id: 'm-0', pos: 1, reply_id: null },
        { id: 'm-1', pos: 2, reply_id: 'm-0' },
        { id: 'm-2', pos: 3, reply_id: null },
        { id: 'm-3', pos: 4, reply_id: 'm-2' },
        { id: 'm-4', pos: 5, reply_id: null },
        { id: 'm-5', pos: 6, reply_id: 'm-4' },
      ]);
      expect(
        raw
          .prepare(
            'SELECT id, last_pos, root_session_id, family_last_activity_at FROM agent_session ORDER BY id',
          )
          .all(),
      ).toEqual([
        { id: 'empty', last_pos: 0, root_session_id: 'empty', family_last_activity_at: 5 },
        { id: 'fork', last_pos: 6, root_session_id: 'root', family_last_activity_at: 0 },
        { id: 'root', last_pos: 6, root_session_id: 'root', family_last_activity_at: 30 },
      ]);
      expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(raw.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });

      const determinate = progressEvents.filter((event) => event.total > 0);
      expect(determinate.length).toBeGreaterThan(2);
      for (let i = 0; i < determinate.length; i += 1) {
        expect(determinate[i]!.completed).toBeLessThanOrEqual(determinate[i]!.total);
        if (i > 0) {
          expect(determinate[i]!.completed).toBeGreaterThanOrEqual(determinate[i - 1]!.completed);
        }
      }
      expect(determinate.at(-1)).toEqual({ completed: 1000, total: 1000 });
    } finally {
      raw.close();
    }
  });

  test('resumes 0018 and 0019 cleanly after mid-migration interruptions on a WAL database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cherry-resume-'));
    const dbPath = join(dir, 'cherry.db');
    try {
      const raw = new DatabaseSync(dbPath);
      raw.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
      await create0017Database(raw);
      raw.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('agent', 'Agent', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at)
          VALUES ('s1', 'agent', 10, 1, 10), ('s2', 'agent', 20, 2, 20), ('s3', 'agent', 30, 3, 30);
      `);
      const ins = raw.prepare(`
        INSERT INTO agent_session_message
          (id, session_id, parent_id, turn_id, siblings_group_id, role, data, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 0, ?, ?, 'success', ?, ?)
      `);
      for (const sid of ['s1', 's2', 's3']) {
        let prev: string | null = null;
        for (let i = 0; i < 4; i += 1) {
          const id = `${sid}-m-${i}`;
          ins.run(
            id,
            sid,
            prev,
            `t-${i}`,
            i % 2 === 0 ? 'user' : 'assistant',
            JSON.stringify({ parts: [{ id: `p-${id}`, type: 'text', text: id, state: 'done' }] }),
            i + 1,
            i + 1,
          );
          prev = id;
        }
      }

      // 1) Interrupt right after 0018 writes its first progress batch (during the second batch).
      const adapter = createAsyncAdapter(raw);
      let progressWrites = 0;
      const failOnSecond0018Progress = wrapRunAsync(adapter, (sql, params) => {
        if (
          sql.includes('INSERT INTO app_state') &&
          String(params[0] ?? '').includes('migration-progress:0018')
        ) {
          progressWrites += 1;
          if (progressWrites === 2) throw new Error('Simulated process kill during 0018 batch 2');
        }
      });

      await expect(
        applyDatabaseMigrations(failOnSecond0018Progress, migrations, {
          messageBatchRows: 3,
          messageBatchBytes: 64 * 1024,
        }),
      ).rejects.toThrow('Simulated process kill during 0018 batch 2');

      // 0018 must not be recorded as applied yet, and batch 1's 3 messages remain committed with cursor.
      expect(raw.prepare('SELECT count(*) AS count FROM __drizzle_migrations').get()).toEqual({
        count: 18,
      });
      expect(raw.prepare('SELECT count(*) AS count FROM agent_session_message_part').get()).toEqual(
        {
          count: 3,
        },
      );
      const saved0018 = JSON.parse(
        (
          raw
            .prepare(
              "SELECT value FROM app_state WHERE key = 'migration-progress:0018_agent_session_message_parts'",
            )
            .get() as { value: string }
        ).value,
      );
      expect(saved0018).toMatchObject({ lastRowid: 3, processed: 3, total: 12 });

      // 2) Resume and fail mid-0019 session batch 2.
      let progress0019Writes = 0;
      const failOnSecond0019Progress = wrapRunAsync(adapter, (sql, params) => {
        if (
          sql.includes('INSERT INTO app_state') &&
          String(params[0] ?? '').includes('migration-progress:0019')
        ) {
          progress0019Writes += 1;
          if (progress0019Writes === 2)
            throw new Error('Simulated process kill during 0019 batch 2');
        }
      });

      await expect(
        applyDatabaseMigrations(failOnSecond0019Progress, migrations, {
          messageBatchRows: 3,
          sessionBatchSize: 1,
          sessionBatchMessages: 100,
        }),
      ).rejects.toThrow('Simulated process kill during 0019 batch 2');

      // 0018 completed cleanly and committed; 0019 is still pending with cursor at session 1.
      expect(raw.prepare('SELECT count(*) AS count FROM __drizzle_migrations').get()).toEqual({
        count: 19,
      });
      expect(raw.prepare('SELECT count(*) AS count FROM agent_session_message_part').get()).toEqual(
        {
          count: 12,
        },
      );

      // 3) Resume to completion.
      await applyDatabaseMigrations(adapter, migrations, {
        messageBatchRows: 3,
        sessionBatchSize: 1,
      });

      expect(raw.prepare('SELECT count(*) AS count FROM __drizzle_migrations').get()).toEqual({
        count: migrations.journal.entries.length,
      });
      expect(raw.prepare('SELECT count(*) AS count FROM agent_session_message_part').get()).toEqual(
        {
          count: 12,
        },
      );
      expect(raw.prepare('SELECT id, last_pos FROM agent_session ORDER BY id').all()).toEqual([
        { id: 's1', last_pos: 4 },
        { id: 's2', last_pos: 4 },
        { id: 's3', last_pos: 4 },
      ]);
      expect(
        raw.prepare("SELECT key FROM app_state WHERE key LIKE 'migration-progress:%'").all(),
      ).toEqual([]);
      expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(raw.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
      raw.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('drops legacy v0.1.x UPDATE OF data FTS trigger before 0018 without touching modern triggers', async () => {
    // Case A: v0.1.x database with AFTER UPDATE OF data trigger
    const legacy = new DatabaseSync(':memory:');
    try {
      await create0017Database(legacy);
      legacy.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS agent_session_message_fts USING fts5(
          searchable_text, content='agent_session_message', content_rowid='fts_rowid', tokenize='trigram'
        );
        CREATE TRIGGER agent_session_message_ai AFTER INSERT ON agent_session_message BEGIN
          UPDATE agent_session_message SET
            fts_rowid = (SELECT COALESCE(MAX(fts_rowid), 0) + 1 FROM agent_session_message),
            searchable_text = COALESCE((
              SELECT group_concat(text, char(10)) FROM (
                SELECT json_extract(value, '$.text') AS text
                FROM json_each(json_extract(NEW.data, '$.parts'))
                WHERE json_extract(value, '$.type') = 'text' AND json_extract(value, '$.text') IS NOT NULL
              )
            ), '')
          WHERE id = NEW.id;
          INSERT INTO agent_session_message_fts(rowid, searchable_text)
          SELECT fts_rowid, searchable_text FROM agent_session_message WHERE id = NEW.id;
        END;
        CREATE TRIGGER agent_session_message_au AFTER UPDATE OF data ON agent_session_message
        WHEN NEW.status NOT IN ('pending', 'streaming') BEGIN
          INSERT INTO agent_session_message_fts(agent_session_message_fts, rowid, searchable_text)
          VALUES ('delete', OLD.fts_rowid, OLD.searchable_text);
          UPDATE agent_session_message SET searchable_text = COALESCE((
            SELECT group_concat(text, char(10)) FROM (
              SELECT json_extract(value, '$.text') AS text
              FROM json_each(json_extract(NEW.data, '$.parts'))
              WHERE json_extract(value, '$.type') = 'text' AND json_extract(value, '$.text') IS NOT NULL
            )
          ), '') WHERE id = NEW.id;
          INSERT INTO agent_session_message_fts(rowid, searchable_text)
          SELECT fts_rowid, searchable_text FROM agent_session_message WHERE id = NEW.id;
        END;
        INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('a', 'A', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at) VALUES ('s', 'a', 1, 1, 1);
        INSERT INTO agent_session_message (id, session_id, role, data, status, created_at, updated_at)
          VALUES ('m1', 's', 'user', '{"parts":[{"id":"p1","type":"text","text":"searchable legacy phrase"}]}', 'success', 1, 1);
        INSERT INTO app_state (key, value, created_at, updated_at)
          VALUES ('${CUSTOM_SQL_JOURNAL_KEY}', '{"version":"stale"}', 1, 1);
      `);

      const adapter = createAsyncAdapter(legacy);
      await applyDatabaseMigrations(adapter, migrations);

      expect(
        legacy.prepare("SELECT searchable_text FROM agent_session_message WHERE id = 'm1'").get(),
      ).toEqual({
        searchable_text: 'searchable legacy phrase',
      });
      expect(
        legacy
          .prepare(
            "SELECT count(*) AS count FROM agent_session_message_fts WHERE agent_session_message_fts MATCH 'legacy'",
          )
          .get(),
      ).toEqual({ count: 1 });
      expect(
        legacy
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'agent_session_message_au'",
          )
          .get(),
      ).toBeUndefined();
      expect(
        legacy.prepare('SELECT key FROM app_state WHERE key = ?').get(CUSTOM_SQL_JOURNAL_KEY),
      ).toBeUndefined();

      await expect(installMessageSearch(adapter)).resolves.toBe(true);
      await backfillSearchableText(adapter);
      expect(
        legacy
          .prepare(
            "SELECT count(*) AS count FROM agent_session_message_fts WHERE searchable_text LIKE '%legacy%'",
          )
          .get(),
      ).toEqual({ count: 1 });
    } finally {
      legacy.close();
    }

    // Case B: v0.6.5 database already has AFTER UPDATE OF searchable_text trigger
    const modern = new DatabaseSync(':memory:');
    try {
      await create0017Database(modern);
      for (const statement of customSqlStatements) modern.exec(statement);
      modern.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('a', 'A', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at) VALUES ('s', 'a', 1, 1, 1);
        INSERT INTO agent_session_message (id, session_id, role, data, status, searchable_text, created_at, updated_at)
          VALUES ('m1', 's', 'user', '{"parts":[{"id":"p1","type":"text","text":"modern phrase"}]}', 'success', 'modern phrase', 1, 1);
        INSERT INTO app_state (key, value, created_at, updated_at)
          VALUES ('${CUSTOM_SQL_JOURNAL_KEY}', '{"version":"current"}', 1, 1);
      `);

      await applyDatabaseMigrations(createAsyncAdapter(modern), migrations);

      expect(
        modern
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'agent_session_message_au'",
          )
          .get(),
      ).toEqual({ name: 'agent_session_message_au' });
      expect(
        modern.prepare('SELECT value FROM app_state WHERE key = ?').get(CUSTOM_SQL_JOURNAL_KEY),
      ).toEqual({ value: '{"version":"current"}' });
    } finally {
      modern.close();
    }
  });

  test('upgrades a database containing legacy orphan messages when foreign_keys are enabled', async () => {
    const raw = new DatabaseSync(':memory:');
    try {
      await create0017Database(raw);
      raw.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
          VALUES ('agent', 'Agent', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at)
          VALUES ('valid', 'agent', 10, 1, 10);
        INSERT INTO agent_session_message
          (id, session_id, parent_id, turn_id, siblings_group_id, role, data, status, created_at, updated_at)
        VALUES ('m-valid', 'valid', NULL, 't-1', 0, 'user', '{"parts":[{"id":"p1","type":"text","text":"ok","state":"done"}]}', 'success', 1, 1);
        PRAGMA foreign_keys = OFF;
        INSERT INTO agent_session_message
          (id, session_id, parent_id, turn_id, siblings_group_id, role, data, status, created_at, updated_at)
        VALUES ('m-orphan', 'deleted-session', NULL, 't-2', 0, 'user', '{"parts":[{"id":"p2","type":"text","text":"orphan","state":"done"}]}', 'success', 2, 2);
        PRAGMA foreign_keys = ON;
      `);

      await applyDatabaseMigrations(createAsyncAdapter(raw), migrations, {
        messageBatchRows: 1,
      });

      expect(raw.prepare('SELECT count(*) AS count FROM __drizzle_migrations').get()).toEqual({
        count: migrations.journal.entries.length,
      });
      expect(raw.prepare('SELECT message_id FROM agent_session_message_part').all()).toEqual([
        { message_id: 'm-valid' },
      ]);
      expect(
        JSON.parse(
          (
            raw.prepare("SELECT data FROM agent_session_message WHERE id = 'm-orphan'").get() as {
              data: string;
            }
          ).data,
        ),
      ).toEqual({ parts: [{ id: 'p2', type: 'text', text: 'orphan', state: 'done' }] });
      expect(
        raw.prepare("SELECT pos FROM agent_session_message WHERE id = 'm-orphan'").get(),
      ).toEqual({ pos: 1 });
    } finally {
      raw.close();
    }
  });

  test('chunks a single giant session in 0019 and survives mid-session interruption and 0018 index crashes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cherry-giant-'));
    const dbPath = join(dir, 'cherry.db');
    try {
      const raw = new DatabaseSync(dbPath);
      raw.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
      await create0017Database(raw);
      raw.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
          VALUES ('agent', 'Agent', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at)
          VALUES ('giant', 'agent', 100, 1, 100);
      `);
      const ins = raw.prepare(`
        INSERT INTO agent_session_message
          (id, session_id, parent_id, turn_id, siblings_group_id, role, data, status, created_at, updated_at)
        VALUES (?, 'giant', ?, ?, 0, ?, ?, 'success', ?, ?)
      `);
      let prev: string | null = null;
      for (let i = 0; i < 12; i += 1) {
        const id = `gm-${i}`;
        ins.run(
          id,
          prev,
          `t-${Math.floor(i / 2)}`,
          i % 2 === 0 ? 'user' : 'assistant',
          JSON.stringify({ parts: [{ id: `p-${id}`, type: 'text', text: id, state: 'done' }] }),
          i + 1,
          i + 1,
        );
        prev = id;
      }

      const adapter = createAsyncAdapter(raw);
      const originalExec = adapter.execAsync as (sql: string) => Promise<void>;
      let failedIndex = false;
      const failOnFourthIndex: MigrationSqliteClient = {
        ...adapter,
        execAsync: async (sql: string) => {
          if (!failedIndex && sql.includes('agent_session_message_part_session_type_msg_idx')) {
            failedIndex = true;
            throw new Error('Simulated crash during 0018 index #4');
          }
          return originalExec(sql);
        },
      };

      await expect(
        applyDatabaseMigrations(failOnFourthIndex, migrations, { messageBatchRows: 4 }),
      ).rejects.toThrow('Simulated crash during 0018 index #4');
      expect(raw.prepare('SELECT count(*) AS count FROM __drizzle_migrations').get()).toEqual({
        count: 18,
      });

      // Resume past 0018 indexes into 0019 chunked giant session and crash mid-chunk.
      let chunkWrites = 0;
      const failOnSecondChunk = wrapRunAsync(adapter, (sql) => {
        if (sql.startsWith('UPDATE agent_session_message SET pos = ?, reply_id = ? WHERE id = ?')) {
          chunkWrites += 1;
          if (chunkWrites === 5) {
            throw new Error('Simulated crash mid giant-session chunk');
          }
        }
      });

      await expect(
        applyDatabaseMigrations(failOnSecondChunk, migrations, {
          messageBatchRows: 3,
          sessionBatchSize: 1,
          sessionBatchMessages: 4,
        }),
      ).rejects.toThrow('Simulated crash mid giant-session chunk');

      // 0018 completed (19), first 3 messages committed in chunk 1, 0019 still pending.
      expect(raw.prepare('SELECT count(*) AS count FROM __drizzle_migrations').get()).toEqual({
        count: 19,
      });
      expect(
        raw.prepare('SELECT count(*) AS count FROM agent_session_message WHERE pos > 0').get(),
      ).toEqual({ count: 3 });

      await applyDatabaseMigrations(adapter, migrations, {
        messageBatchRows: 3,
        sessionBatchSize: 1,
        sessionBatchMessages: 4,
      });

      expect(raw.prepare('SELECT count(*) AS count FROM __drizzle_migrations').get()).toEqual({
        count: migrations.journal.entries.length,
      });
      expect(
        raw
          .prepare('SELECT id, pos, reply_id FROM agent_session_message ORDER BY pos')
          .all()
          .slice(0, 4),
      ).toEqual([
        { id: 'gm-0', pos: 1, reply_id: null },
        { id: 'gm-1', pos: 2, reply_id: 'gm-0' },
        { id: 'gm-2', pos: 3, reply_id: null },
        { id: 'gm-3', pos: 4, reply_id: 'gm-2' },
      ]);
      expect(raw.prepare('SELECT last_pos FROM agent_session WHERE id = ?').get('giant')).toEqual({
        last_pos: 12,
      });
      expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(raw.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
      raw.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('identifies heavy data migrations accurately across bundle versions', () => {
    expect(hasHeavyPendingMigrations(migrations, 18)).toBe(true);
    expect(hasHeavyPendingMigrations(migrations, 19)).toBe(true);
    expect(hasHeavyPendingMigrations(migrations, migrations.journal.entries.length)).toBe(false);

    const extendedBundle = {
      journal: {
        entries: [
          ...migrations.journal.entries,
          { idx: 21, when: 1796380000000, tag: '0021_desktop_connection_relay' },
        ],
      },
      migrations: {
        ...migrations.migrations,
        m0021: 'ALTER TABLE `desktop_connection` ADD `relay_url` text;',
      },
    };
    expect(hasHeavyPendingMigrations(extendedBundle, migrations.journal.entries.length)).toBe(
      false,
    );
    expect(hasHeavyPendingMigrations(extendedBundle, 18)).toBe(true);
  });
});
