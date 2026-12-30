import { DatabaseSync } from 'node:sqlite';

import type { AgentMessagePart } from '@/shared/contracts/agent';

import { createTestDb } from '../../__tests__/_testDb';
import {
  advanceAgentSessionPositionTx,
  writeAgentSessionMessagePartsByIdTx,
} from '../agentSessionMessageParts';
import {
  AgentSessionPartInvariantError,
  DEFER_TOOL_OUTPUT_BYTES,
  MessagePartBody,
} from '../MessagePartBody';

const owner = { sessionId: 'session', messageId: 'answer' };
const text = (id: string, value: string): AgentMessagePart => ({
  id,
  type: 'text',
  text: value,
  state: 'done',
});
const receipt = (id: string, value = '🧪'.repeat(DEFER_TOOL_OUTPUT_BYTES / 4)) =>
  ({
    id,
    type: 'dynamic-tool',
    toolCallId: `call-${id}`,
    toolRef: { source: 'builtin', capabilityId: 'run_js' },
    toolName: 'run_js',
    title: 'Run JS',
    state: 'output-available',
    output: { value, artifacts: [] },
  }) satisfies AgentMessagePart;

test('stores one raw oversized output and a compact reference bound to its part', () => {
  const part = receipt('receipt');
  const identity = { ...owner, id: 'storage-id', seq: 0 };
  const body = MessagePartBody.fromPart(identity, part);
  expect(body.storedPayload.length).toBeLessThan(1024);
  expect(JSON.parse(body.storedPayload)).toMatchObject({
    id: part.id,
    output: {
      $deferredToolResult: {
        ...owner,
        partId: identity.id,
        toolCallId: part.toolCallId,
        byteLength: expect.any(Number),
      },
    },
  });
  expect(body.offloadedOutputPayload).toBe(JSON.stringify(part.output));
  expect(MessagePartBody.fromStoredRow({ ...identity, ...body })).toEqual(body);
  const exempt = MessagePartBody.fromPart(identity, {
    ...part,
    toolRef: { source: 'builtin', capabilityId: 'load_skill' },
  });
  expect(exempt.offloadedOutputPayload).toBeNull();
  expect(JSON.parse(exempt.storedPayload).output).toEqual(part.output);
});

test('a large delegated failure keeps the task identity needed to match a later retry', () => {
  const value = { id: 'task-a', state: 'failed', error: 'x'.repeat(DEFER_TOOL_OUTPUT_BYTES) };
  const part = {
    ...receipt('receipt'),
    toolName: 'subagent',
    output: { value, artifacts: [] },
  };
  const identity = { ...owner, id: 'storage-id', seq: 0 };
  const body = MessagePartBody.fromPart(identity, {
    ...part,
    toolRef: { source: 'meta', name: 'subagent' },
  });
  expect(JSON.parse(body.storedPayload).output.summary).toMatchObject({
    id: value.id,
    state: 'failed',
  });
  const external = MessagePartBody.fromPart(identity, {
    ...part,
    toolRef: { source: 'mcp', serverId: 'server', rawToolName: 'subagent' },
  });
  expect(JSON.parse(external.storedPayload).output.summary).not.toHaveProperty('id');
});

test('rejects invalid identities, dual ownership, oversized inline output, and a foreign reference', () => {
  const identity = { ...owner, id: 'storage-id', seq: 0 };
  const part = receipt('receipt');
  const body = MessagePartBody.fromPart(identity, part);
  for (const invalid of [{ id: '' }, { seq: -1 }, { seq: 0.5 }]) {
    expect(() => MessagePartBody.fromPart({ ...identity, ...invalid }, part)).toThrow(
      expect.objectContaining({
        name: 'AgentSessionPartInvariantError',
        reason: 'invalid_part_identity',
      }),
    );
  }
  const row = { ...identity, type: part.type, storedPayload: JSON.stringify(part) };
  expect(() => MessagePartBody.fromStoredRow({ ...row, offloadedOutputPayload: null })).toThrow(
    expect.objectContaining({
      name: 'AgentSessionPartInvariantError',
      reason: 'inline_oversized_output',
      message: expect.stringMatching(/Oversized output is stored inline/),
    }),
  );
  expect(() =>
    MessagePartBody.fromStoredRow({
      ...row,
      storedPayload: JSON.stringify(receipt('receipt', 'inline')),
      offloadedOutputPayload: body.offloadedOutputPayload,
    }),
  ).toThrow(
    expect.objectContaining({
      name: 'AgentSessionPartInvariantError',
      reason: 'invalid_deferred_ownership',
    }),
  );
  expect(() =>
    MessagePartBody.fromStoredRow({ ...identity, ...body, sessionId: 'foreign' }),
  ).toThrow(
    expect.objectContaining({
      name: 'AgentSessionPartInvariantError',
      reason: 'invalid_deferred_ownership',
    }),
  );
  const cause = new Error('root');
  const empty = new AgentSessionPartInvariantError();
  expect(empty.name).toBe('AgentSessionPartInvariantError');
  expect(empty.reason).toBeUndefined();
  const chained = new AgentSessionPartInvariantError('failed', { cause });
  expect(chained.cause).toBe(cause);
  expect(chained.reason).toBeUndefined();
});

