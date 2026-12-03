import { DatabaseSync } from 'node:sqlite';

import { applyMigrations } from '@/backend/data/services/__tests__/_testDb';

describe('0020 session family and file indexes', () => {
  let db: DatabaseSync;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    applyMigrations(db, 0, 20);
    db.exec(`INSERT INTO agent (id, name, order_key, created_at, updated_at)
      VALUES ('agent', 'Agent', 'a0', 1, 1)`);
  });

  afterEach(() => db.close());

  function insert(id: string, parent: string | null, activity: number) {
    db.prepare(`
      INSERT INTO agent_session (id, agent_id, forked_from_session_id, last_activity_at, created_at, updated_at)
      VALUES (?, 'agent', ?, ?, 1, 1)
    `).run(id, parent, activity);
  }

  function family(id: string) {
    const row = db
      .prepare(`
      SELECT root_session_id, family_last_activity_at FROM agent_session WHERE id = ?
    `)
      .get(id);
    return row && [row.root_session_id, row.family_last_activity_at];
  }

  test('backfills rooted families and safely falls back to each orphan or cycle member itself', () => {
    db.exec('PRAGMA foreign_keys = OFF');
    insert('main', null, 10);
    insert('fork', 'main', 20);
    insert('nested', 'fork', 30);
    insert('independent', null, 40);
    insert('orphan', 'missing', 50);
    insert('orphan-child', 'orphan', 55);
    insert('cycle-a', 'cycle-b', 60);
    insert('cycle-b', 'cycle-a', 70);
    insert('self', 'self', 80);

    applyMigrations(db, 20);

    expect(family('main')).toEqual(['main', 30]);
    expect(family('fork')).toEqual(['main', 0]);
    expect(family('nested')).toEqual(['main', 0]);
    expect(family('independent')).toEqual(['independent', 40]);
    for (const id of ['orphan', 'orphan-child', 'cycle-a', 'cycle-b', 'self']) {
      expect(family(id)).toEqual([id, 0]);
    }
  });

  test('maintains root activity when forks arrive and when activity advances or rewinds', () => {
    applyMigrations(db, 20);
    insert('main', null, 10);
    insert('child', 'main', 20);
    insert('grandchild', 'child', 15);

    expect(family('main')).toEqual(['main', 20]);
    expect(family('child')).toEqual(['main', 0]);
    expect(family('grandchild')).toEqual(['main', 0]);
    db.exec("UPDATE agent_session SET last_activity_at = 30 WHERE id = 'grandchild'");
    expect(family('main')).toEqual(['main', 30]);
    db.exec("UPDATE agent_session SET last_activity_at = 12 WHERE id = 'grandchild'");
    expect(family('main')).toEqual(['main', 20]);
    db.exec("UPDATE agent_session SET last_activity_at = 5 WHERE id = 'child'");
    expect(family('main')).toEqual(['main', 12]);
  });

  test.each([true, false])(
    'adopts backup descendants inserted out of order (root first: %s)',
    (rootFirst) => {
      applyMigrations(db, 20);
      db.exec('PRAGMA foreign_keys = OFF');
      if (rootFirst) insert('main', null, 10);
      insert('grandchild', 'child', 30);
      insert('child', 'main', 20);
      if (!rootFirst) insert('main', null, 10);
      db.exec('PRAGMA foreign_keys = ON');

      expect(family('main')).toEqual(['main', 30]);
      expect(family('child')).toEqual(['main', 0]);
      expect(family('grandchild')).toEqual(['main', 0]);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    },
  );

  test('reparents entire subtrees and recomputes both families', () => {
    applyMigrations(db, 20);
    insert('a', null, 10);
    insert('b', null, 20);
    insert('child', 'a', 30);
    insert('grandchild', 'child', 40);
    db.exec("UPDATE agent_session SET forked_from_session_id = 'b' WHERE id = 'child'");

    expect(family('a')).toEqual(['a', 10]);
    expect(family('b')).toEqual(['b', 40]);
    expect(family('child')).toEqual(['b', 0]);
    expect(family('grandchild')).toEqual(['b', 0]);

    db.exec(`UPDATE agent_session
      SET forked_from_session_id = 'a', last_activity_at = 50 WHERE id = 'b'`);
    expect(family('a')).toEqual(['a', 50]);
    expect(family('b')).toEqual(['a', 0]);
    expect(family('grandchild')).toEqual(['a', 0]);
  });

  test('reparenting a malformed cyclic subtree terminates', () => {
    applyMigrations(db, 20);
    insert('a', null, 10);
    insert('b', 'a', 20);
    db.exec("UPDATE agent_session SET forked_from_session_id = 'b' WHERE id = 'a'");
    expect(family('a')).toEqual(['a', 20]);
    expect(family('b')).toEqual(['a', 0]);
    db.exec("UPDATE agent_session SET forked_from_session_id = NULL WHERE id = 'b'");
    expect(family('b')).toEqual(['b', 20]);
    expect(family('a')).toEqual(['b', 0]);
  });

  test.each([true, false])(
    'promotes surviving subtrees on middle and root deletes (update trigger enabled: %s)',
    (withUpdateTrigger) => {
      applyMigrations(db, 20);
      insert('main', null, 10);
      insert('middle', 'main', 20);
      insert('promoted', 'middle', 30);
      insert('promoted-leaf', 'promoted', 60);
      insert('sibling', 'main', 35);
      insert('sibling-leaf', 'sibling', 50);
      insert('another-child', 'main', 45);

      // Exercise the DELETE trigger's repair path independently of the fork trigger.
      if (!withUpdateTrigger) db.exec('DROP TRIGGER agent_session_family_au_fork');
      db.exec("DELETE FROM agent_session WHERE id = 'middle'");
      expect(family('main')).toEqual(['main', 50]);
      expect(family('promoted')).toEqual(['promoted', 60]);
      expect(family('promoted-leaf')).toEqual(['promoted', 0]);
      expect(family('sibling')).toEqual(['main', 0]);

      db.exec("DELETE FROM agent_session WHERE id = 'main'");
      expect(family('sibling')).toEqual(['sibling', 50]);
      expect(family('sibling-leaf')).toEqual(['sibling', 0]);
      expect(family('another-child')).toEqual(['another-child', 45]);
      expect(family('promoted')).toEqual(['promoted', 60]);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    },
  );

  test.each([
    [
      'agent_session_root_agent_family_activity_idx',
      `
      SELECT id FROM agent_session
      WHERE forked_from_session_id IS NULL AND agent_id = 'agent'
      ORDER BY family_last_activity_at DESC, id DESC LIMIT 10
    `,
    ],
    [
      'agent_session_root_family_activity_idx',
      `
      SELECT id FROM agent_session WHERE forked_from_session_id IS NULL
      ORDER BY family_last_activity_at DESC, id DESC LIMIT 10
    `,
    ],
    [
      'agent_session_root_session_activity_idx',
      `
      SELECT max(last_activity_at) FROM agent_session WHERE root_session_id = 'main'
    `,
    ],
    [
      'library_file_deleted_folder_updated_id_idx',
      `
      SELECT id FROM library_file WHERE deleted_at IS NULL AND folder_id IS NULL
      ORDER BY updated_at DESC, id DESC LIMIT 10
    `,
    ],
    [
      'fe_library_file_deleted_at_idx',
      `
      SELECT id FROM file_entry WHERE library_file_id = 'file' AND deleted_at IS NULL
    `,
    ],
  ])('uses %s without a table scan or sort', (index, query) => {
    applyMigrations(db, 20);
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${query}`).all();
    const detail = plan.map(({ detail }) => detail).join('\n');
    expect(detail).toMatch(new RegExp(`SEARCH .* USING (COVERING )?INDEX ${index}`));
    expect(detail).not.toMatch(/SCAN|TEMP B-TREE/);
  });
});
