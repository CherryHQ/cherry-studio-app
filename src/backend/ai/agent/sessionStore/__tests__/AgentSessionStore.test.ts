/**
 * Store suite: the {@link AgentSessionStore} message-centric behavior
 * (agent-persistence.md) and its database guarantees (the invariant-1 partial
 * unique index, cascades, FTS triggers), over a real migrated database.
 */

import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { v7 as uuidv7 } from 'uuid';

import { subscribeDataApiChanges } from '@/backend/data/dataApiChanges';
import { DbService } from '@/backend/data/db/DbService';
import { createTestDb, replaceMessageParts } from '@/backend/data/services/__tests__/_testDb';
import { readAgentSessionToolOutputAsync } from '@/backend/data/services/utils/agentSessionMessageParts';
import { clearAutoModelChoicesForIdentity } from '@/backend/services/cloud/clearAutoModelChoices';
import type {
  AgentErrorView,
  AgentInferenceSnapshotV1,
  AgentMessagePart,
  AgentSessionView,
} from '@/shared/contracts/agent';
import { sha256HexOfText } from '@/shared/utils/sha256';

import type {
  AgentSessionStore,
  FinalizeAssistantMessageInput,
  ReserveSubmissionInput,
} from '../AgentSessionStore';
import { SqliteAgentSessionStore } from '../SqliteAgentSessionStore';
import { createSqliteStoreHarness, type SqliteStoreHarness } from './_sqliteStoreHarness';

const INTERRUPTED: AgentErrorView = {
  code: 'INTERRUPTED',
  message: 'restart',
  retryable: true,
};

const MODEL_ID = 'mock-provider::mock-model' as const;
const INPUT_FILE_ID = '00000000-0000-7000-8000-000000000001';
const ARTIFACT_FILE_ID = '00000000-0000-7000-8000-000000000002';
const INFERENCE_SNAPSHOT: AgentInferenceSnapshotV1 = {
  version: 1,
  model: {
    uniqueModelId: MODEL_ID,
    providerId: 'mock-provider',
    modelId: 'mock-model',
    apiModelId: 'mock-model-api',
    name: 'Mock Model',
  },
  reasoningEffort: 'low',
  parameters: { temperature: 0.2, maxOutputTokens: 512 },
  tools: [],
};
const RESERVATION_FACTS = { modelId: MODEL_ID, inferenceSnapshot: INFERENCE_SNAPSHOT };

function terminalTiming(completedAt = Date.now()) {
  return { startedAt: completedAt, completedAt, spans: [] };
}

type StoreHarness = {
  store: AgentSessionStore;
  /** Seeds an empty legacy Session without exposing that operation on the production port. */
  createEmptySession: (input: { agentId: string; name?: string }) => Promise<AgentSessionView>;
  /** Returns an agent id valid for Session creation under this adapter. */
  makeAgentId: () => Promise<string>;
  seedModel: SqliteStoreHarness['seedModel'];
  raw: DatabaseSync;
  cleanup: () => void;
};

function makeSqliteHarness(): StoreHarness {
  const harness = createSqliteStoreHarness();
  return {
    ...harness,
    makeAgentId: async () => {
      harness.seedModel(MODEL_ID);
      return harness.seedAgent();
    },
  };
}

