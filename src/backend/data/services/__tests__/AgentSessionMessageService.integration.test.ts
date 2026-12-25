import { DatabaseSync } from 'node:sqlite';

import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import {
  DeferredToolOutputSchema,
  type AgentMessagePart,
  type JsonValue,
} from '@/shared/contracts/agent';
import type { DesktopDispatchResult } from '@/shared/data/types/desktopDispatchTool';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { agentSessionMessageService } from '../agentSessionMessage';
import { writeAgentSessionMessagePartsTx } from '../utils/agentSessionMessageParts';
import { createTestDb, replaceMessageParts, type TestDb } from './_testDb';

describe('AgentSessionMessageService persistence', () => {
  let sqlite: DatabaseSync;
  let testDb: TestDb;

  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    testDb = createTestDb(sqlite);
    await installTestHost({ DbService: testDb.dbService });
    sqlite
      .prepare(
        `INSERT INTO agent (id, name, order_key, created_at, updated_at)
         VALUES ('agent-1', 'Agent', 'a0', 1, 1)`,
      )
      .run();
    insertSession(sqlite, 'session-1');
  });

  afterEach(async () => {
    await uninstallTestHost();
    sqlite.close();
  });

  test('reads only the selected branch and lists the alternatives at each branch point', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'q1', text: 'Q1', role: 'user', turnId: 't1' });
    insertMessage(sqlite, { createdAt: 110, id: 'a1', text: 'A1', turnId: 't1' });
    insertMessage(sqlite, { createdAt: 120, id: 'q2', text: 'Q2', role: 'user', turnId: 't2' });
    insertMessage(sqlite, { createdAt: 130, id: 'a2', text: 'A2', turnId: 't2' });
    // A second model answered Q1 in parallel; its sibling group is shared with A1.
    sqlite.exec(`
      INSERT INTO agent_session_message (
        id, session_id, parent_id, siblings_group_id, turn_id, role, data, status, created_at, updated_at
      ) VALUES ('b1', 'session-1', 'q1', 1, 't1', 'assistant', '{}', 'success', 115, 115);
      UPDATE agent_session_message SET siblings_group_id = 1 WHERE id = 'a1';
      UPDATE agent_session SET active_node_id = 'a2' WHERE id = 'session-1';
    `);

    const selected = await agentSessionMessageService.listByCursor('session-1');
    expect(selected.items.map((message) => message.id)).toEqual(['a2', 'q2', 'a1', 'q1']);
    expect(selected.items.find((message) => message.id === 'a1')?.siblings).toEqual([
      { id: 'a1', modelId: null, status: 'success', siblingsGroupId: 1 },
      { id: 'b1', modelId: null, status: 'success', siblingsGroupId: 1 },
    ]);
    expect(selected.items.find((message) => message.id === 'q2')?.siblings).toBeUndefined();

    sqlite.exec(`UPDATE agent_session SET active_node_id = 'b1' WHERE id = 'session-1'`);
    const other = await agentSessionMessageService.listByCursor('session-1');
    expect(other.items.map((message) => message.id)).toEqual(['b1', 'q1']);
    // A2 left the transcript with its branch: read around Q1, where the branches part.
    const around = await agentSessionMessageService.listByCursor('session-1', {
      aroundMessageId: 'a2',
    });
    expect(around.items.map((message) => message.id)).toEqual(['b1', 'q1']);
    await expect(
      agentSessionMessageService.listByCursor('session-1', {
        aroundMessageId: 'a2',
        aroundMode: 'exact',
      }),
    ).rejects.toThrow();
    expect(
      (await agentSessionMessageService.listByCursor('session-1', { ids: ['a2'] })).items.map(
        (item) => item.id,
      ),
    ).toEqual(['a2']);
  });

  test('pages and reopens steered replies in parent order even when reservation times disagree', async () => {
    for (const [index, id] of ['q1', 'a1', 'q2', 'a2', 'q3', 'a3'].entries()) {
      insertMessage(sqlite, {
        id,
        createdAt: 100 + index,
        text: id,
        role: id.startsWith('q') ? 'user' : 'assistant',
      });
    }
    sqlite.exec(`UPDATE agent_session_message SET parent_id = 'a1' WHERE id = 'q3';
      UPDATE agent_session_message SET parent_id = 'a3' WHERE id = 'q2';
      UPDATE agent_session SET active_node_id = 'a2' WHERE id = 'session-1';`);
    const latest = await agentSessionMessageService.listByCursor('session-1', { limit: 2 });
    expect(latest.items.map((message) => message.id)).toEqual(['a2', 'q2']);
    const older = await agentSessionMessageService.listByCursor('session-1', {
      limit: 2,
      cursor: latest.nextCursor,
    });
    expect(older.items.map((message) => message.id)).toEqual(['a3', 'q3']);
    const newer = await agentSessionMessageService.listByCursor('session-1', {
      limit: 2,
      cursor: older.previousCursor,
      direction: 'newer',
    });
    expect(newer.items.map((message) => message.id)).toEqual(['a2', 'q2']);
    const all = await agentSessionMessageService.listByCursor('session-1');
    expect(all.items.map((message) => message.id)).toEqual(['a2', 'q2', 'a3', 'q3', 'a1', 'q1']);
  });

  test('continues an older cursor at the same depth after selecting a different branch', async () => {
    for (const [createdAt, id] of [
      'root',
      'question',
      'answer',
      'followup',
      'alt',
      'alt-reply',
    ].entries()) {
      insertMessage(sqlite, { createdAt, id, text: id });
    }
    sqlite.exec(`
      UPDATE agent_session_message SET parent_id = 'question' WHERE id = 'alt';
      UPDATE agent_session SET active_node_id = 'followup' WHERE id = 'session-1';
    `);
    const first = await agentSessionMessageService.listByCursor('session-1', { limit: 1 });
    expect(first.items.map(({ id }) => id)).toEqual(['followup']);
    expect(first.nextCursor).toBeDefined();

    sqlite.exec("UPDATE agent_session SET active_node_id = 'alt-reply' WHERE id = 'session-1'");
    const prepare = jest.spyOn(sqlite, 'prepare');
    try {
      const next = await agentSessionMessageService.listByCursor('session-1', {
        cursor: first.nextCursor,
        limit: 2,
      });
      expect(next.items.map(({ id }) => id)).toEqual(['alt', 'question']);
      expect(next.nextCursor).toBeDefined();
      const statements = prepare.mock.calls.map(([statement]) => statement);
      expect(statements.join('\n')).toContain('cursor_boundary');
      expect(statements.join('\n')).not.toContain('tree_depth');
    } finally {
      prepare.mockRestore();
    }

    const newer = await agentSessionMessageService.listByCursor('session-1', {
      cursor: '2:answer',
      direction: 'newer',
    });
    expect(newer.items.map(({ id }) => id)).toEqual(['alt-reply']);
  });

  test('pages behind the active cursor without decoding its body', async () => {
    for (const [createdAt, id] of ['root', 'parent', 'active'].entries()) {
      insertMessage(sqlite, { createdAt, id, text: id });
    }
    const active = await agentSessionMessageService.listByCursor('session-1', {
      aroundMessageId: 'active',
      limit: 1,
    });
    expect(active.nextCursor).toBeDefined();
    sqlite.exec("UPDATE agent_session_message SET data = '{not json' WHERE id = 'active'");

    const page = await agentSessionMessageService.listByCursor('session-1', {
      cursor: active.nextCursor,
      limit: 1,
    });
    expect(page.items.map(({ id }) => id)).toEqual(['parent']);

    sqlite.exec("UPDATE agent_session SET active_node_id = 'root' WHERE id = 'session-1'");
    await expect(
      agentSessionMessageService.listByCursor('session-1', { cursor: '0:root' }),
    ).resolves.toEqual({ items: [] });
  });

  test('fills an older page past filtered messages after its cursor', async () => {
    const ids = ['oldest', 'older', 'pending-assistant', 'newer', 'latest'];
    for (const [createdAt, id] of ids.entries()) {
      insertMessage(sqlite, {
        createdAt,
        id,
        text: id,
        status: id === 'pending-assistant' ? 'pending' : 'success',
      });
    }
    const first = await agentSessionMessageService.listByCursor('session-1', {
      limit: 2,
      settledOnly: true,
    });
    expect(first.items.map(({ id }) => id)).toEqual(['latest', 'newer']);
    expect(first.nextCursor).toBeDefined();

    const next = await agentSessionMessageService.listByCursor('session-1', {
      cursor: first.nextCursor,
      limit: 2,
      settledOnly: true,
    });
    expect(next.items.map(({ id }) => id)).toEqual(['older', 'oldest']);
    expect(next.nextCursor).toBeUndefined();
  });

  test('resolves an empty on-branch older page in one message query without reading the cursor body', async () => {
    for (const [createdAt, id] of ['pending-oldest', 'settled-first', 'latest'].entries()) {
      insertMessage(sqlite, {
        createdAt,
        id,
        text: id,
        status: id === 'pending-oldest' ? 'pending' : 'success',
      });
    }
    const initial = await agentSessionMessageService.listByCursor('session-1', { limit: 2 });
    expect(initial.items.map(({ id }) => id)).toEqual(['latest', 'settled-first']);
    expect(initial.nextCursor).toBeDefined();

    // Ensure the cursor sentinel row is never fetched or JSON-decoded from agent_session_message.
    sqlite
      .prepare("UPDATE agent_session_message SET data = '{not json' WHERE id = 'settled-first'")
      .run();

    const prepare = jest.spyOn(sqlite, 'prepare');
    try {
      const settledBoundary = await agentSessionMessageService.listByCursor('session-1', {
        cursor: initial.nextCursor,
        limit: 2,
        settledOnly: true,
      });
      expect(settledBoundary).toEqual({ items: [] });
      const messageStatements = prepare.mock.calls
        .map(([statement]) => statement)
        .filter((statement) => /\b(?:FROM|JOIN) agent_session_message\b/.test(statement));
      expect(messageStatements).toHaveLength(1);
      expect(messageStatements[0]).toMatch(/WITH RECURSIVE\s+path\(/);
      expect(messageStatements[0]).toContain('ON older_page.included = 1');

      // Clear parent_id before deleting pending-oldest because parent_id cascades deletes.
      sqlite.exec(`
        UPDATE agent_session_message SET parent_id = NULL WHERE id = 'settled-first';
        DELETE FROM agent_session_message WHERE id = 'pending-oldest';
      `);
      prepare.mockClear();

      const rootBoundary = await agentSessionMessageService.listByCursor('session-1', {
        cursor: initial.nextCursor,
        limit: 2,
      });
      expect(rootBoundary).toEqual({ items: [] });
      expect(
        prepare.mock.calls.filter(([statement]) =>
          /\b(?:FROM|JOIN) agent_session_message\b/.test(statement),
        ),
      ).toHaveLength(1);
    } finally {
      prepare.mockRestore();
    }
  });

  test('reads a 3000-message branch in execution order across pages, selection and navigation', async () => {
    const count = 3000;
    const insert = sqlite.prepare(`INSERT INTO agent_session_message
      (id, session_id, parent_id, role, data, status, created_at, updated_at)
      VALUES (?, 'session-1', ?, 'assistant', '{}', 'success', ?, ?)`);
    sqlite.exec('BEGIN');
    for (let index = 1; index <= count; index++) {
      insert.run(`m${index}`, index === 1 ? null : `m${index - 1}`, count - index, count - index);
    }
    // An unselected sibling must not displace the selected branch's cursor.
    insert.run('alternative', 'm1500', count + 1, count + 1);
    sqlite.exec("UPDATE agent_session SET active_node_id = 'm3000' WHERE id = 'session-1'; COMMIT");
    const latest = await agentSessionMessageService.listByCursor('session-1', { limit: 20 });
    expect(latest.items.map((row) => row.id)).toEqual(
      Array.from({ length: 20 }, (_, index) => `m${count - index}`),
    );
    const older = await agentSessionMessageService.listByCursor('session-1', {
      limit: 20,
      cursor: latest.nextCursor,
    });
    expect(older.items[0].id).toBe('m2980');
    const newer = await agentSessionMessageService.listByCursor('session-1', {
      limit: 20,
      cursor: older.previousCursor,
      direction: 'newer',
    });
    expect(newer.items.map((row) => row.id)).toEqual(latest.items.map((row) => row.id));
    const around = await agentSessionMessageService.listByCursor('session-1', {
      limit: 3,
      aroundMessageId: 'alternative',
    });
    expect(around.items.map((row) => row.id)).toEqual(['m1501', 'm1500', 'm1499']);
    const selected = await agentSessionMessageService.readSelection('session-1', [
      'm3000',
      'm1',
      'm1500',
    ]);
    expect(selected.messages.map((row) => row.id)).toEqual(['m1', 'm1500', 'm3000']);
    const transcript = await agentSessionMessageService.readTranscript('session-1');
    expect(transcript.messages.map((row) => row.id)).toEqual(
      Array.from({ length: count }, (_, index) => `m${index + 1}`),
    );
    expect(transcript.messages.some((row) => row.id === 'alternative')).toBe(false);
  });

  test('recovers legacy card edits for single-message exports and the full transcript', async () => {
    insertMessage(sqlite, {
      createdAt: 100,
      id: 'base',
      text: '~~~openui-lang\nroot = Card("Budget",[total])\ntotal = Metric("Total",90)\n~~~',
    });
    insertMessage(sqlite, { createdAt: 110, id: 'edit', role: 'user', text: 'Change it to 100' });
    const patch = '~~~openui-lang\ntotal = Metric("Total",100)\n~~~';
    insertMessage(sqlite, { createdAt: 120, id: 'reply', text: patch });

    const selected = await agentSessionMessageService.readSelection('session-1', ['reply']);
    const transcript = await agentSessionMessageService.readTranscript('session-1');
    expect(selected.messages).toHaveLength(1);
    const reply = selected.messages[0];
    expect(reply.parts[0]).toMatchObject({ text: patch });
    expect(reply.cardRevision?.base?.messageId).toBe('base');
    expect(reply.cardRevision?.content).toContain('Budget');
    expect(reply.cardRevision?.content).toContain('100');
    expect(transcript.messages.at(-1)?.cardRevision).toEqual(reply.cardRevision);

    sqlite
      .prepare("UPDATE agent_session_message SET data = ? WHERE id = 'reply'")
      .run(JSON.stringify({ cardRevision: null }));
    const rejected = await agentSessionMessageService.readSelection('session-1', ['reply']);
    expect(rejected.messages[0].cardRevision).toBeNull();
  });

  test('exports saved reasoning with the selected transcript without projecting it to a status-only list', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'question', text: 'Question', role: 'user' });
    insertMessage(sqlite, { createdAt: 110, id: 'answer', text: 'Answer' });
    const reasoning = 'Saved thinking'.repeat(180_000);
    replaceMessageParts(sqlite, 'answer', [
      { id: 'thought', type: 'reasoning', text: reasoning, state: 'done' },
      { id: 'answer-text', type: 'text', text: 'Saved answer', state: 'done' },
    ]);
    const asyncRead = testDb.dbService.getSqlite();
    const read = asyncRead.getAllAsync.bind(asyncRead);
    const getAllAsync = jest.fn(async (query: string, params: Parameters<typeof read>[1]) => {
      const rows = await read(query, params);
      expect(JSON.stringify(rows)).not.toContain('Saved thinking');
      return rows;
    });
    const getSqlite = jest
      .spyOn(testDb.dbService, 'getSqlite')
      .mockReturnValue({ ...asyncRead, getAllAsync } as unknown as typeof asyncRead);
    try {
      const page = await agentSessionMessageService.listByCursor('session-1');
      expect(page.items[0].parts[0]).toMatchObject({ id: 'thought', text: '', hasText: true });
      expect(getAllAsync).toHaveBeenCalled();
    } finally {
      getSqlite.mockRestore();
    }

    const transcript = await agentSessionMessageService.readTranscript('session-1');

    expect(transcript.assistantName).toBe('Agent');
    expect(transcript.messages.map((row) => row.id)).toEqual(['question', 'answer']);
    expect(transcript.messages[1].parts).toEqual([
      { id: 'thought', type: 'reasoning', text: reasoning, state: 'done' },
      { id: 'answer-text', type: 'text', text: 'Saved answer', state: 'done' },
    ]);
    const turns = await agentSessionMessageService.readTurns('session-1');
    expect(turns).toEqual({
      activeNodeId: 'answer',
      items: [{ id: 'question', preview: 'Question' }],
    });
  });

  test('reads and deduplicates resources along the selected parent chain across message pages', async () => {
    for (const [index, id] of ['root', 'older', 'question', 'newer', 'alternate'].entries()) {
      insertMessage(sqlite, {
        id,
        createdAt: index,
        text: id,
        role: id === 'root' || id === 'question' ? 'user' : 'assistant',
      });
    }
    const insertFile = sqlite.prepare(`
      INSERT INTO file_entry (id, filename, media_type, size, created_at, updated_at, deleted_at)
      VALUES (?, 'report.pdf', 'application/pdf', 40, 1, 1, ?)
    `);
    for (const id of [
      'legacy',
      'first',
      'last',
      'other-branch',
      'user-file',
      'input-file',
      'deleted',
    ]) {
      insertFile.run(id, id === 'deleted' ? 2 : null);
    }
    const write = (parts: unknown[], id: string) => replaceMessageParts(sqlite, id, parts);
    write([resourceFile('user-file', 'input-attachment'), resourceFile('user-file')], 'root');
    write(
      [
        resourceFile('legacy'),
        resourceFile('last', 'artifact'),
        resourceDispatch('older-duplicate', { sessionId: 'remote-session' }),
        resourceDispatch('older-remote', { sessionId: 'older-session' }),
        resourceDispatch('draft-old', {
          status: 'pending_confirmation',
          draftId: 'draft',
          operationId: 'op',
        }),
      ],
      'older',
    );
    write(
      [
        resourceFile('first', 'artifact'),
        resourceDispatch('same-message-duplicate', { sessionId: 'remote-session' }),
        resourceFile('deleted', 'artifact'),
        resourceFile('input-file', 'input-attachment'),
        resourceFile('missing-entry', 'artifact'),
        resourceDispatch('draft-new', {
          status: 'pending_confirmation',
          draftId: 'draft',
          operationId: 'op',
        }),
        resourceDispatch('draft-other-op', {
          status: 'pending_confirmation',
          draftId: 'draft',
          operationId: 'other-op',
        }),
        resourceDispatch('not-openable', { status: 'desktop_offline' }),
        {
          ...resourceDispatch('not-builtin', { sessionId: 'wrong-source' }),
          toolRef: { source: 'mcp', capabilityId: 'desktop_dispatch_task' },
        },
        {
          ...resourceDispatch('not-completed', { sessionId: 'wrong-state' }),
          state: 'input-available',
        },
        'an unexpected scalar part',
        resourceFile('last', 'artifact'),
        {
          ...resourceDispatch('newest', { sessionId: 'remote-session' }),
          type: 'tool-desktop_dispatch_task',
        },
      ],
      'newer',
    );
    write(
      [
        resourceFile('other-branch', 'artifact'),
        resourceDispatch('other-branch-dispatch', { sessionId: 'other-session' }),
      ],
      'alternate',
    );
    sqlite.exec(`
      UPDATE agent_session_message SET parent_id = 'question' WHERE id = 'alternate';
      UPDATE agent_session_message SET created_at = 999 WHERE id = 'older';
      UPDATE agent_session SET active_node_id = 'newer' WHERE id = 'session-1';
    `);

    const firstPage = await agentSessionMessageService.listByCursor('session-1', { limit: 1 });
    expect(firstPage.items.map(({ id }) => id)).toEqual(['newer']);
    const resources = await agentSessionMessageService.readResources('session-1');
    expect(resources.files).toEqual(
      ['last', 'first', 'legacy'].map((fileEntryId) => ({ fileEntryId })),
    );
    expect(
      resources.dispatches.map(({ messageId, toolCallId }) => [messageId, toolCallId]),
    ).toEqual([
      ['newer', 'newest'],
      ['newer', 'draft-other-op'],
      ['newer', 'draft-new'],
      ['older', 'older-remote'],
    ]);
    expect(resources.dispatches[0]).toMatchObject({
      input: { title: 'newest' },
      output: { sessionId: 'remote-session', title: 'newest' },
    });

    sqlite.exec("UPDATE agent_session SET active_node_id = 'alternate' WHERE id = 'session-1'");
    const alternate = await agentSessionMessageService.readResources('session-1');
    expect(alternate.files.map(({ fileEntryId }) => fileEntryId)).toEqual([
      'other-branch',
      'last',
      'legacy',
    ]);
    expect(alternate.dispatches.map(({ toolCallId }) => toolCallId)).toEqual([
      'other-branch-dispatch',
      'draft-old',
      'older-remote',
      'older-duplicate',
    ]);
  });

  test('finds a dispatch in restored JSON with an escaped resource marker', async () => {
    insertMessage(sqlite, { createdAt: 1, id: 'assistant', text: 'plain reply' });
    await expect(agentSessionMessageService.readResources('session-1')).resolves.toEqual({
      dispatches: [],
      files: [],
    });

    const dispatch = resourceDispatch('restored-dispatch', { sessionId: 'restored-session' });
    replaceMessageParts(sqlite, 'assistant', [dispatch]);
    sqlite
      .prepare(
        "UPDATE agent_session_message_part SET payload = replace(payload, ?, ?) WHERE message_id = 'assistant'",
      )
      .run('desktop_dispatch_task', String.raw`desktop_dispatch_\u0074ask`);

    const resources = await agentSessionMessageService.readResources('session-1');
    expect(resources.dispatches.map(({ toolCallId }) => toolCallId)).toEqual(['restored-dispatch']);
    expect(resources.files).toEqual([]);
  });

  test('defers page and around outputs while preserving complete transcript, selection and edit reads', async () => {
    insertMessage(sqlite, { createdAt: 90, id: 'question', text: 'Question', role: 'user' });
    insertMessage(sqlite, { createdAt: 100, id: 'answer', text: '' });
    const mcpSource = { serverId: 'server', connectionKey: `remote:${'a'.repeat(64)}` };
    const mcpApp = { ...mcpSource, toolName: 'report', resourceUri: 'ui://report' };
    const value = {
      content: [{ type: 'text', text: '大'.repeat(12_000) }],
      isError: true,
      exitCode: 7,
    };
    const output = { value, artifacts: [], mcpSource, mcpApp };
    const tool = {
      id: 'tool',
      type: 'dynamic-tool',
      toolCallId: 'call',
      toolName: 'report',
      title: 'Report',
      toolRef: { source: 'mcp', serverId: 'server', rawToolName: 'report' },
      state: 'output-available',
      output,
    } as const;
    const inline = {
      ...tool,
      id: 'inline',
      toolCallId: 'inline-call',
      output: { value: null, artifacts: [] },
    };
    await testDb.dbService.withWriteTx((tx) =>
      writeAgentSessionMessagePartsTx(tx, {
        sessionId: 'session-1',
        messageId: 'answer',
        timestampMs: 100,
        parts: [tool, inline],
      }),
    );
    const { partId } = sqlite
      .prepare('SELECT part_id AS partId FROM agent_session_tool_output')
      .get() as { partId: string };
    const lookup = { sessionId: 'session-1', messageId: 'answer', toolCallId: 'call', partId };
    const deferred = {
      $deferredToolResult: { ...lookup, byteLength: expect.any(Number) },
      artifacts: [],
      mcpSource,
      mcpApp,
      summary: { isError: true, exitCode: 7 },
    };
    const prepare = jest.spyOn(sqlite, 'prepare');
    try {
      for (const query of [{}, { aroundMessageId: 'answer' }, { ids: ['answer'] }]) {
        const page = await agentSessionMessageService.listByCursor('session-1', query);
        expect(page.items[0].parts).toEqual([{ ...tool, output: deferred }, inline]);
      }
      expect(
        prepare.mock.calls.some(([sql]) => sql.includes('FROM agent_session_tool_output')),
      ).toBe(false);
    } finally {
      prepare.mockRestore();
    }
    for (const query of [
      { deferToolOutputs: false },
      { aroundMessageId: 'answer', deferToolOutputs: false },
      { ids: ['answer'], deferToolOutputs: false },
    ]) {
      const page = await agentSessionMessageService.listByCursor('session-1', query);
      expect(page.items[0].parts).toEqual([tool, inline]);
    }
    const selection = await agentSessionMessageService.readSelection('session-1', ['answer']);
    expect(selection.messages[0].parts).toEqual([tool, inline]);
    const transcript = await agentSessionMessageService.readTranscript('session-1');
    expect(transcript.messages.find(({ id }) => id === 'answer')?.parts).toEqual([tool, inline]);
    await expect(agentSessionMessageService.readTurns('session-1')).resolves.toEqual({
      activeNodeId: 'answer',
      items: [{ id: 'question', preview: 'Question' }],
    });
    await expect(agentSessionMessageService.readResources('session-1')).resolves.toEqual({
      dispatches: [],
      files: [],
    });

    await expect(agentSessionMessageService.readToolOutput(lookup)).resolves.toEqual({ output });
    await expect(
      agentSessionMessageService.readToolOutput({
        ...lookup,
        toolCallId: 'inline-call',
        partId: 'inline',
      }),
    ).resolves.toEqual({ output: inline.output });
    await expect(
      agentSessionMessageService.readToolOutput({
        ...lookup,
        sessionId: 'other-session',
      }),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    await expect(
      agentSessionMessageService.readToolOutput({
        ...lookup,
        partId: 'other-part',
      }),
    ).rejects.toMatchObject({ status: 404 });

    // Older output rows may have a message/tool key without the storage part ID.
    sqlite.exec("UPDATE agent_session_tool_output SET part_id = ''");
    await expect(agentSessionMessageService.readToolOutput(lookup)).resolves.toEqual({ output });
    const fullPage = await agentSessionMessageService.listByCursor('session-1', {
      deferToolOutputs: false,
    });
    expect(fullPage.items[0].parts).toEqual([tool, inline]);
  });

  test('supplies tool-specific header data for new and migrated deferred outputs', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'answer', text: '' });
    const examples: { toolName: string; value: JsonValue; summary: object }[] = [
      {
        toolName: 'tool_search',
        value: {
          matchedNamespaces: [
            'invalid group',
            {
              namespace: 'test',
              tools: ['invalid tool', { name: '\u2003' }, { name: 'available' }],
            },
          ],
          catalogTotal: 1,
          extra: 'x'.repeat(40_000),
        },
        summary: { toolSearchResultCount: 1, catalogTotal: 1 },
      },
      {
        toolName: 'tool_search',
        value: { loaded: ['valid', 'also valid', '  '], extra: 'x'.repeat(40_000) },
        summary: { toolSearchResultCount: 2 },
      },
      {
        toolName: 'codemode',
        value: { output: '', details: { log: 'x'.repeat(40_000) } },
        summary: { hasScriptOutput: true },
      },
      {
        toolName: 'run_js',
        value: { status: 'error', message: 'Script failed', logs: 'x'.repeat(40_000) },
        summary: { status: 'error', hasErrorMessage: true },
      },
    ];
    await testDb.dbService.withWriteTx((tx) =>
      writeAgentSessionMessagePartsTx(tx, {
        sessionId: 'session-1',
        messageId: 'answer',
        timestampMs: 100,
        parts: examples.map(({ toolName, value }, index) => ({
          id: `part-${index}`,
          toolCallId: `call-${index}`,
          type: 'dynamic-tool',
          state: 'output-available',
          toolName,
          title: toolName,
          toolRef:
            toolName === 'codemode'
              ? { source: 'builtin', capabilityId: 'run_js' }
              : { source: 'meta', name: toolName },
          output: { value, artifacts: [] },
        })),
      }),
    );
    const checkSummaries = async () => {
      const list = await agentSessionMessageService.listByCursor('session-1');
      list.items[0].parts.forEach((part, index) => {
        expect(part.type).toBe('dynamic-tool');
        const deferred = DeferredToolOutputSchema.parse('output' in part ? part.output : undefined);
        expect(deferred.summary).toMatchObject(examples[index].summary);
      });
      expect(list.items[0].parts).toHaveLength(examples.length);
    };
    await checkSummaries();
    sqlite.exec(`UPDATE agent_session_message_part SET payload = json_remove(payload,
      '$.output.summary.toolSearchResultCount', '$.output.summary.catalogTotal',
      '$.output.summary.hasScriptOutput', '$.output.summary.hasErrorMessage')`);
    await checkSummaries();
  });

  test('keeps inline activity receipts complete when browsing history or resources', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'assistant', text: '' });
    const dispatch = {
      ...resourceDispatch('dispatch', { sessionId: 'remote-session', title: 'title'.repeat(7000) }),
      title: 'Dispatch',
      toolName: 'desktop_dispatch_task',
      toolRef: { source: 'builtin', capabilityId: 'desktop_dispatch_task' },
      type: 'dynamic-tool',
      state: 'output-available',
    } as const;
    const skill: Extract<AgentMessagePart, { type: 'dynamic-tool' }> = {
      id: 'adapt',
      type: 'dynamic-tool',
      toolCallId: 'adapt',
      toolName: 'adapt_skill',
      title: 'Adapt Skill',
      toolRef: { source: 'builtin', capabilityId: 'adapt_skill' },
      state: 'output-available',
      output: {
        value: {
          status: 'adapted',
          name: 'Skill',
          instructionsLoaded: true,
          changes: [{ before: 'old', after: 'changed'.repeat(5000), reason: 'clarity' }],
        },
        artifacts: [],
      },
    };
    const write = (parts: Parameters<typeof writeAgentSessionMessagePartsTx>[1]['parts']) =>
      testDb.dbService.withWriteTx((tx) =>
        writeAgentSessionMessagePartsTx(tx, {
          sessionId: 'session-1',
          messageId: 'assistant',
          timestampMs: 100,
          parts,
        }),
      );
    await write([dispatch, skill]);
    expect(sqlite.prepare('SELECT count(*) AS count FROM agent_session_tool_output').get()).toEqual(
      { count: 0 },
    );
    const checkPage = async () => {
      const page = await agentSessionMessageService.listByCursor('session-1');
      expect(page.items[0].parts).toEqual([dispatch, skill]);
    };
    await checkPage();
    await expect(agentSessionMessageService.readResources('session-1')).resolves.toEqual({
      dispatches: [
        {
          messageId: 'assistant',
          toolCallId: 'dispatch',
          input: dispatch.input,
          output: dispatch.output.value,
        },
      ],
      files: [],
    });

    // Simulate a migrated adaptation that was offloaded before this inline receipt was exempted.
    await write([dispatch, { ...skill, toolRef: { source: 'builtin', capabilityId: 'legacy' } }]);
    sqlite.exec(`UPDATE agent_session_message_part SET payload = json_set(payload, '$.toolRef.capabilityId', 'adapt_skill')
      WHERE json_extract(payload, '$.toolCallId') = 'adapt'`);
    expect(sqlite.prepare('SELECT count(*) AS count FROM agent_session_tool_output').get()).toEqual(
      { count: 1 },
    );
    await checkPage();
  });

  test('distinguishes an empty resource list from a missing session', async () => {
    await expect(agentSessionMessageService.readResources('session-1')).resolves.toEqual({
      dispatches: [],
      files: [],
    });
    await expect(agentSessionMessageService.readResources('missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  test('merges concurrent languages into message data and returns them with history and selection', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'answer', text: 'Original' });
    const original = sqlite
      .prepare('SELECT data, stats, status, created_at FROM agent_session_message')
      .get();
    const originalParts = sqlite
      .prepare('SELECT * FROM agent_session_message_part ORDER BY seq')
      .all();
    const session = sqlite.prepare('SELECT * FROM agent_session').all();
    const sourceHash = sha256HexOfText('Original');
    await Promise.all([
      agentSessionMessageService.saveTranslation('session-1', 'answer', {
        sourceHash,
        language: 'zh-CN',
        content: '中文译文',
      }),
      agentSessionMessageService.saveTranslation('session-1', 'answer', {
        sourceHash,
        language: 'fr-FR',
        content: 'Traduction',
      }),
    ]);
    const page = await agentSessionMessageService.listByCursor('session-1');
    const translations = page.items[0].translations;
    expect(translations).toEqual({
      sourceHash,
      results: {
        'zh-CN': { content: '中文译文', createdAt: expect.any(Number) },
        'fr-FR': { content: 'Traduction', createdAt: expect.any(Number) },
      },
    });
    expect(page.items[0].parts).toEqual(
      originalParts.map(({ payload }) => JSON.parse(payload as string)),
    );
    expect(sqlite.prepare('SELECT * FROM agent_session_message_part ORDER BY seq').all()).toEqual(
      originalParts,
    );
    const selection = await agentSessionMessageService.readSelection('session-1', ['answer']);
    expect(selection.messages[0].translations).toEqual(translations);
    expect(sqlite.prepare('SELECT * FROM agent_session').all()).toEqual(session);
    const stored = sqlite
      .prepare('SELECT data, stats, status, created_at FROM agent_session_message')
      .get();
    expect(stored).toMatchObject({
      stats: original!.stats,
      status: original!.status,
      created_at: original!.created_at,
    });
    expect(JSON.parse(stored!.data as string)).toEqual({
      ...JSON.parse(original!.data as string),
      translations,
    });
  });

  test('rejects translations for missing, foreign, unsettled, changed or non-assistant messages', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'answer', text: 'Original' });
    const input = {
      sourceHash: sha256HexOfText('Original'),
      language: 'zh-CN' as const,
      content: '译文',
    };
    await expect(
      agentSessionMessageService.saveTranslation('session-1', 'missing', input),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      agentSessionMessageService.saveTranslation('other', 'answer', input),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      agentSessionMessageService.saveTranslation('session-1', 'answer', {
        ...input,
        sourceHash: sha256HexOfText('Old'),
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    sqlite.exec("UPDATE agent_session_message SET status = 'streaming' WHERE id = 'answer'");
    await expect(
      agentSessionMessageService.saveTranslation('session-1', 'answer', input),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    sqlite.exec(
      "UPDATE agent_session_message SET role = 'user', status = 'success' WHERE id = 'answer'",
    );
    await expect(
      agentSessionMessageService.saveTranslation('session-1', 'answer', input),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(
      JSON.parse(sqlite.prepare('SELECT data FROM agent_session_message').get()!.data as string)
        .translations,
    ).toBeUndefined();
  });

  test('rolls back failed translation writes without losing previously saved languages', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'answer', text: 'Original' });
    const input = {
      sourceHash: sha256HexOfText('Original'),
      language: 'zh-CN' as const,
      content: '译文',
    };
    const saved = await agentSessionMessageService.saveTranslation('session-1', 'answer', input);
    testDb.failWriteTxCommit(new Error('disk full'));
    await expect(
      agentSessionMessageService.saveTranslation('session-1', 'answer', {
        ...input,
        language: 'fr-FR',
        content: 'Traduction',
      }),
    ).rejects.toThrow('disk full');
    expect(
      (await agentSessionMessageService.listByCursor('session-1')).items[0].translations,
    ).toEqual(saved);
  });

  test('reads original messages even when their translation metadata is unreadable', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'answer', text: 'Original' });
    sqlite.exec(
      `UPDATE agent_session_message SET data = json_set(data, '$.translations', json('{"future":true}'))`,
    );
    const page = await agentSessionMessageService.listByCursor('session-1');
    expect(page.items[0].parts).toEqual([
      { id: 'part-answer', type: 'text', text: 'Original', state: 'done' },
    ]);
    expect(page.items[0].translations).toBeUndefined();
  });

  test('reads a complete ordered selection and its title together, rejecting missing or foreign messages', async () => {
    sqlite.prepare("UPDATE agent SET avatar = 'cherry-ip:whale:cobalt' WHERE id = 'agent-1'").run();
    insertMessage(sqlite, { createdAt: 100, id: 'first', text: 'First' });
    insertMessage(sqlite, { createdAt: 200, id: 'second', text: 'Second' });
    const snapshot = await agentSessionMessageService.readSelection('session-1', [
      'second',
      'first',
    ]);
    expect(snapshot.session.id).toBe('session-1');
    expect(snapshot.assistantName).toBe('Agent');
    expect(snapshot.assistantAvatar).toBe('cherry-ip:whale:cobalt');
    expect(snapshot.messages.map((message) => message.id)).toEqual(['first', 'second']);
    await expect(
      agentSessionMessageService.readSelection('session-1', ['first', 'missing']),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    sqlite
      .prepare("UPDATE agent_session_message SET status = 'streaming' WHERE id = 'second'")
      .run();
    await expect(
      agentSessionMessageService.readSelection('session-1', ['second']),
    ).rejects.toThrow();
    expect(snapshot.messages[1].status).toBe('success');
    sqlite.prepare("UPDATE agent_session_message SET role = 'system' WHERE id = 'first'").run();
    await expect(
      agentSessionMessageService.readSelection('session-1', ['first']),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('pages the linear transcript newest-first with a stable tie-breaker', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'message-a', text: 'A' });
    insertMessage(sqlite, { createdAt: 300, id: 'message-b', text: 'B' });
    insertMessage(sqlite, { createdAt: 300, id: 'message-c', text: 'C' });

    const first = await agentSessionMessageService.listByCursor('session-1', { limit: 2 });
    expect(first.items.map((message) => message.id)).toEqual(['message-c', 'message-b']);
    expect(first.items[0]).toMatchObject({
      inferenceSnapshot: null,
      modelId: null,
      parts: [{ state: 'done', text: 'C', type: 'text' }],
      sessionId: 'session-1',
      stats: {
        runtimeTiming: { startedAt: 300, completedAt: 300, spans: [] },
      },
      status: 'success',
    });

    const second = await agentSessionMessageService.listByCursor('session-1', {
      cursor: first.nextCursor,
      limit: 2,
    });
    expect(second.items.map((message) => message.id)).toEqual(['message-a']);
    expect(second.nextCursor).toBeUndefined();
  });

  test('distinguishes an empty transcript from an unknown session', async () => {
    await expect(agentSessionMessageService.listByCursor('session-1')).resolves.toEqual({
      items: [],
    });
    await expect(agentSessionMessageService.listByCursor('missing')).rejects.toMatchObject({
      details: { id: 'missing', resource: 'AgentSession' },
    });
  });

  test.each(['pending', 'streaming'] as const)(
    'fills settled history pages past a whole page of %s reservations',
    async (status) => {
      const settledIds = Array.from({ length: 16 }, (_, index) => `settled-${index}`);
      settledIds.forEach((id, index) =>
        insertMessage(sqlite, { id, text: id, createdAt: index + 1 }),
      );
      for (let index = 0; index < 6; index++) {
        const turnId = `waiting-${index}`;
        insertMessage(sqlite, {
          id: `${turnId}-user`,
          text: 'Waiting',
          createdAt: 100 + index * 2,
          role: 'user',
          turnId,
        });
        insertMessage(sqlite, {
          id: `${turnId}-assistant`,
          text: '',
          createdAt: 101 + index * 2,
          status,
          turnId,
        });
      }
      // The receipt reader still has every row; the chat window must fill from settled turns.
      const receipts = await agentSessionMessageService.listByCursor('session-1', { limit: 12 });
      expect(receipts.items).toHaveLength(12);
      expect(receipts.items.every((row) => row.turnId?.startsWith('waiting-'))).toBe(true);
      const latest = await agentSessionMessageService.listByCursor('session-1', {
        limit: 12,
        settledOnly: true,
      });
      expect(latest.items.map((row) => row.id)).toEqual(settledIds.slice(4).toReversed());
      const older = await agentSessionMessageService.listByCursor('session-1', {
        cursor: latest.nextCursor,
        limit: 12,
        settledOnly: true,
      });
      expect(older.items.map((row) => row.id)).toEqual(settledIds.slice(0, 4).toReversed());
      expect(older.nextCursor).toBeUndefined();
      const newer = await agentSessionMessageService.listByCursor('session-1', {
        cursor: older.previousCursor,
        direction: 'newer',
        limit: 12,
        settledOnly: true,
      });
      expect(newer.items).toEqual(latest.items);
      expect(newer.previousCursor).toBeUndefined();
      const around = await agentSessionMessageService.listByCursor('session-1', {
        aroundMessageId: 'settled-14',
        limit: 3,
        settledOnly: true,
      });
      expect(around.items.map((row) => row.id)).toEqual(['settled-15', 'settled-14', 'settled-13']);
      expect(around.previousCursor).toBeUndefined();
      await expect(
        agentSessionMessageService.listByCursor('session-1', {
          aroundMessageId: 'waiting-0-user',
          settledOnly: true,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });

      // Settlement makes both halves visible together, without changing their cursor order.
      sqlite
        .prepare("UPDATE agent_session_message SET status = 'success' WHERE turn_id = ?")
        .run('waiting-0');
      const settled = await agentSessionMessageService.listByCursor('session-1', {
        limit: 2,
        settledOnly: true,
      });
      expect(settled.items.map((row) => row.id)).toEqual(['waiting-0-assistant', 'waiting-0-user']);
    },
  );

  test('settled windows preserve uncorrelated history and scope turn matching to its session', async () => {
    insertMessage(sqlite, { id: 'legacy', text: 'Legacy', createdAt: 1, turnId: null });
    insertMessage(sqlite, {
      id: 'user',
      text: 'Visible',
      createdAt: 2,
      role: 'user',
      turnId: 'shared',
    });
    insertMessage(sqlite, {
      id: 'foreign',
      text: '',
      createdAt: 3,
      status: 'pending',
      turnId: 'shared',
    });
    insertMessage(sqlite, {
      id: 'legacy-pending',
      text: '',
      createdAt: 4,
      status: 'pending',
      turnId: null,
    });
    insertSession(sqlite, 'session-2');
    sqlite
      .prepare('UPDATE agent_session_message SET session_id = ? WHERE id = ?')
      .run('session-2', 'foreign');
    sqlite
      .prepare('UPDATE agent_session_message_part SET session_id = ? WHERE message_id = ?')
      .run('session-2', 'foreign');
    const page = await agentSessionMessageService.listByCursor('session-1', { settledOnly: true });
    expect(page.items.map((row) => row.id)).toEqual(['user', 'legacy']);
  });

  test('resolves only selected IDs in timeline order within the requested session', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'old-a', text: 'A' });
    insertMessage(sqlite, { createdAt: 100, id: 'old-b', text: 'B' });
    insertMessage(sqlite, { createdAt: 200, id: 'unselected', text: 'Unselected' });
    insertMessage(sqlite, { createdAt: 300, id: 'new', text: 'New' });
    insertMessage(sqlite, { createdAt: 400, id: 'foreign', text: 'Other session' });
    insertSession(sqlite, 'session-2');
    sqlite
      .prepare('UPDATE agent_session_message SET session_id = ? WHERE id = ?')
      .run('session-2', 'foreign');
    sqlite
      .prepare('UPDATE agent_session_message_part SET session_id = ? WHERE message_id = ?')
      .run('session-2', 'foreign');
    // A selected-ID read must not deserialize unrelated history, even between selected rows.
    replaceMessageParts(sqlite, 'unselected', [null]);

    const page = await agentSessionMessageService.listByCursor('session-1', {
      ids: ['old-a', 'new', 'foreign', 'old-b', 'missing', 'old-a'],
    });
    expect(page.items.map((message) => message.id)).toEqual(['new', 'old-b', 'old-a']);
    expect(page.nextCursor).toBeUndefined();
    expect(page.previousCursor).toBeUndefined();
    await expect(
      agentSessionMessageService.listByCursor('missing-session', { ids: ['new'] }),
    ).rejects.toMatchObject({ details: { id: 'missing-session', resource: 'AgentSession' } });
  });

  test('does not truncate an ID selection to the default history page size', async () => {
    const ids = Array.from({ length: 128 }, (_, index) => `selected-${index}`);
    ids.forEach((id, index) => insertMessage(sqlite, { createdAt: index + 1, id, text: id }));
    const page = await agentSessionMessageService.listByCursor('session-1', { ids });
    expect(page.items.map((message) => message.id)).toEqual(ids.toReversed());
  });

  test('opens around a message and pages both ways without skipping tied timestamps', async () => {
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
      insertMessage(sqlite, { createdAt: 100, id, text: id });
    }
    const middle = await agentSessionMessageService.listByCursor('session-1', {
      aroundMessageId: 'd',
      limit: 3,
    });
    expect(middle.items.map((message) => message.id)).toEqual(['e', 'd', 'c']);

    const older = await agentSessionMessageService.listByCursor('session-1', {
      cursor: middle.nextCursor,
      direction: 'older',
      limit: 3,
    });
    const newer = await agentSessionMessageService.listByCursor('session-1', {
      cursor: middle.previousCursor,
      direction: 'newer',
      limit: 3,
    });
    expect(older.items.map((message) => message.id)).toEqual(['b', 'a']);
    expect(older.nextCursor).toBeUndefined();
    expect(newer.items.map((message) => message.id)).toEqual(['g', 'f']);
    expect(newer.previousCursor).toBeUndefined();
    expect([...newer.items, ...middle.items, ...older.items].map((message) => message.id)).toEqual([
      'g',
      'f',
      'e',
      'd',
      'c',
      'b',
      'a',
    ]);
  });

  test('keeps the target in a one-row window and exposes the correct end boundaries', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'oldest', text: 'Old' });
    insertMessage(sqlite, { createdAt: 200, id: 'newest', text: 'New' });
    const oldest = await agentSessionMessageService.listByCursor('session-1', {
      aroundMessageId: 'oldest',
      limit: 1,
    });
    expect(oldest.items.map((message) => message.id)).toEqual(['oldest']);
    expect(oldest.nextCursor).toBeUndefined();
    expect(oldest.previousCursor).toBeDefined();

    const newest = await agentSessionMessageService.listByCursor('session-1', {
      aroundMessageId: 'newest',
      limit: 1,
    });
    expect(newest.items.map((message) => message.id)).toEqual(['newest']);
    expect(newest.nextCursor).toBeDefined();
    expect(newest.previousCursor).toBeUndefined();
  });

  test('newer pages, around windows, and full transcripts use only the selected path', async () => {
    for (const [createdAt, id] of ['root', 'middle', 'leaf', 'other'].entries()) {
      insertMessage(sqlite, { createdAt, id, text: id });
    }
    sqlite.exec(`
      UPDATE agent_session_message SET parent_id = 'root' WHERE id = 'other';
      UPDATE agent_session SET active_node_id = 'leaf' WHERE id = 'session-1';
    `);
    const prepare = jest.spyOn(sqlite, 'prepare');
    try {
      const around = await agentSessionMessageService.listByCursor('session-1', {
        aroundMessageId: 'middle',
        limit: 1,
      });
      expect(around.items.map(({ id }) => id)).toEqual(['middle']);
      expect(around.previousCursor).toBeDefined();
      const newer = await agentSessionMessageService.listByCursor('session-1', {
        direction: 'newer',
        cursor: around.previousCursor,
      });
      expect(newer.items.map(({ id }) => id)).toEqual(['leaf']);
      const transcript = await agentSessionMessageService.readTranscript('session-1');
      expect(transcript.messages.map(({ id }) => id)).toEqual(['root', 'middle', 'leaf']);

      const statements = prepare.mock.calls.map(([statement]) => statement);
      expect(statements.filter((statement) => statement.includes('WITH RECURSIVE'))).toHaveLength(
        3,
      );
      expect(statements.join('\n')).not.toContain('tree_depth');
      expect(statements.some((statement) => statement.includes('WHERE path.id <> ?'))).toBe(true);
    } finally {
      prepare.mockRestore();
    }
  });

  test('rejects missing targets and targets from another session', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'target', text: 'Target' });
    insertSession(sqlite, 'session-2');
    await expect(
      agentSessionMessageService.listByCursor('session-2', {
        aroundMessageId: 'target',
      }),
    ).rejects.toMatchObject({ details: { id: 'target', resource: 'AgentSessionMessage' } });
    sqlite.prepare('DELETE FROM agent_session_message WHERE id = ?').run('target');
    await expect(
      agentSessionMessageService.listByCursor('session-1', {
        aroundMessageId: 'target',
      }),
    ).rejects.toMatchObject({ details: { id: 'target', resource: 'AgentSessionMessage' } });
  });

  test('reads transcript windows without decoding columns the message view omits', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'older', text: 'Older' });
    insertMessage(sqlite, { createdAt: 200, id: 'checkpointed', text: 'Checkpointed' });
    // Proves the context checkpoint and turn error are never read for the view.
    sqlite
      .prepare('UPDATE agent_session_message SET context_checkpoint = ?, error = ? WHERE id = ?')
      .run('{not json', '{not json', 'checkpointed');

    const latest = await agentSessionMessageService.listByCursor('session-1');
    const around = await agentSessionMessageService.listByCursor('session-1', {
      aroundMessageId: 'checkpointed',
    });
    const selected = await agentSessionMessageService.listByCursor('session-1', {
      ids: ['checkpointed'],
    });
    expect(latest.items.map((message) => message.id)).toEqual(['checkpointed', 'older']);
    expect(around.items.map((message) => message.id)).toEqual(['checkpointed', 'older']);
    expect(selected.items.map((message) => message.id)).toEqual(['checkpointed']);
  });

  test('keeps unreadable message placeholders without breaking page cursors', async () => {
    for (const id of ['a', 'b', 'c', 'd']) {
      insertMessage(sqlite, { createdAt: 100, id, text: id });
    }
    replaceMessageParts(sqlite, 'b', [null]);
    replaceMessageParts(sqlite, 'c', [{ id: 'p', type: 'future' }]);

    const newest = await agentSessionMessageService.listByCursor('session-1', { limit: 2 });
    expect(newest.items.map((message) => message.id)).toEqual(['d', 'c']);
    const older = await agentSessionMessageService.listByCursor('session-1', {
      cursor: newest.nextCursor,
      limit: 2,
    });
    expect(older.items.map((message) => message.id)).toEqual(['b', 'a']);
    const around = await agentSessionMessageService.listByCursor('session-1', {
      aroundMessageId: 'c',
      limit: 3,
    });
    expect(around.items.map((message) => message.id)).toEqual(['d', 'c', 'b']);
    const selected = await agentSessionMessageService.listByCursor('session-1', {
      ids: ['a', 'b'],
    });
    expect(selected.items.map((message) => message.id)).toEqual(['b', 'a']);
  });

  test('retains unreadable messages across transcript read modes', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'readable', text: 'Readable' });
    insertMessage(sqlite, { createdAt: 200, id: 'invalid-parts', text: 'Unknown' });
    insertMessage(sqlite, { createdAt: 300, id: 'unknown-part', text: 'Unknown' });
    replaceMessageParts(sqlite, 'invalid-parts', [null]);
    replaceMessageParts(sqlite, 'unknown-part', [{ id: 'part', type: 'future' }]);
    // Both fixes must hold together: omit corrupt non-view columns and isolate invalid parts.
    sqlite
      .prepare('UPDATE agent_session_message SET context_checkpoint = ?, error = ?')
      .run('{not json', '{not json');

    const first = await agentSessionMessageService.listByCursor('session-1', { limit: 2 });
    expect(first.items.map((message) => message.id)).toEqual(['unknown-part', 'invalid-parts']);
    for (const message of first.items) {
      expect(message.parts).toEqual([
        expect.objectContaining({
          type: 'data-error',
          data: expect.objectContaining({ code: 'MESSAGE_UNREADABLE' }),
        }),
      ]);
    }
    expect(first.nextCursor).toBeDefined();
    const next = await agentSessionMessageService.listByCursor('session-1', {
      cursor: first.nextCursor,
      limit: 2,
    });
    expect(next.items.map((message) => message.id)).toEqual(['readable']);
    expect(next.nextCursor).toBeUndefined();

    const around = await agentSessionMessageService.listByCursor('session-1', {
      aroundMessageId: 'invalid-parts',
      limit: 3,
    });
    expect(around.items.map((message) => message.id)).toEqual([
      'unknown-part',
      'invalid-parts',
      'readable',
    ]);
    const selected = await agentSessionMessageService.listByCursor('session-1', {
      ids: ['unknown-part', 'invalid-parts', 'readable'],
    });
    expect(selected.items.map((message) => message.id)).toEqual([
      'unknown-part',
      'invalid-parts',
      'readable',
    ]);
  });

  test('keeps readable parts around an unsupported part without rewriting stored history', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'mixed', text: 'Readable' });
    const before = { id: 'before', type: 'text', text: 'Before', state: 'done' };
    const after = { id: 'after', type: 'text', text: 'After', state: 'done' };
    const parts = [before, { id: 'future', type: 'future' }, after];
    replaceMessageParts(sqlite, 'mixed', parts);

    const page = await agentSessionMessageService.listByCursor('session-1');
    expect(page.items[0]?.parts).toEqual([
      before,
      expect.objectContaining({
        type: 'data-error',
        data: expect.objectContaining({ code: 'MESSAGE_UNREADABLE', retryable: false }),
      }),
      after,
    ]);
    expect(
      sqlite
        .prepare('SELECT payload FROM agent_session_message_part WHERE message_id = ? ORDER BY seq')
        .all('mixed'),
    ).toEqual(parts.map((part) => ({ payload: JSON.stringify(part) })));
  });

  test('preserves an unknown inference snapshot version as unsupported JSON', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'message-future', text: 'Future' });
    const futureSnapshot = { version: 2, opaque: { retained: true } };
    sqlite
      .prepare('UPDATE agent_session_message SET inference_snapshot = ? WHERE id = ?')
      .run(JSON.stringify(futureSnapshot), 'message-future');

    const page = await agentSessionMessageService.listByCursor('session-1');
    expect(page.items[0]?.inferenceSnapshot).toEqual({
      status: 'unsupported',
      raw: futureSnapshot,
    });
  });

  test('executes transcript reads through async SQLite, materializes resource parts, and honors abort', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'q1', text: 'Question', role: 'user' });
    insertMessage(sqlite, { createdAt: 110, id: 'a1', text: 'Answer' });

    const readDb = jest.spyOn(testDb.dbService, 'withReadDb');
    const prepare = jest.spyOn(sqlite, 'prepare');
    try {
      await agentSessionMessageService.listByCursor('session-1', { limit: 10 });
      await agentSessionMessageService.readResources('session-1');
      await agentSessionMessageService.readTurns('session-1');
      await agentSessionMessageService.readSelection('session-1', ['q1', 'a1']);
      await agentSessionMessageService.readTranscript('session-1');

      expect(readDb).not.toHaveBeenCalled();
      expect(
        prepare.mock.calls.some(
          ([statement]) =>
            typeof statement === 'string' && statement.includes('assistant_parts AS MATERIALIZED'),
        ),
      ).toBe(true);

      const aborted = new AbortController();
      aborted.abort();
      await expect(
        agentSessionMessageService.readResources('session-1', aborted.signal),
      ).rejects.toMatchObject({ name: 'AbortError' });
      await expect(
        agentSessionMessageService.listByCursor('session-1', { limit: 10 }, aborted.signal),
      ).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      prepare.mockRestore();
      readDb.mockRestore();
    }
  });

  test('gates every async read through a single non-nested DbService.withRead boundary', async () => {
    insertMessage(sqlite, { createdAt: 100, id: 'q1', text: 'Question', role: 'user' });
    insertMessage(sqlite, { createdAt: 110, id: 'a1', text: 'Answer' });
    replaceMessageParts(sqlite, 'a1', [
      { id: 'thought', type: 'reasoning', text: 'Thinking', state: 'done' },
      {
        id: 'tool-part',
        type: 'dynamic-tool',
        toolCallId: 'call-1',
        toolRef: { source: 'builtin', capabilityId: 'run_js' },
        toolName: 'run_js',
        state: 'output-available',
        output: { value: { status: 'ok', output: 'X'.repeat(50_000) } },
      },
      { id: 'answer-text', type: 'text', text: 'Answer', state: 'done' },
    ]);

    const directGetSqlite = jest.spyOn(testDb.dbService, 'getSqlite');
    const originalWithRead = testDb.dbService.withRead;
    let depth = 0;
    const withRead = jest
      .spyOn(testDb.dbService, 'withRead')
      .mockImplementation(async (callback) => {
        depth += 1;
        if (depth > 1) throw new Error('Nested DbService.withRead call');
        try {
          return await originalWithRead(callback);
        } finally {
          depth -= 1;
        }
      });

    try {
      await agentSessionMessageService.listByCursor('session-1', { limit: 10 });
      await agentSessionMessageService.listByCursor('session-1', { ids: ['a1'] });
      await agentSessionMessageService.listByCursor('session-1', { aroundMessageId: 'a1' });
      await agentSessionMessageService.readResources('session-1');
      await agentSessionMessageService.readTurns('session-1');
      await agentSessionMessageService.readSelection('session-1', ['q1', 'a1']);
      await agentSessionMessageService.readTranscript('session-1');
      await agentSessionMessageService.readToolOutput({
        sessionId: 'session-1',
        messageId: 'a1',
        toolCallId: 'call-1',
      });

      expect(withRead).toHaveBeenCalledTimes(8);
      // testDb.dbService.withRead delegates via getSqlite() once per call; direct bypasses would double it.
      expect(directGetSqlite).toHaveBeenCalledTimes(8);
    } finally {
      withRead.mockRestore();
      directGetSqlite.mockRestore();
    }
  });
});

