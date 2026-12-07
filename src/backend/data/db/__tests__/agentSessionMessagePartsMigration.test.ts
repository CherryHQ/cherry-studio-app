import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import { applyMigrations, createTestDb } from '@/backend/data/services/__tests__/_testDb';
import { agentSessionMessageService } from '@/backend/data/services/AgentSessionMessageService';
import {
  attachAgentSessionMessagePartsAsync,
  FULL_MESSAGE_PARTS,
  readAgentSessionToolOutputAsync,
} from '@/backend/data/services/utils/agentSessionMessageParts';
import {
  fromAgentMessageViewSqlRow,
  type AgentMessageViewSqlRow,
} from '@/backend/data/services/utils/agentSessionRows';
import { DeferredToolOutputSchema } from '@/shared/contracts/agent';

import { customSqlStatements } from '../customSql';

const columns =
  'id, session_id, parent_id, turn_id, siblings_group_id, role, data, status, created_at, updated_at';
const output = {
  value: { stdout: '码'.repeat(12_000), exitCode: 7, status: 'done' },
  artifacts: [],
};
const failedOutput = {
  value: {
    status: 'error',
    error: { code: 'FAILED', message: 'Tool failed', retryable: false },
    details: { log: 'x'.repeat(33_000) },
  },
  artifacts: [],
};

function tool(id: string, capabilityId = 'run_js') {
  return {
    id,
    type: 'dynamic-tool',
    toolCallId: 'repeated-call',
    toolRef: { source: 'builtin', capabilityId },
    toolName: capabilityId,
    title: capabilityId,
    state: 'output-available',
    output,
  };
}

function seedSessions(db: DatabaseSync) {
  db.exec(`
    INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('agent', 'Agent', 'a0', 1, 1);
    INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at)
      VALUES ('original', 'agent', 2, 1, 2), ('legacy-fork', 'agent', 2, 1, 2);
  `);
}

test('upgrades populated 0017 databases with active branches, translations and duplicate legacy part IDs', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    applyMigrations(db, 0, 18);
    for (const statement of customSqlStatements) db.exec(statement);
    seedSessions(db);
    const insert = db.prepare(
      `INSERT INTO agent_session_message (${columns}) VALUES (?, ?, ?, ?, ?, ?, ?, 'success', 1, 2)`,
    );
    const text = { id: 'same-text', type: 'text', text: 'searchable question', state: 'done' };
    const reasoning = { id: 'r', type: 'reasoning', text: 'Full reasoning', state: 'done' };
    const translations = {
      sourceHash: 'a'.repeat(64),
      results: { 'zh-CN': { content: '译文', createdAt: 1 } },
    };
    const parts = [
      reasoning,
      tool('same-tool'),
      { ...tool('error'), state: 'error', output: failedOutput },
      tool('exempt', 'load_skill'),
      tool('exempt-adapt', 'adapt_skill'),
      { ...tool('small', 'read_file'), output: { value: 'small', artifacts: [] } },
    ];
    const legacyData = JSON.stringify({ parts, translations });
    insert.run('q', 'original', null, 'turn', 0, 'user', JSON.stringify({ parts: [text] }));
    insert.run('a', 'original', 'q', 'turn', 4, 'assistant', legacyData);
    insert.run(
      'alt',
      'original',
      'q',
      'turn',
      4,
      'assistant',
      JSON.stringify({ parts: [null, true, 'bad', 17, ['item']] }),
    );
    insert.run('fork', 'legacy-fork', null, 'copy', 0, 'assistant', legacyData);
    insert.run('invalid', 'legacy-fork', 'fork', 'another', 0, 'assistant', '{not json');
    insert.run(
      'scalar',
      'legacy-fork',
      'invalid',
      'yet-another',
      0,
      'assistant',
      '{"parts":"bad"}',
    );
    db.exec(`
      UPDATE agent_session SET active_node_id = 'a' WHERE id = 'original';
      UPDATE agent_session_message SET searchable_text = 'searchable question' WHERE id = 'q';
    `);
    const readTree = () =>
      db
        .prepare(`SELECT id, parent_id, siblings_group_id, fts_rowid, searchable_text
      FROM agent_session_message ORDER BY id`)
        .all();
    const tree = readTree();

    applyMigrations(db, 18);
    expect(readTree()).toEqual(tree);
    expect(
      db.prepare("SELECT active_node_id FROM agent_session WHERE id = 'original'").get(),
    ).toEqual({ active_node_id: 'a' });
    expect(
      db
        .prepare("SELECT id, data FROM agent_session_message WHERE id IN ('a', 'fork') ORDER BY id")
        .all(),
    ).toEqual(['a', 'fork'].map((id) => ({ id, data: JSON.stringify({ translations }) })));
    expect(
      db
        .prepare(
          "SELECT rowid FROM agent_session_message_fts WHERE agent_session_message_fts MATCH 'question'",
        )
        .all(),
    ).toHaveLength(1);
    const rows = db
      .prepare(`SELECT id, payload FROM agent_session_message_part
      WHERE message_id IN ('a', 'fork') ORDER BY message_id, seq`)
      .all();
    expect(rows).toHaveLength(12);
    expect(new Set(rows.map(({ id }) => id)).size).toBe(12);
    expect(rows[0]?.id).toMatch(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    );
    expect(JSON.parse(rows[0]!.payload as string)).toEqual(reasoning);
    const stored = JSON.parse(rows[1]!.payload as string);
    expect(stored.id).toBe('same-tool');
    const deferred = DeferredToolOutputSchema.parse(stored.output);
    expect(deferred.$deferredToolResult).toMatchObject({
      sessionId: 'original',
      messageId: 'a',
      toolCallId: 'repeated-call',
      partId: rows[1]!.id,
      byteLength: Buffer.byteLength(JSON.stringify(output)),
    });
    expect(deferred.summary).toEqual({ exitCode: 7, status: 'done' });
    expect(deferred.$deferredToolResult.excerpt?.length).toBeLessThanOrEqual(512);
    expect(JSON.parse(rows[3]!.payload as string)).toEqual(parts[3]);
    expect(JSON.parse(rows[4]!.payload as string)).toEqual(parts[4]);
    const scalars = db
      .prepare(
        "SELECT payload FROM agent_session_message_part WHERE message_id = 'alt' ORDER BY seq",
      )
      .all();
    expect(scalars.map(({ payload }) => JSON.parse(payload as string))).toEqual([
      null,
      true,
      'bad',
      17,
      ['item'],
    ]);
    expect(
      db
        .prepare(
          "SELECT payload FROM agent_session_message_part WHERE message_id IN ('invalid','scalar')",
        )
        .all(),
    ).toEqual([{ payload: 'null' }, { payload: 'null' }]);
    expect(db.prepare('SELECT count(*) AS count FROM agent_session_tool_output').get()).toEqual({
      count: 4,
    });

    const sqlite = {
      getAllAsync: async (sql: string, params: SQLInputValue[]) => db.prepare(sql).all(...params),
    } as Parameters<typeof attachAgentSessionMessagePartsAsync>[0];
    const messages = db
      .prepare(`SELECT id, session_id AS "sessionId", parent_id AS "parentId",
      turn_id AS "turnId", siblings_group_id AS "siblingsGroupId", role, status, data, stats, model_id AS "modelId",
      inference_snapshot AS "inferenceSnapshot", created_at AS "createdAt", updated_at AS "updatedAt"
      FROM agent_session_message WHERE id = 'a'`)
      .all() as unknown as AgentMessageViewSqlRow[];
    const [view] = await attachAgentSessionMessagePartsAsync(
      sqlite,
      messages.map(fromAgentMessageViewSqlRow),
      FULL_MESSAGE_PARTS,
    );
    expect(view!.parts).toEqual(parts);
    await expect(
      readAgentSessionToolOutputAsync(sqlite, {
        sessionId: 'original',
        messageId: 'a',
        toolCallId: 'repeated-call',
        partId: rows[2]!.id as string,
      }),
    ).resolves.toEqual(failedOutput);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {
    db.close();
  }
});