describe('SqliteAgentSessionStore conformance', () => {
  const makeHarness = makeSqliteHarness;
  let harness: StoreHarness;
  let store: AgentSessionStore;
  let agentId: string;

  beforeEach(async () => {
    harness = makeHarness();
    store = harness.store;
    agentId = await harness.makeAgentId();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('tool renames preserve activity and roll back every title on any conflict', async () => {
    const first = await harness.createEmptySession({ agentId, name: 'one' });
    const second = await harness.createEmptySession({ agentId, name: 'two' });
    const changes = [
      { id: first.id, expected: 'one', title: 'revised one' },
      { id: second.id, expected: 'stale', title: 'revised two' },
    ];
    const saved = harness.raw.prepare(
      'SELECT name, last_activity_at AS activity, is_name_manually_edited AS manual FROM agent_session WHERE id = ?',
    );
    const before = saved.get(first.id);
    await expect(store.renameSessionsForTool(changes)).rejects.toThrow();
    expect(saved.get(first.id)).toEqual(before);
    changes[1].expected = 'two';
    await expect(store.renameSessionsForTool(changes)).resolves.toMatchObject([
      { name: 'revised one' },
      { name: 'revised two' },
    ]);
    expect(saved.get(first.id)).toEqual({ ...before, name: 'revised one', manual: 1 });
  });

  test('saves sparse completed parts without indexing or changing recency until settlement', async () => {
    const session = await harness.createEmptySession({ agentId });
    const { turnId, assistantMessage } = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'Question', state: 'done' }],
    });
    const input = { sessionId: session.id, messageId: assistantMessage.id, turnId };
    const { raw } = harness;
    const activity = raw.prepare('SELECT last_activity_at FROM agent_session WHERE id = ?');
    const search = raw.prepare('SELECT searchable_text FROM agent_session_message WHERE id = ?');
    const partRows = raw.prepare(
      'SELECT id, seq, created_at, updated_at FROM agent_session_message_part WHERE message_id = ? ORDER BY seq',
    );
    const reservedActivity = Date.parse(assistantMessage.createdAt);
    raw.exec(`
      CREATE TEMP TABLE observed_writes (field TEXT NOT NULL);
      CREATE TEMP TRIGGER observe_search AFTER UPDATE OF searchable_text ON agent_session_message
        BEGIN INSERT INTO observed_writes VALUES ('searchable_text'); END;
      CREATE TEMP TRIGGER observe_activity AFTER UPDATE OF last_activity_at ON agent_session
        BEGIN INSERT INTO observed_writes VALUES ('last_activity_at'); END;
    `);
    const observedWrites = raw.prepare('SELECT field FROM observed_writes ORDER BY rowid');
    const notices = jest.fn();
    const unsubscribe = subscribeDataApiChanges(notices);
    const prefix = { id: 'text-0', type: 'text', state: 'done', text: 'Draft' } as const;
    const middle = { id: 'text-1', type: 'text', state: 'done', text: 'Second' } as const;
    const tail = { id: 'text-2', type: 'text', state: 'done', text: 'Third' } as const;
    const obsolete = { id: 'text-4', type: 'text', state: 'done', text: 'Obsolete' } as const;
    try {
      await store.saveCompletedMessageParts({
        ...input,
        entries: [
          { seq: 2, part: tail },
          { seq: 0, part: prefix },
        ],
        updatedAt: 10,
      });
      expect(partRows.all(input.messageId)).toMatchObject([{ seq: 0 }, { seq: 2 }]);
      raw
        .prepare("UPDATE agent_session_message SET status = 'streaming' WHERE id = ?")
        .run(input.messageId);
      await store.saveCompletedMessageParts({
        ...input,
        entries: [
          { seq: 1, part: middle },
          { seq: 4, part: obsolete },
        ],
        updatedAt: 20,
      });
      const [firstRow, middleRow, tailRow] = partRows.all(input.messageId);
      expect((await store.getMessage(session.id, input.messageId))?.parts).toEqual([
        prefix,
        middle,
        tail,
        obsolete,
      ]);
      expect(search.get(input.messageId)).toEqual({ searchable_text: '' });
      expect(activity.get(session.id)).toEqual({ last_activity_at: reservedActivity });
      expect(observedWrites.all()).toEqual([]);
      expect(notices).not.toHaveBeenCalled();

      const edited = { ...prefix, text: '**First**' };
      const final = { ...prefix, id: 'text-3', text: 'Fourth' };
      const completedAt = reservedActivity + 100;
      const settled = await store.finalizeAssistantMessage({
        assistantMessageId: input.messageId,
        turnId,
        status: 'success',
        parts: [edited, middle, tail, final],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming(completedAt) },
      });
      expect((await store.getMessage(session.id, input.messageId))?.parts).toEqual([
        edited,
        middle,
        tail,
        final,
      ]);
      expect(partRows.all(input.messageId)).toEqual([
        { ...firstRow, seq: 0, created_at: 10, updated_at: Date.parse(settled.updatedAt) },
        { ...middleRow, seq: 1, created_at: 20, updated_at: 20 },
        { ...tailRow, seq: 2, created_at: 10, updated_at: 10 },
        {
          id: expect.any(String),
          seq: 3,
          created_at: Date.parse(settled.updatedAt),
          updated_at: Date.parse(settled.updatedAt),
        },
      ]);
      expect(search.get(input.messageId)).toEqual({
        searchable_text: 'First\nSecond\nThird\nFourth',
      });
      expect(activity.get(session.id)).toEqual({ last_activity_at: completedAt });
      expect(observedWrites.all()).toEqual([
        { field: 'searchable_text' },
        { field: 'last_activity_at' },
      ]);
      expect(notices).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  test('migrates legacy Pi artifact logical IDs on incremental recovery without relaxing overlap checks', async () => {
    const session = await harness.createEmptySession({ agentId });
    const { turnId, assistantMessage } = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'u1', type: 'text', state: 'done', text: 'Run script' }],
    });
    const partRows = harness.raw.prepare(
      'SELECT id, seq FROM agent_session_message_part WHERE message_id = ? ORDER BY seq',
    );
    const toolPart: AgentMessagePart = {
      id: 'pi:2:block:0',
      type: 'dynamic-tool',
      toolCallId: 'call-codemode',
      toolRef: { source: 'builtin', capabilityId: 'run_js' },
      toolName: 'codemode',
      title: 'Run JS',
      state: 'output-available',
      input: { code: 'return 1;' },
      output: { value: { output: 'ok' }, artifacts: [] },
    };
    const legacyArtifact = {
      id: 'pi:5:artifact:file-1',
      type: 'file',
      fileEntryId: 'file-1',
      mediaType: 'text/csv',
      filename: 'draft.csv',
      purpose: 'artifact',
    } as const;

    // Simulate an in-flight v0.7.1 save that persisted the artifact under the tool result entry ID.
    await store.saveCompletedMessageParts({
      sessionId: session.id,
      messageId: assistantMessage.id,
      turnId,
      entries: [
        { seq: 0, part: toolPart },
        { seq: 1, part: legacyArtifact },
      ],
      updatedAt: 10,
    });
    const beforeRows = partRows.all(assistantMessage.id) as { id: string; seq: number }[];
    expect(beforeRows).toHaveLength(2);

    // After upgrade, incremental recovery projects the same artifact under the earlier receipt ID.
    const receiptArtifact = {
      ...legacyArtifact,
      id: 'pi:3:artifact:file-1',
      filename: 'report.csv',
    } as const;
    const mcpPart: AgentMessagePart = {
      ...toolPart,
      id: 'pi:4:mcp-result',
      toolCallId: 'call-mcp-1',
      parentToolCallId: 'call-codemode',
    };
    await store.saveCompletedMessageParts({
      sessionId: session.id,
      messageId: assistantMessage.id,
      turnId,
      entries: [
        { seq: 0, part: toolPart },
        { seq: 1, part: receiptArtifact },
        { seq: 2, part: mcpPart },
      ],
      updatedAt: 20,
    });
    const afterRecoveryRows = partRows.all(assistantMessage.id) as { id: string; seq: number }[];
    expect(afterRecoveryRows.slice(0, 2)).toEqual(beforeRows);
    expect(afterRecoveryRows).toHaveLength(3);
    expect((await store.getMessage(session.id, assistantMessage.id))?.parts).toEqual([
      toolPart,
      receiptArtifact,
      mcpPart,
    ]);

    // Ambiguous duplicate legacy rows for the same managed file must still fail overlap checks.
    const duplicateA = {
      id: 'pi:6:artifact:file-dup',
      type: 'file',
      fileEntryId: 'file-dup',
      mediaType: 'text/plain',
      filename: 'dup.txt',
      purpose: 'artifact',
    } as const;
    const duplicateB = { ...duplicateA, id: 'pi:7:artifact:file-dup' } as const;
    await store.saveCompletedMessageParts({
      sessionId: session.id,
      messageId: assistantMessage.id,
      turnId,
      entries: [
        { seq: 3, part: duplicateA },
        { seq: 4, part: duplicateB },
      ],
      updatedAt: 30,
    });
    await expect(
      store.saveCompletedMessageParts({
        sessionId: session.id,
        messageId: assistantMessage.id,
        turnId,
        entries: [{ seq: 3, part: { ...duplicateA, id: 'pi:8:artifact:file-dup' } }],
        updatedAt: 40,
      }),
    ).rejects.toThrow('Incremental write overlaps an untouched part');

    // Final settlement still replaces cleanly and preserves the migrated artifact row ID.
    await store.finalizeAssistantMessage({
      assistantMessageId: assistantMessage.id,
      turnId,
      status: 'success',
      parts: [toolPart, receiptArtifact, mcpPart],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming(Date.now() + 100) },
    });
    const finalRows = partRows.all(assistantMessage.id) as { id: string; seq: number }[];
    expect(finalRows.map((row) => row.id)).toEqual(afterRecoveryRows.map((row) => row.id));
  });

  test.each(['success', 'error', 'cancelled', 'interrupted'] as const)(
    'ignores a late completed-part write for a %s assistant',
    async (status) => {
      const session = await harness.createEmptySession({ agentId });
      const { turnId, assistantMessage } = await settleTurn(store, session.id, 'Original');
      const { id: messageId } = assistantMessage;
      harness.raw
        .prepare('UPDATE agent_session_message SET status = ? WHERE id = ?')
        .run(status, messageId);
      const before = await store.getMessage(session.id, messageId);
      await store.saveCompletedMessageParts({
        sessionId: session.id,
        messageId,
        turnId,
        entries: [{ seq: 0, part: { id: 'text-1', type: 'text', state: 'done', text: 'Late' } }],
        updatedAt: 100,
      });
      expect(await store.getMessage(session.id, messageId)).toEqual(before);
    },
  );

  test('ignores completed-part writes with a stale turn or a missing or wrong owner', async () => {
    const session = await harness.createEmptySession({ agentId });
    const { turnId, assistantMessage, userMessage } = await settleTurn(
      store,
      session.id,
      'Original',
    );
    const retry = await store.reserveRetry({
      sessionId: session.id,
      assistantMessageId: assistantMessage.id,
      userMessageId: userMessage.id,
      userParts: userMessage.parts,
      assistantParts: [],
      ...RESERVATION_FACTS,
    });
    const input = {
      sessionId: session.id,
      messageId: assistantMessage.id,
      turnId: retry.turnId,
      entries: [{ seq: 0, part: { id: 'input-0', type: 'text', state: 'done', text: 'Late' } }],
      updatedAt: 100,
    } as const;
    harness.raw
      .prepare("UPDATE agent_session_message SET status = 'pending' WHERE id = ?")
      .run(userMessage.id);
    for (const invalid of [
      { turnId },
      { sessionId: uuidv7() },
      { messageId: uuidv7() },
      { messageId: userMessage.id },
    ]) {
      await store.saveCompletedMessageParts({ ...input, ...invalid });
    }
    expect(await store.getMessage(session.id, assistantMessage.id)).toMatchObject({
      status: 'pending',
      parts: [],
    });
    expect((await store.getMessage(session.id, userMessage.id))?.parts).toEqual(userMessage.parts);
  });

  test('steered parent order survives context rebuild, repeated reconciliation and conversation forks', async () => {
    const session = await harness.createEmptySession({ agentId });
    const original = await settleTurn(store, session.id, 'Original');
    const waiting = await settleTurn(store, session.id, 'Waiting');
    const guided = await settleTurn(store, session.id, 'Guided');
    const inputs = [
      {
        userMessageId: waiting.userMessage.id,
        assistantMessageId: waiting.assistantMessage.id,
        parentMessageId: guided.assistantMessage.id,
      },
      {
        userMessageId: guided.userMessage.id,
        assistantMessageId: guided.assistantMessage.id,
        parentMessageId: original.assistantMessage.id,
      },
    ];
    expect(
      await store.syncInputParents(session.id, inputs, {
        from: guided.assistantMessage.id,
        to: waiting.assistantMessage.id,
      }),
    ).toBe(true);
    expect(
      await store.syncInputParents(session.id, inputs, {
        from: guided.assistantMessage.id,
        to: waiting.assistantMessage.id,
      }),
    ).toBe(false);
    const expected = [original, guided, waiting].flatMap((turn) => [
      turn.userMessage.id,
      turn.assistantMessage.id,
    ]);
    expect((await store.listMessages(session.id)).map((row) => row.id)).toEqual(expected);
    expect((await store.getSession(session.id))?.activeNodeId).toBe(waiting.assistantMessage.id);
    const context = await store.loadRuntimeTurnContext(session.id, guided.turnId);
    expect(context.history.map((row) => row.id)).toEqual([
      waiting.userMessage.id,
      waiting.assistantMessage.id,
    ]);
    const fork = await store.forkSession({
      sessionId: session.id,
      fromMessageId: waiting.assistantMessage.id,
    });
    expect(fork.status).toBe('forked');
    if (fork.status === 'forked') {
      expect((await store.listMessages(fork.session.id)).map((row) => row.parts)).toEqual(
        (await store.listMessages(session.id)).map((row) =>
          row.parts.map((part) => ({ ...part, id: expect.any(String) })),
        ),
      );
    }
  });

  test('relationship repair preserves selection unless the explicitly expected queue tail is still selected', async () => {
    const session = await harness.createEmptySession({ agentId });
    const original = await settleTurn(store, session.id, 'Original');
    const waiting = await settleTurn(store, session.id, 'Waiting');
    const guided = await settleTurn(store, session.id, 'Guided');
    const inputs = [
      {
        userMessageId: guided.userMessage.id,
        assistantMessageId: guided.assistantMessage.id,
        parentMessageId: original.assistantMessage.id,
      },
      {
        userMessageId: waiting.userMessage.id,
        assistantMessageId: waiting.assistantMessage.id,
        parentMessageId: guided.assistantMessage.id,
      },
    ];
    await store.syncInputParents(session.id, inputs);
    expect((await store.getSession(session.id))?.activeNodeId).toBe(guided.assistantMessage.id);
    // A user chooses another answer while native reconciliation is pending.
    await harness.raw
      .prepare('UPDATE agent_session SET active_node_id = ? WHERE id = ?')
      .run(original.assistantMessage.id, session.id);
    await store.syncInputParents(session.id, inputs, {
      from: guided.assistantMessage.id,
      to: waiting.assistantMessage.id,
    });
    expect((await store.getSession(session.id))?.activeNodeId).toBe(original.assistantMessage.id);
    expect(
      (await store.listMessages(session.id, waiting.assistantMessage.id)).map((row) => row.id),
    ).toEqual(
      [original, guided, waiting].flatMap((turn) => [
        turn.userMessage.id,
        turn.assistantMessage.id,
      ]),
    );
  });

  test('editing an answer commits text, search and revision together while clearing stale translation and context', async () => {
    const session = await harness.createEmptySession({ agentId });
    const previous = await settleTurn(store, session.id, 'Earlier');
    const checkpoint = {
      version: 1 as const,
      anchorTurnId: previous.turnId,
      payload: { summary: 'Earlier history' },
    };
    await store.saveContextCheckpoint(previous.assistantMessage.id, previous.turnId, checkpoint);
    const answer = await settleTurn(store, session.id, 'Original');
    await store.saveContextCheckpoint(answer.assistantMessage.id, answer.turnId, {
      version: 1,
      anchorTurnId: answer.turnId,
      payload: { summary: 'Contains Original' },
    });
    harness.raw
      .prepare(
        "UPDATE agent_session_message SET data = json_set(data, '$.translations', json(?)) WHERE id = ?",
      )
      .run(
        JSON.stringify({
          sourceHash: sha256HexOfText('re: Original'),
          results: { 'zh-CN': { content: '旧译文', createdAt: 1 } },
        }),
        answer.assistantMessage.id,
      );
    const partId = harness.raw
      .prepare('SELECT id FROM agent_session_message_part WHERE message_id = ?')
      .get(answer.assistantMessage.id);
    const original = await store.getMessage(session.id, answer.assistantMessage.id);
    const result = await store.editMessage({
      sessionId: session.id,
      messageId: answer.assistantMessage.id,
      expectedRevision: 0,
      parts: [{ id: 'text-1', expectedText: 're: Original', text: 'Corrected' }],
      contextCheckpoints: [],
    });
    expect(result.status).toBe('edited');
    const saved = await store.getMessage(session.id, answer.assistantMessage.id);
    expect(saved?.parts).toEqual([
      { id: 'text-1', type: 'text', text: 'Corrected', state: 'done' },
    ]);
    expect(saved?.translations).toBeUndefined();
    expect(saved?.stats).toEqual(original?.stats);
    expect(
      harness.raw
        .prepare('SELECT id FROM agent_session_message_part WHERE message_id = ?')
        .get(answer.assistantMessage.id),
    ).toEqual(partId);
    expect(
      harness.raw
        .prepare('SELECT pos, reply_id FROM agent_session_message WHERE id = ?')
        .get(answer.assistantMessage.id),
    ).toEqual({ pos: 4, reply_id: answer.userMessage.id });
    expect(saved?.turnId).toBe(original?.turnId);
    expect(await store.getRuntimeRevision(session.id)).toBe(1);
    expect((await store.getLatestContextCheckpoint(session.id))?.checkpoint).toEqual(checkpoint);
    expect(
      harness.raw
        .prepare('SELECT searchable_text FROM agent_session_message WHERE id = ?')
        .get(saved!.id),
    ).toEqual({ searchable_text: 'Corrected' });
  });

  test('editing an earlier answer keeps later turns, drops checkpoints that may hold it and saves refreshed copy context', async () => {
    const session = await harness.createEmptySession({ agentId });
    const checkpointed = async (text: string) => {
      const turn = await settleTurn(store, session.id, text);
      const checkpoint = {
        version: 1 as const,
        anchorTurnId: turn.turnId,
        payload: { summary: `Through ${text}` },
      };
      await store.saveContextCheckpoint(turn.assistantMessage.id, turn.turnId, checkpoint);
      return { ...turn, checkpoint };
    };
    const before = await checkpointed('Before');
    const earlier = await checkpointed('Earlier');
    const middle = await checkpointed('Middle');
    const later = await settleTurn(store, session.id, 'Later');
    const refreshed = {
      version: 1 as const,
      anchorTurnId: later.turnId,
      payload: { summary: 'Contains Corrected' },
    };
    const result = await store.editMessage({
      sessionId: session.id,
      messageId: earlier.assistantMessage.id,
      expectedRevision: 0,
      parts: [{ id: 'text-1', expectedText: 're: Earlier', text: 'Corrected' }],
      contextCheckpoints: [
        { assistantMessageId: later.assistantMessage.id, checkpoint: refreshed },
        { assistantMessageId: later.userMessage.id, checkpoint: refreshed },
      ],
    });
    expect(result.status).toBe('edited');
    expect((await store.getMessage(session.id, earlier.assistantMessage.id))?.parts).toEqual([
      { id: 'text-1', type: 'text', text: 'Corrected', state: 'done' },
    ]);
    expect((await store.getMessage(session.id, later.assistantMessage.id))?.parts).toEqual([
      { id: 'text-1', type: 'text', text: 're: Later', state: 'done' },
    ]);
    expect(await store.getLatestContextCheckpoint(session.id)).toEqual({
      assistantMessageId: later.assistantMessage.id,
      checkpoint: refreshed,
    });
    expect(
      harness.raw
        .prepare('SELECT context_checkpoint FROM agent_session_message WHERE id = ?')
        .get(later.userMessage.id),
    ).toEqual({ context_checkpoint: null });
    // Regenerating the latest answer rebuilds through the middle one: only the earlier context remains.
    expect(
      await store.getLatestContextCheckpoint(session.id, undefined, middle.assistantMessage.id),
    ).toEqual({ assistantMessageId: before.assistantMessage.id, checkpoint: before.checkpoint });
    expect(await store.getRuntimeRevision(session.id)).toBe(1);
  });

  test('rejects stale drafts, old revisions and busy sessions without changing history', async () => {
    const session = await harness.createEmptySession({ agentId });
    const answer = await settleTurn(store, session.id, 'Original');
    const input = {
      sessionId: session.id,
      messageId: answer.assistantMessage.id,
      expectedRevision: 0,
      parts: [{ id: 'text-1', expectedText: 're: Original', text: 'Changed' }],
      contextCheckpoints: [],
    };
    expect(
      await store.editMessage({
        ...input,
        parts: [{ id: 'text-1', expectedText: 'Stale', text: 'Changed' }],
      }),
    ).toEqual({
      status: 'conflict',
    });
    expect(await store.editMessage({ ...input, expectedRevision: 1 })).toEqual({
      status: 'conflict',
    });
    const next = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'next', type: 'text', text: 'Next', state: 'done' }],
    });
    expect(await store.editMessage(input)).toEqual({ status: 'conflict' });
    expect(
      (await store.getMessage(session.id, answer.assistantMessage.id))?.parts[0],
    ).toMatchObject({ text: 're: Original' });
    expect(await store.getRuntimeRevision(session.id)).toBe(0);
    expect((await store.getMessage(session.id, next.assistantMessage.id))?.status).toBe('pending');
  });

  test('withdrawing a queued reservation preserves history, checkpoints and the current runtime revision', async () => {
    const session = await harness.createEmptySession({ agentId });
    const first = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'first', type: 'text', text: 'First', state: 'done' }],
    });
    const checkpoint = {
      version: 1 as const,
      anchorTurnId: first.turnId,
      payload: { summary: 'Earlier context' },
    };
    await store.finalizeAssistantMessage({
      assistantMessageId: first.assistantMessage.id,
      turnId: first.turnId,
      status: 'success',
      parts: [],
      usage: null,
      error: null,
      contextCheckpoint: checkpoint,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    const history = await store.listMessages(session.id);
    const revision = await store.getRuntimeRevision(session.id);
    const queued = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'queued', type: 'text', text: 'Later', state: 'done' }],
    });
    expect(await store.discardQueuedTurn({ sessionId: session.id, turnId: queued.turnId })).toEqual(
      [queued.userMessage.id, queued.assistantMessage.id],
    );
    expect(await store.listMessages(session.id)).toEqual(history);
    expect(await store.getRuntimeRevision(session.id)).toBe(revision);
    expect((await store.getLatestContextCheckpoint(session.id))?.checkpoint).toEqual(checkpoint);
    expect(await store.discardQueuedTurn({ sessionId: session.id, turnId: queued.turnId })).toEqual(
      [],
    );
    expect(await store.discardQueuedTurn({ sessionId: session.id, turnId: first.turnId })).toEqual(
      [],
    );
    expect(await store.listMessages(session.id)).toEqual(history);
  });

  test('preserves multiple Desktop compaction anchors and their order through persisted reads', async () => {
    const session = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'Continue', state: 'done' }],
    });
    const parts = [
      {
        id: 'compaction-anchor:1',
        type: 'data-compaction-anchor' as const,
        data: {
          status: 'done' as const,
          phase: 'turn-start' as const,
          preTokens: 112_000,
          postTokens: 20_000,
        },
      },
      { id: 'text-1', type: 'text' as const, state: 'done' as const, text: 'Working' },
      {
        id: 'compaction-anchor:2',
        type: 'data-compaction-anchor' as const,
        data: {
          status: 'done' as const,
          phase: 'in-loop' as const,
          trigger: 'auto' as const,
          startedAt: '2026-09-18T00:00:00.000Z',
          completedAt: '2026-09-18T00:00:01.000Z',
          preTokens: 110_000,
          postTokens: 30_000,
          durationMs: 1_000,
        },
      },
      { id: 'text-2', type: 'text' as const, state: 'done' as const, text: 'Answer' },
    ];
    await store.finalizeAssistantMessage({
      assistantMessageId: reserved.assistantMessage.id,
      status: 'success',
      parts,
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    expect((await store.listMessages(session.id))[1].parts).toEqual(parts);
  });

  test('legacy empty Session lifecycle: seed, get, rename, delete', async () => {
    const created = await harness.createEmptySession({ agentId });
    expect(created.agentId).toBe(agentId);
    expect(created.name).toBe('');
    expect(created.isNameManuallyEdited).toBe(false);
    expect(Date.parse(created.createdAt)).not.toBeNaN();

    expect(await store.getSession(created.id)).toEqual(created);
    expect(await store.getSession('missing')).toBeNull();

    const titled = await harness.createEmptySession({ agentId, name: 'Named' });
    expect(titled.name).toBe('Named');
    expect(titled.isNameManuallyEdited).toBe(true);

    const renamed = await store.renameSession(created.id, 'My Chat');
    expect(renamed?.name).toBe('My Chat');
    expect(renamed?.isNameManuallyEdited).toBe(true);
    expect(await store.renameSession('missing', 'x')).toBeNull();

    const autoNamed = await store.autoRenameSession(titled.id, 'Named', 'Summary');
    expect(autoNamed).toBeNull();

    const autoTitle = await harness.createEmptySession({ agentId });
    const firstTitle = await store.autoRenameSession(autoTitle.id, '', 'First message');
    expect(firstTitle?.name).toBe('First message');
    expect(firstTitle?.isNameManuallyEdited).toBe(false);
    expect(await store.autoRenameSession(autoTitle.id, '', 'Stale write')).toBeNull();

    expect(await store.deleteSession(created.id)).toBe(true);
    expect(await store.deleteSession(created.id)).toBe(false);
    expect(await store.getSession(created.id)).toBeNull();
  });

  test.each(['success', 'error', 'cancelled', 'interrupted'] as const)(
    'retries the latest %s answer in place, dropping only its own summary',
    async (status) => {
      const session = await harness.createEmptySession({ agentId });
      const input = {
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: session.id,
        userParts: [
          { id: 'input', type: 'text' as const, text: 'Original question', state: 'done' as const },
        ],
      };
      const first = await store.reserveSubmission(input);
      await store.finalizeAssistantMessage({
        assistantMessageId: first.assistantMessage.id,
        status: 'success',
        parts: [{ id: 'answer', type: 'text', text: 'Earlier answer', state: 'done' }],
        usage: null,
        error: null,
        contextCheckpoint: { version: 1, anchorTurnId: first.turnId, payload: { keep: true } },
        runtimeStats: { runtimeTiming: terminalTiming() },
      });
      const latestInput = { ...input, ...messageIds() };
      const latest = await store.reserveSubmission(latestInput);
      await store.finalizeAssistantMessage({
        assistantMessageId: latest.assistantMessage.id,
        status,
        parts: [{ id: 'latest-answer', type: 'text', text: 'Latest answer', state: 'done' }],
        usage: null,
        error: status === 'error' ? INTERRUPTED : null,
        contextCheckpoint:
          status === 'success'
            ? { version: 1, anchorTurnId: latest.turnId, payload: { stale: true } }
            : null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      });
      const before = await store.listMessages(session.id);
      const retried = await store.reserveRetry({ ...latestInput, assistantParts: [] });
      const after = await store.listMessages(session.id);
      expect(after.map((message) => message.id)).toEqual(before.map((message) => message.id));
      expect(retried.turnId).not.toBe(latest.turnId);
      expect(retried.userMessage.turnId).toBe(retried.turnId);
      expect(retried.assistantMessage).toMatchObject({
        id: latest.assistantMessage.id,
        status: 'pending',
        parts: [],
        createdAt: latest.assistantMessage.createdAt,
      });
      expect(retried.assistantMessage.stats?.runtimeTiming).toBeUndefined();
      expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
      // Only the replaced answer's own summary could describe it.
      expect(await store.getLatestContextCheckpoint(session.id)).toMatchObject({
        assistantMessageId: first.assistantMessage.id,
      });
      await expect(store.reserveRetry({ ...latestInput, assistantParts: [] })).rejects.toThrow();
    },
  );

  test('refuses to retry an answer that is no longer the last message', async () => {
    const session = await harness.createEmptySession({ agentId });
    const input = {
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [
        { id: 'input', type: 'text' as const, text: 'Original question', state: 'done' as const },
      ],
    };
    const first = await store.reserveSubmission(input);
    await store.finalizeAssistantMessage({
      assistantMessageId: first.assistantMessage.id,
      status: 'success',
      parts: [{ id: 'answer', type: 'text', text: 'Earlier answer', state: 'done' }],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    await store.reserveSubmission({ ...input, ...messageIds() });
    const before = await store.listMessages(session.id);

    await expect(store.reserveRetry({ ...input, assistantParts: [] })).rejects.toThrow();
    expect(await store.listMessages(session.id)).toEqual(before);
  });

  test('reserveSubmission writes the correlated user/assistant pair', async () => {
    const session = await harness.createEmptySession({ agentId });
    const ids = messageIds();
    const reserved = await store.reserveSubmission({
      ...ids,
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'Hello.', state: 'done' }],
    });

    expect(reserved.userMessage.id).toBe(ids.userMessageId);
    expect(reserved.assistantMessage.id).toBe(ids.assistantMessageId);
    expect(reserved.userMessage.turnId).toBe(reserved.turnId);
    expect(reserved.assistantMessage.turnId).toBe(reserved.turnId);
    expect(reserved.userMessage.role).toBe('user');
    expect(reserved.userMessage.status).toBe('success');
    expect(reserved.userMessage.parts).toEqual([
      { id: 'input-0', type: 'text', text: 'Hello.', state: 'done' },
    ]);
    expect(reserved.userMessage.modelId).toBeNull();
    expect(reserved.userMessage.inferenceSnapshot).toBeNull();
    expect(reserved.assistantMessage.role).toBe('assistant');
    expect(reserved.assistantMessage.status).toBe('pending');
    expect(reserved.assistantMessage.parts).toEqual([]);
    expect(reserved.assistantMessage.modelId).toBe(MODEL_ID);
    expect(reserved.assistantMessage.inferenceSnapshot).toEqual({
      status: 'supported',
      snapshot: INFERENCE_SNAPSHOT,
    });

    expect(await store.listMessages(session.id)).toEqual([
      reserved.userMessage,
      reserved.assistantMessage,
    ]);
    if (harness.raw) {
      for (const message of [reserved.userMessage, reserved.assistantMessage]) {
        const row = harness.raw
          .prepare('SELECT data FROM agent_session_message WHERE id = ?')
          .get(message.id)!;
        expect(JSON.parse(row.data as string)).toEqual({});
        expect(
          harness.raw
            .prepare(
              'SELECT payload FROM agent_session_message_part WHERE message_id = ? ORDER BY seq',
            )
            .all(message.id)
            .map(({ payload }) => JSON.parse(payload as string)),
        ).toEqual(message.parts);
      }
    }
    await expect(
      store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: 'missing',
        userParts: [],
      }),
    ).rejects.toThrow();
  });

  test.each(['existing session', 'existing message', 'duplicate pair'] as const)(
    'rejects an %s identity collision without overwriting history or leaving a partial Session',
    async (collision) => {
      const initial = await store.reserveInitialSubmission({
        ...RESERVATION_FACTS,
        sessionId: uuidv7(),
        ...messageIds(),
        agentId,
        userParts: [],
      });
      const ids = { sessionId: uuidv7(), ...messageIds() };
      if (collision === 'existing session') ids.sessionId = initial.session.id;
      if (collision === 'existing message') ids.userMessageId = initial.userMessage.id;
      if (collision === 'duplicate pair') ids.assistantMessageId = ids.userMessageId;
      await expect(
        store.reserveInitialSubmission({
          ...RESERVATION_FACTS,
          ...ids,
          agentId,
          userParts: [],
        }),
      ).rejects.toThrow();
      expect(await store.getSession(initial.session.id)).toEqual(initial.session);
      expect(await store.listMessages(initial.session.id)).toEqual([
        initial.userMessage,
        initial.assistantMessage,
      ]);
      if (ids.sessionId !== initial.session.id)
        expect(await store.getSession(ids.sessionId)).toBeNull();
    },
  );

  test.each([false, true])(
    'reserveInitialSubmission atomically creates the Session and first message pair (workspace: %s)',
    async (withWorkspace) => {
      const folderId = uuidv7();
      if (withWorkspace) {
        harness.raw
          ?.prepare(
            'INSERT INTO file_folder (id, name, name_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
          )
          .run(folderId, 'Workspace', 'workspace', 1, 1);
      }
      const ids = { sessionId: uuidv7(), ...messageIds() };
      const reserved = await store.reserveInitialSubmission({
        ...ids,
        ...RESERVATION_FACTS,
        agentId,
        ...(withWorkspace ? { workspaceFolderId: folderId } : {}),
        sessionModelId: MODEL_ID,
        userParts: [{ id: 'input-0', type: 'text', text: 'Hello.', state: 'done' }],
      });

      expect(reserved.session.id).toBe(ids.sessionId);
      expect(reserved.session.workspaceFolderId ?? null).toBe(withWorkspace ? folderId : null);
      expect(reserved.session.model).toBe(MODEL_ID);
      expect(reserved.userMessage.id).toBe(ids.userMessageId);
      expect(reserved.assistantMessage.id).toBe(ids.assistantMessageId);
      expect(await store.getSession(reserved.session.id)).toEqual(reserved.session);
      expect(await store.listMessages(reserved.session.id)).toEqual([
        reserved.userMessage,
        reserved.assistantMessage,
      ]);
      expect(reserved.userMessage.sessionId).toBe(reserved.session.id);
      expect(reserved.assistantMessage.sessionId).toBe(reserved.session.id);
    },
  );

  test('rejects first-message reservation in a trashed workspace without creating a Session', async () => {
    const folderId = uuidv7();
    harness.raw
      .prepare(
        'INSERT INTO file_folder (id, name, name_key, created_at, updated_at, deleted_at) VALUES (?, ?, ?, 1, 2, 2)',
      )
      .run(folderId, 'Trashed', 'trashed');
    const ids = { sessionId: uuidv7(), ...messageIds() };
    await expect(
      store.reserveInitialSubmission({
        ...ids,
        ...RESERVATION_FACTS,
        agentId,
        workspaceFolderId: folderId,
        userParts: [{ id: 'input-0', type: 'text', text: 'Hello.', state: 'done' }],
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(store.getSession(ids.sessionId)).resolves.toBeNull();
    await expect(store.listMessages(ids.sessionId)).resolves.toEqual([]);
  });

  test('reserveInitialSubmission validates sessionModelId pool membership and drops unregistered models', async () => {
    const unmanagedAgentId = agentId;
    const managedAgentId = await harness.makeAgentId();
    harness.raw
      .prepare('UPDATE agent SET managed_remote_id = ?, allowed_model_ids = ? WHERE id = ?')
      .run('remote-1', JSON.stringify([MODEL_ID]), managedAgentId);

    const allowed = await store.reserveInitialSubmission({
      sessionId: uuidv7(),
      ...messageIds(),
      ...RESERVATION_FACTS,
      agentId: managedAgentId,
      sessionModelId: MODEL_ID,
      userParts: [{ id: 'input-0', type: 'text', text: 'Allowed.', state: 'done' }],
    });
    expect(allowed.session.model).toBe(MODEL_ID);

    await expect(
      store.reserveInitialSubmission({
        sessionId: uuidv7(),
        ...messageIds(),
        ...RESERVATION_FACTS,
        agentId: managedAgentId,
        sessionModelId: 'mock-provider::disallowed',
        userParts: [{ id: 'input-0', type: 'text', text: 'Disallowed.', state: 'done' }],
      }),
    ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });

    const dropped = await store.reserveInitialSubmission({
      sessionId: uuidv7(),
      ...messageIds(),
      ...RESERVATION_FACTS,
      agentId: unmanagedAgentId,
      sessionModelId: 'mock-provider::unregistered',
      userParts: [{ id: 'input-0', type: 'text', text: 'Unregistered.', state: 'done' }],
    });
    expect(dropped.session.model).toBeUndefined();

    await expect(
      store.reserveInitialSubmission({
        sessionId: uuidv7(),
        ...messageIds(),
        ...RESERVATION_FACTS,
        agentId: 'missing-agent',
        sessionModelId: MODEL_ID,
        userParts: [{ id: 'input-0', type: 'text', text: 'Missing agent.', state: 'done' }],
      }),
    ).rejects.toMatchObject({ view: { code: 'AGENT_NOT_FOUND' } });
  });

  test('rejects a prepared reply withdrawn before the reservation commits', async () => {
    const session = await harness.createEmptySession({ agentId });
    const original = await settleTurn(store, session.id, 'Original question');
    const allowedModelId = 'mock-provider::allowed';
    harness.seedModel(allowedModelId);
    // The prepared model remains registered and can still be used by other Agents.
    harness.raw
      .prepare('UPDATE agent SET managed_remote_id = ?, allowed_model_ids = ? WHERE id = ?')
      .run('remote-1', JSON.stringify([allowedModelId]), agentId);
    const withdrawnError = { view: { code: 'CAPABILITY_UNSUPPORTED' } };
    const parallel: Omit<ReserveSubmissionInput, 'sessionId'> = {
      ...messageIds(),
      modelId: allowedModelId,
      inferenceSnapshot: {
        ...INFERENCE_SNAPSHOT,
        model: { ...INFERENCE_SNAPSHOT.model, uniqueModelId: allowedModelId, modelId: 'allowed' },
      },
      userParts: original.userMessage.parts,
      additionalReplies: [{ ...RESERVATION_FACTS, assistantMessageId: uuidv7() }],
    };
    const newSessionId = uuidv7();
    await expect(
      store.reserveInitialSubmission({ ...parallel, sessionId: newSessionId, agentId }),
    ).rejects.toMatchObject(withdrawnError);
    expect(await store.getSession(newSessionId)).toBeNull();

    await expect(
      store.reserveSubmission({ ...parallel, sessionId: session.id }),
    ).rejects.toMatchObject(withdrawnError);
    await expect(
      store.reserveAnswer({
        ...RESERVATION_FACTS,
        sessionId: session.id,
        userMessageId: original.userMessage.id,
        assistantMessageId: uuidv7(),
      }),
    ).rejects.toMatchObject(withdrawnError);
    await expect(
      store.reserveRetry({
        ...RESERVATION_FACTS,
        sessionId: session.id,
        userMessageId: original.userMessage.id,
        assistantMessageId: original.assistantMessage.id,
        userParts: original.userMessage.parts,
        assistantParts: [],
      }),
    ).rejects.toMatchObject(withdrawnError);
    expect((await store.listMessages(session.id)).map(({ id }) => id)).toEqual([
      original.userMessage.id,
      original.assistantMessage.id,
    ]);
  });

  test('conversation activity advances the Session row timestamp', async () => {
    const reservationTime = 2_000_000_001_000;
    const finalizationTime = 2_000_000_002_000;
    jest.useFakeTimers({ now: 2_000_000_000_000 });
    try {
      const session = await harness.createEmptySession({ agentId });

      jest.setSystemTime(reservationTime);
      const reserved = await store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: session.id,
        userParts: [{ id: 'input-0', type: 'text', text: 'Hello.', state: 'done' }],
      });
      expect((await store.getSession(session.id))?.updatedAt).toBe(
        new Date(reservationTime).toISOString(),
      );

      jest.setSystemTime(finalizationTime);
      await store.finalizeAssistantMessage({
        assistantMessageId: reserved.assistantMessage.id,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      });
      expect((await store.getSession(session.id))?.updatedAt).toBe(
        new Date(finalizationTime).toISOString(),
      );
    } finally {
      jest.useRealTimers();
    }
  });

  test('finalizeAssistantMessage settles status, parts, usage, and turn error', async () => {
    const session = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'Hi', state: 'done' }],
    });

    const finalized = await store.finalizeAssistantMessage({
      assistantMessageId: reserved.assistantMessage.id,
      status: 'error',
      parts: [
        { id: 'text-1', type: 'text', text: 'Partial', state: 'done' },
        { id: 'error-1', type: 'data-error', data: { ...INTERRUPTED, code: 'EXECUTION_FAILED' } },
      ],
      usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
      error: { ...INTERRUPTED, code: 'EXECUTION_FAILED' },
      contextCheckpoint: {
        version: 1,
        anchorTurnId: reserved.turnId,
        payload: { mustNotPersist: true },
      },
      runtimeStats: { runtimeTiming: terminalTiming() },
    });

    expect(finalized.status).toBe('error');
    expect(finalized.parts).toHaveLength(2);
    expect(finalized.stats).toMatchObject({ inputTokens: 3, outputTokens: 2, totalTokens: 5 });
    expect(finalized.modelId).toBe(MODEL_ID);
    expect(finalized.inferenceSnapshot).toEqual(reserved.assistantMessage.inferenceSnapshot);

    const transcript = await store.listMessages(session.id);
    expect(transcript[1]).toEqual(finalized);
    expect(await store.getLatestContextCheckpoint(session.id)).toBeNull();

    // Explicit opt-in persists a bounded checkpoint atomically alongside a non-success status.
    const cancelled = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-1', type: 'text', text: 'Follow-up', state: 'done' }],
    });
    const atomicCheckpoint = {
      version: 1 as const,
      anchorTurnId: cancelled.turnId,
      payload: { compacted: true },
    };
    await store.finalizeAssistantMessage({
      assistantMessageId: cancelled.assistantMessage.id,
      turnId: cancelled.turnId,
      status: 'cancelled',
      parts: [],
      usage: null,
      error: null,
      contextCheckpoint: atomicCheckpoint,
      persistNonSuccessCheckpoint: true,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    expect(await store.getLatestContextCheckpoint(session.id)).toEqual({
      assistantMessageId: cancelled.assistantMessage.id,
      checkpoint: atomicCheckpoint,
    });
    await expect(
      store.finalizeAssistantMessage({
        assistantMessageId: 'missing',
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      }),
    ).rejects.toThrow();
  });

  test('transcript accumulates across settled turns in order', async () => {
    const session = await harness.createEmptySession({ agentId });
    for (const text of ['one', 'two']) {
      const reserved = await store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: session.id,
        userParts: [{ id: 'input-0', type: 'text', text, state: 'done' }],
      });
      await store.finalizeAssistantMessage({
        assistantMessageId: reserved.assistantMessage.id,
        status: 'success',
        parts: [{ id: 'text-1', type: 'text', text: `re: ${text}`, state: 'done' }],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      });
    }

    const transcript = await store.listMessages(session.id);
    expect(transcript.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(transcript.map((message) => message.status)).toEqual([
      'success',
      'success',
      'success',
      'success',
    ]);
    // One turnId per submission, shared within the pair.
    expect(transcript[0]?.turnId).toBe(transcript[1]?.turnId);
    expect(transcript[2]?.turnId).toBe(transcript[3]?.turnId);
    expect(transcript[0]?.turnId).not.toBe(transcript[2]?.turnId);
  });

  test.each([
    ['pending', 'success'],
    ['pending', 'error'],
    ['streaming', 'interrupted'],
    ['streaming', 'cancelled'],
  ] as const)(
    'reads incrementally saved skill and workflow receipts after %s becomes %s',
    async (unsettled, status) => {
      const session = await harness.createEmptySession({ agentId });
      const activation = {
        skillId: '00000000-0000-4000-8000-000000000123',
        name: 'notes',
        contentHash: 'accepted',
        origin: 'automatic' as const,
      };
      const selection = { ...activation, origin: 'explicit' as const };
      const workflowId = 'plugin:github';
      const { turnId, userMessage, assistantMessage } = await store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: session.id,
        userParts: [
          {
            id: 'input-0',
            type: 'text',
            text: 'Continue.',
            state: 'done',
            skillSelections: [selection],
          },
        ],
      });
      const parts: AgentMessagePart[] = [
        {
          id: 'skill',
          type: 'dynamic-tool',
          toolCallId: 'skill',
          toolRef: { source: 'builtin', capabilityId: 'load_skill' },
          toolName: 'load_skill',
          title: 'Load skill',
          state: 'output-available',
          input: { skill_id: activation.skillId },
          output: { value: { status: 'ok', activation }, artifacts: [] },
        },
        {
          id: 'workflow',
          type: 'dynamic-tool',
          toolCallId: 'workflow',
          toolRef: { source: 'builtin', capabilityId: 'load_workflow' },
          toolName: 'load_workflow',
          title: 'Load workflow',
          state: 'output-available',
          input: { workflow_id: workflowId },
          output: { value: { status: 'ok', workflow_id: workflowId }, artifacts: [] },
        },
      ];
      if (unsettled === 'streaming')
        harness.raw
          .prepare("UPDATE agent_session_message SET status = 'streaming' WHERE id = ?")
          .run(assistantMessage.id);
      await store.saveCompletedMessageParts({
        sessionId: session.id,
        messageId: assistantMessage.id,
        turnId,
        entries: parts.map((part, seq) => ({ seq, part })),
        updatedAt: Date.now(),
      });
      const userReceipt = { messageId: userMessage.id, activation: selection };
      await expect(store.getMessage(session.id, assistantMessage.id)).resolves.toMatchObject({
        status: unsettled,
        parts,
      });
      await expect(store.loadSkillActivations(session.id)).resolves.toEqual([userReceipt]);
      await expect(store.loadWorkflowLoads(session.id)).resolves.toEqual([]);

      await store.finalizeAssistantMessage({
        assistantMessageId: assistantMessage.id,
        turnId,
        status,
        parts,
        usage: null,
        error: status === 'interrupted' ? INTERRUPTED : null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      });
      await expect(store.loadSkillActivations(session.id)).resolves.toEqual([
        userReceipt,
        { messageId: assistantMessage.id, activation },
      ]);
      await expect(store.loadWorkflowLoads(session.id)).resolves.toEqual([workflowId]);
    },
  );

  test('loads successful workflow receipts across settled turns in order', async () => {
    const session = await harness.createEmptySession({ agentId });
    const receipt = (id: string, workflowId: string, status = 'ok') => ({
      id,
      type: 'dynamic-tool' as const,
      toolCallId: id,
      toolRef: { source: 'builtin' as const, capabilityId: 'load_workflow' },
      toolName: 'load_workflow',
      title: 'Load workflow',
      state: 'output-available' as const,
      input: { workflow_id: workflowId },
      output: { value: { status, workflow_id: workflowId }, artifacts: [] },
    });
    for (const parts of [
      [receipt('a', 'plugin:github'), receipt('b', 'plugin:feishu', 'error')],
      [receipt('c', 'plugin:notion'), receipt('d', 'plugin:github')],
    ]) {
      const reserved = await store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: session.id,
        userParts: [{ id: 'input-0', type: 'text', text: 'Continue.', state: 'done' }],
      });
      await store.finalizeAssistantMessage({
        assistantMessageId: reserved.assistantMessage.id,
        status: 'success',
        parts,
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      });
    }

    expect(await store.loadWorkflowLoads(session.id)).toEqual([
      'plugin:github',
      'plugin:notion',
      'plugin:github',
    ]);
  });

  test('loads unique dispatch receipts from the selected branch and preserves their local owner across forks', async () => {
    const session = await harness.createEmptySession({ agentId });
    const receipt = (
      id: string,
      connectionId: string,
      sessionId: string,
      capabilityId = 'desktop_dispatch_task',
    ) => ({
      id,
      type: 'dynamic-tool' as const,
      toolCallId: id,
      toolRef: { source: 'builtin' as const, capabilityId },
      toolName: capabilityId,
      title: 'Dispatch task to desktop',
      state: 'output-available' as const,
      input: {},
      output: {
        value: { status: 'dispatched', connectionId, sessionId, localSessionId: session.id },
        artifacts: [],
      },
    });
    const storeTurn = async (parts: AgentMessagePart[]) => {
      const reserved = await store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: session.id,
        userParts: [{ id: 'input-0', type: 'text', text: 'Delegate.', state: 'done' }],
      });
      await store.finalizeAssistantMessage({
        assistantMessageId: reserved.assistantMessage.id,
        status: 'success',
        parts,
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      });
      return reserved.assistantMessage.id;
    };
    const anchor = await storeTurn([receipt('first', 'pc', 'a'), receipt('duplicate', 'pc', 'a')]);
    const pendingAnchor = await storeTurn([
      receipt('second', 'pc', 'b'),
      receipt('other-pc', 'pc-2', 'a'),
      receipt('blank', 'pc', ' '),
      {
        ...receipt('pending', 'pc', ''),
        output: {
          value: {
            status: 'pending_confirmation',
            connectionId: 'pc',
            draftId: 'pending-draft',
            operationId: 'pending-op',
            localSessionId: session.id,
          },
          artifacts: [],
        },
      },
      receipt('other-tool', 'pc', 'x', 'read_file'),
    ]);
    expect(await store.loadDispatchedDesktopSessions(session.id)).toEqual([
      { connectionId: 'pc', sessionId: 'a' },
      { connectionId: 'pc', sessionId: 'b' },
      { connectionId: 'pc-2', sessionId: 'a' },
      { connectionId: 'pc', draftId: 'pending-draft', operationId: 'pending-op' },
    ]);
    expect(await store.loadDispatchedDesktopSessions(session.id, anchor)).toEqual([
      { connectionId: 'pc', sessionId: 'a' },
    ]);
    expect(await store.loadDispatchedDesktopSessions(session.id, null)).toEqual([]);
    const fork = await store.forkSession({ sessionId: session.id, fromMessageId: anchor });
    if (fork.status !== 'forked') throw new Error(fork.status);
    expect(await store.loadDispatchedDesktopSessions(fork.session.id)).toEqual([]);
    const pendingFork = await store.forkSession({
      sessionId: session.id,
      fromMessageId: pendingAnchor,
    });
    if (pendingFork.status !== 'forked') throw new Error(pendingFork.status);
    expect(await store.loadDispatchedDesktopSessions(pendingFork.session.id)).toEqual([]);
  });

  test('fork remaps all copied quote sources and deletion preserves surviving snapshots', async () => {
    const session = await harness.createEmptySession({ agentId });
    const first = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'p', type: 'text', text: 'Source secret', state: 'done' }],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: first.assistantMessage.id,
      status: 'success',
      parts: [{ id: 'a', type: 'text', text: 'Original answer', state: 'done' }],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    const fields = {
      quotes: [
        { id: 'q', sourceMessageId: first.assistantMessage.id, text: 'Original answer' },
        { id: 'q2', sourceMessageId: first.assistantMessage.id, text: 'Another selection' },
      ] as { id: string; sourceMessageId: string; text: string }[],
      quoteAuthor: { role: 'assistant' as const },
    };
    const second = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'p', type: 'text', text: 'Follow-up', state: 'done', ...fields }],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: second.assistantMessage.id,
      status: 'success',
      parts: [],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    const fork = await store.forkSession({
      sessionId: session.id,
      fromMessageId: second.assistantMessage.id,
    });
    if (fork.status !== 'forked') throw new Error(fork.status);
    const copy = await store.listMessages(fork.session.id);
    expect(copy[2].parts[0]).toMatchObject({
      quotes: fields.quotes.map((quote) => ({ ...quote, sourceMessageId: copy[1].id })),
      quoteAuthor: fields.quoteAuthor,
    });
    expect(await store.getMessage(fork.session.id, first.assistantMessage.id)).toBeNull();
    await store.deleteTurn({ sessionId: session.id, turnId: first.turnId });
    expect((await store.listMessages(session.id))[0].parts[0]).toMatchObject(fields);
    expect(await store.getMessage(session.id, first.assistantMessage.id)).toBeNull();
  });

  test('fork uses a complete source-id map and leaves uncopied sources unresolved', async () => {
    const session = await harness.createEmptySession({ agentId });
    const laterId = uuidv7();
    const uncopiedId = uuidv7();
    const quoted = (sourceMessageId: string): AgentMessagePart => ({
      id: 'p',
      type: 'text',
      state: 'done',
      text: 'Authored request',
      quotes: [{ id: 'q', sourceMessageId, text: 'quoteOnlyNeedle' }],
      quoteAuthor: { role: 'assistant' },
    });
    // Structural historical snapshots do not require the source to precede them in row order.
    const first = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [quoted(laterId)],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: first.assistantMessage.id,
      status: 'success',
      parts: [],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    const last = await store.reserveSubmission({
      ...messageIds(),
      userMessageId: laterId,
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [quoted(uncopiedId)],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: last.assistantMessage.id,
      status: 'success',
      parts: [],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    const fork = await store.forkSession({
      sessionId: session.id,
      fromMessageId: last.assistantMessage.id,
    });
    if (fork.status !== 'forked') throw new Error(fork.status);
    const copied = await store.listMessages(fork.session.id);
    expect(copied[0].parts[0]).toMatchObject({ quotes: [{ sourceMessageId: copied[2].id }] });
    expect(copied[2].parts[0]).toMatchObject({
      quotes: [{ sourceMessageId: uncopiedId, text: 'quoteOnlyNeedle' }],
    });
    expect(await store.getMessage(fork.session.id, uncopiedId)).toBeNull();
    expect(
      harness.raw
        .prepare('SELECT rowid FROM agent_session_message_fts WHERE searchable_text LIKE ?')
        .all('%quoteOnlyNeedle%'),
    ).toHaveLength(0);
  });

  test('forkSession copies the transcript up to the fork point into an idle Session', async () => {
    const source = await harness.createEmptySession({ agentId, name: 'Maths' });
    for (const text of ['one', 'two', 'three']) {
      const reserved = await store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: source.id,
        userParts: [{ id: 'input-0', type: 'text', text, state: 'done' }],
      });
      await store.finalizeAssistantMessage({
        assistantMessageId: reserved.assistantMessage.id,
        status: 'success',
        parts: [{ id: 'text-1', type: 'text', text: `re: ${text}`, state: 'done' }],
        usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
        error: null,
        contextCheckpoint: { version: 1, anchorTurnId: reserved.turnId, payload: 'ctx' },
        runtimeStats: { runtimeTiming: terminalTiming() },
      });
    }
    const original = await store.listMessages(source.id);
    const forkPoint = original[3];

    const result = await store.forkSession({
      sessionId: source.id,
      fromMessageId: forkPoint.id,
    });

    expect(result.status).toBe('forked');
    if (result.status !== 'forked') return;
    const fork = result.session;
    expect(fork.id).not.toBe(source.id);
    expect(fork.agentId).toBe(source.agentId);
    // Without an override the fork inherits the conversation's name; any
    // derived wording is the client's to compose, not the store's.
    expect(fork.name).toBe('Maths');
    expect(fork.isNameManuallyEdited).toBe(false);
    expect(fork.forkedFromSessionId).toBe(source.id);
    expect(await store.getSession(fork.id)).toEqual(fork);

    const copied = await store.listMessages(fork.id);
    expect(
      harness.raw.prepare('SELECT last_pos FROM agent_session WHERE id = ?').get(fork.id),
    ).toEqual({ last_pos: 4 });
    expect(
      harness.raw
        .prepare(
          'SELECT pos, reply_id FROM agent_session_message WHERE session_id = ? ORDER BY pos',
        )
        .all(fork.id),
    ).toEqual([
      { pos: 1, reply_id: null },
      { pos: 2, reply_id: copied[0].id },
      { pos: 3, reply_id: null },
      { pos: 4, reply_id: copied[2].id },
    ]);

    expect(result.messageCopies).toEqual(
      copied.map((message, index) => ({
        source: { id: original[index].id, turnId: original[index].turnId },
        target: { id: message.id, turnId: message.turnId },
      })),
    );
    expect(copied.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(fork.forkBoundaryMessageId).toBe(copied.at(-1)?.id);
    expect(copied.map((message) => message.status)).toEqual([
      'success',
      'success',
      'success',
      'success',
    ]);
    // Rule 3: copied history keeps content and assigns new part identities.
    expect(copied.map((message) => message.parts)).toEqual(
      original
        .slice(0, 4)
        .map((message) => message.parts.map((part) => ({ ...part, id: expect.any(String) }))),
    );
    // Historical facts travel with the copy.
    expect(copied[1]?.stats).toMatchObject({ inputTokens: 1, outputTokens: 2, totalTokens: 3 });
    expect(copied[1]?.modelId).toBe(MODEL_ID);
    expect(copied[1]?.inferenceSnapshot).toEqual({
      status: 'supported',
      snapshot: INFERENCE_SNAPSHOT,
    });
    // The copy presents the same history, so the rows keep their original time.
    expect(copied.map((message) => message.createdAt)).toEqual(
      original.slice(0, 4).map((message) => message.createdAt),
    );
    // Nothing is shared with the source: fresh message ids, reissued turn ids,
    // and the pairing within each submission still holds.
    const sourceIds = new Set(original.map((message) => message.id));
    expect(copied.some((message) => sourceIds.has(message.id))).toBe(false);
    expect(copied.every((message) => message.sessionId === fork.id)).toBe(true);
    expect(copied[0]?.turnId).toBe(copied[1]?.turnId);
    expect(copied[2]?.turnId).toBe(copied[3]?.turnId);
    expect(copied[0]?.turnId).not.toBe(copied[2]?.turnId);
    const sourceTurnIds = new Set(original.map((message) => message.turnId));
    expect(copied.some((message) => sourceTurnIds.has(message.turnId))).toBe(false);

    // The fork starts idle: no checkpoint anchors into a turn it never ran.
    expect(await store.getLatestContextCheckpoint(fork.id)).toBeNull();
    // The source is untouched.
    expect(await store.listMessages(source.id)).toEqual(original);
  });

  test.each([null, { inputTokens: 0 }])(
    'retry replaces fallback token counts with %p',
    async (usage) => {
      const session = await harness.createEmptySession({ agentId });
      const input = {
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: session.id,
        userParts: [{ id: 'input', type: 'text' as const, text: 'Hello', state: 'done' as const }],
      };
      await store.reserveSubmission(input);
      const finalization = {
        assistantMessageId: input.assistantMessageId,
        status: 'success' as const,
        parts: [],
        usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      };
      await store.finalizeAssistantMessage(finalization);
      await store.reserveRetry({ ...input, assistantParts: [] });
      const retried = await store.finalizeAssistantMessage({ ...finalization, usage });
      expect(retried.stats).toEqual({
        ...usage,
        runtimeTiming: finalization.runtimeStats.runtimeTiming,
      });
    },
  );

  test('forkSession preserves runtime timing without preserving row update time', async () => {
    const reservationTime = 2_000_000_000_000;
    const finalizationTime = 2_000_000_005_000;
    const forkTime = 2_000_086_400_000;
    jest.useFakeTimers({ now: reservationTime });
    try {
      const source = await harness.createEmptySession({ agentId });
      const reserved = await store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: source.id,
        userParts: [{ id: 'input-0', type: 'text', text: 'one', state: 'done' }],
      });
      jest.setSystemTime(finalizationTime);
      await store.finalizeAssistantMessage({
        assistantMessageId: reserved.assistantMessage.id,
        status: 'success',
        parts: [{ id: 'text-1', type: 'text', text: 'done', state: 'done' }],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      });
      const sourceAssistant = (await store.listMessages(source.id)).at(-1);
      expect(sourceAssistant?.stats?.runtimeTiming?.completedAt).toBe(finalizationTime);
      expect(sourceAssistant?.updatedAt).toBe(new Date(finalizationTime).toISOString());

      jest.setSystemTime(forkTime);
      const result = await store.forkSession({
        sessionId: source.id,
        fromMessageId: reserved.assistantMessage.id,
      });
      expect(result.status).toBe('forked');
      if (result.status !== 'forked') return;

      const copiedAssistant = (await store.listMessages(result.session.id)).at(-1);
      // Semantic completion time travels with the copied conversation, while
      // updatedAt still records when the new database row was written.
      expect(copiedAssistant?.stats?.runtimeTiming).toEqual(sourceAssistant?.stats?.runtimeTiming);
      expect(copiedAssistant?.updatedAt).toBe(new Date(forkTime).toISOString());
    } finally {
      jest.useRealTimers();
    }
  });

  test('nested forks record the direct source and their own copied boundary', async () => {
    const source = await harness.createEmptySession({ agentId, name: 'Source' });
    const sourceTurn = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: source.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'one', state: 'done' }],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: sourceTurn.assistantMessage.id,
      status: 'success',
      parts: [{ id: 'text-1', type: 'text', text: 'answer one', state: 'done' }],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    const firstResult = await store.forkSession({
      sessionId: source.id,
      fromMessageId: sourceTurn.assistantMessage.id,
    });
    expect(firstResult.status).toBe('forked');
    if (firstResult.status !== 'forked') return;

    const forkTurn = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: firstResult.session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'two', state: 'done' }],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: forkTurn.assistantMessage.id,
      status: 'success',
      parts: [{ id: 'text-1', type: 'text', text: 'answer two', state: 'done' }],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    const secondResult = await store.forkSession({
      sessionId: firstResult.session.id,
      fromMessageId: forkTurn.assistantMessage.id,
    });
    expect(secondResult.status).toBe('forked');
    if (secondResult.status !== 'forked') return;

    const copied = await store.listMessages(secondResult.session.id);
    expect(secondResult.session.forkedFromSessionId).toBe(firstResult.session.id);
    expect(secondResult.session.forkBoundaryMessageId).toBe(copied.at(-1)?.id);
    expect(copied.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
  });

  test('forkSession names the copy from the caller when one is supplied', async () => {
    const source = await harness.createEmptySession({ agentId, name: 'Maths' });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: source.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'one', state: 'done' }],
    });

    const result = await store.forkSession({
      sessionId: source.id,
      fromMessageId: reserved.userMessage.id,
      name: 'Branch - Maths',
    });

    expect(result.status).toBe('forked');
    if (result.status !== 'forked') return;
    expect(result.session.name).toBe('Branch - Maths');
    // Renaming the copy must not touch the Session it was copied from.
    expect((await store.getSession(source.id))?.name).toBe('Maths');
  });

  test('deleting a fork source advances the surviving Session row timestamp', async () => {
    const deletionTime = 2_000_000_001_000;
    jest.useFakeTimers({ now: 2_000_000_000_000 });
    try {
      const source = await harness.createEmptySession({ agentId, name: 'Source' });
      const reserved = await store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: source.id,
        userParts: [{ id: 'input-0', type: 'text', text: 'one', state: 'done' }],
      });
      await store.finalizeAssistantMessage({
        assistantMessageId: reserved.assistantMessage.id,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      });
      const result = await store.forkSession({
        sessionId: source.id,
        fromMessageId: reserved.assistantMessage.id,
      });
      expect(result.status).toBe('forked');
      if (result.status !== 'forked') return;

      jest.setSystemTime(deletionTime);
      expect(await store.deleteSession(source.id)).toBe(true);
      expect(await store.getSession(result.session.id)).toEqual(
        expect.objectContaining({
          forkBoundaryMessageId: null,
          forkedFromSessionId: null,
          updatedAt: new Date(deletionTime).toISOString(),
        }),
      );
    } finally {
      jest.useRealTimers();
    }
  });

  test('forkSession refuses an unknown session, a foreign anchor, and an unsettled fork point', async () => {
    const source = await harness.createEmptySession({ agentId });
    const other = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: source.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'one', state: 'done' }],
    });

    expect(
      await store.forkSession({ sessionId: 'missing', fromMessageId: reserved.userMessage.id }),
    ).toEqual({ status: 'session-not-found' });
    expect(await store.forkSession({ sessionId: source.id, fromMessageId: 'missing' })).toEqual({
      status: 'message-not-found',
    });
    // A message id is only a fork point inside the Session that owns it.
    expect(
      await store.forkSession({ sessionId: other.id, fromMessageId: reserved.userMessage.id }),
    ).toEqual({ status: 'message-not-found' });
    // Refused, not silently truncated to the message before it.
    expect(
      await store.forkSession({
        sessionId: source.id,
        fromMessageId: reserved.assistantMessage.id,
      }),
    ).toEqual({ status: 'fork-point-unsettled' });
  });

  test('deleteTurn removes one exchange and leaves the rest of the transcript intact', async () => {
    const session = await harness.createEmptySession({ agentId });
    const turns: Awaited<ReturnType<typeof settleTurn>>[] = [];
    for (const text of ['one', 'two', 'three']) {
      turns.push(await settleTurn(store, session.id, text));
    }

    const result = await store.deleteTurn({ sessionId: session.id, turnId: turns[1].turnId });

    expect(result).toEqual({
      deletedMessageIds: expect.arrayContaining([
        turns[1].userMessage.id,
        turns[1].assistantMessage.id,
      ]),
      status: 'deleted',
    });
    const remaining = await store.listMessages(session.id);
    expect(remaining.map((message) => message.turnId)).toEqual([
      turns[0].turnId,
      turns[0].turnId,
      turns[2].turnId,
      turns[2].turnId,
    ]);
    // The rows around the gap are untouched, not renumbered or restamped.
    expect(remaining.at(-1)?.id).toBe(turns[2].assistantMessage.id);
  });

  test('deleteTurn keeps a checkpoint anchored before it and drops one that may cover it', async () => {
    const session = await harness.createEmptySession({ agentId });
    const first = await settleTurn(store, session.id, 'one');
    const second = await settleTurn(store, session.id, 'two');
    // The newest row carries a checkpoint whose summary reaches back to the
    // first turn, which is how a compacted Session actually looks.
    const third = await settleTurn(store, session.id, 'three', {
      version: 1,
      anchorTurnId: first.turnId,
      payload: 'ctx',
    });

    // The deleted turn is newer than the anchor, so the summary cannot contain
    // it and the cheap replay path survives.
    expect(await store.deleteTurn({ sessionId: session.id, turnId: second.turnId })).toMatchObject({
      status: 'deleted',
    });
    expect(await store.getLatestContextCheckpoint(session.id)).toEqual({
      assistantMessageId: third.assistantMessage.id,
      checkpoint: { version: 1, anchorTurnId: first.turnId, payload: 'ctx' },
    });

    // Deleting the anchor turn itself leaves a summary that may still quote it,
    // so the checkpoint goes and the next turn replays the full transcript.
    expect(await store.deleteTurn({ sessionId: session.id, turnId: first.turnId })).toMatchObject({
      status: 'deleted',
    });
    expect(await store.getLatestContextCheckpoint(session.id)).toBeNull();
    expect(await store.listMessages(session.id)).toHaveLength(2);
  });

  test('deleteTurn follows a retried answer to its reissued turn id', async () => {
    const session = await harness.createEmptySession({ agentId });
    const kept = await settleTurn(store, session.id, 'one');
    const latest = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'two', state: 'done' }],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: latest.assistantMessage.id,
      status: 'success',
      parts: [{ id: 'text-1', type: 'text', text: 're: two', state: 'done' }],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    const retried = await store.reserveRetry({
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userMessageId: latest.userMessage.id,
      assistantMessageId: latest.assistantMessage.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'two', state: 'done' }],
      assistantParts: [],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: retried.assistantMessage.id,
      status: 'success',
      parts: [{ id: 'text-2', type: 'text', text: 're: two again', state: 'done' }],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });

    expect(
      harness.raw
        .prepare(
          'SELECT id, pos, reply_id FROM agent_session_message WHERE session_id = ? AND pos >= 3 ORDER BY pos',
        )
        .all(session.id),
    ).toEqual([
      { id: latest.userMessage.id, pos: 3, reply_id: null },
      { id: latest.assistantMessage.id, pos: 4, reply_id: latest.userMessage.id },
    ]);

    // A retry reissues the pair's turn id in place, so the id the transcript
    // now carries is the only one that addresses those rows.
    expect(await store.deleteTurn({ sessionId: session.id, turnId: latest.turnId })).toEqual({
      status: 'turn-not-found',
    });
    expect(await store.deleteTurn({ sessionId: session.id, turnId: retried.turnId })).toEqual({
      deletedMessageIds: expect.arrayContaining([
        latest.userMessage.id,
        latest.assistantMessage.id,
      ]),
      status: 'deleted',
    });
    expect((await store.listMessages(session.id)).map((message) => message.id)).toEqual([
      kept.userMessage.id,
      kept.assistantMessage.id,
    ]);
  });

  test('deleteTurn refuses an unknown session, a foreign turn, and an unsettled turn', async () => {
    const session = await harness.createEmptySession({ agentId });
    const other = await harness.createEmptySession({ agentId });
    const settled = await settleTurn(store, session.id, 'one');
    const running = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'two', state: 'done' }],
    });

    expect(await store.deleteTurn({ sessionId: 'missing', turnId: settled.turnId })).toEqual({
      status: 'session-not-found',
    });
    expect(await store.deleteTurn({ sessionId: session.id, turnId: 'missing' })).toEqual({
      status: 'turn-not-found',
    });
    // A turn id only belongs to the Session that reserved it.
    expect(await store.deleteTurn({ sessionId: other.id, turnId: settled.turnId })).toEqual({
      status: 'turn-not-found',
    });
    // Refused whole: the user row is settled, but its assistant placeholder is
    // still being written and would be stranded by a partial delete.
    expect(await store.deleteTurn({ sessionId: session.id, turnId: running.turnId })).toEqual({
      status: 'turn-unsettled',
    });
    expect(await store.listMessages(session.id)).toHaveLength(4);
  });

  test('deleteTurn clears a fork boundary that pointed at a deleted message', async () => {
    const source = await harness.createEmptySession({ agentId });
    await settleTurn(store, source.id, 'one');
    const original = await store.listMessages(source.id);
    const forked = await store.forkSession({
      sessionId: source.id,
      fromMessageId: original[1].id,
    });
    expect(forked.status).toBe('forked');
    if (forked.status !== 'forked') return;
    expect(forked.session.forkBoundaryMessageId).not.toBeNull();

    const copied = await store.listMessages(forked.session.id);
    const result = await store.deleteTurn({
      sessionId: forked.session.id,
      turnId: copied[0].turnId ?? '',
    });

    expect(result.status).toBe('deleted');
    expect((await store.getSession(forked.session.id))?.forkBoundaryMessageId).toBeNull();
  });

  test('loads a checkpoint tail separately from full-transcript authorization indexes', async () => {
    const session = await harness.createEmptySession({ agentId });
    const first = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [
        {
          fileEntryId: INPUT_FILE_ID,
          id: 'input-0',
          mediaType: 'image/png',
          filename: 'input.png',
          purpose: 'input-attachment',
          type: 'file',
        },
      ],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: first.assistantMessage.id,
      status: 'success',
      parts: [
        {
          fileEntryId: ARTIFACT_FILE_ID,
          id: 'artifact-0',
          mediaType: 'text/plain',
          filename: 'result.txt',
          purpose: 'artifact',
          type: 'file',
        },
      ],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    const second = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'two', state: 'done' }],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: second.assistantMessage.id,
      status: 'success',
      parts: [],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });

    const tail = await store.loadRuntimeTurnContext(session.id, first.turnId);

    expect(tail).toMatchObject({
      anchorFound: true,
      hasMessages: true,
      referencedFileEntryIds: expect.arrayContaining([INPUT_FILE_ID, ARTIFACT_FILE_ID]),
    });
    expect(tail.history.map((message) => message.turnId)).toEqual([second.turnId, second.turnId]);
    expect(await store.hasTextOnlyPrefix(session.id, second.userMessage.id)).toBe(false);

    const missingAnchor = await store.loadRuntimeTurnContext(session.id, 'missing-turn');
    expect(missingAnchor.anchorFound).toBe(false);
    expect(missingAnchor.history).toHaveLength(4);
  });

  test('walks earlier settled snapshots without crossing the branch or reusing a retry target', async () => {
    const { id } = await harness.createEmptySession({ agentId });
    const first = await settleTurn(store, id, 'first');
    const second = await settleTurn(store, id, 'second');
    const third = await settleTurn(store, id, 'third');
    for (const turn of [first, second, third]) {
      await store.saveContextCheckpoint(turn.assistantMessage.id, turn.turnId, {
        version: 1,
        anchorTurnId: turn.turnId,
        payload: { kind: 'pi-durable-context-v1', promptMode: 'raw', messages: [] },
      });
    }
    const through = second.assistantMessage.id;
    const cursor = { beforeAssistantMessageId: through, promptMode: 'raw' as const };
    expect(
      await store.getLatestContextCheckpoint(id, undefined, through, undefined, cursor),
    ).toMatchObject({ assistantMessageId: first.assistantMessage.id });
    expect(
      await store.getLatestContextCheckpoint(
        id,
        first.assistantMessage.id,
        through,
        undefined,
        cursor,
      ),
    ).toBeNull();
    expect(
      await store.getLatestContextCheckpoint(id, undefined, through, undefined, {
        ...cursor,
        beforeAssistantMessageId: third.assistantMessage.id,
      }),
    ).toBeNull();
    // The first row has a legacy envelope. An incompatible modern row in front
    // of it should only be loaded if its summary may be portable.
    const newer = {
      version: 1 as const,
      anchorTurnId: second.turnId,
      promptMode: 'managed' as const,
      payload: 'other',
    };
    const older = (options?: {
      nativeSinceUserMessageId?: string;
      rejectedSummaryBoundary?: string;
    }) =>
      store.getLatestContextCheckpoint(id, undefined, undefined, undefined, {
        ...cursor,
        beforeAssistantMessageId: third.assistantMessage.id,
        ...options,
      });
    await store.saveContextCheckpoint(through, second.turnId, newer);
    expect((await older())?.assistantMessageId).toBe(first.assistantMessage.id);
    await store.saveContextCheckpoint(through, second.turnId, {
      ...newer,
      summaryBoundaryUserMessageId: second.userMessage.id,
    });
    expect((await older())?.assistantMessageId).toBe(through);
    expect(
      (await older({ rejectedSummaryBoundary: second.userMessage.id }))?.assistantMessageId,
    ).toBe(first.assistantMessage.id);
    expect(await older({ nativeSinceUserMessageId: second.userMessage.id })).toBeNull();
    await store.saveContextCheckpoint(through, second.turnId, { ...newer, promptMode: 'raw' });
    expect(
      (await older({ nativeSinceUserMessageId: second.userMessage.id }))?.assistantMessageId,
    ).toBe(through);
  });

  test.each(['managed', 'raw'] as const)(
    'one fallback query skips incompatible old snapshots when returning to %s',
    async (promptMode) => {
      const { id } = await harness.createEmptySession({ agentId });
      const save = async (mode: 'raw' | 'managed') => {
        const turn = await settleTurn(store, id, mode);
        await store.saveContextCheckpoint(turn.assistantMessage.id, turn.turnId, {
          version: 1,
          anchorTurnId: turn.turnId,
          payload: {
            kind: 'pi-durable-context-v1',
            ...(mode === 'raw' ? { promptMode: 'raw' } : {}),
            messages: [],
          },
        });
        return turn.assistantMessage.id;
      };
      const matching = await save(promptMode);
      const other = promptMode === 'raw' ? 'managed' : 'raw';
      await save(other);
      await save(other);
      const beforeAssistantMessageId = await save(other);
      const cursor = { beforeAssistantMessageId, promptMode };
      const candidate = await store.getLatestContextCheckpoint(
        id,
        undefined,
        undefined,
        undefined,
        cursor,
      );
      expect(candidate?.assistantMessageId).toBe(matching);
    },
  );

  test('a tool result disqualifies only summaries whose source includes that tool', async () => {
    const { id } = await harness.createEmptySession({ agentId });
    await settleTurn(store, id, 'plain text');
    const tool = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: id,
      userParts: [{ id: 'q', type: 'text', text: 'Run script', state: 'done' }],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: tool.assistantMessage.id,
      status: 'success',
      parts: [
        {
          id: 'script',
          type: 'dynamic-tool',
          toolCallId: 'call',
          toolRef: { source: 'builtin', capabilityId: 'run_js' },
          toolName: 'codemode',
          title: 'Run JS',
          state: 'output-available',
          input: { code: 'return 1' },
          output: { value: { output: '1' }, artifacts: [] },
        },
      ],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    const later = await settleTurn(store, id, 'continue');
    expect(await store.hasTextOnlyPrefix(id, tool.userMessage.id)).toBe(true);
    expect(await store.hasTextOnlyPrefix(id, later.userMessage.id)).toBe(false);
  });

  test('a smaller checkpoint replays its first retained question through the selected answer, inclusively', async () => {
    const { id } = await harness.createEmptySession({ agentId });
    const first = await settleTurn(store, id, 'summarized');
    const retained = await settleTurn(store, id, 'retained');
    const owner = await settleTurn(store, id, 'checkpoint owner');
    const later = await settleTurn(store, id, 'after checkpoint');
    expect(await store.hasTextOnlyPrefix(id, retained.userMessage.id)).toBe(true);
    const tail = await store.loadRuntimeTurnContext(id, owner.turnId, undefined, {
      replayFromUserMessageId: retained.userMessage.id,
    });
    expect(tail.anchorFound).toBe(true);
    expect(tail.history.map((message) => message.id)).toEqual(
      [retained, owner, later].flatMap((turn) => [turn.userMessage.id, turn.assistantMessage.id]),
    );
    for (const replayFromUserMessageId of [
      later.userMessage.id,
      retained.assistantMessage.id,
      'missing',
    ]) {
      const fallback = await store.loadRuntimeTurnContext(id, owner.turnId, undefined, {
        replayFromUserMessageId,
      });
      expect(fallback.anchorFound).toBe(false);
      expect(fallback.history[0]?.id).toBe(first.userMessage.id);
    }
  });

  test('stores a checkpoint on the assistant terminal write and reads the newest candidate', async () => {
    const session = await harness.createEmptySession({ agentId });
    const first = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'one', state: 'done' }],
    });
    const checkpoint = {
      version: 1 as const,
      anchorTurnId: first.turnId,
      payload: { summary: 'one' },
    };
    await store.finalizeAssistantMessage({
      assistantMessageId: first.assistantMessage.id,
      status: 'success',
      parts: [],
      usage: null,
      error: null,
      contextCheckpoint: checkpoint,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });

    expect(await store.getLatestContextCheckpoint(session.id)).toEqual({
      assistantMessageId: first.assistantMessage.id,
      checkpoint,
    });
    expect(await store.getLatestContextCheckpoint('missing')).toBeNull();
  });

  test.each(['cancelled', 'error', 'interrupted'] as const)(
    'saves and reads a checkpoint only on the settled %s assistant row',
    async (status) => {
      const session = await harness.createEmptySession({ agentId });
      const { turnId, userMessage, assistantMessage } = await store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: session.id,
        userParts: [{ id: 'input-0', type: 'text', text: 'Question', state: 'done' }],
      });
      const checkpoint = {
        version: 1 as const,
        anchorTurnId: turnId,
        payload: { summary: 'Saved' },
      };
      const readCheckpoint = (id: string) =>
        harness.raw
          .prepare('SELECT context_checkpoint FROM agent_session_message WHERE id = ?')
          .get(id);

      await store.saveContextCheckpoint(assistantMessage.id, turnId, checkpoint);
      expect(readCheckpoint(assistantMessage.id)).toEqual({ context_checkpoint: null });
      await store.finalizeAssistantMessage({
        assistantMessageId: assistantMessage.id,
        turnId,
        status,
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      });
      await store.saveContextCheckpoint(userMessage.id, turnId, checkpoint);
      expect(readCheckpoint(userMessage.id)).toEqual({ context_checkpoint: null });
      await store.saveContextCheckpoint(assistantMessage.id, turnId, checkpoint);
      await expect(store.getLatestContextCheckpoint(session.id)).resolves.toEqual({
        assistantMessageId: assistantMessage.id,
        checkpoint,
      });
      await expect(
        store.getLatestContextCheckpoint(session.id, assistantMessage.id),
      ).resolves.toBeNull();
    },
  );

  test('a retry reissues the turn, bumps only its own revision and rejects the replaced execution', async () => {
    const session = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'Hi', state: 'done' }],
    });
    const finalized = await store.finalizeAssistantMessage({
      assistantMessageId: reserved.assistantMessage.id,
      status: 'success',
      parts: [{ id: 'text-1', type: 'text', text: 'Hello', state: 'done' }],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    const fork = await store.forkSession({ sessionId: session.id, fromMessageId: finalized.id });
    if (fork.status !== 'forked') throw new Error(fork.status);
    expect(
      (await store.listMessages(fork.session.id)).find((message) => message.role === 'assistant'),
    ).toMatchObject({
      status: 'success',
      parts: finalized.parts.map((part) => ({ ...part, id: expect.any(String) })),
    });

    const retried = await store.reserveRetry({
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userMessageId: reserved.userMessage.id,
      assistantMessageId: reserved.assistantMessage.id,
      userParts: reserved.userMessage.parts,
      assistantParts: [],
    });
    expect(await store.getRuntimeRevision(session.id)).toBe(1);
    expect(await store.getRuntimeRevision(fork.session.id)).toBe(0);
    await expect(
      store.finalizeAssistantMessage({
        assistantMessageId: reserved.assistantMessage.id,
        turnId: reserved.turnId,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      }),
    ).rejects.toThrow('replaced execution');
    expect((await store.listMessages(session.id)).at(-1)).toMatchObject({
      turnId: retried.turnId,
      status: 'pending',
    });
  });

  test('unsettled answers are listed until they settle', async () => {
    const running = await harness.createEmptySession({ agentId });
    const orphaned = await harness.createEmptySession({ agentId });
    const first = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: running.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'Still running', state: 'done' }],
    });
    const second = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: orphaned.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'Lost', state: 'done' }],
    });
    expect(await store.listUnsettledAssistantMessages()).toEqual([
      {
        sessionId: running.id,
        assistantMessageId: first.assistantMessage.id,
        turnId: first.turnId,
      },
      {
        sessionId: orphaned.id,
        assistantMessageId: second.assistantMessage.id,
        turnId: second.turnId,
      },
    ]);
    await store.finalizeAssistantMessage({
      assistantMessageId: second.assistantMessage.id,
      status: 'interrupted',
      parts: [],
      usage: null,
      error: INTERRUPTED,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    expect(await store.listUnsettledAssistantMessages()).toEqual([
      {
        sessionId: running.id,
        assistantMessageId: first.assistantMessage.id,
        turnId: first.turnId,
      },
    ]);
  });

  test('deleteSession removes the transcript with the session', async () => {
    const session = await harness.createEmptySession({ agentId });
    await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'Hello.', state: 'done' }],
    });

    expect(await store.deleteSession(session.id)).toBe(true);
    expect(await store.listMessages(session.id)).toEqual([]);
  });
});