describe('transactional part and timeline writes', () => {
  let raw: DatabaseSync;
  let db: ReturnType<typeof createTestDb>['dbService'];

  beforeEach(() => {
    raw = new DatabaseSync(':memory:');
    ({ dbService: db } = createTestDb(raw));
    raw.exec(`
      INSERT INTO agent (id, name, order_key, created_at, updated_at)
        VALUES ('agent', 'Agent', 'a0', 1, 1);
      INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at)
        VALUES ('session', 'agent', 1, 1, 1), ('other-session', 'agent', 1, 1, 1);
      INSERT INTO agent_session_message (id, session_id, role, data, status, created_at, updated_at)
        VALUES ('answer', 'session', 'assistant', '{}', 'streaming', 1, 1),
               ('sibling', 'session', 'assistant', '{}', 'pending', 1, 1),
               ('other-answer', 'other-session', 'assistant', '{}', 'pending', 1, 1);
    `);
  });

  afterEach(() => raw.close());

  const write = (parts: AgentMessagePart[], timestampMs: number, replace?: boolean) =>
    db.withWriteTx((tx) =>
      writeAgentSessionMessagePartsByIdTx(tx, { ...owner, parts, timestampMs, replace }),
    );

  test.each([{ seqs: [0] }, { seqs: [0, 0] }, { seqs: [0, -1] }, { seqs: [0, 1.5] }])(
    'rejects invalid explicit part sequences $seqs',
    ({ seqs }) =>
      expect(
        db.withWriteTx((tx) =>
          writeAgentSessionMessagePartsByIdTx(tx, {
            ...owner,
            parts: [text('first', 'First'), text('second', 'Second')],
            timestampMs: 10,
            seqs,
          }),
        ),
      ).rejects.toMatchObject({
        name: 'AgentSessionPartInvariantError',
        reason: 'invalid_part_sequence',
      }),
  );

  test('rejects overwriting an untouched sparse slot and keeps the original row', async () => {
    const writeAtTwo = (part: AgentMessagePart) =>
      db.withWriteTx((tx) =>
        writeAgentSessionMessagePartsByIdTx(tx, {
          ...owner,
          parts: [part],
          seqs: [2],
          replace: false,
          timestampMs: 10,
        }),
      );
    await writeAtTwo(text('first', 'First'));
    await expect(writeAtTwo(text('other', 'Other'))).rejects.toMatchObject({
      name: 'AgentSessionPartInvariantError',
      reason: 'incremental_seq_overlap',
      message: expect.stringMatching(/overlaps an untouched part/),
    });
    expect(raw.prepare('SELECT id, seq FROM agent_session_message_part').all()).toEqual([
      { id: 'first', seq: 2 },
    ]);
  });

  test('indexes explicit sequences in stored order when replacing parts', async () => {
    await db.withWriteTx((tx) =>
      writeAgentSessionMessagePartsByIdTx(tx, {
        ...owner,
        parts: [text('second', 'Second'), text('first', 'First')],
        seqs: [2, 0],
        timestampMs: 10,
      }),
    );
    expect(
      raw
        .prepare('SELECT searchable_text FROM agent_session_message WHERE id = ?')
        .get(owner.messageId),
    ).toEqual({ searchable_text: 'First\nSecond' });
  });

  test('upserts a prefix without touching later parts, and reconciles reordered or removed parts on settlement', async () => {
    const first = text('first', 'One');
    const large = receipt('large');
    const tail = text('tail', 'Later');
    const removed = receipt('removed');
    const parts = () =>
      raw
        .prepare(
          'SELECT id, seq, created_at, updated_at FROM agent_session_message_part ORDER BY seq',
        )
        .all();
    const outputs = () =>
      raw
        .prepare('SELECT part_id, updated_at FROM agent_session_tool_output ORDER BY part_id')
        .all();
    const search = () =>
      raw.prepare("SELECT searchable_text FROM agent_session_message WHERE id = 'answer'").get();

    await write([first, large, tail, removed], 10);
    await write([first, large], 20, false);
    expect(parts()).toEqual(
      [first, large, tail, removed].map(({ id }, seq) => ({
        id,
        seq,
        created_at: 10,
        updated_at: 10,
      })),
    );
    expect(outputs()).toEqual([
      { part_id: 'large', updated_at: 10 },
      { part_id: 'removed', updated_at: 10 },
    ]);

    const changed = text('first', 'Changed');
    await write([changed, receipt('large', 'small')], 30, false);
    expect(parts()).toEqual([
      { id: 'first', seq: 0, created_at: 10, updated_at: 30 },
      { id: 'large', seq: 1, created_at: 10, updated_at: 30 },
      { id: 'tail', seq: 2, created_at: 10, updated_at: 10 },
      { id: 'removed', seq: 3, created_at: 10, updated_at: 10 },
    ]);
    expect(outputs()).toEqual([{ part_id: 'removed', updated_at: 10 }]);
    expect(search()).toEqual({ searchable_text: 'Changed\nLater' });

    await expect(write([text('new', 'Overlapping')], 40, false)).rejects.toBeInstanceOf(
      AgentSessionPartInvariantError,
    );
    await write([tail, changed], 50, true);
    expect(parts()).toEqual([
      { id: 'tail', seq: 0, created_at: 10, updated_at: 50 },
      { id: 'first', seq: 1, created_at: 10, updated_at: 50 },
    ]);
    expect(search()).toEqual({ searchable_text: 'Later\nChanged' });
    expect(outputs()).toEqual([]);
  });

  test('rejects a storage ID owned by a sibling or another session', async () => {
    const part = text('logical-id', 'Original');
    const input = { ...owner, parts: [part], partIds: ['storage-id'], timestampMs: 10 };
    await db.withWriteTx((tx) => writeAgentSessionMessagePartsByIdTx(tx, input));
    for (const target of [
      { sessionId: owner.sessionId, messageId: 'sibling' },
      { sessionId: 'other-session', messageId: 'other-answer' },
    ]) {
      await expect(
        db.withWriteTx((tx) =>
          writeAgentSessionMessagePartsByIdTx(tx, { ...input, ...target, timestampMs: 20 }),
        ),
      ).rejects.toBeInstanceOf(AgentSessionPartInvariantError);
    }
    expect(
      raw
        .prepare(`
      SELECT message_id, session_id, updated_at FROM agent_session_message_part WHERE id = 'storage-id'
    `)
        .all(),
    ).toEqual([{ message_id: owner.messageId, session_id: owner.sessionId, updated_at: 10 }]);
  });

  test('allocates disjoint ranges across turns and rolls back an abandoned allocation', async () => {
    const allocate = (sessionId: string, count: number) =>
      db.withWriteTx((tx) => advanceAgentSessionPositionTx(tx, sessionId, count));
    await expect(allocate('missing', 0)).resolves.toEqual([]);
    await expect(allocate('missing', 1)).rejects.toThrow('unknown session');
    const first = allocate(owner.sessionId, 3);
    const second = allocate(owner.sessionId, 2);
    await expect(Promise.all([first, second])).resolves.toEqual([
      [1, 2, 3],
      [4, 5],
    ]);
    await expect(allocate('other-session', 1)).resolves.toEqual([1]);
    await expect(
      db.withWriteTx(async (tx) => {
        await advanceAgentSessionPositionTx(tx, owner.sessionId, 1);
        throw new Error('abandoned');
      }),
    ).rejects.toThrow('abandoned');
    await expect(allocate(owner.sessionId, 1)).resolves.toEqual([6]);
  });
});