test('the resource, turn and tool-output read paths use the new indexes', async () => {
  const db = new DatabaseSync(':memory:');
  const { dbService } = createTestDb(db);
  seedSessions(db);
  db.exec(`
    INSERT INTO agent_session_message (${columns})
      VALUES ('q', 'original', NULL, 'turn', 0, 'user', '{}', 'success', 1, 1);
    UPDATE agent_session SET active_node_id = 'q' WHERE id = 'original';
  `);
  const sqlite = dbService.getSqlite();
  const planQueries: string[] = [];
  const trace = jest.spyOn(dbService, 'getSqlite').mockReturnValue({
    ...sqlite,
    getAllAsync: async (query: string, params: SQLInputValue[]) => {
      if (
        query.includes('agent_session_message_part') ||
        query.includes('agent_session_tool_output')
      ) {
        planQueries.push(
          db
            .prepare(`EXPLAIN QUERY PLAN ${query}`)
            .all(...params)
            .map(({ detail }) => detail)
            .join('\n'),
        );
      }
      return db.prepare(query).all(...params);
    },
  } as typeof sqlite);
  await installTestHost({ DbService: dbService });
  try {
    await agentSessionMessageService.readResources('original');
    await agentSessionMessageService.readTurns('original');
    await readAgentSessionToolOutputAsync(dbService.getSqlite(), {
      sessionId: 'original',
      messageId: 'q',
      toolCallId: 'call',
      partId: 'storage-id',
    });
    expect(planQueries.slice(0, 2)).toHaveLength(2);
    for (const plan of planQueries.slice(0, 2)) {
      expect(plan).toMatch(
        /SEARCH part USING (?:COVERING )?INDEX agent_session_message_part_session_type_msg_idx/,
      );
    }
    expect(planQueries[2]).toMatch(
      /SEARCH agent_session_tool_output USING INDEX sqlite_autoindex_agent_session_tool_output_1/,
    );
    expect(planQueries.join('\n')).not.toMatch(
      /SCAN (?:agent_session_message(?:_part)?|message|part)(?:\s|$)/,
    );
  } finally {
    trace.mockRestore();
    await uninstallTestHost();
    db.close();
  }
});