describe('SqliteAgentSessionStore database guarantees', () => {
  let harness: StoreHarness;

  beforeEach(() => {
    harness = makeSqliteHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('keeps copied tool output after source deletion and cascades output and part rows', async () => {
    const { store, raw } = harness;
    const session = await harness.createEmptySession({ agentId: await harness.makeAgentId() });
    const source = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'question', type: 'text', text: 'Run tool', state: 'done' }],
    });
    const receipt = {
      id: 'source-part',
      type: 'dynamic-tool',
      toolCallId: 'call',
      toolRef: { source: 'builtin', capabilityId: 'run_js' },
      toolName: 'run_js',
      title: 'Run JS',
      state: 'output-available',
      output: { value: 'x'.repeat(40_000), artifacts: [] },
    } satisfies AgentMessagePart;
    await store.finalizeAssistantMessage({
      assistantMessageId: source.assistantMessage.id,
      status: 'success',
      parts: [receipt],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    const fork = await store.forkSession({
      sessionId: session.id,
      fromMessageId: source.assistantMessage.id,
    });
    if (fork.status !== 'forked') throw new Error('Expected a fork');
    const forkId = fork.session.id;
    const forkAnswer = fork.messageCopies.find(
      ({ source: copied }) => copied.id === source.assistantMessage.id,
    )!.target;
    const forkPart = raw
      .prepare('SELECT id, payload FROM agent_session_message_part WHERE message_id = ?')
      .get(forkAnswer.id)!;
    const payload = JSON.parse(forkPart.payload as string);
    expect(payload.id).toBe(forkPart.id);
    expect(payload.id).not.toBe(receipt.id);
    expect(payload.output.$deferredToolResult).toMatchObject({
      sessionId: forkId,
      messageId: forkAnswer.id,
      partId: forkPart.id,
    });
    expect(await store.deleteSession(session.id)).toBe(true);
    expect(await store.getMessage(forkId, forkAnswer.id)).toMatchObject({
      parts: [{ ...receipt, id: forkPart.id }],
    });
    expect(raw.prepare('SELECT DISTINCT session_id FROM agent_session_message_part').all()).toEqual(
      [{ session_id: forkId }],
    );
    expect(raw.prepare('SELECT session_id FROM agent_session_tool_output').all()).toEqual([
      { session_id: forkId },
    ]);
    await expect(
      store.deleteTurn({ sessionId: forkId, turnId: forkAnswer.turnId! }),
    ).resolves.toMatchObject({ status: 'deleted' });
    expect(raw.prepare('SELECT count(*) AS count FROM agent_session_message_part').get()).toEqual({
      count: 0,
    });
    expect(raw.prepare('SELECT count(*) AS count FROM agent_session_tool_output').get()).toEqual({
      count: 0,
    });
    expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  test('queries referenced files using the session, part type and message index', async () => {
    const sqlite = new DatabaseSync(':memory:');
    try {
      const { dbService } = createTestDb(sqlite);
      const connection = dbService.getSqlite();
      const getAllAsync = jest.fn(async (query: string, params: SQLInputValue[]) => {
        const plan = sqlite
          .prepare(`EXPLAIN QUERY PLAN ${query}`)
          .all(...params)
          .map(({ detail }) => detail)
          .join('\n');
        expect(plan).toMatch(
          /SEARCH part USING (?:COVERING )?INDEX agent_session_message_part_session_type_msg_idx/,
        );
        expect(plan).not.toMatch(/SCAN (?:agent_session_message(?:_part)?|message|part)(?:\s|$)/);
        return [];
      });
      jest
        .spyOn(dbService, 'getSqlite')
        .mockReturnValue({ ...connection, getAllAsync } as unknown as typeof connection);
      await expect(
        new SqliteAgentSessionStore(dbService).listReferencedFileEntryIds('session'),
      ).resolves.toEqual([]);
      expect(getAllAsync).toHaveBeenCalledTimes(1);
    } finally {
      sqlite.close();
    }
  });

  test('gates all async store reads through a single non-nested DbService.withRead boundary', async () => {
    const sqlite = new DatabaseSync(':memory:');
    try {
      const { dbService } = createTestDb(sqlite);
      sqlite.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
        VALUES ('agent-1', 'Agent', 'a0', 1, 1);
        INSERT INTO agent_session (
          id, agent_id, name, is_name_manually_edited, last_activity_at, created_at, updated_at, active_node_id
        ) VALUES ('session', 'agent-1', '', 0, 1, 1, 1, 'm2');
        INSERT INTO agent_session_message (
          id, session_id, parent_id, turn_id, role, data, status, created_at, updated_at
        ) VALUES
          ('m1', 'session', NULL, 't1', 'user', '{}', 'success', 10, 10),
          ('m2', 'session', 'm1', 't1', 'assistant', '{}', 'success', 20, 20);
      `);
      replaceMessageParts(sqlite, 'm1', [
        { id: 'u1', type: 'text', text: 'Question', state: 'done' },
      ]);
      replaceMessageParts(sqlite, 'm2', [
        { id: 'r1', type: 'reasoning', text: 'Thought', state: 'done' },
        {
          id: 'f1',
          type: 'file',
          fileEntryId: INPUT_FILE_ID,
          mediaType: 'text/plain',
          purpose: 'artifact',
        },
        { id: 'a1', type: 'text', text: 'Answer', state: 'done' },
      ]);
      const originalWithRead = dbService.withRead;
      let depth = 0;
      const withRead = jest
        .spyOn(dbService, 'withRead')
        .mockImplementation(async (callback, signal) => {
          depth += 1;
          if (depth > 1) throw new Error('Nested DbService.withRead call');
          try {
            return await originalWithRead(callback, signal);
          } finally {
            depth -= 1;
          }
        });
      const getSqlite = jest.spyOn(dbService, 'getSqlite');
      const store = new SqliteAgentSessionStore(dbService);

      const context = await store.loadRuntimeTurnContext('session', null, undefined, {
        includeReferencedFiles: true,
      });
      expect(context.history.map((message) => message.id)).toEqual(['m1', 'm2']);
      expect(context.referencedFileEntryIds).toEqual([INPUT_FILE_ID]);
      await store.listReferencedFileEntryIds('session');
      await store.readToolOutput({
        sessionId: 'session',
        messageId: 'm2',
        toolCallId: 'missing',
      });
      await store.readReasoningParts('session', 'm2');
      await store.loadSkillActivations('session');
      await store.loadWorkflowLoads('session');
      await store.loadDispatchedDesktopSessions('session');
      await store.getLatestContextCheckpoint('session');
      await expect(store.getSession('session')).resolves.toMatchObject({
        id: 'session',
        isNameManuallyEdited: false,
      });
      await expect(store.getRuntimeRevision('session')).resolves.toBe(0);

      expect(withRead).toHaveBeenCalledTimes(10);
      expect(getSqlite).toHaveBeenCalledTimes(10);
    } finally {
      sqlite.close();
    }
  });

  test('waits for active and queued writes before reading committed session state and revision', async () => {
    const sqlite = new DatabaseSync(':memory:');
    try {
      const { database, dbService: testDbService } = createTestDb(sqlite);
      // Exercise the production reader-writer gate over a real in-memory SQLite connection.
      const dbService = new DbService();
      dbService['connection'] = {
        db: database,
        sqlite: Object.assign(testDbService.getSqlite(), {
          execAsync: async (sql: string) => sqlite.exec(sql),
        }),
      };
      const store = new SqliteAgentSessionStore(dbService);
      sqlite.exec(`
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
        VALUES ('agent-1', 'Agent', 'a0', 1, 1);
        INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
        VALUES ('session', 'agent-1', 'Before', 1, 1, 1);
      `);

      const writing = Promise.withResolvers<void>();
      const finishWrite = Promise.withResolvers<void>();
      const firstWrite = dbService.withWriteTx(async () => {
        sqlite.exec("UPDATE agent_session SET name = 'Uncommitted', runtime_revision = 1");
        writing.resolve();
        await finishWrite.promise;
      });
      await writing.promise;

      const prepare = jest.spyOn(sqlite, 'prepare');
      const reads = Promise.all([store.getSession('session'), store.getRuntimeRevision('session')]);
      const secondWrite = dbService.withWriteTx(async () => {
        sqlite.exec(`
          UPDATE agent_session
          SET name = 'Committed', runtime_revision = 2, is_name_manually_edited = 1
          WHERE id = 'session'
        `);
      });
      const completed = Promise.all([reads, firstWrite, secondWrite]);
      try {
        await new Promise(setImmediate);
        expect(prepare).not.toHaveBeenCalled();
      } finally {
        finishWrite.resolve();
        await completed;
      }
      const [[session, revision]] = await completed;
      expect(session).toMatchObject({ name: 'Committed', isNameManuallyEdited: true });
      expect(revision).toBe(2);
    } finally {
      sqlite.close();
    }
  });

  test('hydrates multipart tool results and only rewrites changed output rows', async () => {
    const { store, raw } = harness;
    const session = await harness.createEmptySession({ agentId: await harness.makeAgentId() });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input', type: 'text', text: 'Run tool', state: 'done' }],
    });
    const messageId = reserved.assistantMessage.id;
    const planning: AgentMessagePart = {
      id: 'plan',
      type: 'reasoning',
      text: 'full plan',
      state: 'done',
    };
    const receipt: Extract<AgentMessagePart, { type: 'dynamic-tool' }> = {
      id: 'receipt',
      type: 'dynamic-tool',
      toolCallId: 'same-call',
      toolRef: { source: 'builtin', capabilityId: 'run_js' },
      toolName: 'run_js',
      title: 'Run JS',
      state: 'output-available',
      output: {
        value: { status: 'ok', output: '🧪'.repeat(550_000) },
        artifacts: [
          {
            kind: 'created',
            ref: { kind: 'managed-file', fileEntryId: ARTIFACT_FILE_ID },
            name: 'report',
            mediaType: 'text/plain',
          },
        ],
        mcpSource: { serverId: 'server', connectionKey: `remote:${'a'.repeat(64)}` },
        mcpApp: {
          serverId: 'server',
          connectionKey: `remote:${'a'.repeat(64)}`,
          toolName: 'run_js',
          resourceUri: 'ui://receipt',
        },
      },
    };
    const otherReceipt = {
      ...receipt,
      id: 'other',
      output: { value: '另'.repeat(12_000), artifacts: [] },
    };
    const smallReceipt = {
      ...receipt,
      id: 'small',
      toolCallId: 'small',
      output: { value: 'inline', artifacts: [] },
    };
    const settle = (parts: AgentMessagePart[]) =>
      store.finalizeAssistantMessage({
        assistantMessageId: messageId,
        status: 'success',
        parts,
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: terminalTiming() },
      });
    const parts = [planning, receipt, otherReceipt, smallReceipt];
    await settle(parts);
    const selectOutputs = () =>
      raw
        .prepare(`
      SELECT part_id AS partId, updated_at AS updatedAt FROM agent_session_tool_output ORDER BY part_id
    `)
        .all() as unknown as { partId: string; updatedAt: number }[];
    const stored = selectOutputs();
    const deferred = JSON.parse(
      raw
        .prepare('SELECT payload FROM agent_session_message_part WHERE message_id = ? AND seq = 1')
        .get(messageId)!.payload as string,
    ).output;
    expect(deferred).toMatchObject({
      artifacts: (receipt.output as Record<string, unknown>).artifacts,
      mcpSource: (receipt.output as Record<string, unknown>).mcpSource,
      mcpApp: (receipt.output as Record<string, unknown>).mcpApp,
      summary: { status: 'ok' },
    });
    expect(stored).toHaveLength(2);
    expect(stored[0].partId).not.toBe(stored[1].partId);
    raw.exec('UPDATE agent_session_tool_output SET updated_at = 1');
    // Move both receipts. Storage identities follow the parts and unchanged outputs keep timestamps.
    await settle([otherReceipt, planning, receipt, smallReceipt]);
    expect(selectOutputs()).toEqual(stored.map(({ partId }) => ({ partId, updatedAt: 1 })));
    const sqlite = {
      getAllAsync: async (sql: string, params: SQLInputValue[]) => {
        const rows = raw.prepare(sql).all(...params);
        expect(Buffer.byteLength(JSON.stringify(rows))).toBeLessThan(2 * 1024 * 1024);
        return rows;
      },
    } as Parameters<typeof readAgentSessionToolOutputAsync>[0];
    const lookup = { sessionId: session.id, messageId, toolCallId: 'same-call' };
    await expect(
      readAgentSessionToolOutputAsync(sqlite, { ...lookup, partId: stored[0].partId }),
    ).resolves.toEqual(receipt.output);
    await expect(
      readAgentSessionToolOutputAsync(sqlite, { ...lookup, partId: stored[1].partId }),
    ).resolves.toEqual(otherReceipt.output);
    await expect(
      readAgentSessionToolOutputAsync(sqlite, { ...lookup, toolCallId: 'small', partId: 'small' }),
    ).resolves.toEqual(smallReceipt.output);
    await expect(store.readToolOutput({ ...lookup, partId: stored[1].partId })).resolves.toEqual(
      otherReceipt.output,
    );
    await expect(store.readToolOutput({ ...lookup, toolCallId: 'small' })).resolves.toEqual(
      smallReceipt.output,
    );
    await expect(
      store.readToolOutput({ ...lookup, toolCallId: 'missing' }),
    ).resolves.toBeUndefined();
    await expect(store.readToolOutput(lookup, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    });
    await expect(store.readReasoningParts(session.id, messageId)).resolves.toEqual([
      { storageId: expect.any(String), seq: 1, part: planning },
    ]);
    const runtime = await store.loadRuntimeTurnContext(session.id, null);
    expect(runtime.history[1].parts).toEqual([otherReceipt, planning, receipt, smallReceipt]);

    const changed = { ...otherReceipt, output: { value: 'changed'.repeat(6000), artifacts: [] } };
    await settle([changed]);
    expect(selectOutputs()).toEqual([{ partId: stored[1].partId, updatedAt: expect.any(Number) }]);
    expect(selectOutputs()[0].updatedAt).toBeGreaterThan(1);
    await settle([smallReceipt]);
    expect(selectOutputs()).toEqual([]);
  });

  test('reads Skill activations only from app-issued receipts and user selections', async () => {
    const { store } = harness;
    const session = await harness.createEmptySession({ agentId: await harness.makeAgentId() });
    const activation = {
      skillId: '00000000-0000-4000-8000-000000000123',
      name: 'notes',
      contentHash: 'accepted',
      origin: 'automatic' as const,
    };
    const loadPart = (
      id: string,
      toolRef: Extract<AgentMessagePart, { type: 'dynamic-tool' }>['toolRef'],
    ) =>
      ({
        id,
        type: 'dynamic-tool',
        toolCallId: id,
        toolRef,
        toolName: 'load_skill',
        title: 'Load Skill',
        state: 'output-available',
        input: { skill_id: activation.skillId },
        output: { value: { status: 'ok', activation }, artifacts: [] },
      }) as AgentMessagePart;
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [
        {
          id: 'input-0',
          type: 'text',
          text: 'Continue',
          state: 'done',
          skillSelections: [{ ...activation, origin: 'explicit' }],
        },
      ],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: reserved.assistantMessage.id,
      status: 'success',
      parts: [
        loadPart('builtin', { source: 'builtin', capabilityId: 'load_skill' }),
        loadPart('mcp', { source: 'mcp', serverId: 'server', rawToolName: 'load_skill' }),
        { id: 'text', type: 'text', state: 'done', text: JSON.stringify(activation) },
      ],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });

    await expect(store.loadSkillActivations(session.id)).resolves.toEqual([
      { messageId: reserved.userMessage.id, activation: { ...activation, origin: 'explicit' } },
      { messageId: reserved.assistantMessage.id, activation },
    ]);
  });

  test('deletes a deep message chain and its search entries while preserving an independent fork', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const session = await harness.createEmptySession({ agentId: await harness.makeAgentId() });
    const first = await settleTurn(store, session.id, 'Retained prefix');
    const fork = await store.forkSession({
      sessionId: session.id,
      fromMessageId: first.assistantMessage.id,
    });
    if (fork.status !== 'forked') throw new Error('Expected a fork.');
    const insert = raw.prepare(`INSERT INTO agent_session_message
      (id, session_id, parent_id, turn_id, role, data, status, searchable_text, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'success', 'deepdelete', ?, ?)`);
    let parentId = first.assistantMessage.id;
    for (let index = 0; index < 1100; index++) {
      const id = uuidv7();
      insert.run(
        id,
        session.id,
        parentId,
        `deep-turn-${Math.floor(index / 2)}`,
        index % 2 === 0 ? 'user' : 'assistant',
        '{}',
        index,
        index,
      );
      replaceMessageParts(raw, id, [
        { id: 'text', type: 'text', text: 'deepdelete', state: 'done' },
      ]);
      parentId = id;
    }
    // Query the posting directly so a stale entry cannot disappear behind a content-table join.
    const matches = () =>
      raw
        .prepare(
          "SELECT count(*) AS count FROM agent_session_message_fts WHERE agent_session_message_fts MATCH 'eep'",
        )
        .get();
    expect(matches()).toEqual({ count: 1100 });

    expect(await store.deleteSession(session.id)).toBe(true);
    expect(await store.getSession(session.id)).toBeNull();
    expect(matches()).toEqual({ count: 0 });
    expect(await store.getSession(fork.session.id)).toMatchObject({
      forkedFromSessionId: null,
      forkBoundaryMessageId: null,
    });
    expect(await store.listMessages(fork.session.id)).toHaveLength(2);
    expect(raw.prepare('SELECT count(*) AS count FROM agent_session_message').get()).toEqual({
      count: 2,
    });
    expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  test('keeps Runtime replay strict when a stored part is unsupported', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input', type: 'text', text: 'Hello', state: 'done' }],
    });
    replaceMessageParts(raw, reserved.userMessage.id, [{ id: 'future', type: 'future' }]);
    await expect(store.loadRuntimeTurnContext(session.id, null)).rejects.toThrow();
  });

  test('finalization preserves ledger counts even when Runtime usage includes extra tokens', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input', type: 'text', text: 'Hello', state: 'done' }],
    });
    const stats = { inputTokens: 0, totalTokens: 5, requestCount: 1 };
    raw
      .prepare('UPDATE agent_session_message SET stats = ? WHERE id = ?')
      .run(JSON.stringify(stats), reserved.assistantMessage.id);
    const finalized = await store.finalizeAssistantMessage({
      assistantMessageId: reserved.assistantMessage.id,
      status: 'cancelled',
      parts: [],
      usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
      error: { code: 'CANCELLED', message: 'Stopped', retryable: false },
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    expect(finalized.stats).toMatchObject(stats);
    expect(finalized.stats).not.toHaveProperty('outputTokens');
    expect(finalized).not.toHaveProperty('usage');
  });

  test('publishes a committed automatic title without an active session observer', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    const notices: unknown[] = [];
    const unsubscribe = subscribeDataApiChanges((paths) => {
      notices.push({
        paths,
        inTransaction: raw.isTransaction,
        row: raw.prepare('SELECT name FROM agent_session WHERE id = ?').get(session.id),
      });
    });
    try {
      await store.autoRenameSession(session.id, '', 'Background title');
      expect(notices).toEqual([
        {
          paths: [
            '/agent-sessions',
            `/agent-sessions/${session.id}`,
            `/agents/${agentId}/sessions`,
          ],
          inTransaction: false,
          row: { name: 'Background title' },
        },
      ]);
      await store.autoRenameSession(session.id, '', 'Stale title');
      expect(notices).toHaveLength(1);
      await store.renameSession(session.id, 'Manual title');
      notices.length = 0;
      await store.autoRenameSession(session.id, 'Manual title', 'Unwanted title');
      expect(notices).toEqual([]);
    } finally {
      unsubscribe();
    }
  });

  test('publishes background completion activity after commit and skips failed writes', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'Hello.', state: 'done' }],
    });
    const completedAt = Date.now() + 1_000;
    const notices: unknown[] = [];
    const unsubscribe = subscribeDataApiChanges((paths) => {
      notices.push({
        paths,
        inTransaction: raw.isTransaction,
        row: raw.prepare('SELECT last_activity_at FROM agent_session WHERE id = ?').get(session.id),
      });
    });
    const finalization = {
      assistantMessageId: reserved.assistantMessage.id,
      status: 'success' as const,
      parts: [],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming(completedAt) },
    };
    try {
      await store.finalizeAssistantMessage(finalization);
      expect(notices).toEqual([
        {
          paths: [
            '/agent-sessions',
            `/agent-sessions/${session.id}`,
            `/agents/${agentId}/sessions`,
          ],
          inTransaction: false,
          row: { last_activity_at: completedAt },
        },
      ]);
      await expect(
        store.finalizeAssistantMessage({
          ...finalization,
          assistantMessageId: uuidv7(),
        }),
      ).rejects.toThrow();
      expect(notices).toHaveLength(1);
    } finally {
      unsubscribe();
    }
  });

  test('rolls back the Session when its initial message reservation fails', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();

    await expect(
      store.reserveInitialSubmission({
        sessionId: uuidv7(),
        ...messageIds(),
        ...RESERVATION_FACTS,
        agentId,
        modelId: 'missing-provider::missing-model',
        userParts: [{ id: 'input-0', type: 'text', text: 'Hello.', state: 'done' }],
      }),
    ).rejects.toThrow();

    expect(
      raw.prepare('SELECT COUNT(*) AS count FROM agent_session').get() as { count: number },
    ).toEqual({ count: 0 });
  });

  test('persists queued follow-ups beside the current pending answer', async () => {
    const { store } = harness;
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    for (const text of ['one', 'two'])
      await store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: session.id,
        userParts: [{ id: 'input', type: 'text', text, state: 'done' }],
      });
    expect(
      (await store.listMessages(session.id)).map(({ role, status }) => [role, status]),
    ).toEqual([
      ['user', 'success'],
      ['assistant', 'pending'],
      ['user', 'success'],
      ['assistant', 'pending'],
    ]);
    expect(await store.listUnsettledAssistantMessages()).toHaveLength(2);
  });

  test('FTS triggers index text parts on insert and settle', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'quantum sailboat', state: 'done' }],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: reserved.assistantMessage.id,
      status: 'success',
      parts: [
        { id: 'r-1', type: 'reasoning', text: 'hidden reasoning', state: 'done' },
        { id: 't-1', type: 'text', text: 'emerald harbor', state: 'done' },
      ],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });

    expect(indexedMessageIds(raw, 'sailboat')).toEqual([reserved.userMessage.id]);
    expect(indexedMessageIds(raw, 'harbor')).toEqual([reserved.assistantMessage.id]);
    // Reasoning stays out of the search index by design.
    expect(indexedMessageIds(raw, 'hidden')).toEqual([]);
  });

  test('FTS indexes streamed text once, when the row settles', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    const streamingParts = [
      { id: 't-1', type: 'text', text: 'emerald harbor', state: 'streaming' },
    ] as const;

    const finalized = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'first', state: 'done' }],
    });
    const writeStreamingRow = (id: string, parts: readonly unknown[]) => {
      raw.prepare("UPDATE agent_session_message SET status = 'streaming' WHERE id = ?").run(id);
      replaceMessageParts(raw, id, parts);
    };
    writeStreamingRow(finalized.assistantMessage.id, streamingParts);
    // An unsettled snapshot is skipped by the update trigger.
    expect(indexedMessageIds(raw, 'harbor')).toEqual([]);
    await store.finalizeAssistantMessage({
      assistantMessageId: finalized.assistantMessage.id,
      status: 'success',
      parts: [{ id: 't-1', type: 'text', text: 'emerald harbor', state: 'done' }],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    expect(indexedMessageIds(raw, 'harbor')).toEqual([finalized.assistantMessage.id]);

    // An interrupted settlement indexes the same way.
    const interrupted = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-1', type: 'text', text: 'second', state: 'done' }],
    });
    writeStreamingRow(interrupted.assistantMessage.id, [
      { id: 't-2', type: 'text', text: 'violet lantern', state: 'streaming' },
    ]);
    expect(indexedMessageIds(raw, 'lantern')).toEqual([]);
    await store.finalizeAssistantMessage({
      assistantMessageId: interrupted.assistantMessage.id,
      status: 'interrupted',
      parts: [{ id: 't-2', type: 'text', text: 'violet lantern', state: 'done' }],
      usage: null,
      error: INTERRUPTED,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    expect(indexedMessageIds(raw, 'lantern')).toEqual([interrupted.assistantMessage.id]);
    // The earlier settled row keeps a single index entry.
    expect(indexedMessageIds(raw, 'harbor')).toEqual([finalized.assistantMessage.id]);
  });

  test('deleting a turn drops its rows from the search index and rewinds Session activity', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    const kept = await settleTurn(store, session.id, 'quantum sailboat');
    const readActivity = () =>
      (
        raw
          .prepare('SELECT last_activity_at AS lastActivityAt FROM agent_session WHERE id = ?')
          .get(session.id) as { lastActivityAt: number }
      ).lastActivityAt;
    const keptActivity = readActivity();
    const removed = await settleTurn(store, session.id, 'emerald harbor');
    expect(readActivity()).toBeGreaterThan(keptActivity);

    expect(indexedMessageIds(raw, 'emerald')).toContain(removed.userMessage.id);

    await store.deleteTurn({ sessionId: session.id, turnId: removed.turnId });

    // The AFTER DELETE trigger keeps FTS consistent without an explicit reindex.
    expect(indexedMessageIds(raw, 'emerald')).toEqual([]);
    expect(indexedMessageIds(raw, 'quantum')).toContain(kept.userMessage.id);
    // Activity rewinds to the newest surviving row: a deleted turn is not
    // activity, and Session list ordering is recency.
    expect(readActivity()).toBe(keptActivity);
  });

  test('deletion uses surviving completion times when parallel answers finish out of order', async () => {
    const { store } = harness;
    const baseTime = 2_000_000_000_000;
    jest.useFakeTimers({ now: baseTime });
    try {
      const session = await harness.createEmptySession({ agentId: await harness.makeAgentId() });
      const older = await settleTurn(store, session.id, 'Earlier question');
      jest.setSystemTime(baseTime + 100);
      const parallel = await store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId: session.id,
        userParts: [{ id: 'question', type: 'text', text: 'Compare', state: 'done' }],
        additionalReplies: [{ assistantMessageId: uuidv7(), ...RESERVATION_FACTS }],
      });
      const [second] = parallel.additionalAssistantMessages;
      for (const { assistantMessageId, completedAt } of [
        { assistantMessageId: second!.id, completedAt: baseTime + 200 },
        { assistantMessageId: parallel.assistantMessage.id, completedAt: baseTime + 300 },
      ]) {
        jest.setSystemTime(completedAt);
        await store.finalizeAssistantMessage({
          assistantMessageId,
          status: 'success',
          parts: [],
          usage: null,
          error: null,
          contextCheckpoint: null,
          runtimeStats: { runtimeTiming: terminalTiming() },
        });
      }
      const readActivity = () =>
        (
          harness.raw
            .prepare('SELECT last_activity_at AS lastActivityAt FROM agent_session WHERE id = ?')
            .get(session.id) as { lastActivityAt: number }
        ).lastActivityAt;
      expect(readActivity()).toBe(baseTime + 300);

      await store.deleteTurn({ sessionId: session.id, turnId: older.turnId });

      expect(readActivity()).toBe(baseTime + 300);
      expect(
        (await store.listTurnMessages(session.id, parallel.turnId)).map((row) => row.id),
      ).toEqual([parallel.userMessage.id, parallel.assistantMessage.id, second!.id]);

      await store.deleteTurn({
        sessionId: session.id,
        turnId: parallel.turnId,
        messageId: parallel.assistantMessage.id,
      });

      expect(readActivity()).toBe(baseTime + 200);
    } finally {
      jest.useRealTimers();
    }
  });

  test('publishes the complete fork after commit and skips rejected forks', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const source = await harness.createEmptySession({ agentId });
    const anchor = await settleTurn(store, source.id, 'Fork this answer');
    const notices: unknown[] = [];
    const unsubscribe = subscribeDataApiChanges((paths) => {
      notices.push({
        paths,
        inTransaction: raw.isTransaction,
        rows: raw
          .prepare(
            `SELECT s.id, s.active_node_id AS activeNodeId, COUNT(m.id) AS messageCount
             FROM agent_session s JOIN agent_session_message m ON m.session_id = s.id
             WHERE s.forked_from_session_id = ? GROUP BY s.id`,
          )
          .all(source.id),
      });
    });
    try {
      const result = await store.forkSession({
        sessionId: source.id,
        fromMessageId: anchor.assistantMessage.id,
      });
      expect(result.status).toBe('forked');
      if (result.status !== 'forked') throw new Error('expected fork');
      expect(notices).toEqual([
        {
          paths: [
            '/agent-sessions',
            `/agent-sessions/${result.session.id}`,
            `/agent-sessions/${source.id}`,
            `/agents/${result.session.agentId}/sessions`,
          ],
          inTransaction: false,
          rows: [
            {
              id: result.session.id,
              activeNodeId: result.session.forkBoundaryMessageId,
              messageCount: 2,
            },
          ],
        },
      ]);
      await expect(
        store.forkSession({ sessionId: source.id, fromMessageId: uuidv7() }),
      ).resolves.toEqual({ status: 'message-not-found' });
      await expect(
        store.forkSession({ sessionId: uuidv7(), fromMessageId: anchor.assistantMessage.id }),
      ).resolves.toEqual({ status: 'session-not-found' });
      expect(notices).toHaveLength(1);
    } finally {
      unsubscribe();
    }
  });

  test('a fork indexes its copied rows and outlives the source it cites', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const source = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: source.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'quantum sailboat', state: 'done' }],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: reserved.assistantMessage.id,
      status: 'success',
      parts: [{ id: 't-1', type: 'text', text: 'emerald harbor', state: 'done' }],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });

    // Model a historical fork point whose source Session has newer activity.
    const anchorCompletedAt = 10_000;
    raw.prepare('UPDATE agent_session_message SET stats = ? WHERE id = ?').run(
      JSON.stringify({
        runtimeTiming: { startedAt: 5_000, completedAt: anchorCompletedAt, spans: [] },
      }),
      reserved.assistantMessage.id,
    );
    raw
      .prepare('UPDATE agent_session SET last_activity_at = ? WHERE id = ?')
      .run(20_000, source.id);

    const result = await store.forkSession({
      sessionId: source.id,
      fromMessageId: reserved.assistantMessage.id,
    });
    expect(result.status).toBe('forked');
    if (result.status !== 'forked') return;

    const forkTimestamps = raw
      .prepare(
        'SELECT last_activity_at AS lastActivityAt, updated_at AS updatedAt FROM agent_session WHERE id = ?',
      )
      .get(result.session.id) as { lastActivityAt: number; updatedAt: number };
    expect(forkTimestamps.lastActivityAt).toBe(anchorCompletedAt);
    expect(forkTimestamps.updatedAt).toBeGreaterThan(anchorCompletedAt);

    // The AFTER INSERT trigger has to run for every row the copy writes, not
    // just the first: fts_rowid is assigned as MAX+1 per insert.
    const matches = raw
      .prepare(
        `SELECT m.session_id AS sessionId FROM agent_session_message m
         JOIN agent_session_message_fts fts ON m.fts_rowid = fts.rowid
         WHERE fts.searchable_text LIKE ?
         ORDER BY m.created_at, m.id`,
      )
      .all('%harbor%') as { sessionId: string }[];
    expect(matches.map((row) => row.sessionId).sort()).toEqual(
      [source.id, result.session.id].sort(),
    );
    expect(
      (
        raw
          .prepare('SELECT COUNT(DISTINCT fts_rowid) AS count FROM agent_session_message')
          .get() as {
          count: number;
        }
      ).count,
    ).toBe(4);

    const copiedAssistant = (await store.listMessages(result.session.id))[1];
    if (!copiedAssistant) throw new Error('fork should copy the assistant anchor');
    const recursive = await store.forkSession({
      sessionId: result.session.id,
      fromMessageId: copiedAssistant.id,
    });
    expect(recursive.status).toBe('forked');
    if (recursive.status !== 'forked') return;
    const recursiveFork = raw
      .prepare('SELECT last_activity_at AS lastActivityAt FROM agent_session WHERE id = ?')
      .get(recursive.session.id) as { lastActivityAt: number };
    expect(recursiveFork.lastActivityAt).toBe(anchorCompletedAt);

    // Deleting the source drops the lineage claim and never deletes the fork itself.
    expect(await store.deleteSession(source.id)).toBe(true);
    expect(await store.getSession(result.session.id)).toEqual(
      expect.objectContaining({
        forkBoundaryMessageId: null,
        forkedFromSessionId: null,
        id: result.session.id,
      }),
    );
    expect(await store.listMessages(result.session.id)).toHaveLength(2);
  });

  test('normal finalization advances message and Session activity together', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'x', state: 'done' }],
    });

    const runtimeTiming = terminalTiming();
    const finalized = await store.finalizeAssistantMessage({
      assistantMessageId: reserved.assistantMessage.id,
      status: 'success',
      parts: [],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming },
    });

    const activity = raw
      .prepare(
        `SELECT session.last_activity_at AS lastActivityAt, message.stats,
                message.updated_at AS messageUpdatedAt
         FROM agent_session AS session
         JOIN agent_session_message AS message ON message.session_id = session.id
         WHERE session.id = ? AND message.id = ?`,
      )
      .get(session.id, finalized.id) as {
      lastActivityAt: number;
      stats: string;
      messageUpdatedAt: number;
    };
    expect(activity.lastActivityAt).toBe(runtimeTiming.completedAt);
    expect(JSON.parse(activity.stats)).toEqual({ runtimeTiming });
    expect(activity.messageUpdatedAt).toBe(Date.parse(finalized.updatedAt));
  });

  test('forking an interrupted answer without timing keeps its reservation activity', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'x', state: 'done' }],
    });
    // Releases before Pi Durable interrupted rows at startup without recording timing.
    raw
      .prepare("UPDATE agent_session_message SET status = 'interrupted', error = ? WHERE id = ?")
      .run(JSON.stringify(INTERRUPTED), reserved.assistantMessage.id);

    const result = await store.forkSession({
      sessionId: session.id,
      fromMessageId: reserved.assistantMessage.id,
    });
    expect(result.status).toBe('forked');
    if (result.status !== 'forked') return;

    const forkRow = raw
      .prepare(
        `SELECT fork.last_activity_at AS lastActivityAt,
                source.created_at AS sourceCreatedAt, source.stats
         FROM agent_session AS fork
         JOIN agent_session_message AS source ON source.id = ?
         WHERE fork.id = ?`,
      )
      .get(reserved.assistantMessage.id, result.session.id) as {
      lastActivityAt: number;
      sourceCreatedAt: number;
      stats: string | null;
    };
    expect(forkRow.lastActivityAt).toBe(forkRow.sourceCreatedAt);
    expect(forkRow.stats).toBeNull();
    // Still the reservation stamp: a timed settlement would have advanced it
    // past the row's own insert time.
    expect(forkRow.sourceCreatedAt).toBe(Date.parse(reserved.assistantMessage.createdAt));
  });

  test('returns a corrupt checkpoint candidate for Host-side classification', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'x', state: 'done' }],
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: reserved.assistantMessage.id,
      status: 'success',
      parts: [],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    raw
      .prepare('UPDATE agent_session_message SET context_checkpoint = ? WHERE id = ?')
      .run('not-json', reserved.assistantMessage.id);

    await expect(store.getLatestContextCheckpoint(session.id)).resolves.toEqual({
      assistantMessageId: reserved.assistantMessage.id,
      checkpoint: 'not-json',
    });
    // The Host then replays full history, which must not decode the rejected checkpoint.
    await expect(store.loadRuntimeTurnContext(session.id, null)).resolves.toMatchObject({
      anchorFound: true,
      history: [{ id: reserved.userMessage.id }, { id: reserved.assistantMessage.id }],
    });
    await expect(
      store.forkSession({ sessionId: session.id, fromMessageId: reserved.assistantMessage.id }),
    ).resolves.toMatchObject({ status: 'forked' });
  });

  test('keeps the inference snapshot after its selected model is deleted', async () => {
    const { store, raw } = harness;
    if (!raw) throw new Error('sqlite harness provides raw access');
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input-0', type: 'text', text: 'Remember the model.', state: 'done' }],
    });

    raw.prepare("DELETE FROM user_provider WHERE provider_id = 'mock-provider'").run();

    const assistant = (await store.listMessages(session.id))[1];
    expect(assistant?.modelId).toBeNull();
    expect(assistant?.inferenceSnapshot).toEqual(reserved.assistantMessage.inferenceSnapshot);
  });
});

function indexedMessageIds(raw: DatabaseSync, term: string) {
  return raw
    .prepare(
      `SELECT m.id FROM agent_session_message m
       JOIN agent_session_message_fts fts ON m.fts_rowid = fts.rowid
       WHERE fts.searchable_text LIKE ?`,
    )
    .all(`%${term}%`)
    .map((row) => row.id);
}

function messageIds() {
  return { userMessageId: uuidv7(), assistantMessageId: uuidv7() };
}

/** One complete submission, settled, so turn-level assertions have a subject. */
async function settleTurn(
  store: AgentSessionStore,
  sessionId: string,
  text: string,
  contextCheckpoint: FinalizeAssistantMessageInput['contextCheckpoint'] = null,
) {
  const reserved = await store.reserveSubmission({
    ...messageIds(),
    ...RESERVATION_FACTS,
    sessionId,
    userParts: [{ id: 'input-0', type: 'text', text, state: 'done' }],
  });
  await store.finalizeAssistantMessage({
    assistantMessageId: reserved.assistantMessage.id,
    status: 'success',
    parts: [{ id: 'text-1', type: 'text', text: `re: ${text}`, state: 'done' }],
    usage: null,
    error: null,
    contextCheckpoint,
    runtimeStats: { runtimeTiming: terminalTiming() },
  });
  return reserved;
}

describe('SQLite message-owned translations', () => {
  let harness: StoreHarness;
  beforeEach(() => {
    harness = makeSqliteHarness();
  });
  afterEach(() => harness.cleanup());

  async function translatedAnswer() {
    const agentId = await harness.makeAgentId();
    const session = await harness.createEmptySession({ agentId });
    const input = {
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId: session.id,
      userParts: [{ id: 'input', type: 'text' as const, text: 'Question', state: 'done' as const }],
    };
    await harness.store.reserveSubmission(input);
    const finalization: FinalizeAssistantMessageInput = {
      assistantMessageId: input.assistantMessageId,
      status: 'success',
      parts: [{ id: 'answer', type: 'text', text: 'Original', state: 'done' }],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    };
    await harness.store.finalizeAssistantMessage(finalization);
    const translations = {
      sourceHash: sha256HexOfText('Original'),
      results: {
        'zh-CN': { content: '中文译文', createdAt: 1 },
        'fr-FR': { content: 'Traduction', createdAt: 2 },
      },
    };
    harness
      .raw!.prepare(
        "UPDATE agent_session_message SET data = json_set(data, '$.translations', json(?)) WHERE id = ?",
      )
      .run(JSON.stringify(translations), input.assistantMessageId);
    return { input, finalization, translations };
  }

  test.each(['Original', 'Changed'])(
    'reuses translations only when the retried source finishes as %s',
    async (text) => {
      const { input, finalization, translations } = await translatedAnswer();
      const retry = await harness.store.reserveRetry({ ...input, assistantParts: [] });
      expect(retry.assistantMessage.translations).toEqual(translations);
      const final = await harness.store.finalizeAssistantMessage({
        ...finalization,
        turnId: retry.turnId,
        parts: [
          { id: 'new-reasoning', type: 'reasoning', text: 'Different reasoning', state: 'done' },
          { id: 'new-answer', type: 'text', text, state: 'done' },
        ],
      });
      expect(final.translations).toEqual(text === 'Original' ? translations : undefined);
      const saved = (await harness.store.listMessages(input.sessionId)).at(-1);
      expect(saved?.translations).toEqual(final.translations);
      expect(saved?.parts).toEqual(final.parts);
    },
  );

  test('copies translations with a fork and removes them with their owning message', async () => {
    const { input, translations } = await translatedAnswer();
    const result = await harness.store.forkSession({
      sessionId: input.sessionId,
      fromMessageId: input.assistantMessageId,
    });
    expect(result.status).toBe('forked');
    if (result.status !== 'forked') throw new Error('Expected a fork');
    const copied = (await harness.store.listMessages(result.session.id)).at(-1);
    expect(copied?.id).not.toBe(input.assistantMessageId);
    expect(copied?.translations).toEqual(translations);
    await harness.store.deleteSession(input.sessionId);
    expect((await harness.store.listMessages(result.session.id)).at(-1)?.translations).toEqual(
      translations,
    );
    await harness.store.deleteSession(result.session.id);
    expect(
      harness.raw!.prepare('SELECT count(*) AS count FROM agent_session_message').get(),
    ).toEqual({ count: 0 });
  });
});

describe('SqliteAgentSessionStore message tree', () => {
  const makeHarness = makeSqliteHarness;
  let harness: StoreHarness;
  let store: AgentSessionStore;
  let sessionId: string;

  beforeEach(async () => {
    harness = makeHarness();
    store = harness.store;
    sessionId = (await harness.createEmptySession({ agentId: await harness.makeAgentId() })).id;
  });

  afterEach(() => {
    harness.cleanup();
  });

  const ids = async (through?: string | null) =>
    (await store.listMessages(sessionId, through)).map((message) => message.id);
  const activeNode = async () => (await store.getSession(sessionId))?.activeNodeId;
  async function settle(assistantMessageId: string) {
    await store.finalizeAssistantMessage({
      assistantMessageId,
      status: 'success',
      parts: [],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
  }

  test('reserves one question with every parallel answer in a group and selects the first', async () => {
    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId,
      userParts: [{ id: 'q', type: 'text', text: 'Compare', state: 'done' }],
      additionalReplies: [{ assistantMessageId: uuidv7(), ...RESERVATION_FACTS }],
    });
    const [second] = reserved.additionalAssistantMessages;
    expect(reserved.assistantMessage).toMatchObject({
      parentId: reserved.userMessage.id,
      siblingsGroupId: 1,
      turnId: reserved.turnId,
    });
    expect(second).toMatchObject({
      parentId: reserved.userMessage.id,
      siblingsGroupId: 1,
      turnId: reserved.turnId,
    });
    expect(
      harness.raw
        .prepare(
          'SELECT id, pos, reply_id FROM agent_session_message WHERE session_id = ? ORDER BY pos',
        )
        .all(sessionId),
    ).toEqual([
      { id: reserved.userMessage.id, pos: 1, reply_id: null },
      { id: reserved.assistantMessage.id, pos: 2, reply_id: reserved.userMessage.id },
      { id: second.id, pos: 3, reply_id: reserved.userMessage.id },
    ]);
    expect(await activeNode()).toBe(reserved.assistantMessage.id);
    expect(await ids()).toEqual([reserved.userMessage.id, reserved.assistantMessage.id]);
    expect(await ids(second!.id)).toEqual([reserved.userMessage.id, second!.id]);
    await settle(reserved.assistantMessage.id);
    expect(await store.listTurnMessages(sessionId, reserved.turnId)).toEqual([
      expect.objectContaining({ id: reserved.userMessage.id, status: 'success' }),
      expect.objectContaining({ id: reserved.assistantMessage.id, status: 'success' }),
      expect.objectContaining({ id: second!.id, status: 'pending' }),
    ]);
    expect(await store.listTurnMessages(uuidv7(), reserved.turnId)).toEqual([]);
  });

  test('switching answers restores each answer’s own continuation', async () => {
    const first = await settleTurn(store, sessionId, 'Q1');
    const followUp = await settleTurn(store, sessionId, 'Q2');
    const sibling = await store.reserveAnswer({
      sessionId,
      userMessageId: first.userMessage.id,
      assistantMessageId: uuidv7(),
      ...RESERVATION_FACTS,
    });
    expect(
      harness.raw
        .prepare('SELECT pos, reply_id FROM agent_session_message WHERE id = ?')
        .get(sibling.assistantMessage.id),
    ).toEqual({ pos: 5, reply_id: first.userMessage.id });
    await settle(sibling.assistantMessage.id);
    expect(sibling.assistantMessage).toMatchObject({
      parentId: first.userMessage.id,
      turnId: first.turnId,
    });
    expect(await ids()).toEqual([first.userMessage.id, sibling.assistantMessage.id]);

    // B's own continuation, then back to A restores A's.
    const continued = await settleTurn(store, sessionId, 'Q2 for B');
    expect(continued.userMessage.parentId).toBe(sibling.assistantMessage.id);
    await store.selectMessage(sessionId, first.assistantMessage.id);
    expect(await activeNode()).toBe(followUp.assistantMessage.id);
    await store.selectMessage(sessionId, sibling.assistantMessage.id);
    expect(await activeNode()).toBe(continued.assistantMessage.id);
    // A message already on the selected branch keeps the current leaf.
    await store.selectMessage(sessionId, first.userMessage.id);
    expect(await activeNode()).toBe(continued.assistantMessage.id);
  });

  test('deletes two earlier turns by answer ID while preserving a regenerated leaf and its sibling', async () => {
    const turns = [];
    for (const question of ['Q1', 'Q2', 'Q3', 'Q4']) {
      turns.push(await settleTurn(store, sessionId, question));
    }
    const latest = turns[3]!;
    const regenerated = await store.reserveAnswer({
      sessionId,
      userMessageId: latest.userMessage.id,
      assistantMessageId: uuidv7(),
      ...RESERVATION_FACTS,
    });
    await settle(regenerated.assistantMessage.id);

    for (const index of [0, 1]) {
      const { turnId, userMessage, assistantMessage } = turns[index]!;
      expect(await store.deleteTurn({ sessionId, turnId, messageId: assistantMessage.id })).toEqual(
        {
          status: 'deleted',
          deletedMessageIds: [userMessage.id, assistantMessage.id],
        },
      );
      const expectedIds = [
        ...turns
          .slice(index + 1, -1)
          .flatMap((turn) => [turn.userMessage.id, turn.assistantMessage.id]),
        latest.userMessage.id,
        regenerated.assistantMessage.id,
      ];
      const remaining = await store.listMessages(sessionId);
      expect(remaining.map(({ id, parentId }) => [id, parentId])).toEqual(
        expectedIds.map((id, position) => [id, expectedIds[position - 1] ?? null]),
      );
      expect(await activeNode()).toBe(regenerated.assistantMessage.id);
      expect(
        (await store.listTurnMessages(sessionId, latest.turnId)).map(({ id, parentId }) => [
          id,
          parentId,
        ]),
      ).toEqual([
        [latest.userMessage.id, expectedIds.at(-3)],
        [latest.assistantMessage.id, latest.userMessage.id],
        [regenerated.assistantMessage.id, latest.userMessage.id],
      ]);
    }
  });

  test('rejects an answer ID paired with a different turn without changing the transcript', async () => {
    const first = await settleTurn(store, sessionId, 'Q1');
    const second = await settleTurn(store, sessionId, 'Q2');
    const rows = await store.listMessages(sessionId);
    const session = await store.getSession(sessionId);
    const revision = await store.getRuntimeRevision(sessionId);

    await expect(
      store.deleteTurn({
        sessionId,
        turnId: first.turnId,
        messageId: second.assistantMessage.id,
      }),
    ).resolves.toEqual({ status: 'turn-not-found' });
    await expect(store.listMessages(sessionId)).resolves.toEqual(rows);
    await expect(store.getSession(sessionId)).resolves.toEqual(session);
    await expect(store.getRuntimeRevision(sessionId)).resolves.toBe(revision);
  });

  test('deletes only the selected answer subtree while retaining the question, siblings and independent forks', async () => {
    const first = await settleTurn(store, sessionId, 'Shared question');
    const kept = await settleTurn(store, sessionId, 'Follow-up on A');
    const sibling = await store.reserveAnswer({
      sessionId,
      userMessageId: first.userMessage.id,
      assistantMessageId: uuidv7(),
      ...RESERVATION_FACTS,
    });
    await settle(sibling.assistantMessage.id);
    const followUp = await settleTurn(store, sessionId, 'Follow-up on B');
    const nested = await store.reserveAnswer({
      sessionId,
      userMessageId: followUp.userMessage.id,
      assistantMessageId: uuidv7(),
      ...RESERVATION_FACTS,
    });
    await settle(nested.assistantMessage.id);
    const fork = await store.forkSession({ sessionId, fromMessageId: nested.assistantMessage.id });
    if (fork.status !== 'forked') throw new Error('Expected a fork');

    const result = await store.deleteTurn({
      sessionId,
      turnId: first.turnId,
      messageId: sibling.assistantMessage.id,
    });
    expect(result).toEqual({
      status: 'deleted',
      branchDeleted: true,
      deletedMessageIds: expect.arrayContaining([
        sibling.assistantMessage.id,
        followUp.userMessage.id,
        followUp.assistantMessage.id,
        nested.assistantMessage.id,
      ]),
    });
    expect(await ids()).toEqual([
      first.userMessage.id,
      first.assistantMessage.id,
      kept.userMessage.id,
      kept.assistantMessage.id,
    ]);
    expect(await activeNode()).toBe(kept.assistantMessage.id);
    expect(await store.getMessage(sessionId, sibling.assistantMessage.id)).toBeNull();
    expect(await store.listMessages(fork.session.id)).toHaveLength(4);
  });

  test('continues from an earlier answer without dropping its existing continuation', async () => {
    const first = await settleTurn(store, sessionId, 'Q1');
    const later = await settleTurn(store, sessionId, 'Q2');
    const branch = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId,
      parentMessageId: first.assistantMessage.id,
      userParts: [{ id: 'q', type: 'text', text: 'Q2 again', state: 'done' }],
    });
    expect(await ids()).toEqual([
      first.userMessage.id,
      first.assistantMessage.id,
      branch.userMessage.id,
      branch.assistantMessage.id,
    ]);
    expect(await ids(later.assistantMessage.id)).toEqual([
      first.userMessage.id,
      first.assistantMessage.id,
      later.userMessage.id,
      later.assistantMessage.id,
    ]);
    expect(await store.hasChildren(sessionId, first.assistantMessage.id)).toBe(true);
  });

  test('reserving an edit adds a sibling question and selects its own answer', async () => {
    const first = await settleTurn(store, sessionId, 'Q1');
    const later = await settleTurn(store, sessionId, 'Q2');
    const edited = await store.reserveSubmission({
      sessionId,
      parentMessageId: first.userMessage.parentId,
      userMessageId: uuidv7(),
      assistantMessageId: uuidv7(),
      ...RESERVATION_FACTS,
      userParts: [{ id: 'input-0', type: 'text', text: 'Q1, edited', state: 'done' }],
    });
    // The edited question keeps its own answers and the later exchange: the edit
    // is a sibling question under the same parent, not a replacement branch.
    expect(edited.userMessage.parentId).toBe(first.userMessage.parentId);
    expect(edited.assistantMessage).toMatchObject({
      parentId: edited.userMessage.id,
      siblingsGroupId: 0,
      turnId: edited.turnId,
      status: 'pending',
    });
    expect(edited.turnId).not.toBe(first.turnId);
    expect(await activeNode()).toBe(edited.assistantMessage.id);
    // The transcript reads the edited branch from the selected leaf.
    expect(await ids()).toEqual([edited.userMessage.id, edited.assistantMessage.id]);
    expect(await ids(later.assistantMessage.id)).toEqual([
      first.userMessage.id,
      first.assistantMessage.id,
      later.userMessage.id,
      later.assistantMessage.id,
    ]);
    expect(
      (await store.listTurnMessages(sessionId, edited.turnId)).flatMap(
        (message) => `${message.id}:${message.status}`,
      ),
    ).toEqual([`${edited.userMessage.id}:success`, `${edited.assistantMessage.id}:pending`]);
    // The accumulated activity time still belongs to the edit.
    expect(await store.getSession(sessionId)).toMatchObject({
      activeNodeId: edited.assistantMessage.id,
    });
  });

  test('deleting a question removes all of its answers and keeps later questions on its parent', async () => {
    const first = await settleTurn(store, sessionId, 'Q1');
    const second = await settleTurn(store, sessionId, 'Q2');
    const sibling = await store.reserveAnswer({
      sessionId,
      userMessageId: second.userMessage.id,
      assistantMessageId: uuidv7(),
      ...RESERVATION_FACTS,
    });
    await settle(sibling.assistantMessage.id);
    await store.selectMessage(sessionId, second.assistantMessage.id);
    const third = await settleTurn(store, sessionId, 'Q3');

    const result = await store.deleteTurn({ sessionId, turnId: second.turnId });
    expect(result).toEqual({
      status: 'deleted',
      deletedMessageIds: expect.arrayContaining([
        second.userMessage.id,
        second.assistantMessage.id,
        sibling.assistantMessage.id,
      ]),
    });
    expect(await ids()).toEqual([
      first.userMessage.id,
      first.assistantMessage.id,
      third.userMessage.id,
      third.assistantMessage.id,
    ]);
  });

  test('deleting the selected branch selects the newest surviving leaf', async () => {
    const first = await settleTurn(store, sessionId, 'Q1');
    const second = await settleTurn(store, sessionId, 'Q2');
    await store.deleteTurn({
      sessionId,
      turnId: second.turnId,
      messageId: second.assistantMessage.id,
    });
    expect(await activeNode()).toBe(first.assistantMessage.id);
    await store.deleteTurn({ sessionId, turnId: first.turnId });
    expect(await activeNode()).toBeNull();
  });

  test('forks only the selected branch as one straight line', async () => {
    const first = await settleTurn(store, sessionId, 'Q1');
    await settleTurn(store, sessionId, 'Q2');
    const sibling = await store.reserveAnswer({
      sessionId,
      userMessageId: first.userMessage.id,
      assistantMessageId: uuidv7(),
      ...RESERVATION_FACTS,
    });
    await settle(sibling.assistantMessage.id);
    const fork = await store.forkSession({ sessionId, fromMessageId: sibling.assistantMessage.id });
    if (fork.status !== 'forked') throw new Error('Expected a fork.');
    const copied = await store.listMessages(fork.session.id);
    expect(copied.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(copied[0]?.parentId).toBeNull();
    expect(copied[1]?.parentId).toBe(copied[0]?.id);
    expect(copied[1]?.siblingsGroupId).toBe(0);
    expect(fork.session.activeNodeId).toBe(copied[1]?.id);
  });

  test('history readers follow the requested branch', async () => {
    const first = await settleTurn(store, sessionId, 'Q1');
    const second = await settleTurn(store, sessionId, 'Q2');
    const context = await store.loadRuntimeTurnContext(sessionId, null, first.assistantMessage.id);
    expect(context.history.map((message) => message.id)).toEqual([
      first.userMessage.id,
      first.assistantMessage.id,
    ]);
    const empty = await store.loadRuntimeTurnContext(sessionId, null, null);
    expect(empty).toMatchObject({ history: [], hasMessages: false });
    expect((await store.loadRuntimeTurnContext(sessionId, null)).history).toHaveLength(4);
    expect(await store.getMessage(sessionId, second.userMessage.id)).toMatchObject({
      parentId: first.assistantMessage.id,
    });
  });

  test('a split summary can only resume after the anchor on the requested path', async () => {
    const first = await settleTurn(store, sessionId, 'before');
    const anchor = await settleTurn(store, sessionId, 'anchor');
    const later = await settleTurn(store, sessionId, 'outside the requested history');
    for (const resumeTurnId of [first.turnId, anchor.turnId, later.turnId]) {
      const context = await store.loadRuntimeTurnContext(
        sessionId,
        anchor.turnId,
        anchor.assistantMessage.id,
        { resumeTurnId },
      );
      expect(context.anchorFound).toBe(false);
      expect(context.history.map((message) => message.id)).toEqual(
        await ids(anchor.assistantMessage.id),
      );
    }
  });

  test('file grants follow the requested prefix instead of later attachments', async () => {
    const turns = [];
    for (const fileEntryId of [INPUT_FILE_ID, ARTIFACT_FILE_ID]) {
      const reserved = await store.reserveSubmission({
        ...messageIds(),
        ...RESERVATION_FACTS,
        sessionId,
        userParts: [
          {
            id: 'file',
            type: 'file',
            fileEntryId,
            mediaType: 'text/plain',
            purpose: 'input-attachment',
          },
        ],
      });
      await settle(reserved.assistantMessage.id);
      turns.push(reserved);
    }
    expect(
      await store.listReferencedFileEntryIds(sessionId, turns[0]!.assistantMessage.id),
    ).toEqual([INPUT_FILE_ID]);
    expect(await store.listReferencedFileEntryIds(sessionId)).toEqual([
      INPUT_FILE_ID,
      ARTIFACT_FILE_ID,
    ]);
    expect(await store.listReferencedFileEntryIds(sessionId, null)).toEqual([]);
    expect(
      (await store.loadRuntimeTurnContext(sessionId, null, turns[0]!.assistantMessage.id))
        .referencedFileEntryIds,
    ).toEqual([INPUT_FILE_ID]);
    const withoutFiles = await store.loadRuntimeTurnContext(
      sessionId,
      null,
      turns[0]!.assistantMessage.id,
      { includeReferencedFiles: false },
    );
    expect(withoutFiles.referencedFileEntryIds).toEqual([]);
    expect(withoutFiles.hasMessages).toBe(true);
    expect(withoutFiles.history).toHaveLength(2);
  });

  test('loads long runtime history in bounded path batches without full-tree depth scans and honors abort', async () => {
    const turnCount = 40;
    const expectedIds: string[] = [];
    for (let index = 0; index < turnCount; index += 1) {
      const turn = await settleTurn(store, sessionId, `Question ${index}`);
      expectedIds.push(turn.userMessage.id, turn.assistantMessage.id);
    }

    const prepare = jest.spyOn(harness.raw!, 'prepare');
    try {
      const context = await store.loadRuntimeTurnContext(sessionId, null, undefined, {
        includeReferencedFiles: false,
      });
      expect(context.history.map((message) => message.id)).toEqual(expectedIds);
      expect(context.hasMessages).toBe(true);
      expect(context.referencedFileEntryIds).toEqual([]);
      expect(
        prepare.mock.calls.some(
          ([statement]) => typeof statement === 'string' && statement.includes('tree_depth'),
        ),
      ).toBe(false);
      const batchQueries = prepare.mock.calls.filter(
        ([statement]) => typeof statement === 'string' && statement.includes('AND message.id IN ('),
      );
      expect(batchQueries.length).toBeGreaterThanOrEqual(2);
    } finally {
      prepare.mockRestore();
    }

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      store.loadRuntimeTurnContext(sessionId, null, undefined, {
        includeReferencedFiles: false,
        signal: aborted.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  test('persists and clears session autoModelChoice and updates resolved model on finalizeAssistantMessage', async () => {
    const resolvedModelId = 'mock-provider::resolved-model' as const;
    harness.seedModel(resolvedModelId);

    expect(await store.getSessionAutoModelChoice?.(sessionId)).toBeNull();

    const choice = { identityKey: 'account-a', modelId: 'resolved-model', version: 'plan/p1/4' };

    const reserved = await store.reserveSubmission({
      ...messageIds(),
      ...RESERVATION_FACTS,
      sessionId,
      userParts: [{ id: 'input-auto', type: 'text', text: 'Auto question', state: 'done' }],
    });

    const updatedSnapshot: AgentInferenceSnapshotV1 = {
      ...INFERENCE_SNAPSHOT,
      model: {
        uniqueModelId: resolvedModelId,
        providerId: 'mock-provider',
        modelId: 'resolved-model',
        name: 'Resolved Model',
      },
    };
    const completion: FinalizeAssistantMessageInput = {
      assistantMessageId: reserved.assistantMessage.id,
      turnId: reserved.turnId,
      status: 'success',
      parts: [{ id: 'reply-auto', type: 'text', text: 'Resolved answer', state: 'done' }],
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
      modelId: resolvedModelId,
      inferenceSnapshot: updatedSnapshot,
    };
    harness.raw
      .exec(`CREATE TRIGGER reject_choice BEFORE UPDATE OF auto_model_choice ON agent_session
      BEGIN SELECT RAISE(ABORT, 'cannot set choice'); END;`);
    await expect(
      store.finalizeAssistantMessage({ ...completion, autoModelChoice: choice }),
    ).rejects.toThrow();
    expect(await store.getSessionAutoModelChoice?.(sessionId)).toBeNull();
    expect(await store.getMessage(sessionId, reserved.assistantMessage.id)).not.toMatchObject({
      status: 'success',
    });
    harness.raw.exec('DROP TRIGGER reject_choice');
    const finalized = await store.finalizeAssistantMessage({
      ...completion,
      autoModelChoice: choice,
    });
    expect(await store.getSessionAutoModelChoice?.(sessionId)).toEqual(choice);
    expect(finalized.modelId).toBe(resolvedModelId);
    expect(finalized.inferenceSnapshot).toEqual({
      status: 'supported',
      snapshot: updatedSnapshot,
    });

    await store.finalizeAssistantMessage(completion);
    expect(await store.getSessionAutoModelChoice?.(sessionId)).toEqual(choice);
    await store.finalizeAssistantMessage({ ...completion, autoModelChoice: null });
    expect(await store.getSessionAutoModelChoice?.(sessionId)).toBeNull();
  });

  test('clears only the withdrawn identity without changing session activity', async () => {
    // Verify shared clearAutoModelChoicesForIdentity helper directly against a migrated database.
    const helperSqlite = new DatabaseSync(':memory:');
    try {
      const { dbService } = createTestDb(helperSqlite);
      const now = Date.now();
      helperSqlite.exec(`
        INSERT INTO user_provider (provider_id, name, order_key, created_at, updated_at)
        VALUES ('mock-provider', 'Mock', 'a0', ${now}, ${now});
        INSERT INTO user_model (id, provider_id, model_id, name, preset_model_id, order_key, created_at, updated_at)
        VALUES ('mock-provider::resolved-model', 'mock-provider', 'resolved-model', 'Resolved', 'resolved-model', 'a0', ${now}, ${now});
        INSERT INTO agent (id, name, order_key, created_at, updated_at)
        VALUES ('a1', 'Agent', 'a0', ${now}, ${now});
        INSERT INTO agent_session (id, agent_id, name, auto_model_choice, last_activity_at, created_at, updated_at)
        VALUES ('s1', 'a1', 'Session', '${JSON.stringify({ identityKey: 'account-a', modelId: 'resolved-model', version: 'plan/p1/4' })}', ${now}, ${now}, ${now});
      `);
      await dbService.withWriteTx((tx) => clearAutoModelChoicesForIdentity(tx, 'account-b'));

      const preservedRow = helperSqlite
        .prepare(
          'SELECT auto_model_choice AS choice, updated_at AS updatedAt FROM agent_session WHERE id = ?',
        )
        .get('s1') as { choice: string | null; updatedAt: number };
      expect(preservedRow.choice).not.toBeNull();
      expect(preservedRow.updatedAt).toBe(now);

      await dbService.withWriteTx((tx) => clearAutoModelChoicesForIdentity(tx, 'account-a'));
      const row = helperSqlite
        .prepare(
          'SELECT auto_model_choice AS choice, updated_at AS updatedAt FROM agent_session WHERE id = ?',
        )
        .get('s1') as { choice: string | null; updatedAt: number };
      expect(row).toEqual({ choice: null, updatedAt: now });
    } finally {
      helperSqlite.close();
    }
  });

  test('subagents.findStart restores normalized delegation policy from settled receipt and fails closed without it', async () => {
    const childId = uuidv7();
    const callId = 'call-subagent-1';
    const turn = await store.reserveSubmission({
      sessionId,
      userMessageId: uuidv7(),
      assistantMessageId: uuidv7(),
      userParts: [{ id: uuidv7(), type: 'text', text: 'Delegate inspection', state: 'done' }],
      ...RESERVATION_FACTS,
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: turn.assistantMessage.id,
      turnId: turn.turnId,
      status: 'success',
      parts: [
        {
          id: uuidv7(),
          type: 'dynamic-tool',
          toolCallId: callId,
          toolName: 'subagent',
          title: 'Inspect report',
          toolRef: { source: 'meta', name: 'subagent' },
          state: 'output-available',
          // Raw model input may hold stringified booleans coerced by Pi before execution.
          input: {
            description: 'Inspect report',
            prompt: 'Inspect report',
            fork: 'true',
            read_only: 'true',
            file_entry_ids: [INPUT_FILE_ID],
            tools: ['inspect_office_file', 'read_office_content'],
          },
          output: {
            value: {
              id: childId,
              report: 'ok',
              delegation: {
                fork: true,
                readOnly: true,
                fileEntryIds: [INPUT_FILE_ID],
                primedTools: ['inspect_office_file', 'read_office_content'],
                inheritedFileEntryIds: [ARTIFACT_FILE_ID],
                inheritedSkillIds: ['skill-1'],
                inheritedWorkflowIds: ['plugin:feishu-1'],
              },
            },
            artifacts: [],
          },
        },
      ],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    await store.subagents!.create({
      id: childId,
      parentId: sessionId,
      originId: turn.assistantMessage.id,
      callId,
      description: 'Inspect report',
      modelId: MODEL_ID,
      fork: true,
      readOnly: true,
      fileEntryIds: [INPUT_FILE_ID],
      primedTools: ['inspect_office_file', 'read_office_content'],
      inheritedFileEntryIds: [ARTIFACT_FILE_ID],
      inheritedSkillIds: ['skill-1'],
      inheritedWorkflowIds: ['plugin:feishu-1'],
      runs: [
        {
          originId: turn.assistantMessage.id,
          callId,
          prompt: 'Inspect report',
          workspaceFolderId: null,
          userId: uuidv7(),
          answerId: uuidv7(),
          state: 'queued',
        },
      ],
    });

    const found = await store.subagents!.findStart(sessionId, childId, turn.assistantMessage.id);
    expect(found).toEqual({
      originId: turn.assistantMessage.id,
      callId,
      fork: true,
      readOnly: true,
      fileEntryIds: [INPUT_FILE_ID],
      primedTools: ['inspect_office_file', 'read_office_content'],
      inheritedFileEntryIds: [ARTIFACT_FILE_ID],
      inheritedSkillIds: ['skill-1'],
      inheritedWorkflowIds: ['plugin:feishu-1'],
    });

    // Missing canonical delegation record must fail closed rather than silently loosening read_only.
    const unverifiedChildId = uuidv7();
    const unverifiedCallId = 'call-subagent-missing-policy';
    const turn2 = await store.reserveSubmission({
      sessionId,
      parentMessageId: turn.assistantMessage.id,
      userMessageId: uuidv7(),
      assistantMessageId: uuidv7(),
      userParts: [{ id: uuidv7(), type: 'text', text: 'Legacy call', state: 'done' }],
      ...RESERVATION_FACTS,
    });
    await store.finalizeAssistantMessage({
      assistantMessageId: turn2.assistantMessage.id,
      turnId: turn2.turnId,
      status: 'success',
      parts: [
        {
          id: uuidv7(),
          type: 'dynamic-tool',
          toolCallId: unverifiedCallId,
          toolName: 'subagent',
          title: 'Missing policy',
          toolRef: { source: 'meta', name: 'subagent' },
          state: 'output-available',
          input: { description: 'Missing policy', prompt: 'Missing', read_only: true },
          output: { value: { id: unverifiedChildId, report: 'ok' }, artifacts: [] },
        },
      ],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: terminalTiming() },
    });
    await store.subagents!.create({
      id: unverifiedChildId,
      parentId: sessionId,
      originId: turn2.assistantMessage.id,
      callId: unverifiedCallId,
      description: 'Missing policy',
      modelId: MODEL_ID,
      fork: false,
      readOnly: true,
      fileEntryIds: [],
      primedTools: [],
      inheritedFileEntryIds: [],
      inheritedSkillIds: [],
      inheritedWorkflowIds: [],
      runs: [
        {
          originId: turn2.assistantMessage.id,
          callId: unverifiedCallId,
          prompt: 'Missing',
          workspaceFolderId: null,
          userId: uuidv7(),
          answerId: uuidv7(),
          state: 'queued',
        },
      ],
    });
    expect(
      await store.subagents!.findStart(sessionId, unverifiedChildId, turn2.assistantMessage.id),
    ).toBeUndefined();
  });
});
