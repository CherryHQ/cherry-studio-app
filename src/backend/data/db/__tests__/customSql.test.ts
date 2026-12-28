import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { replaceMessageParts } from '@/backend/data/services/__tests__/_testDb';

import { backfillSearchableText, customSqlStatements, installMessageSearch } from '../customSql';
import type { MigrationSqliteClient } from '../migrationRunner';

type MigrationJournal = { entries: { tag: string }[] };

describe('message search schema and text backfill', () => {
  let database: DatabaseSync;
  const sqlite = {
    execAsync: async (source: string) => {
      database.exec(source);
    },
    getFirstAsync: async (source: string) => database.prepare(source).get() ?? null,
    getAllAsync: async (source: string, ...params: SQLInputValue[]) =>
      database.prepare(source).all(...params),
    runAsync: async (source: string, ...params: SQLInputValue[]) =>
      database.prepare(source).run(...params),
  } as unknown as MigrationSqliteClient;

  beforeEach(() => {
    database = new DatabaseSync(':memory:');
    const directory = `${process.cwd()}/migrations/sqlite-drizzle`;
    const journal = JSON.parse(
      readFileSync(`${directory}/meta/_journal.json`, 'utf8'),
    ) as MigrationJournal;
    for (const { tag } of journal.entries) {
      for (const statement of readFileSync(`${directory}/${tag}.sql`, 'utf8').split(
        '--> statement-breakpoint',
      )) {
        if (statement.trim()) database.exec(statement);
      }
    }
    for (const statement of customSqlStatements) database.exec(statement);
    database.exec(`INSERT INTO agent (id, name, order_key, created_at, updated_at)
      VALUES ('agent', 'Agent', 'a0', 1, 1);
      INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
      VALUES ('session', 'agent', 'Session', 1, 1, 1);`);
  });

  afterEach(() => database.close());

  /** Writes the row as an older trigger left it: source Markdown in the column and the index. */
  function insertLegacyRow(id: string, data: string, status = 'success') {
    database
      .prepare(
        `INSERT INTO agent_session_message (id, session_id, role, data, status, created_at, updated_at)
         VALUES (?, 'session', 'assistant', ?, ?, 1, 1)`,
      )
      .run(id, '{}', status);
    const { parts } = JSON.parse(data) as { parts?: { text: string }[] };
    if (Array.isArray(parts)) replaceMessageParts(database, id, parts);
    const source = parts?.[0]?.text;
    if (source) {
      database
        .prepare('UPDATE agent_session_message SET searchable_text = ? WHERE id = ?')
        .run(source, id);
    }
  }

  const textData = (text: string) =>
    JSON.stringify({ parts: [{ id: 'p', type: 'text', state: 'done', text }] });
  const readText = (id: string) =>
    (
      database
        .prepare('SELECT searchable_text AS text FROM agent_session_message WHERE id = ?')
        .get(id) as { text: string }
    ).text;
  const search = (pattern: string) =>
    (
      database
        .prepare(
          `SELECT m.id FROM agent_session_message m
           JOIN agent_session_message_fts fts ON m.fts_rowid = fts.rowid
           WHERE fts.searchable_text LIKE ? ORDER BY m.id`,
        )
        .all(`%${pattern}%`) as { id: string }[]
    ).map((row) => row.id);

  test('stores a single posting per message and trigram while matching the whole substring', () => {
    insertLegacyRow('hit', textData('banana banana'));
    insertLegacyRow('candidate', textData('ban ana nan'));
    database.exec(
      "CREATE VIRTUAL TABLE tokens USING fts5vocab(agent_session_message_fts, 'instance')",
    );
    expect(database.prepare("SELECT count(*) AS n FROM tokens WHERE term = 'ana'").get()).toEqual({
      n: 2,
    });
    expect(search('banana')).toEqual(['hit']);
  });

  test('a failed upgrade keeps legacy search writable and a retry preserves stable IDs', async () => {
    database.exec(`DROP TABLE agent_session_message_fts;
      CREATE VIRTUAL TABLE agent_session_message_fts USING fts5(
        searchable_text, content='agent_session_message', content_rowid='fts_rowid', tokenize='trigram'
      )`);
    insertLegacyRow('old', textData('still searchable'));
    database.exec(`UPDATE agent_session_message SET rowid = 70 WHERE id = 'old';
      DROP TRIGGER agent_session_message_au`);
    const interrupted = {
      ...sqlite,
      execAsync: async (sql: string) => {
        if (sql.includes("'rebuild'")) throw new Error('disk full');
        await sqlite.execAsync(sql);
      },
    };
    await expect(installMessageSearch(interrupted)).resolves.toBe(false);
    expect(search('searchable')).toEqual(['old']);
    database.exec(
      "UPDATE agent_session_message SET searchable_text = '今天的搜索记录' WHERE id = 'old'",
    );
    expect(search('searchable')).toEqual([]);
    expect(search('今天的搜索')).toEqual(['old']);

    await expect(installMessageSearch(sqlite)).resolves.toBe(true);
    expect(database.prepare('SELECT rowid, fts_rowid FROM agent_session_message').get()).toEqual({
      rowid: 70,
      fts_rowid: 1,
    });
    expect(search('今天的搜索')).toEqual(['old']);
    // A crash after the DDL commit but before the journal write must not repeat the rebuild.
    await expect(installMessageSearch(interrupted)).resolves.toBe(true);
    insertLegacyRow('new', textData('more 搜索记录'));
    expect(search('搜索记录')).toEqual(['new', 'old']);
    database.exec("DELETE FROM agent_session_message WHERE id = 'old'");
    expect(search('搜索记录')).toEqual(['new']);
    database.exec(
      "INSERT INTO agent_session_message_fts(agent_session_message_fts, rank) VALUES ('integrity-check', 1)",
    );
  });

  test('rebuilds a missing index and assigns only previously unassigned search IDs', async () => {
    insertLegacyRow('first', textData('existing record'));
    database.exec(`DROP TRIGGER agent_session_message_ai;
      DROP TABLE agent_session_message_fts;
      INSERT INTO agent_session_message (id, session_id, role, data, status, searchable_text, created_at, updated_at)
      VALUES ('second', 'session', 'user', '{}', 'success', 'missing record', 1, 1)`);
    await expect(installMessageSearch(sqlite)).resolves.toBe(true);
    expect(search('record')).toEqual(['first', 'second']);
    expect(
      database.prepare("SELECT fts_rowid FROM agent_session_message WHERE id = 'first'").get(),
    ).toEqual({ fts_rowid: 1 });
    database.exec(
      "INSERT INTO agent_session_message_fts(agent_session_message_fts, rank) VALUES ('integrity-check', 1)",
    );
  });

  test('rewrites legacy Markdown as visible text and re-indexes it', async () => {
    insertLegacyRow('formatted', textData('支持**多模态**输入'));
    insertLegacyRow('code', textData('Use `List<T>` here'));
    insertLegacyRow('plain', textData('nothing to strip'));
    insertLegacyRow('streaming', textData('still **streaming**'), 'streaming');
    insertLegacyRow('corrupt', '{"version":1,"parts":"[broken"}');
    expect(search('支持多模态')).toEqual([]);

    await backfillSearchableText(sqlite);

    expect(readText('formatted')).toBe('支持多模态输入');
    expect(readText('code')).toBe('Use List<T> here');
    expect(readText('plain')).toBe('nothing to strip');
    expect(readText('streaming')).toBe('still **streaming**');
    expect(search('支持多模态')).toEqual(['formatted']);
    expect(search('**')).toEqual(['streaming']);
    // With rank 1, FTS5 also compares the index against the content table.
    expect(() =>
      database.exec(`INSERT INTO agent_session_message_fts(agent_session_message_fts, rank)
        VALUES ('integrity-check', 1)`),
    ).not.toThrow();

    // A repeated run recomputes from the stored parts, so visible code keeps its markup characters.
    await backfillSearchableText(sqlite);
    expect(readText('code')).toBe('Use List<T> here');
    expect(search('List<T>')).toEqual(['code']);
  });
});
