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
    const totalChanges = () => Number(db.prepare('SELECT total_changes() AS writes').get()?.writes);
    const beforeRoot = totalChanges();
    insert('main', null, 10);
    expect(totalChanges() - beforeRoot).toBe(2); // Insert and initialize the new root.
    insert('child', 'main', 20);
    const beforeGrandchild = totalChanges();
    insert('grandchild', 'child', 15);
    expect(totalChanges() - beforeGrandchild).toBe(2); // No root update.

    expect(family('main')).toEqual(['main', 20]);
    expect(family('child')).toEqual(['main', 0]);
    expect(family('grandchild')).toEqual(['main', 0]);
    const beforeNonMaxChanges = totalChanges();
    db.exec("UPDATE agent_session SET last_activity_at = 18 WHERE id = 'grandchild'");
    db.exec("UPDATE agent_session SET last_activity_at = 16 WHERE id = 'grandchild'");
    expect(totalChanges() - beforeNonMaxChanges).toBe(2);
    expect(family('main')).toEqual(['main', 20]);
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

  test('promotes a subtree and recomputes both families when its parent is cleared', () => {
    applyMigrations(db, 20);
    insert('root', null, 10);
    insert('sibling', 'root', 20);
    insert('child', 'root', 30);
    insert('grandchild', 'child', 40);
    db.exec("UPDATE agent_session SET forked_from_session_id = NULL WHERE id = 'child'");

    expect(family('root')).toEqual(['root', 20]);
    expect(family('sibling')).toEqual(['root', 0]);
    expect(family('child')).toEqual(['child', 40]);
    expect(family('grandchild')).toEqual(['child', 0]);
  });

  test('terminates waiting-child adoption for cyclic backup data', () => {
    applyMigrations(db, 20);
    db.exec('PRAGMA foreign_keys = OFF');
    insert('a', 'b', 10);
    insert('b', 'a', 20);
    expect(family('a')).toEqual(['a', 20]);
    expect(family('b')).toEqual(['a', 0]);
  });

  test('promotes surviving subtrees on middle and root deletes', () => {
    applyMigrations(db, 20);
    insert('main', null, 10);
    insert('middle', 'main', 20);
    insert('promoted', 'middle', 30);
    insert('promoted-leaf', 'promoted', 60);
    insert('sibling', 'main', 35);
    insert('sibling-leaf', 'sibling', 50);
    insert('another-child', 'main', 45);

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
  });

  test('refreshes the family maximum when its most recent leaf is deleted', () => {
    applyMigrations(db, 20);
    insert('root', null, 10);
    insert('leaf', 'root', 20);

    db.exec("DELETE FROM agent_session WHERE id = 'leaf'");

    expect(family('root')).toEqual(['root', 10]);
  });

  test('removes the file entry index covered by the new composite index', () => {
    applyMigrations(db, 20);
    expect(
      db.prepare("SELECT name FROM sqlite_schema WHERE name = 'fe_library_file_idx'").get(),
    ).toBeUndefined();
  });

  test.each([
    [
      'agent_session_root_agent_family_activity_idx',
      `
      SELECT id FROM agent_session
      WHERE forked_from_session_id IS NULL AND deleted_at IS NULL AND agent_id = 'agent'
      ORDER BY family_last_activity_at DESC, id DESC LIMIT 10
    `,
    ],
    [
      'agent_session_root_family_activity_idx',
      `
      SELECT id FROM agent_session INDEXED BY agent_session_root_family_activity_idx
      WHERE forked_from_session_id IS NULL AND deleted_at IS NULL
      ORDER BY family_last_activity_at DESC, id DESC LIMIT 10
    `,
    ],
    [
      'agent_session_root_session_activity_idx',
      `
      SELECT max(last_activity_at) FROM agent_session WHERE root_session_id = 'main' AND deleted_at IS NULL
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
    expect(detail).toMatch(new RegExp(`(?:SEARCH|SCAN) .* USING (COVERING )?INDEX ${index}`));
    expect(detail).not.toMatch(/\bSCAN\s+\S+\s*$/m);
    expect(detail).not.toContain('TEMP B-TREE');
  });

  test('excludes trashed sessions from family recency and rebuilds families on restore regardless of order', () => {
    applyMigrations(db, 20);
    insert('root', null, 10);
    insert('child', 'root', 30);
    insert('grandchild', 'child', 20);
    expect(family('root')).toEqual(['root', 30]);

    db.exec("UPDATE agent_session SET deleted_at = 100 WHERE id = 'child'");
    expect(family('child')).toEqual(['child', 0]);
    expect(family('root')).toEqual(['root', 20]);

    db.exec("UPDATE agent_session SET deleted_at = NULL WHERE id = 'child'");
    expect(family('root')).toEqual(['root', 30]);
    expect(family('child')).toEqual(['root', 0]);

    // Trash the entire tree together, then restore in child-before-root order.
    db.exec("UPDATE agent_session SET deleted_at = 200, trashed_with = 'agent'");
    expect(family('root')).toEqual(['root', 0]);
    expect(family('child')).toEqual(['child', 0]);
    expect(family('grandchild')).toEqual(['grandchild', 0]);

    db.exec(
      "UPDATE agent_session SET deleted_at = NULL, trashed_with = NULL WHERE id = 'grandchild'",
    );
    db.exec("UPDATE agent_session SET deleted_at = NULL, trashed_with = NULL WHERE id = 'child'");
    db.exec("UPDATE agent_session SET deleted_at = NULL, trashed_with = NULL WHERE id = 'root'");
    expect(family('root')).toEqual(['root', 30]);
    expect(family('child')).toEqual(['root', 0]);
    expect(family('grandchild')).toEqual(['root', 0]);
  });
});