function insertSession(database: DatabaseSync, id: string): void {
  database
    .prepare(
      `INSERT INTO agent_session (
        id, agent_id, name, is_name_manually_edited,
        last_activity_at, created_at, updated_at
      ) VALUES (?, 'agent-1', '', 0, 1, 1, 1)`,
    )
    .run(id);
}

function insertMessage(
  database: DatabaseSync,
  values: {
    createdAt: number;
    id: string;
    text: string;
    role?: 'user' | 'assistant';
    status?: 'success' | 'pending' | 'streaming';
    turnId?: string | null;
  },
): void {
  database
    .prepare(
      `INSERT INTO agent_session_message (
        id, session_id, turn_id, role, data, status, stats, created_at, updated_at
      ) VALUES (?, 'session-1', ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      values.id,
      values.turnId === undefined ? `turn-${values.id}` : values.turnId,
      values.role ?? 'assistant',
      '{}',
      values.status ?? 'success',
      JSON.stringify({
        runtimeTiming: {
          startedAt: values.createdAt,
          completedAt: values.createdAt,
          spans: [],
        },
      }),
      values.createdAt,
      values.createdAt,
    );
  replaceMessageParts(database, values.id, [
    { id: `part-${values.id}`, type: 'text', text: values.text, state: 'done' },
  ]);
  linkLinearTranscript(database);
}

/** Fixtures describe linear transcripts: chain each row to its predecessor, as 0012 does. */
function linkLinearTranscript(database: DatabaseSync): void {
  database.exec(`
    UPDATE agent_session_message SET parent_id = (
      SELECT previous.id FROM agent_session_message AS previous
      WHERE previous.session_id = agent_session_message.session_id
        AND (previous.created_at < agent_session_message.created_at
          OR (previous.created_at = agent_session_message.created_at
            AND previous.id < agent_session_message.id))
      ORDER BY previous.created_at DESC, previous.id DESC
      LIMIT 1
    );
    UPDATE agent_session SET active_node_id = (
      SELECT id FROM agent_session_message WHERE session_id = agent_session.id
      ORDER BY created_at DESC, id DESC LIMIT 1
    );
  `);
}

function resourceFile(fileEntryId: string, purpose?: 'input-attachment' | 'artifact') {
  return { id: fileEntryId, type: 'file', fileEntryId, mediaType: 'application/pdf', purpose };
}

function resourceDispatch(toolCallId: string, target: Partial<DesktopDispatchResult>) {
  const value: DesktopDispatchResult = {
    status: 'dispatched',
    connectionId: 'desktop',
    connectionName: 'Desktop',
    agentId: 'agent',
    agentName: 'Agent',
    workspace: { kind: 'system' },
    workspaceName: 'System',
    title: toolCallId,
    promptPreview: 'Prepare report',
    attachments: [],
    ...target,
  };
  return {
    id: toolCallId,
    type: 'dynamic-tool',
    toolCallId,
    toolRef: { source: 'builtin', capabilityId: 'desktop_dispatch_task' },
    state: 'output-available',
    input: { title: toolCallId },
    output: { value, artifacts: [] },
  };
}
