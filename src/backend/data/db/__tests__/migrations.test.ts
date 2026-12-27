import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

type MigrationJournal = {
  entries: { idx: number; tag: string; when: number }[];
};

describe('bundled SQLite migrations', () => {
  test('separates completed receipts from pending, malformed and orphaned board nodes', () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec('PRAGMA foreign_keys = ON');
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0030_creation_receipts',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(db, sql);
      db.exec(`
        INSERT INTO creation_board (id,title,focus_creation_id,created_at,updated_at) VALUES ('b','Trip','done',1,8);
        INSERT INTO file_entry(id,filename,media_type,size,created_at,updated_at)
          VALUES ('in','input.jpg','image/jpeg',10,1,1),('out','shot.mp4','video/mp4',20,1,1);
        INSERT INTO creation(id,board_id,kind,provider_id,model_id,prompt,order_key,created_at,updated_at,status,files)
          VALUES ('done','b','video','p','p::v','move','a0',1,2,'succeeded',
             '{"input":["in","in"],"output":["out"],"slots":{"firstFrame":"in"}}'),
          ('active','b','image','p','p::i','paint','a1',1,3,NULL,'{"input":["in"],"output":[]}'),
          ('broken','b','image','p',NULL,'keep','a2',1,4,'failed','{'),
          ('missing','b','image','p',NULL,'old','a3',1,5,'succeeded','{"input":["deleted"],"output":["out"]}'),
          ('invalid','b','image','p',NULL,'bad','a4',1,6,'succeeded','{"input":[],"output":[null]}');
      `);
      applyMigrationSql(db, files[index]!);
      expect(db.prepare('SELECT * FROM creation').all()).toEqual([
        {
          id: 'done',
          kind: 'video',
          provider_id: 'p',
          model_id: 'p::v',
          prompt: 'move',
          order_key: 'a0',
          created_at: 1,
          updated_at: 2,
        },
      ]);
      expect(
        db
          .prepare('SELECT source_id, file_entry_id, role FROM creation_file_ref ORDER BY role')
          .all(),
      ).toEqual([
        { source_id: 'done', file_entry_id: 'in', role: 'input' },
        { source_id: 'done', file_entry_id: 'out', role: 'output' },
      ]);
      expect(
        db.prepare('SELECT id,files,updated_at FROM painting_node ORDER BY updated_at').all(),
      ).toEqual([
        {
          id: 'done',
          files: '{"input":["in","in"],"output":["out"],"slots":{"firstFrame":"in"}}',
          updated_at: 2,
        },
        { id: 'active', files: '{"input":["in"],"output":[]}', updated_at: 3 },
        { id: 'broken', files: '{', updated_at: 4 },
        { id: 'missing', files: '{"input":["deleted"],"output":["out"]}', updated_at: 5 },
        { id: 'invalid', files: '{"input":[],"output":[null]}', updated_at: 6 },
      ]);
      expect(db.prepare('SELECT focus_creation_id FROM creation_board').get()).toEqual({
        focus_creation_id: 'done',
      });
      expect(() =>
        db.exec("INSERT INTO creation_file_ref VALUES ('r1','in','done','input',1,1)"),
      ).toThrow(/unique/i);
      expect(() =>
        db.exec("INSERT INTO creation_file_ref VALUES ('r2','in','done','firstFrame',1,1)"),
      ).toThrow(/check/i);
      db.exec("DELETE FROM file_entry WHERE id = 'in'");
      expect(db.prepare('SELECT role FROM creation_file_ref').all()).toEqual([{ role: 'output' }]);
      db.exec("DELETE FROM creation WHERE id = 'done'");
      expect(db.prepare('SELECT * FROM creation_file_ref').all()).toEqual([]);
      expect(db.prepare('SELECT id FROM file_entry').all()).toEqual([{ id: 'out' }]);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  test('preserves existing chats and keeps private sessions until their parent is deleted', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      const { entries } = readMigrationJournal();
      const index = entries.findIndex(({ tag }) => tag === '0026_session_delegations');
      expect(entries[index - 1]?.tag).toBe('0025_agent_default_workspace_folder');
      const files = readMigrationSqlFiles();
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('agent', 'Agent', 'a', 1, 1);
        INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
        VALUES ('main', 'agent', 'Existing chat', 1, 1, 1);
        INSERT INTO agent_session_message (id, session_id, role, data, status, created_at, updated_at)
        VALUES ('answer', 'main', 'assistant', '{}', 'success', 1, 1);
      `);
      applyMigrationSql(database, files[index]!);
      expect(
        database
          .prepare(`
        SELECT name, owner_session_id, status FROM agent_session
        JOIN agent_session_message ON agent_session_message.session_id = agent_session.id
      `)
          .get(),
      ).toEqual({
        name: 'Existing chat',
        owner_session_id: null,
        status: 'success',
      });

      database.exec(`
        INSERT INTO agent_session (id, agent_id, owner_session_id, spawn_tool_call_id,
                                   last_activity_at, created_at, updated_at)
        VALUES ('child', 'agent', 'main', 'call', 2, 2, 2);
        DELETE FROM agent_session_message WHERE id = 'answer';
      `);
      expect(
        database.prepare('SELECT owner_session_id FROM agent_session WHERE id = ?').get('child'),
      ).toEqual({ owner_session_id: 'main' });
      database.exec("DELETE FROM agent_session WHERE id = 'main'");
      expect(database.prepare('SELECT id FROM agent_session').all()).toEqual([]);
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('upgrades existing Agents with no workspace and clears the reference on folder deletion', () => {
    const database = new DatabaseSync(':memory:');
    try {
      const { entries } = readMigrationJournal();
      const index = entries.findIndex(({ tag }) => tag === '0025_agent_default_workspace_folder');
      expect(entries[index]).toMatchObject({ idx: 25 });
      expect(entries[index]!.when).toBeGreaterThan(entries[index - 1]!.when);
      const files = readMigrationSqlFiles();
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at, default_ssh_profile_id)
        VALUES ('agent', 'Existing', 'a0', 1, 2, 'ssh');
        INSERT INTO file_folder (id, name, name_key, created_at, updated_at)
        VALUES ('folder', 'Reports', 'reports', 1, 1);
      `);
      for (const sql of files.slice(index)) applyMigrationSql(database, sql);
      const settings = database.prepare(
        'SELECT default_workspace_folder_id, default_ssh_profile_id FROM agent',
      );
      expect(settings.get()).toEqual({
        default_workspace_folder_id: null,
        default_ssh_profile_id: 'ssh',
      });
      database.exec("UPDATE agent SET default_workspace_folder_id = 'folder'");
      expect(settings.get()).toEqual({
        default_workspace_folder_id: 'folder',
        default_ssh_profile_id: 'ssh',
      });
      database.exec("DELETE FROM file_folder WHERE id = 'folder'");
      expect(settings.get()).toEqual({
        default_workspace_folder_id: null,
        default_ssh_profile_id: 'ssh',
      });
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('defaults existing custom model capabilities to implicit without rewriting the array', () => {
    const database = new DatabaseSync(':memory:');
    try {
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0024_user_model_capabilities_explicit',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO user_provider (provider_id, name, order_key, created_at, updated_at)
        VALUES ('provider', 'Provider', 'a0', 1, 1);
        INSERT INTO user_model (id, provider_id, model_id, name, capabilities, supports_streaming,
          order_key, created_at, updated_at)
        VALUES ('provider::model', 'provider', 'model', 'Model', '[]', 1, 'a0', 1, 1);
      `);
      for (const sql of files.slice(index)) applyMigrationSql(database, sql);
      expect(columnNames(database, 'user_model')).toContain('capabilities_explicit');
      expect(
        database.prepare('SELECT capabilities, capabilities_explicit FROM user_model').get(),
      ).toEqual({ capabilities: '[]', capabilities_explicit: 0 });
    } finally {
      database.close();
    }
  });

  test('upgrades existing Agents with an empty SSH default and preserves their settings', () => {
    const database = new DatabaseSync(':memory:');
    try {
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0023_agent_default_ssh_profile',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`INSERT INTO agent (id, name, instructions, mode, order_key, created_at, updated_at)
        VALUES ('agent', 'Chat', 'Existing instructions', 'minimal', 'a0', 1, 2)`);
      for (const sql of files.slice(index)) applyMigrationSql(database, sql);
      expect(
        database
          .prepare('SELECT name, instructions, mode, updated_at, default_ssh_profile_id FROM agent')
          .get(),
      ).toEqual({
        name: 'Chat',
        instructions: 'Existing instructions',
        mode: 'minimal',
        updated_at: 2,
        default_ssh_profile_id: null,
      });
    } finally {
      database.close();
    }
  });

  test('adds optional session model overrides without changing existing sessions and resets on model delete', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0016_agent_session_model',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO user_provider (provider_id, name, order_key, created_at, updated_at)
        VALUES ('openai', 'OpenAI', 'a0', 1, 1);
        INSERT INTO user_model (id, provider_id, model_id, name, preset_model_id, order_key, created_at, updated_at)
        VALUES ('openai::gpt-4o', 'openai', 'gpt-4o', 'GPT-4o', 'gpt-4o', 'a0', 1, 1);
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
        VALUES ('agent', 'Chat', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
        VALUES ('session-1', 'agent', 'Before 0016', 100, 1, 1);
      `);
      for (const sql of files.slice(index)) applyMigrationSql(database, sql);
      expect(database.prepare('SELECT id, model FROM agent_session').get()).toEqual({
        id: 'session-1',
        model: null,
      });
      expect(() =>
        database
          .prepare('UPDATE agent_session SET model = ? WHERE id = ?')
          .run('openai::missing', 'session-1'),
      ).toThrow(/FOREIGN KEY/);
      database
        .prepare('UPDATE agent_session SET model = ? WHERE id = ?')
        .run('openai::gpt-4o', 'session-1');
      expect(
        database.prepare('SELECT model FROM agent_session WHERE id = ?').get('session-1'),
      ).toEqual({
        model: 'openai::gpt-4o',
      });
      database.exec("DELETE FROM user_model WHERE id = 'openai::gpt-4o'");
      expect(
        database.prepare('SELECT model FROM agent_session WHERE id = ?').get('session-1'),
      ).toEqual({
        model: null,
      });
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('adds local aliases and Relay addresses while preserving existing pairing data', () => {
    const database = new DatabaseSync(':memory:');
    try {
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0014_desktop_connection_alias',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO desktop_connection
          (id, name, device_id, desktop_identity, configured_endpoints, learned_endpoints,
           grants, status, last_fetched_at, created_at, updated_at)
        VALUES
          ('pc', 'desktop.local', 'phone', 'peer', '[]', '[]',
           '[{"domain":"agent","grantId":"grant"}]', 'paired', 3, 1, 2);
      `);
      const previous = database.prepare('SELECT * FROM desktop_connection').get();
      for (const sql of files.slice(index)) applyMigrationSql(database, sql);
      expect(database.prepare('SELECT * FROM desktop_connection').get()).toEqual({
        ...previous,
        alias: null,
        relay: null,
      });
      database
        .prepare('UPDATE desktop_connection SET alias = ? WHERE id = ?')
        .run('Work.mac', 'pc');
      expect(database.prepare('SELECT name, alias FROM desktop_connection').get()).toEqual({
        name: 'desktop.local',
        alias: 'Work.mac',
      });
    } finally {
      database.close();
    }
  });

  test('adds the direct-child index without rewriting fork lineage or activity', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0013_agent_session_branches',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('agent', 'Chat', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, name, forked_from_session_id, last_activity_at, created_at, updated_at)
        VALUES ('root', 'agent', 'Original', NULL, 100, 1, 1), ('fork', 'agent', 'Fork', 'root', 200, 2, 2);
      `);
      for (const sql of files.slice(index)) applyMigrationSql(database, sql);
      expect(
        database
          .prepare(
            'SELECT id, forked_from_session_id, last_activity_at FROM agent_session ORDER BY id',
          )
          .all(),
      ).toEqual([
        { id: 'fork', forked_from_session_id: 'root', last_activity_at: 200 },
        { id: 'root', forked_from_session_id: null, last_activity_at: 100 },
      ]);
      const columns = database
        .prepare("PRAGMA index_info('agent_session_forked_from_created_id_idx')")
        .all() as { name: string }[];
      expect(columns.map(({ name }) => name)).toEqual([
        'forked_from_session_id',
        'created_at',
        'id',
      ]);
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('turns each linear transcript into one branch selected at its newest message', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0012_message_tree',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('agent', 'Chat', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, runtime_revision, last_activity_at, created_at, updated_at)
        VALUES ('linear', 'agent', 3, 4, 1, 4), ('empty', 'agent', 0, 1, 1, 1);
        INSERT INTO agent_session_message (id, session_id, turn_id, role, data, status, created_at, updated_at)
        VALUES
          ('b-answer', 'linear', 't1', 'assistant', '{"parts":[]}', 'success', 2, 2),
          ('a-question', 'linear', 't1', 'user', '{"parts":[]}', 'success', 2, 2),
          ('c-question', 'linear', 't2', 'user', '{"parts":[]}', 'success', 3, 3),
          ('d-answer', 'linear', 't2', 'assistant', '{"parts":[]}', 'success', 4, 4);
      `);
      for (const sql of files.slice(index)) applyMigrationSql(database, sql);
      expect(
        database
          .prepare(
            'SELECT id, parent_id, siblings_group_id FROM agent_session_message ORDER BY created_at, id',
          )
          .all(),
      ).toEqual([
        { id: 'a-question', parent_id: null, siblings_group_id: 0 },
        { id: 'b-answer', parent_id: 'a-question', siblings_group_id: 0 },
        { id: 'c-question', parent_id: 'b-answer', siblings_group_id: 0 },
        { id: 'd-answer', parent_id: 'c-question', siblings_group_id: 0 },
      ]);
      expect(
        database
          .prepare('SELECT id, active_node_id, runtime_revision FROM agent_session ORDER BY id')
          .all(),
      ).toEqual([
        { id: 'empty', active_node_id: null, runtime_revision: 0 },
        { id: 'linear', active_node_id: 'd-answer', runtime_revision: 3 },
      ]);
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('adds logical identities without renaming legacy duplicates or dropping trash history', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0011_file_library',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`INSERT INTO file_entry (id, filename, media_type, size, created_at, updated_at, deleted_at)
        VALUES ('one', 'Report.md', 'text/markdown', 5, 1, 1, NULL), ('two', 'Report.md', 'text/markdown', 5, 2, 2, 123);`);
      for (const sql of files.slice(index)) applyMigrationSql(database, sql);
      expect(
        database
          .prepare('SELECT id, filename, library_file_id, trashed_with FROM file_entry ORDER BY id')
          .all(),
      ).toEqual([
        { id: 'one', filename: 'Report.md', library_file_id: 'one', trashed_with: null },
        { id: 'two', filename: 'Report.md', library_file_id: 'two', trashed_with: 'two' },
      ]);
      expect(
        database
          .prepare(
            'SELECT id, folder_id, current_entry_id, deleted_at FROM library_file ORDER BY id',
          )
          .all(),
      ).toEqual([
        { id: 'one', folder_id: null, current_entry_id: 'one', deleted_at: null },
        { id: 'two', folder_id: null, current_entry_id: 'two', deleted_at: 123 },
      ]);
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('indexes file trash without changing existing history or file deletion marks', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      const files = readMigrationSqlFiles().slice(0, 18); // Inline history through 0017.
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0010_fearless_jubilee',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('agent', 'Chat', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
        VALUES ('session', 'agent', 'Keep history', 2, 1, 2);
        INSERT INTO agent_session_message (id, session_id, role, data, status, created_at, updated_at)
        VALUES ('message', 'session', 'user', '{"parts":[]}', 'success', 1, 1);
        INSERT INTO file_entry (id, filename, media_type, size, created_at, updated_at, deleted_at)
        VALUES ('file', 'notes.txt', 'text/plain', 5, 1, 1, 123);
      `);
      for (const sql of files.slice(index)) applyMigrationSql(database, sql);
      expect(database.prepare('SELECT name, last_activity_at FROM agent_session').get()).toEqual({
        name: 'Keep history',
        last_activity_at: 2,
      });
      expect(database.prepare('SELECT data FROM agent_session_message').get()).toEqual({
        data: '{"parts":[]}',
      });
      expect(database.prepare('SELECT deleted_at FROM file_entry').get()).toEqual({
        deleted_at: 123,
      });
      expect(columnNames(database, 'agent_session')).not.toContain('deleted_at');
      expect(indexNames(database, 'file_entry')).toContain('fe_deleted_at_idx');
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('places every existing painting on its own board and cascades board deletion', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0009_painting_boards',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      const paintingFiles = '{"input":["file-in"],"output":["file-out"]}';
      database.exec(`
        INSERT INTO painting (id, provider_id, model_id, prompt, order_key, created_at, updated_at, files)
        VALUES
          ('first', 'cherryin', 'cherryin::gpt-image-2', '  A cat wearing sunglasses at golden hour on the beach  ', 'a0', 10, 20, '${paintingFiles}'),
          ('second', 'cherryin', NULL, 'Snow', 'a1', 30, 40, '{"input":[],"output":[]}');
      `);
      for (const sql of files.slice(index, index + 1)) applyMigrationSql(database, sql);

      expect(
        database
          .prepare(
            'SELECT id, board_id, prompt, brief, order_key, created_at, updated_at, files FROM painting ORDER BY id',
          )
          .all(),
      ).toEqual([
        {
          board_id: 'first',
          brief: null,
          created_at: 10,
          files: paintingFiles,
          id: 'first',
          order_key: 'a0',
          prompt: '  A cat wearing sunglasses at golden hour on the beach  ',
          updated_at: 20,
        },
        {
          board_id: 'second',
          brief: null,
          created_at: 30,
          files: '{"input":[],"output":[]}',
          id: 'second',
          order_key: 'a1',
          prompt: 'Snow',
          updated_at: 40,
        },
      ]);
      expect(database.prepare('SELECT * FROM painting_board ORDER BY id').all()).toEqual([
        {
          created_at: 10,
          focus_painting_id: 'first',
          id: 'first',
          title: 'A cat wearing sunglasses at golden hour',
          updated_at: 20,
        },
        {
          created_at: 30,
          focus_painting_id: 'second',
          id: 'second',
          title: 'Snow',
          updated_at: 40,
        },
      ]);

      database.exec(`DELETE FROM painting_board WHERE id = 'first'`);
      expect(database.prepare('SELECT id FROM painting').all()).toEqual([{ id: 'second' }]);
      expect(() =>
        database.exec(`
          INSERT INTO painting (id, board_id, provider_id, prompt, order_key, created_at, updated_at)
          VALUES ('orphan', 'missing', 'cherryin', 'Orphan', 'a2', 1, 1)
        `),
      ).toThrow();
    } finally {
      database.close();
    }
  });

  test('migrates painting_board and painting to creation_board and creation preserving existing rows', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(({ tag }) => tag === '0022_creations');
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO painting_board (id, title, focus_painting_id, created_at, updated_at)
        VALUES ('board-1', 'Sunset Board', 'p-done', 100, 200);
        INSERT INTO painting (id, board_id, provider_id, model_id, prompt, brief, order_key, created_at, updated_at, files)
        VALUES
          ('p-corrupt', 'board-1', 'openai', NULL, 'Corrupt prompt', NULL, 'a2', 103, 203, 'not-valid-json'),
          ('p-done', 'board-1', 'openai', 'openai::gpt-image-1', 'Full prompt', 'Brief', 'a0', 101, 201, '{"input":["in-1"],"output":["out-1"]}'),
          ('p-empty', 'board-1', 'openai', NULL, 'Retry prompt', NULL, 'a1', 102, 202, '{"input":[],"output":[]}');
      `);
      applyMigrationSql(database, files[index]!);

      expect(database.prepare('SELECT * FROM creation_board ORDER BY id').all()).toEqual([
        {
          created_at: 100,
          focus_creation_id: 'p-done',
          id: 'board-1',
          title: 'Sunset Board',
          updated_at: 200,
        },
      ]);
      expect(
        database
          .prepare(
            'SELECT id, board_id, kind, provider_id, model_id, mode, prompt, brief, params, annotations, files, canvas_x, canvas_y, canvas_w, status, group_id, order_key, created_at, updated_at FROM creation ORDER BY id',
          )
          .all(),
      ).toEqual([
        {
          annotations: null,
          board_id: 'board-1',
          brief: null,
          canvas_w: null,
          canvas_x: null,
          canvas_y: null,
          created_at: 103,
          files: 'not-valid-json',
          group_id: null,
          id: 'p-corrupt',
          kind: 'image',
          mode: null,
          model_id: null,
          order_key: 'a2',
          params: '{}',
          prompt: 'Corrupt prompt',
          provider_id: 'openai',
          status: null,
          updated_at: 203,
        },
        {
          annotations: null,
          board_id: 'board-1',
          brief: 'Brief',
          canvas_w: null,
          canvas_x: null,
          canvas_y: null,
          created_at: 101,
          files: '{"input":["in-1"],"output":["out-1"]}',
          group_id: null,
          id: 'p-done',
          kind: 'image',
          mode: null,
          model_id: 'openai::gpt-image-1',
          order_key: 'a0',
          params: '{}',
          prompt: 'Full prompt',
          provider_id: 'openai',
          status: 'succeeded',
          updated_at: 201,
        },
        {
          annotations: null,
          board_id: 'board-1',
          brief: null,
          canvas_w: null,
          canvas_x: null,
          canvas_y: null,
          created_at: 102,
          files: '{"input":[],"output":[]}',
          group_id: null,
          id: 'p-empty',
          kind: 'image',
          mode: null,
          model_id: null,
          order_key: 'a1',
          params: '{}',
          prompt: 'Retry prompt',
          provider_id: 'openai',
          status: null,
          updated_at: 202,
        },
      ]);
      const legacyTables = database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('painting', 'painting_board')",
        )
        .all();
      expect(legacyTables).toEqual([]);

      database.exec(`DELETE FROM creation_board WHERE id = 'board-1'`);
      expect(database.prepare('SELECT id FROM creation').all()).toEqual([]);
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('adds an optional native OAuth reference without replacing existing MCP header connections', () => {
    const database = new DatabaseSync(':memory:');
    try {
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0008_mcp_remote_oauth',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`INSERT INTO mcp_server (id, name, base_url, headers, is_active, disabled_tools, created_at, updated_at)
        VALUES ('server', 'Existing', 'https://example.com/mcp', '{"Authorization":"Bearer existing"}', 1, '[]', 1, 1)`);
      for (const sql of files.slice(index)) applyMigrationSql(database, sql);
      expect(database.prepare('SELECT headers, oauth, is_active FROM mcp_server').get()).toEqual({
        headers: '{"Authorization":"Bearer existing"}',
        oauth: null,
        is_active: 1,
      });
      const oauth = JSON.stringify({
        authorizationId: 'opaque-native-reference',
        clientId: 'public-client',
      });
      database.prepare('UPDATE mcp_server SET oauth = ?').run(oauth);
      expect(database.prepare('SELECT oauth FROM mcp_server').get()).toEqual({ oauth });
    } finally {
      database.close();
    }
  });

  test('defaults existing and new Agents to standard mode without changing configuration or sessions', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0007_agent_mode',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO agent (id, name, instructions, disabled_capabilities, tool_approval_mode, order_key, created_at, updated_at)
        VALUES ('existing', 'Chat', 'Keep my instructions', '["web"]', 'default', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
        VALUES ('session', 'existing', 'History', 1, 1, 1);
      `);
      database.exec('BEGIN');
      for (const sql of files.slice(index)) applyMigrationSql(database, sql);
      database.exec('COMMIT');
      expect(
        database
          .prepare(
            'SELECT mode, instructions, disabled_capabilities, tool_approval_mode FROM agent',
          )
          .get(),
      ).toEqual({
        mode: 'standard',
        instructions: 'Keep my instructions',
        disabled_capabilities: '["web"]',
        tool_approval_mode: 'default',
      });
      database.exec(`
        UPDATE agent SET mode = 'minimal' WHERE id = 'existing';
        INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('new', 'New', 'a1', 1, 1);
      `);
      expect(database.prepare('SELECT id, mode FROM agent ORDER BY id').all()).toEqual([
        { id: 'existing', mode: 'minimal' },
        { id: 'new', mode: 'standard' },
      ]);
      expect(database.prepare('SELECT agent_id, name FROM agent_session').all()).toEqual([
        { agent_id: 'existing', name: 'History' },
      ]);
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('adds the runtime revision and drops interim replay without rewriting transcript data', () => {
    const database = new DatabaseSync(':memory:');
    try {
      const files = readMigrationSqlFiles().slice(0, 18); // Inline history through 0017.
      for (const sql of files.slice(0, 4)) database.exec(sql);
      database.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
        VALUES ('agent', 'Agent', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at)
        VALUES ('session', 'agent', 1, 1, 1);
        INSERT INTO agent_session_message (id, session_id, role, data, status, created_at, updated_at)
        VALUES ('answer', 'session', 'assistant', '{"parts":[]}', 'success', 1, 1);
      `);
      // 0004 shipped in test builds with a replay column; 0005 removes it again.
      database.exec(files[4]!);
      database.exec(`UPDATE agent_session_message SET replay = '{"version":1}'`);
      for (const sql of files.slice(5)) database.exec(sql);
      expect(database.prepare('SELECT runtime_revision FROM agent_session').get()).toEqual({
        runtime_revision: 0,
      });
      expect(database.prepare('SELECT data, status FROM agent_session_message').get()).toEqual({
        data: '{"parts":[]}',
        status: 'success',
      });
      expect(columnNames(database, 'agent_session_message')).not.toContain('replay');
    } finally {
      database.close();
    }
  });

  test('consolidates usage and changes only new Agent approval defaults with foreign keys enabled', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      const files = readMigrationSqlFiles();
      const migrationIndex = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0003_align_agent_fields',
      );
      expect(migrationIndex).toBeGreaterThan(0);
      for (const sql of files.slice(0, migrationIndex)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
        VALUES ('agent', 'Agent', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
        VALUES ('session', 'agent', 'History', 1, 1, 1);
      `);
      const cancellation = JSON.stringify({
        code: 'CANCELLED',
        message: 'User stopped this turn',
        retryable: false,
      });
      const insert = database.prepare(`
        INSERT INTO agent_session_message
          (id, session_id, role, data, status, usage, stats, error, created_at, updated_at)
        VALUES (?, 'session', 'assistant', '{"parts":[]}', 'cancelled', ?, ?, ?, 1, 2)
      `);
      const usage = { inputTokens: 3, outputTokens: 2, totalTokens: 5 };
      insert.run('legacy', JSON.stringify(usage), null, cancellation);
      insert.run(
        'projected',
        JSON.stringify(usage),
        JSON.stringify({ inputTokens: 0, requestCount: 1, contextTokens: 42 }),
        null,
      );
      insert.run('zero', JSON.stringify({ inputTokens: 0 }), '{}', null);
      insert.run('no-usage', null, null, null);

      // Match the app's transaction: PRAGMA foreign_keys=OFF inside it would be a no-op.
      database.exec('BEGIN');
      for (const sql of files.slice(migrationIndex)) applyMigrationSql(database, sql);
      database.exec('COMMIT');

      const rows = database
        .prepare('SELECT id, stats, error FROM agent_session_message ORDER BY id')
        .all();
      expect(
        rows.map((row) => ({
          ...row,
          stats: row.stats === null ? null : JSON.parse(row.stats as string),
        })),
      ).toEqual([
        { id: 'legacy', stats: usage, error: cancellation },
        { id: 'no-usage', stats: null, error: null },
        {
          id: 'projected',
          stats: {
            inputTokens: 0,
            outputTokens: 2,
            totalTokens: 5,
            requestCount: 1,
            contextTokens: 42,
          },
          error: null,
        },
        { id: 'zero', stats: { inputTokens: 0 }, error: null },
      ]);
      expect(columnNames(database, 'agent_session_message')).not.toContain('usage');
      expect(columnNames(database, 'agent_session')).not.toContain('execution_target');
      expect(database.prepare('SELECT agent_id, name FROM agent_session').all()).toEqual([
        { agent_id: 'agent', name: 'History' },
      ]);
      expect(database.prepare('SELECT tool_approval_mode FROM agent').get()).toEqual({
        tool_approval_mode: 'default',
      });
      database.exec(
        `INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('new', 'New', 'a1', 1, 1)`,
      );
      expect(
        database.prepare("SELECT tool_approval_mode FROM agent WHERE id = 'new'").get(),
      ).toEqual({ tool_approval_mode: 'auto' });
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(database.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    } finally {
      database.close();
    }
  });

  test('aligns Agent message fields while preserving history and opaque payloads', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      const files = readMigrationSqlFiles().slice(0, 18); // Inline history through 0017.
      const alignmentIndex = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0003_align_agent_fields',
      );
      expect(alignmentIndex).toBeGreaterThan(0);
      for (const sql of files.slice(0, alignmentIndex)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
        VALUES ('agent', 'Agent', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, name, is_name_manually_edited, last_activity_at, created_at, updated_at)
        VALUES ('session', 'agent', 'My conversation', 1, 1, 1, 1);
      `);
      const error = { code: 'INTERRUPTED', message: 'App restarted', retryable: true };
      const output = {
        value: { type: 'tool', providerName: 'nested', displayName: 'Keep', name: 'Keep too' },
        artifacts: [
          {
            ref: { kind: 'managed-file', fileEntryId: 'file' },
            mediaType: 'text/plain',
            name: 'result.txt',
            kind: 'created',
          },
        ],
      };
      const tool = {
        id: 'tool-part',
        type: 'tool',
        toolCallId: 'call',
        toolRef: { source: 'mcp', serverId: 'server', rawToolName: 'search' },
        providerName: 'mcp_search',
        displayName: 'Search',
        state: 'output-available',
        input: { name: 'query.txt' },
        output,
      };
      const parts = [
        { id: 'text', type: 'text', text: 'Keep the order', state: 'done' },
        tool,
        { ...tool, id: 'running', state: 'running', output: undefined },
        {
          ...tool,
          id: 'interrupted',
          state: 'interrupted',
          output: { value: { status: 'interrupted', reason: 'App restarted' }, artifacts: [] },
        },
        {
          id: 'file',
          type: 'file',
          fileEntryId: 'file',
          mediaType: 'text/plain',
          name: 'result.txt',
          purpose: 'artifact',
        },
        {
          id: 'unnamed-file',
          type: 'file',
          fileEntryId: 'file-2',
          mediaType: 'image/png',
          purpose: 'input-attachment',
        },
        { id: 'error', type: 'error', error },
      ];
      const inferenceSnapshot = JSON.stringify({ version: 99, model: { name: 'Historical' } });
      const contextCheckpoint = JSON.stringify({ version: 1, payload: { parts: [tool] } });
      const unversionedData = JSON.stringify({ parts: [parts[0]], extension: true });
      const unreadableData = [
        '{broken',
        JSON.stringify({ version: 1, parts: [null, 'not a part'] }),
      ];
      const insert = database.prepare(`
        INSERT INTO agent_session_message
          (id, session_id, role, data, status, message_snapshot, context_checkpoint, searchable_text, created_at, updated_at)
        VALUES (?, 'session', 'assistant', ?, 'cancelled', ?, ?, 'Keep the order', 1, 2)
      `);
      insert.run(
        'message',
        JSON.stringify({ version: 1, parts }),
        inferenceSnapshot,
        contextCheckpoint,
      );
      insert.run('empty', JSON.stringify({ version: 1, parts: [] }), null, null);
      insert.run('unversioned', unversionedData, inferenceSnapshot, contextCheckpoint);
      unreadableData.forEach((data, index) => insert.run(`unreadable-${index}`, data, null, null));

      for (const sql of files.slice(alignmentIndex)) applyMigrationSql(database, sql);

      const row = database
        .prepare("SELECT * FROM agent_session_message WHERE id = 'message'")
        .get()!;
      const data = JSON.parse(row.data as string);
      expect(data).toEqual({
        parts: [
          parts[0],
          ...parts.slice(1, 4).map((part) => {
            const { providerName, displayName, ...rest } = part as typeof tool;
            return { ...rest, type: 'dynamic-tool', toolName: providerName, title: displayName };
          }),
          {
            id: 'file',
            type: 'file',
            fileEntryId: 'file',
            mediaType: 'text/plain',
            filename: 'result.txt',
            purpose: 'artifact',
          },
          parts[5],
          { id: 'error', type: 'data-error', data: error },
        ],
      });
      expect(row).toMatchObject({
        status: 'cancelled',
        inference_snapshot: inferenceSnapshot,
        context_checkpoint: contextCheckpoint,
        searchable_text: 'Keep the order',
        created_at: 1,
        updated_at: 2,
      });
      expect(row).not.toHaveProperty('message_snapshot');
      expect(
        database
          .prepare("SELECT data, inference_snapshot FROM agent_session_message WHERE id = 'empty'")
          .get(),
      ).toEqual({ data: '{"parts":[]}', inference_snapshot: null });
      expect(
        database.prepare("SELECT data FROM agent_session_message WHERE id = 'unversioned'").get(),
      ).toEqual({
        data: unversionedData,
      });
      unreadableData.forEach((data, index) => {
        expect(
          database
            .prepare('SELECT data FROM agent_session_message WHERE id = ?')
            .get(`unreadable-${index}`),
        ).toEqual({ data });
      });
      expect(
        database.prepare('SELECT name, is_name_manually_edited FROM agent_session').get(),
      ).toEqual({
        name: 'My conversation',
        is_name_manually_edited: 1,
      });
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('adds automatic routes without losing existing pairing or manual addresses', () => {
    const database = new DatabaseSync(':memory:');
    try {
      const files = readMigrationSqlFiles();
      for (const sql of files.slice(0, 2)) database.exec(sql);
      const addresses = JSON.stringify([{ host: 'company.example', port: 443, security: 'wss' }]);
      const grants = JSON.stringify([{ domain: 'agent', grantId: 'grant' }]);
      database
        .prepare(`INSERT INTO desktop_connection
        (id, name, device_id, desktop_identity, configured_endpoints, grants, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run('desktop', 'Desktop', 'device', 'identity', addresses, grants, 1, 1);
      for (const sql of files.slice(2)) database.exec(sql);
      expect(
        database
          .prepare(
            'SELECT device_id, desktop_identity, configured_endpoints, learned_endpoints, grants FROM desktop_connection',
          )
          .get(),
      ).toEqual({
        device_id: 'device',
        desktop_identity: 'identity',
        configured_endpoints: addresses,
        learned_endpoints: '[]',
        grants,
      });
    } finally {
      database.close();
    }
  });

  test('allows open plugin identifiers and methods while enforcing grant references', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      applyMigrations(database);
      database.exec(`
        INSERT INTO plugin_authorization (id, plugin_id, auth_method, account_label, credential, created_at, updated_at)
        VALUES ('feishu-grant', 'feishu', 'feishu_user', 'Cherry (ou_cherry)', '{}', 1, 1),
               ('future-grant', 'vendor.future-plugin', 'future_method_v2', 'Future account', '{}', 1, 1);
        INSERT INTO mcp_server (id, name, origin, builtin_id, authorization_id, created_at, updated_at)
        VALUES ('feishu-server', 'Feishu', 'builtin', 'feishu', 'feishu-grant', 1, 1),
               ('future-server', 'Future', 'builtin', 'vendor.future-plugin', 'future-grant', 1, 1);
      `);
      expect(() =>
        database.exec("DELETE FROM plugin_authorization WHERE id = 'feishu-grant'"),
      ).toThrow(/FOREIGN KEY/);
      expect(() =>
        database.exec(
          "UPDATE plugin_authorization SET auth_method = ' ' WHERE id = 'future-grant'",
        ),
      ).toThrow(/plugin_authorization_method_check/);
      expect(() =>
        database.exec("UPDATE plugin_authorization SET plugin_id = '' WHERE id = 'future-grant'"),
      ).toThrow(/plugin_authorization_id_check/);
      expect(() =>
        database.exec(
          "UPDATE mcp_server SET authorization_id = 'missing' WHERE id = 'future-server'",
        ),
      ).toThrow(/FOREIGN KEY/);
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('initializes row defaults and keeps preferences isolated by scope', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      applyMigrations(database);
      database.exec(`
        INSERT INTO user_provider (provider_id, name, order_key, created_at, updated_at)
        VALUES ('provider', 'Provider', 'a0', 1, 1);
        INSERT INTO user_model (id, provider_id, model_id, preset_model_id, order_key, created_at, updated_at)
        VALUES ('provider::model', 'provider', 'model', 'model', 'a0', 1, 1);
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
        VALUES ('agent', 'Agent', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at)
        VALUES ('session', 'agent', 1, 1, 1);
        INSERT INTO agent_session_message (id, session_id, role, data, status, created_at, updated_at)
        VALUES ('message', 'session', 'user', '{"parts":[]}', 'success', 1, 1);
        INSERT INTO mcp_server (id, name, base_url, created_at, updated_at)
        VALUES ('remote', 'Remote', 'https://example.com/mcp', 1, 1);
        INSERT INTO file_entry (id, filename, media_type, size, created_at, updated_at)
        VALUES ('file', 'file.txt', 'text/plain', 1, 1, 1);
        INSERT INTO job (id, type, status, queue, scheduled_at, input, created_at, updated_at)
        VALUES ('job', 'test', 'pending', 'test', 1, '{}', 1, 1);
        INSERT INTO ai_usage_record (
          id, request_id, record_kind, request_count, provider_id, model_id,
          source_type, source_id, modality, api_key_attribution, created_at
        ) VALUES ('usage', 'request', 'invocation', 1, 'provider', 'model',
          'mini-app', 'mini-app-1', 'language', 'unknown', 1);
        INSERT INTO preference (key, value, created_at, updated_at)
        VALUES ('ui.theme_mode', '"dark"', 1, 1);
        INSERT INTO preference (scope, key, value, created_at, updated_at)
        VALUES ('desktop', 'ui.theme_mode', '"light"', 1, 1);
      `);
      expect(database.prepare('SELECT input_modalities_explicit FROM user_model').get()).toEqual({
        input_modalities_explicit: 0,
      });
      expect(
        database.prepare('SELECT tool_approval_mode, disabled_capabilities FROM agent').get(),
      ).toEqual({
        tool_approval_mode: 'auto',
        disabled_capabilities: '[]',
      });
      expect(
        database
          .prepare('SELECT forked_from_session_id, fork_boundary_message_id FROM agent_session')
          .get(),
      ).toEqual({
        forked_from_session_id: null,
        fork_boundary_message_id: null,
      });
      expect(
        database.prepare('SELECT stats, context_checkpoint FROM agent_session_message').get(),
      ).toEqual({
        stats: null,
        context_checkpoint: null,
      });
      expect(
        database.prepare('SELECT origin, is_active, disabled_tools FROM mcp_server').get(),
      ).toEqual({
        origin: 'remote',
        is_active: 0,
        disabled_tools: '[]',
      });
      expect(database.prepare('SELECT provenance FROM file_entry').get()).toEqual({
        provenance: 'unknown',
      });
      expect(database.prepare('SELECT cancel_requested_at FROM job').get()).toEqual({
        cancel_requested_at: null,
      });
      expect(database.prepare('SELECT scope, value FROM preference ORDER BY scope').all()).toEqual([
        { scope: 'default', value: '"dark"' },
        { scope: 'desktop', value: '"light"' },
      ]);
      expect(() =>
        database.exec(`INSERT INTO preference (key, value, created_at, updated_at)
          VALUES ('ui.theme_mode', '"system"', 2, 2)`),
      ).toThrow(/UNIQUE/);
    } finally {
      database.close();
    }
  });

  test('initializes the current schema in one transaction with foreign keys enabled', () => {
    const database = new DatabaseSync(':memory:');

    try {
      database.exec('PRAGMA foreign_keys = ON');
      applyMigrations(database);

      // The persisted table set is the contract this file guards: mobile stores
      // what mobile reads, so a table appearing here without a service behind it
      // is the regression, not an omission.
      expect(
        (
          database
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            )
            .all() as { name: string }[]
        ).map((table) => table.name),
      ).toEqual([
        'agent',
        'agent_global_skill',
        'agent_session',
        'agent_session_message',
        'agent_session_message_part',
        'agent_session_tool_output',
        'agent_skill',
        'agent_tool_binding',
        'ai_usage_record',
        'app_state',
        'creation',
        'creation_board',
        'creation_file_ref',
        'desktop_connection',
        'file_entry',
        'file_folder',
        'job',
        'library_file',
        'mcp_server',
        'mini_app',
        'mini_app_grant',
        'mini_app_installation',
        'mini_app_record',
        'mini_app_storage',
        'painting_node',
        'plugin_authorization',
        'preference',
        'user_model',
        'user_provider',
      ]);

      expect(columnNames(database, 'mcp_server')).toEqual([
        'id',
        'name',
        'base_url',
        'origin',
        'builtin_id',
        'authorization_id',
        'headers',
        'is_active',
        'disabled_tools',
        'created_at',
        'updated_at',
        'oauth',
        'managed_remote_id',
      ]);
      expect(columnNames(database, 'plugin_authorization')).toEqual([
        'id',
        'plugin_id',
        'auth_method',
        'account_label',
        'credential',
        'created_at',
        'updated_at',
      ]);
      expect(columnNames(database, 'desktop_connection')).toEqual([
        'id',
        'name',
        'device_id',
        'desktop_identity',
        'configured_endpoints',
        'grants',
        'status',
        'last_fetched_at',
        'created_at',
        'updated_at',
        'learned_endpoints',
        'alias',
        'relay',
      ]);
      expect(columnNames(database, 'preference')).toEqual([
        'scope',
        'key',
        'value',
        'created_at',
        'updated_at',
      ]);
      expect(columnNames(database, 'file_entry')).toEqual([
        'id',
        'filename',
        'media_type',
        'size',
        'created_at',
        'updated_at',
        'deleted_at',
        'provenance',
        'library_file_id',
        'trashed_with',
      ]);
      expect(columnNames(database, 'creation')).toEqual([
        'id',
        'kind',
        'provider_id',
        'model_id',
        'prompt',
        'order_key',
        'created_at',
        'updated_at',
      ]);
      expect(columnNames(database, 'creation_file_ref')).toEqual([
        'id',
        'file_entry_id',
        'source_id',
        'role',
        'created_at',
        'updated_at',
      ]);
      expect(columnNames(database, 'painting_node')).toEqual([
        'id',
        'board_id',
        'kind',
        'provider_id',
        'model_id',
        'mode',
        'prompt',
        'brief',
        'params',
        'annotations',
        'files',
        'canvas_x',
        'canvas_y',
        'canvas_w',
        'status',
        'group_id',
        'order_key',
        'created_at',
        'updated_at',
      ]);
      expect(columnNames(database, 'creation_board')).toEqual([
        'id',
        'title',
        'focus_creation_id',
        'created_at',
        'updated_at',
      ]);
      expect(columnNames(database, 'user_model')).not.toContain('owned_by');
      expect(
        database
          .prepare("PRAGMA index_info('agent_session_message_created_id_idx')")
          .all()
          .map((column) => column.name),
      ).toEqual(['created_at', 'id']);

      // Agent persistence (docs/references/agent/agent-persistence.md): four
      // tables, no turn or pending-approval table, and an optional library folder reference.
      expect(columnNames(database, 'agent')).toEqual([
        'id',
        'name',
        'instructions',
        'avatar',
        'model',
        'disabled_capabilities',
        'order_key',
        'created_at',
        'updated_at',
        'deleted_at',
        'tool_approval_mode',
        'mode',
        'managed_remote_id',
        'default_model_id',
        'allowed_model_ids',
        'default_ssh_profile_id',
        'default_workspace_folder_id',
        'purged_at',
      ]);
      expect(columnNames(database, 'agent_session')).toEqual([
        'id',
        'agent_id',
        'name',
        'is_name_manually_edited',
        'last_activity_at',
        'created_at',
        'updated_at',
        'forked_from_session_id',
        'fork_boundary_message_id',
        'runtime_revision',
        'workspace_folder_id',
        'active_node_id',
        'model',
        'last_pos',
        'root_session_id',
        'family_last_activity_at',
        'owner_session_id',
        'spawn_tool_call_id',
        'deleted_at',
        'trashed_with',
        'auto_model_choice',
      ]);
      expect(columnNames(database, 'agent_session_message')).toEqual([
        'id',
        'session_id',
        'turn_id',
        'role',
        'data',
        'status',
        'stats',
        'error',
        'context_checkpoint',
        'model_id',
        'inference_snapshot',
        'searchable_text',
        'fts_rowid',
        'created_at',
        'updated_at',
        'parent_id',
        'siblings_group_id',
        'pos',
        'reply_id',
      ]);
      expect(indexList(database, 'agent_session')).toContainEqual(
        expect.objectContaining({ name: 'agent_session_owner_idx' }),
      );
      expect(columnNames(database, 'agent_tool_binding')).toEqual([
        'id',
        'agent_id',
        'source',
        'mcp_server_id',
        'raw_tool_name',
        'enabled',
        'approval',
        'display_name_snapshot',
        'created_at',
        'updated_at',
      ]);

      expect(indexNames(database, 'mcp_server')).toEqual([
        'mcp_server_managed_remote_id_idx',
        'mcp_server_builtin_idx',
        'mcp_server_is_active_idx',
      ]);
      expect(columnNames(database, 'job')).toContain('cancel_requested_at');
      expect(columnNames(database, 'user_model')).toContain('input_modalities_explicit');
      expect(indexNames(database, 'user_model')).toEqual(
        expect.arrayContaining([
          'user_model_preset_idx',
          'user_model_provider_enabled_idx',
          'user_model_provider_id_order_key_idx',
          'user_model_provider_model_unique',
        ]),
      );
      expect(indexNames(database, 'file_entry').sort()).toEqual([
        'fe_created_at_idx',
        'fe_deleted_at_idx',
        'fe_library_file_deleted_at_idx',
      ]);
      expect(indexNames(database, 'agent')).toContain('agent_deleted_at_idx');
      expect(indexNames(database, 'agent_session')).toEqual(
        expect.arrayContaining(['agent_session_deleted_at_idx', 'agent_session_trashed_with_idx']),
      );
      expect(indexNames(database, 'creation')).toContain('creation_order_key_idx');
      expect(indexNames(database, 'creation_file_ref')).toEqual(
        expect.arrayContaining(['crfr_entry_id_idx', 'crfr_source_id_idx', 'crfr_unique_idx']),
      );
      expect(indexNames(database, 'painting_node')).toEqual(
        expect.arrayContaining([
          'painting_node_order_key_idx',
          'painting_node_board_id_idx',
          'painting_node_board_kind_idx',
        ]),
      );
      expect(indexNames(database, 'agent_tool_binding')).toEqual(
        expect.arrayContaining([
          'agent_tool_binding_agent_id_idx',
          'agent_tool_binding_mcp_server_default_uniq',
          'agent_tool_binding_mcp_server_id_idx',
          'agent_tool_binding_mcp_tool_uniq',
        ]),
      );

      const fileEntryTableSql = getSchemaSql(database, 'table', 'file_entry');
      // Every entry is a Cherry-owned immutable blob, so the desktop origin /
      // external-path / cleanup-policy / content-hash invariants have nothing
      // left to constrain.
      expect(fileEntryTableSql).not.toContain('CHECK');
      expect(getForeignKeys(database, 'creation')).toEqual([]);
      expect(getForeignKeys(database, 'creation_file_ref')).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            from: 'file_entry_id',
            on_delete: 'CASCADE',
            table: 'file_entry',
            to: 'id',
          }),
          expect.objectContaining({
            from: 'source_id',
            on_delete: 'CASCADE',
            table: 'creation',
            to: 'id',
          }),
        ]),
      );
      expect(
        getForeignKeys(database, 'painting_node').map(({ from, on_delete, table, to }) => ({
          from,
          on_delete,
          table,
          to,
        })),
      ).toEqual([{ from: 'board_id', on_delete: 'CASCADE', table: 'creation_board', to: 'id' }]);

      // Agent delete semantics: agents soft-delete first (RESTRICT guards hard
      // cleanup); sessions hard-delete and cascade their messages. Fork lineage
      // is SET NULL, so deleting a source drops the claim, not the fork.
      expect(getForeignKeys(database, 'agent_session')).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ from: 'agent_id', on_delete: 'RESTRICT', table: 'agent' }),
          expect.objectContaining({
            from: 'forked_from_session_id',
            on_delete: 'SET NULL',
            table: 'agent_session',
          }),
        ]),
      );
      expect(getForeignKeys(database, 'agent_session')).toHaveLength(5);
      expect(getForeignKeys(database, 'agent_session')).toContainEqual(
        expect.objectContaining({
          from: 'workspace_folder_id',
          table: 'file_folder',
          on_delete: 'SET NULL',
        }),
      );
      expect(getForeignKeys(database, 'agent_session')).toContainEqual(
        expect.objectContaining({
          from: 'model',
          table: 'user_model',
          on_delete: 'SET NULL',
        }),
      );
      expect(getForeignKeys(database, 'agent_session_message')).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            from: 'session_id',
            on_delete: 'CASCADE',
            table: 'agent_session',
          }),
          expect.objectContaining({ from: 'model_id', on_delete: 'SET NULL', table: 'user_model' }),
        ]),
      );
      expect(getForeignKeys(database, 'agent_session')).toContainEqual(
        expect.objectContaining({
          from: 'owner_session_id',
          table: 'agent_session',
          on_delete: 'CASCADE',
        }),
      );
      expect(getForeignKeys(database, 'agent_tool_binding')).toEqual([
        expect.objectContaining({ from: 'agent_id', on_delete: 'CASCADE', table: 'agent' }),
      ]);
      const agentToolBindingTableSql = getSchemaSql(database, 'table', 'agent_tool_binding');
      expect(agentToolBindingTableSql).toContain('agent_tool_binding_identity_check');
      expect(agentToolBindingTableSql).toContain('agent_tool_binding_approval_check');
      // One installation is shared by every bound Agent: the join cascades from
      // both sides and never copies the package (agent-skills.md).
      expect(getForeignKeys(database, 'agent_skill')).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ from: 'agent_id', on_delete: 'CASCADE', table: 'agent' }),
          expect.objectContaining({
            from: 'skill_id',
            on_delete: 'CASCADE',
            table: 'agent_global_skill',
          }),
        ]),
      );
      expect(getForeignKeys(database, 'agent_global_skill')).toEqual([]);
      expect(getSchemaSql(database, 'index', 'agent_global_skill_folder_name_unique')).toContain(
        '(`folder_name`)',
      );
      // Pending rows include queued inputs; native Pi work serializes execution.
      expect(indexList(database, 'agent_session_message')).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'agent_session_message_active_turn_uniq' }),
        ]),
      );

      database.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
        VALUES ('agent-1', 'Agent', 'a0', 1, 1);
        INSERT INTO agent_tool_binding (
          id, agent_id, source, mcp_server_id, enabled, approval, created_at, updated_at
        ) VALUES ('binding-default', 'agent-1', 'mcp', 'server-1', 1, 'ask', 1, 1);
        INSERT INTO agent_tool_binding (
          id, agent_id, source, mcp_server_id, raw_tool_name, enabled, approval, created_at, updated_at
        ) VALUES ('binding-tool', 'agent-1', 'mcp', 'server-1', 'write', 0, 'deny', 1, 1);
        INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at)
        VALUES ('session-1', 'agent-1', 1, 1, 1);
        INSERT INTO agent_session_message (id, session_id, turn_id, role, data, status, created_at, updated_at)
        VALUES ('m-user', 'session-1', 'turn-1', 'user', '{"parts":[]}', 'success', 1, 1);
        INSERT INTO agent_session_message (id, session_id, turn_id, role, data, status, created_at, updated_at)
        VALUES ('m-assistant', 'session-1', 'turn-1', 'assistant', '{"parts":[]}', 'pending', 1, 1);
      `);
      expect(
        database.prepare("SELECT tool_approval_mode FROM agent WHERE id = 'agent-1'").get(),
      ).toEqual({ tool_approval_mode: 'auto' });
      expect(() =>
        database.exec(`
          INSERT INTO agent_tool_binding (
            id, agent_id, source, mcp_server_id, enabled, approval, created_at, updated_at
          ) VALUES ('binding-default-duplicate', 'agent-1', 'mcp', 'server-1', 1, 'ask', 1, 1);
        `),
      ).toThrow(/UNIQUE/);
      expect(() =>
        database.exec(`
          INSERT INTO agent_tool_binding (
            id, agent_id, source, mcp_server_id, raw_tool_name, enabled, approval, created_at, updated_at
          ) VALUES ('binding-tool-duplicate', 'agent-1', 'mcp', 'server-1', 'write', 1, 'ask', 1, 1);
        `),
      ).toThrow(/UNIQUE/);
      expect(() =>
        database.exec(`
          INSERT INTO agent_tool_binding (
            id, agent_id, source, enabled, approval, created_at, updated_at
          ) VALUES ('binding-missing-server', 'agent-1', 'mcp', 1, 'ask', 1, 1);
        `),
      ).toThrow(/NOT NULL/);
      for (const [serverId, rawToolName] of [
        ['', null],
        ['server-2', ''],
      ] as const) {
        expect(() =>
          database
            .prepare(`
            INSERT INTO agent_tool_binding (
              id, agent_id, source, mcp_server_id, raw_tool_name, enabled, approval, created_at, updated_at
            ) VALUES ('binding-empty-identity', 'agent-1', 'mcp', ?, ?, 1, 'ask', 1, 1)
          `)
            .run(serverId, rawToolName),
        ).toThrow(/agent_tool_binding_identity_check/);
      }
      expect(() =>
        database.exec(`
          INSERT INTO agent_tool_binding (
            id, agent_id, source, mcp_server_id, enabled, approval, created_at, updated_at
          ) VALUES ('binding-builtin', 'agent-1', 'builtin', 'server-2', 1, 'ask', 1, 1);
        `),
      ).toThrow(/agent_tool_binding_identity_check/);
      expect(() =>
        database.exec(`
          INSERT INTO agent_tool_binding (
            id, agent_id, source, mcp_server_id, enabled, approval, created_at, updated_at
          ) VALUES ('binding-unsafe', 'agent-1', 'mcp', 'server-2', 1, 'always', 1, 1);
        `),
      ).toThrow(/agent_tool_binding_approval_check/);
      // Queued inputs have their own durable pending rows; Pi owns execution serialization.
      database.exec(`
        INSERT INTO agent_session_message (id, session_id, turn_id, role, data, status, created_at, updated_at)
        VALUES ('m-second', 'session-1', 'turn-2', 'assistant', '{"parts":[]}', 'pending', 2, 2);
      `);
      expect(() =>
        database.exec(
          "INSERT INTO agent_session_message (id, session_id, role, data, status, created_at, updated_at) VALUES ('m-bad', 'session-1', 'root', '{}', 'success', 3, 3)",
        ),
      ).toThrow(/agent_session_message_role_check/);
      expect(() =>
        database.exec(
          "INSERT INTO agent_session_message (id, session_id, role, data, status, created_at, updated_at) VALUES ('m-bad', 'session-1', 'assistant', '{}', 'paused', 3, 3)",
        ),
      ).toThrow(/agent_session_message_status_check/);
      // A fork points back at its source. Deleting the source must clear the
      // lineage claim and leave the fork itself intact — CASCADE here would
      // delete conversations the user never asked to lose.
      database.exec(`
        INSERT INTO agent_session (
          id, agent_id, last_activity_at, created_at, updated_at, forked_from_session_id
        ) VALUES ('session-fork', 'agent-1', 2, 2, 2, 'session-1');
      `);
      expect(() =>
        database.exec(`
          INSERT INTO agent_session (
            id, agent_id, last_activity_at, created_at, updated_at, forked_from_session_id
          ) VALUES ('session-dangling', 'agent-1', 2, 2, 2, 'missing-session');
        `),
      ).toThrow(/FOREIGN KEY/);

      // RESTRICT: an agent with sessions refuses hard deletion...
      expect(() => database.exec("DELETE FROM agent WHERE id = 'agent-1'")).toThrow();
      // ...while deleting the session cascades its messages.
      database.exec("DELETE FROM agent_session WHERE id = 'session-1'");
      expect(
        database
          .prepare("SELECT forked_from_session_id FROM agent_session WHERE id = 'session-fork'")
          .get(),
      ).toEqual({ forked_from_session_id: null });
      database.exec("DELETE FROM agent_session WHERE id = 'session-fork'");
      expect(database.prepare('SELECT count(*) AS count FROM agent_session_message').get()).toEqual(
        { count: 0 },
      );
      database.exec("DELETE FROM agent WHERE id = 'agent-1'");
      expect(database.prepare('SELECT count(*) AS count FROM agent_tool_binding').get()).toEqual({
        count: 0,
      });

      database.exec(`
        INSERT INTO creation_board (id, title, created_at, updated_at)
        VALUES ('board-1', 'Board', 1, 1);
        INSERT INTO painting_node (id, board_id, provider_id, model_id, prompt, order_key, created_at, updated_at)
        VALUES ('painting-1', 'board-1', 'provider', 'provider::model', 'prompt', 'a0', 1, 1);
        INSERT INTO file_entry (id, filename, media_type, size, created_at, updated_at, deleted_at)
        VALUES ('file-1', 'input.png', 'image/png', 4, 1, 1, NULL);
      `);
      // An unfinished painting still owns its input draft and missing-file placeholders.
      expect(
        database.prepare(`SELECT files FROM painting_node WHERE id = 'painting-1'`).get(),
      ).toEqual({
        files: '{"input":[],"output":[]}',
      });
      database.exec(`
        UPDATE painting_node SET files = '{"input":["file-1"],"output":[]}' WHERE id = 'painting-1';
        DELETE FROM file_entry WHERE id = 'file-1';
      `);
      expect(
        database.prepare(`SELECT files FROM painting_node WHERE id = 'painting-1'`).get(),
      ).toEqual({
        files: '{"input":["file-1"],"output":[]}',
      });
      database.exec("DELETE FROM painting_node WHERE id = 'painting-1'");

      expect(() =>
        database.exec(`
          INSERT INTO file_entry (id, filename, media_type, size, created_at, updated_at)
          VALUES ('missing-size', 'bad.txt', 'text/plain', NULL, 1, 1);
        `),
      ).toThrow();
      expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(database.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    } finally {
      database.close();
    }
  });
});

// Drizzle runs all pending SQL in one transaction with foreign keys enabled.
function applyMigrations(database: DatabaseSync): void {
  database.exec('BEGIN');
  try {
    for (const sql of readMigrationSqlFiles()) {
      applyMigrationSql(database, sql);
    }
    database.exec('COMMIT');
  } catch (error) {
    try {
      database.exec('ROLLBACK');
    } catch {
      // Some errors roll back automatically, and then ROLLBACK itself throws
      // "no transaction is active" — which would replace the migration failure
      // this test exists to report.
    }
    throw error;
  }
}

function applyMigrationSql(database: DatabaseSync, migrationSql: string) {
  for (const statement of migrationSql.split('--> statement-breakpoint')) {
    if (statement.trim()) {
      database.exec(statement);
    }
  }
}

function columnNames(database: DatabaseSync, table: string): string[] {
  return (database.prepare(`PRAGMA table_info('${table}')`).all() as { name: string }[]).map(
    (column) => column.name,
  );
}

function indexList(database: DatabaseSync, table: string) {
  return database.prepare(`PRAGMA index_list('${table}')`).all() as {
    name: string;
    unique: number;
  }[];
}

/** Declared indexes only — SQLite's implicit `sqlite_autoindex_*` are not schema. */
function indexNames(database: DatabaseSync, table: string): string[] {
  return indexList(database, table)
    .map((index) => index.name)
    .filter((name) => !name.startsWith('sqlite_'));
}

function getSchemaSql(database: DatabaseSync, type: 'index' | 'table', name: string): string {
  const row = database
    .prepare('SELECT sql FROM sqlite_master WHERE type = ? AND name = ?')
    .get(type, name) as { sql: string } | undefined;
  expect(row).toBeDefined();
  return row?.sql ?? '';
}

function getForeignKeys(database: DatabaseSync, table: string) {
  return database.prepare(`PRAGMA foreign_key_list('${table}')`).all() as {
    from: string;
    on_delete: string;
    table: string;
    to: string;
  }[];
}

function readMigrationSqlFiles(): string[] {
  const migrationDirectory = `${process.cwd()}/migrations/sqlite-drizzle`;
  return readMigrationJournal().entries.map(({ tag }) =>
    readFileSync(`${migrationDirectory}/${tag}.sql`, 'utf8'),
  );
}

function readMigrationJournal(): MigrationJournal {
  const migrationDirectory = `${process.cwd()}/migrations/sqlite-drizzle`;
  return JSON.parse(
    readFileSync(`${migrationDirectory}/meta/_journal.json`, 'utf8'),
  ) as MigrationJournal;
}

describe('Skill tables', () => {
  test('match desktop defaults, keep one installation per folder, and drop bindings with either side', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      applyMigrations(database);
      const insertSkill = (id: string, folder: string) =>
        database.exec(`
          INSERT INTO agent_global_skill (
            id, name, folder_name, source, content_hash, manifest, profile, created_at, updated_at
          ) VALUES ('${id}', 'brief', '${folder}', 'marketplace', 'directory-sha256:a', '[]', '{}', 1, 1);
        `);
      insertSkill('skill-a', 'brief');
      insertSkill('skill-new', 'notes');
      expect(() => insertSkill('skill-dup', 'brief')).toThrow(/UNIQUE/);
      // Desktop defaults: new rows and bindings start disabled unless the writer enables them.
      expect(
        database.prepare('SELECT DISTINCT is_enabled, tags FROM agent_global_skill').all(),
      ).toEqual([{ is_enabled: 0, tags: '[]' }]);

      database.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
        VALUES ('agent', 'Agent', 'a0', 1, 1);
        INSERT INTO agent_skill (agent_id, skill_id, created_at, updated_at)
        VALUES ('agent', 'skill-a', 1, 1), ('agent', 'skill-new', 1, 1);
      `);
      expect(database.prepare('SELECT is_enabled FROM agent_skill').all()).toEqual([
        { is_enabled: 0 },
        { is_enabled: 0 },
      ]);
      expect(() =>
        database.exec(
          "INSERT INTO agent_skill (agent_id, skill_id, created_at, updated_at) VALUES ('agent', 'missing', 1, 1)",
        ),
      ).toThrow(/FOREIGN KEY/);
      database.exec("DELETE FROM agent_global_skill WHERE id = 'skill-a'");
      expect(database.prepare('SELECT skill_id FROM agent_skill').all()).toEqual([
        { skill_id: 'skill-new' },
      ]);
      database.exec("DELETE FROM agent WHERE id = 'agent'");
      expect(database.prepare('SELECT count(*) AS count FROM agent_skill').get()).toEqual({
        count: 0,
      });
    } finally {
      database.close();
    }
  });

  test('retires pre-existing soft-deleted agents during 0027 without affecting active ones', () => {
    const database = new DatabaseSync(':memory:');
    try {
      database.exec('PRAGMA foreign_keys = ON');
      const files = readMigrationSqlFiles();
      const index = readMigrationJournal().entries.findIndex(
        ({ tag }) => tag === '0027_agent_session_trash',
      );
      expect(index).toBeGreaterThan(0);
      for (const sql of files.slice(0, index)) applyMigrationSql(database, sql);
      database.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at, deleted_at)
        VALUES
          ('active', 'Active', 'a0', 1, 1, NULL),
          ('legacy-deleted', 'Old Deleted', 'a1', 1, 1, 500);
        INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
        VALUES ('legacy-session', 'legacy-deleted', 'History', 20, 1, 1);
      `);
      for (const sql of files.slice(index)) applyMigrationSql(database, sql);
      expect(
        database.prepare('SELECT id, deleted_at, purged_at FROM agent ORDER BY id').all(),
      ).toEqual([
        { id: 'active', deleted_at: null, purged_at: null },
        { id: 'legacy-deleted', deleted_at: 500, purged_at: 500 },
      ]);
      expect(
        database.prepare('SELECT id, deleted_at, trashed_with FROM agent_session').all(),
      ).toEqual([{ id: 'legacy-session', deleted_at: null, trashed_with: null }]);
    } finally {
      database.close();
    }
  });
});
