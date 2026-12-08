import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { applyDatabaseMigrations, type MigrationSqliteClient } from '../migrationRunner';
import { migrations } from '../migrations';

const batchOptions = {
  checkpointBytes: 1,
  messageBatchRows: 2,
  sessionBatchSize: 1,
  sessionBatchMessages: 3,
};

function migrationClient(
  sqlite: DatabaseSync,
  beforeWrite = (_sql: string, _params: SQLInputValue[]) => {},
  onCheckpoint = () => {},
): MigrationSqliteClient {
  // The runner uses positional bindings, including an occasional pre-packed array.
  const bindings = (params: unknown[]): SQLInputValue[] =>
    (params.length === 1 && Array.isArray(params[0]) ? params[0] : params) as SQLInputValue[];

  return {
    execAsync: async (sql: string) => {
      if (sql.startsWith('PRAGMA wal_checkpoint')) onCheckpoint();
      else if (sql !== 'BEGIN IMMEDIATE') beforeWrite(sql, []);
      sqlite.exec(sql);
    },
    runAsync: async (sql: string, ...params: unknown[]) => {
      const bound = bindings(params);
      beforeWrite(sql, bound);
      const result = sqlite.prepare(sql).run(...bound);
      return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
    },
    getAllAsync: async <T>(sql: string, ...params: unknown[]) =>
      sqlite.prepare(sql).all(...bindings(params)) as T[],
    getFirstAsync: async <T>(sql: string, ...params: unknown[]) =>
      (sqlite.prepare(sql).get(...bindings(params)) as T | undefined) ?? null,
  };
}

function openDatabase(path: string): DatabaseSync {
  const sqlite = new DatabaseSync(path);
  sqlite.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL');

  // 0018 fills the first four bytes of each generated UUID with randomblob(4).
  // Give each committed part a repeatable ID across control and crash/resume,
  // including the ID copied to tool-output rows and embedded in deferred payloads.
  const hasParts = sqlite
    .prepare("SELECT 1 FROM sqlite_master WHERE name = 'agent_session_message_part'")
    .get();
  let partCount = hasParts
    ? Number(
        sqlite.prepare('SELECT count(*) AS count FROM agent_session_message_part').get()?.count,
      )
    : 0;
  sqlite.function('randomblob', (length) => {
    const bytes = Buffer.alloc(Number(length));
    if (length === 4) bytes.writeUInt32BE(++partCount);
    return bytes;
  });
  sqlite.function('random', () => 0);
  return sqlite;
}

function seedLegacyTranscript(sqlite: DatabaseSync): void {
  sqlite.exec(`
    INSERT INTO agent (id, name, order_key, created_at, updated_at)
    VALUES ('agent', 'Agent', 'a0', 1, 1)
  `);
  const insertSession = sqlite.prepare(`
    INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at)
    VALUES (?, 'agent', 1, 1, 1)
  `);
  const insertMessage = sqlite.prepare(`
    INSERT INTO agent_session_message
      (id, session_id, parent_id, turn_id, role, data, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'success', ?, ?)
  `);
  const largeOutput = { value: { stdout: 'log '.repeat(8500) } };
  const sessions = { large: 10, 'small-a': 2, 'small-b': 2, 'small-c': 2, empty: 0 };
  for (const [session, count] of Object.entries(sessions)) {
    insertSession.run(session);
    let parentId: string | null = null;
    for (let sequence = 0; sequence < count; sequence++) {
      const id = `${session}:${sequence}`;
      const parts: object[] = [{ type: 'text', text: id, state: 'done' }];
      if (sequence === 1) {
        parts.push({
          type: 'dynamic-tool',
          state: 'output-available',
          toolCallId: `call:${id}`,
          toolName: 'read',
          output: largeOutput,
        });
      }
      insertMessage.run(
        id,
        session,
        parentId,
        `${session}:turn:${Math.floor(sequence / 2)}`,
        sequence % 2 === 0 ? 'user' : 'assistant',
        JSON.stringify({ parts, translations: {} }),
        sequence + 1,
        sequence + 1,
      );
      parentId = id;
    }
  }
}

