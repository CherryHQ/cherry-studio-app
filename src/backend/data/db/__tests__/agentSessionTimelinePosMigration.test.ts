import { DatabaseSync } from 'node:sqlite';

import { applyMigrations } from '@/backend/data/services/__tests__/_testDb';

import { migrations } from '../migrations';

test('0019 numbers each tree by depth, time and ID and links replies to their nearest user', () => {
  const db = new DatabaseSync(':memory:');
  try {
    applyMigrations(db, 0, 19);
    db.exec(`
      PRAGMA foreign_keys = OFF;
      INSERT INTO agent (id, name, order_key, created_at, updated_at)
        VALUES ('agent', 'Agent', 'a0', 1, 1);
      INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at)
        VALUES ('main', 'agent', 120, 1, 1), ('other', 'agent', 3, 1, 1), ('empty', 'agent', 1, 1, 1);
      INSERT INTO agent_session_message
        (id, session_id, parent_id, role, status, data, created_at, updated_at, turn_id, siblings_group_id)
      VALUES
        ('q', 'main', NULL, 'user', 'success', '{}', 100, 100, 'turn', 0),
        ('retry', 'main', 'q', 'assistant', 'success', '{}', 4, 120, 'turn', 1),
        ('streaming', 'main', 'q', 'assistant', 'streaming', '{}', 5, 110, 'turn', 1),
        ('pending', 'main', 'q', 'assistant', 'pending', '{}', 5, 5, 'turn', 1),
        ('bridge', 'main', 'q', 'system', 'success', '{}', 6, 6, NULL, 0),
        ('via-system', 'main', 'bridge', 'assistant', 'success', '{}', 2, 2, NULL, 0),
        ('edited', 'main', 'retry', 'user', 'success', '{}', 1, 100, 'edited-turn', 0),
        ('edit-answer', 'main', 'edited', 'assistant', 'success', '{}', 1, 2, 'edited-turn', 0),
        ('orphan', 'main', 'missing', 'assistant', 'success', '{}', 50, 50, NULL, 0),
        ('orphan-child', 'main', 'orphan', 'user', 'success', '{}', 7, 7, NULL, 0),
        ('orphan-answer', 'main', 'orphan-child', 'assistant', 'success', '{}', 3, 3, NULL, 0),
        ('cycle-a', 'main', 'cycle-u', 'assistant', 'success', '{}', 6, 6, NULL, 0),
        ('cycle-u', 'main', 'cycle-a', 'user', 'success', '{}', 7, 7, NULL, 0),
        ('self', 'main', 'self', 'assistant', 'success', '{}', 8, 8, NULL, 0),
        ('foreign-parent', 'main', 'other-q', 'assistant', 'success', '{}', 51, 51, NULL, 0),
        ('other-q', 'other', NULL, 'user', 'success', '{}', 2, 2, NULL, 0),
        ('other-a', 'other', 'other-q', 'assistant', 'success', '{}', 1, 1, NULL, 0);

      INSERT INTO agent_session_message_part
        (id, session_id, message_id, seq, type, payload, created_at, updated_at)
      VALUES
        ('approval', 'main', 'streaming', 0, 'dynamic-tool', '{"state":"awaiting-approval"}', 1, 1),
        ('broken', 'main', 'streaming', 1, 'dynamic-tool', '{', 1, 1),
        ('other-same-state', 'main', 'streaming', 2, 'text', '{"state":"awaiting-approval"}', 1, 1),
        ('other-approval', 'other', 'other-a', 0, 'dynamic-tool', '{"state":"awaiting-approval"}', 1, 1),
        ('settled-tool', 'other', 'other-a', 1, 'dynamic-tool', '{"state":"output-available"}', 1, 1);
    `);
    for (const sql of migrations.migrations.m0019.split('--> statement-breakpoint')) db.exec(sql);

    expect(
      db
        .prepare('SELECT id, pos, reply_id FROM agent_session_message ORDER BY session_id, pos')
        .all(),
    ).toEqual([
      { id: 'cycle-a', pos: 1, reply_id: 'cycle-u' },
      { id: 'cycle-u', pos: 2, reply_id: null },
      { id: 'self', pos: 3, reply_id: null },
      { id: 'orphan', pos: 4, reply_id: null },
      { id: 'foreign-parent', pos: 5, reply_id: null },
      { id: 'q', pos: 6, reply_id: null },
      { id: 'retry', pos: 7, reply_id: 'q' },
      { id: 'pending', pos: 8, reply_id: 'q' },
      { id: 'streaming', pos: 9, reply_id: 'q' },
      { id: 'bridge', pos: 10, reply_id: null },
      { id: 'orphan-child', pos: 11, reply_id: null },
      { id: 'edited', pos: 12, reply_id: null },
      { id: 'via-system', pos: 13, reply_id: 'q' },
      { id: 'orphan-answer', pos: 14, reply_id: 'orphan-child' },
      { id: 'edit-answer', pos: 15, reply_id: 'edited' },
      { id: 'other-q', pos: 1, reply_id: null },
      { id: 'other-a', pos: 2, reply_id: 'other-q' },
    ]);
    expect(db.prepare('SELECT id, last_pos FROM agent_session ORDER BY id').all()).toEqual([
      { id: 'empty', last_pos: 0 },
      { id: 'main', last_pos: 15 },
      { id: 'other', last_pos: 2 },
    ]);
    const approval = `
      SELECT id FROM agent_session_message_part WHERE type = 'dynamic-tool'
        AND json_valid(payload) = 1 AND json_extract(payload, '$.state') = 'awaiting-approval'
      ORDER BY session_id, message_id
    `;
    expect(db.prepare(approval).all()).toEqual([{ id: 'approval' }, { id: 'other-approval' }]);
    for (const [index, query] of [
      [
        'agent_session_message_session_pos_idx',
        `
        SELECT pos FROM agent_session_message WHERE session_id = 'main' AND pos > 3 ORDER BY pos
      `,
      ],
      [
        'agent_session_message_reply_idx',
        `
        SELECT reply_id FROM agent_session_message WHERE session_id = 'main' AND reply_id = 'q'
      `,
      ],
      [
        'agent_session_message_pending_reply_idx',
        `
        SELECT id FROM agent_session_message WHERE session_id = 'main' AND reply_id = 'q'
          AND role = 'assistant' AND status IN ('pending', 'streaming') ORDER BY created_at DESC
      `,
      ],
      ['agent_session_message_part_approval_requested_idx', approval],
    ]) {
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${query}`).all();
      expect(plan.map(({ detail }) => detail).join('\n')).toContain(index);
    }
  } finally {
    db.close();
  }
});