function readState(sqlite: DatabaseSync) {
  const tables = [
    'agent',
    'agent_session',
    'agent_session_message',
    'agent_session_message_part',
    'agent_session_tool_output',
    'app_state',
    '__drizzle_migrations',
  ];
  return {
    tables: Object.fromEntries(
      tables.map((table) => [table, sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]),
    ),
    schema: sqlite
      .prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name')
      .all(),
  };
}

test.each(['0018_agent_session_message_parts', '0019_agent_session_timeline_pos'])(
  '%s resumes to the same database after interruption at each write',
  async (tag) => {
    const directory = mkdtempSync(join(tmpdir(), 'cherry-migration-crash-'));
    const seedPath = join(directory, 'seed.sqlite');
    const targetIndex = migrations.journal.entries.findIndex((entry) => entry.tag === tag);
    const targetOptions = { ...batchOptions, targetCount: targetIndex + 1 };
    try {
      const seed = openDatabase(seedPath);
      try {
        await applyDatabaseMigrations(migrationClient(seed), migrations, { targetCount: 18 });
        seedLegacyTranscript(seed);
        await applyDatabaseMigrations(migrationClient(seed), migrations, {
          ...batchOptions,
          targetCount: targetIndex,
        });
      } finally {
        seed.close();
      }

      const controlPath = join(directory, 'control.sqlite');
      copyFileSync(seedPath, controlPath);
      const control = openDatabase(controlPath);
      const writes: string[] = [];
      let progressWrites = 0;
      let checkpoints = 0;
      let expected: ReturnType<typeof readState>;
      try {
        const client = migrationClient(
          control,
          (sql, params) => {
            writes.push(sql.trim().split('\n', 1)[0]!);
            if (sql.includes('INSERT INTO app_state') && params[0] === `migration-progress:${tag}`)
              progressWrites++;
          },
          () => checkpoints++,
        );
        await applyDatabaseMigrations(client, migrations, targetOptions);
        expected = readState(control);
        expect(expected.tables.agent_session_message).toHaveLength(16);
        expect(expected.tables.agent_session_message_part).toHaveLength(20);
        expect(expected.tables.agent_session_tool_output).toHaveLength(4);
      } finally {
        control.close();
      }
      expect(progressWrites).toBeGreaterThan(2);
      expect(checkpoints).toBeGreaterThan(2);

      // Schedule faults from the real control run, including DDL and COMMIT.
      // Once the client fails it cannot roll back. Closing it discards uncommitted
      // writes, and the new connection reads only the durable checkpoint state.
      for (const [index, statement] of writes.entries()) {
        const faultPath = join(directory, 'fault.sqlite');
        copyFileSync(seedPath, faultPath);
        const crash = new Error(`Interrupted write ${index + 1}: ${statement}`);
        let attempts = 0;
        const interrupted = openDatabase(faultPath);
        try {
          const client = migrationClient(interrupted, () => {
            if (++attempts >= index + 1) throw crash;
          });
          await expect(applyDatabaseMigrations(client, migrations, targetOptions)).rejects.toBe(
            crash,
          );
        } finally {
          interrupted.close();
        }

        const resumed = openDatabase(faultPath);
        try {
          await applyDatabaseMigrations(migrationClient(resumed), migrations, targetOptions);
          expect({ fault: crash.message, state: readState(resumed) }).toEqual({
            fault: crash.message,
            state: expected,
          });
          expect(resumed.prepare('PRAGMA integrity_check').all()).toEqual([
            { integrity_check: 'ok' },
          ]);
          expect(resumed.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
          expect(
            resumed
              .prepare("SELECT key FROM app_state WHERE key LIKE 'migration-progress:%'")
              .all(),
          ).toEqual([]);
        } finally {
          resumed.close();
        }
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
