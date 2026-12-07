import type { RemoteAgentCommandJournal } from '@/backend/data/services/RemoteAgentCommandJournal';
import { FileEntryIdSchema } from '@/shared/data/types/file';

import { RemoteAgentActions } from '../RemoteAgentActions';
import { RemoteAgentError } from '../RemoteAgentError';

function journal() {
  const values = new Map<string, string>();
  const storage = {
    read: (key: string) => values.get(key),
    write: jest.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    remove: jest.fn((key: string) => {
      values.delete(key);
    }),
  };
  return { storage, port: storage as unknown as RemoteAgentCommandJournal };
}
const params = { sessionId: 's', text: 'hello', expectedIdleRevision: '1' };
const method = 'agent.messages.send';
const receipt = (commandId: string, status: string, extra = {}) => ({
  commandId,
  method,
  status,
  admittedAt: '2026-09-22T00:00:00.000Z',
  sessionId: 's',
  ...extra,
});

it('persists before sending and resends identical parameters after a lost response and absent receipt', async () => {
  const { storage, port } = journal();
  const request = jest.fn(async (_method: string, body: unknown) => {
    expect(JSON.parse(storage.read('pc:grant')!).records[0].params).toEqual(body);
    throw new RemoteAgentError('CONNECTION_LOST', true);
  });
  const original = new RemoteAgentActions('pc:grant', port, request, () => {});
  const action = await original.create('send', method, params, 'hello');
  expect(action.status).toBe('pending');
  original.stop();
  const recoveredRequest = jest
    .fn()
    .mockRejectedValueOnce(new RemoteAgentError('NOT_FOUND'))
    .mockResolvedValueOnce(receipt(action.id, 'applied'));
  const recovered = new RemoteAgentActions('pc:grant', port, recoveredRequest, () => {});
  await recovered.recover();
  expect(recoveredRequest.mock.calls).toEqual([
    ['agent.commands.get', { commandId: action.id }],
    [method, request.mock.calls[0][1]],
  ]);
  expect(recovered.get()[0].status).toBe('applied');
  expect(JSON.parse(storage.read('pc:grant')!).records[0].receipt.status).toBe('applied');
});

it('polls admitted commands until the owner outcome is known, without repeating the mutation', async () => {
  const { port } = journal();
  const request = jest.fn(async (_method: string, body: any) =>
    receipt(body.commandId, 'accepted'),
  );
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const action = await actions.create('send', method, params);
  actions.discard(action.id);
  expect(actions.get()).toHaveLength(1);
  request.mockImplementation(async (_method, body) => receipt(body.commandId, 'applied'));
  await actions.recover();
  await actions.recover();
  expect(request.mock.calls.map(([name]) => name)).toEqual([method, 'agent.commands.get']);
});

it('clears discarded outcomes and removes the empty binding without losing uncertain commands', async () => {
  const { storage, port } = journal();
  const request = jest.fn(async (name: string, body: any) =>
    receipt(body.commandId, 'applied', {
      method: name === 'agent.commands.get' ? method : name,
    }),
  );
  request.mockRejectedValueOnce(new RemoteAgentError('CONNECTION_LOST', true));
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const pending = await actions.create('send', method, params);
  const applied = await actions.create('cancel', 'agent.executions.cancel', { sessionId: 's' });
  actions.discard(applied.id);
  actions.discard(pending.id);
  expect(
    JSON.parse(storage.read('pc:grant')!).records.map((entry: any) => entry.action.id),
  ).toEqual([pending.id]);
  expect(storage.remove).not.toHaveBeenCalled();
  await actions.recover();
  actions.discard(pending.id);
  expect(storage.read('pc:grant')).toBeUndefined();
  expect(new RemoteAgentActions('pc:grant', port, request, () => {}).get()).toEqual([]);
});

it.each(['interrupted', 'rejected'])('does not retry terminal %s receipts', async (status) => {
  const { port } = journal();
  const request = jest.fn(async (_method: string, body: any) =>
    receipt(body.commandId, status, { error: { reason: 'CONFLICT', message: 'changed' } }),
  );
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const action = await actions.create('send', method, params, 'restore this draft');
  expect(action).toMatchObject({
    status,
    text: 'restore this draft',
    error: 'CONFLICT',
    errorMessage: 'changed',
  });
  await actions.recover();
  expect(request).toHaveBeenCalledTimes(1);
});

it('stops recovery after an idempotency conflict', async () => {
  const { port } = journal();
  const request = jest.fn().mockRejectedValue(new RemoteAgentError('IDEMPOTENCY_CONFLICT'));
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const action = await actions.create('send', method, params);
  await actions.recover();
  expect(action).toMatchObject({ status: 'rejected', error: 'IDEMPOTENCY_CONFLICT' });
  expect(request).toHaveBeenCalledTimes(1);
});

it('keeps malformed or mismatched receipts uncertain', async () => {
  const { port } = journal();
  const request = jest.fn().mockResolvedValue(receipt('another-command', 'applied'));
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const action = await actions.create('send', method, params);
  expect(action.status).toBe('pending');
});

it('keeps approval guards and response target through recovery', async () => {
  const { port } = journal();
  const request = jest.fn().mockRejectedValue(new RemoteAgentError('CONNECTION_LOST', true));
  const original = new RemoteAgentActions('pc:grant', port, request, () => {});
  const action = await original.create('respond', 'agent.interactions.respond', {
    sessionId: 's',
    interactionId: 'approval',
    expectedRevision: '2',
    expectedExecutionId: 'execution',
    inputDigest: 'a'.repeat(64),
    decision: 'approve',
  });
  original.stop();
  const recoveredRequest = jest
    .fn()
    .mockResolvedValue({ ...receipt(action.id, 'applied'), method: 'agent.interactions.respond' });
  const recovered = new RemoteAgentActions('pc:grant', port, recoveredRequest, () => {});
  await recovered.recover();
  expect(recovered.get()[0]).toMatchObject({ interactionId: 'approval', status: 'applied' });
  expect(recoveredRequest.mock.calls).toEqual([['agent.commands.get', { commandId: action.id }]]);
});

it('does not send when durable pre-send storage fails', async () => {
  const { storage, port } = journal();
  storage.write.mockImplementation(() => {
    throw new Error('disk full');
  });
  const request = jest.fn();
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  await expect(actions.create('send', method, params)).rejects.toThrow('disk full');
  expect(request).not.toHaveBeenCalled();
});

it('ignores late writes after the binding is retired', async () => {
  const { storage, port } = journal();
  let resolve!: (value: unknown) => void;
  const request = jest.fn(
    () =>
      new Promise<unknown>((done) => {
        resolve = done;
      }),
  );
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const sending = actions.create('send', method, params);
  const action = actions.get()[0];
  actions.discard(action.id);
  expect(actions.get()).toHaveLength(1);
  actions.stop();
  resolve(receipt(action.id, 'applied'));
  await sending;
  expect(storage.write).toHaveBeenCalledTimes(1);
  expect(new RemoteAgentActions('other:grant', port, request, () => {}).get()).toEqual([]);
});

const sessionResult = (id: string) => ({
  session: {
    sessionId: id,
    agentId: 'agent',
    workspaceId: 'workspace',
    title: '',
    updatedAt: '2026-09-22T00:00:00.000Z',
    historyRevision: '0',
    idleRevision: '1',
  },
});
const startInput = { draftId: 'draft', agentId: 'agent', workspaceId: 'workspace', text: 'hello' };

it('keeps a rejected start until its replacement is durably admitted', async () => {
  const { storage, port } = journal();
  const request = jest.fn().mockRejectedValue(new RemoteAgentError('MODEL_UNAVAILABLE'));
  const actions = new RemoteAgentActions('binding', port, request, () => {});
  const rejected = await actions.start({
    ...startInput,
    model: { providerId: 'p', modelId: 'old' },
  });
  const revised = {
    ...startInput,
    draftId: 'next',
    replaceStartId: rejected.id,
    model: { providerId: 'p', modelId: 'new' },
  };
  const saved = storage.read('binding');
  storage.write.mockImplementationOnce(() => {
    throw new Error('disk full');
  });
  await expect(actions.start(revised)).rejects.toThrow('disk full');
  expect(storage.read('binding')).toBe(saved);
  expect(actions.getStarts()).toEqual([rejected]);
  request.mockRejectedValue(new RemoteAgentError('CONNECTION_LOST', true));
  const admitted = await actions.start(revised);
  expect(admitted).toMatchObject({
    draftId: 'next',
    inputDraftId: startInput.draftId,
    status: 'pending',
    model: revised.model,
  });
  expect(actions.getStarts()).toEqual([admitted]);
  expect(new RemoteAgentActions('binding', port, request, () => {}).getStarts()).toEqual([
    admitted,
  ]);
  await expect(actions.start(revised)).rejects.toThrow('CONFLICT');
});

it('keeps an unconfirmed first turn pending until its original create receipt can be read', async () => {
  const { port } = journal();
  const request = jest.fn().mockRejectedValue(new RemoteAgentError('CONNECTION_LOST', true));
  const actions = new RemoteAgentActions('binding', port, request, () => {});
  const model = { providerId: 'p', modelId: 'm' };
  await actions.start({ ...startInput, model });
  const create = request.mock.calls[0][1];
  actions.stop();
  const lookup = jest.fn(async (method: string, params: unknown) => {
    if (method === 'agent.commands.get') throw new RemoteAgentError('UPGRADE_REQUIRED');
    if (method === 'agent.sessions.get') return sessionResult('s');
    return receipt((params as { commandId: string }).commandId, 'applied', { method });
  });
  const restored = new RemoteAgentActions('binding', port, lookup, () => {});
  await restored.recover();
  expect(restored.getStarts()[0].status).toBe('pending');
  expect(lookup.mock.calls).toEqual([['agent.commands.get', { commandId: create.commandId }]]);
  lookup.mockResolvedValueOnce(
    receipt(create.commandId, 'applied', { method: 'agent.sessions.create' }),
  );
  await restored.recover();
  expect(restored.getStarts()[0]).toMatchObject({ status: 'applied', sessionId: 's', model });
  expect(lookup.mock.calls.filter(([method]) => method === 'agent.sessions.create')).toHaveLength(
    0,
  );
});

it('settles more than 200 handoffs without retaining composer starts or undelivered drafts', async () => {
  const { storage, port } = journal();
  const request = jest.fn(async (name: string, body: unknown) => {
    const payload = body as { commandId: string; text?: string };
    if (name === 'agent.sessions.get') return sessionResult('s');
    return receipt(
      payload.commandId,
      payload.text === 'private rejected brief' ? 'rejected' : 'applied',
      {
        method: name,
      },
    );
  });
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const input = { ...startInput, dispatch: true as const, text: 'private brief' };
  for (let index = 0; index < 202; index++) {
    const rejects = index % 2 === 1;
    const operation = await actions.start({
      ...input,
      draftId: `approved-${index}`,
      text: rejects ? 'private rejected brief' : input.text,
    });
    expect(operation.status).toBe(rejects ? 'rejected' : 'applied');
  }
  expect(actions.getStarts()).toEqual([]);
  expect(actions.get()).toEqual([]);
  const stored = storage.read('pc:grant')!;
  expect(stored).not.toContain('private');
  const saved = actions.getDispatch('approved-0')!;
  actions.release(saved.id);
  actions.discard(saved.id);
  const replayRequest = jest.fn();
  const restored = new RemoteAgentActions('pc:grant', port, replayRequest, () => {});
  expect(await restored.start({ ...input, draftId: 'approved-0' })).toMatchObject(saved);
  expect(await restored.start({ ...input, draftId: 'approved-1' })).toMatchObject({
    status: 'rejected',
  });
  expect(replayRequest).not.toHaveBeenCalled();
  expect(
    new RemoteAgentActions('pc:replacement', port, replayRequest, () => {}).getDispatch(
      saved.draftId,
    ),
  ).toBeUndefined();
  await expect(actions.start(startInput)).resolves.toMatchObject({ status: 'applied' });
  expect(actions.getStarts()).toHaveLength(1);
});

it.each([true, false])(
  'recovers a draft-only handoff from a lost create reply (marked: %s)',
  async (marked) => {
    const { storage, port } = journal();
    const request = jest.fn().mockRejectedValue(new RemoteAgentError('CONNECTION_LOST', true));
    const original = new RemoteAgentActions('pc:grant', port, request, () => {});
    const input = {
      ...startInput,
      title: 'Desktop task',
      ...(marked ? { dispatch: true as const } : {}),
    };
    const pending = await original.start(input);
    expect(pending).toMatchObject({ status: 'pending' });
    expect(pending.sessionId).toBeUndefined();
    original.stop();
    const saved = JSON.parse(storage.read('pc:grant')!);
    const [savedStart] = saved.starts;
    if (!marked)
      storage.write(
        'pc:grant',
        JSON.stringify({ version: 3, starts: saved.starts, records: saved.records }),
      );
    const recover = jest.fn(async (name: string, body: unknown) => {
      const payload = body as { commandId: string };
      if (name === 'agent.sessions.get') return sessionResult('s');
      if (name === 'agent.commands.get')
        return receipt(payload.commandId, 'applied', { method: 'agent.sessions.create' });
      return receipt(payload.commandId, 'applied', { method: name });
    });
    const restored = new RemoteAgentActions('pc:grant', port, recover, () => {});
    expect(restored.getDispatch(input.draftId, pending.id)).toMatchObject({ status: 'pending' });
    expect(restored.getDispatch(input.draftId, 'other')).toBeUndefined();
    await restored.recover();
    expect(recover.mock.calls.map(([name]) => name)).toEqual([
      'agent.commands.get',
      'agent.sessions.get',
      'agent.messages.send',
    ]);
    expect(recover).toHaveBeenCalledWith('agent.commands.get', { commandId: savedStart.createId });
    expect(recover).toHaveBeenCalledWith(
      'agent.messages.send',
      expect.objectContaining({
        commandId: savedStart.sendId,
      }),
    );
    const applied = { id: pending.id, draftId: pending.draftId, status: 'applied', sessionId: 's' };
    expect(restored.getDispatch(input.draftId, pending.id)).toMatchObject(applied);
    expect(restored.getStarts()).toEqual([]);
    const reopened = new RemoteAgentActions('pc:grant', port, recover, () => {});
    expect(reopened.getDispatch(input.draftId, pending.id)).toMatchObject(applied);
  },
);

it('recovers both fixed start commands after create succeeded and the send response was lost', async () => {
  const { storage, port } = journal();
  const request = jest.fn(async (name: string, body: any) => {
    const stored = JSON.parse(storage.read('pc:grant')!);
    expect(stored.version).toBe(3);
    expect(stored.starts[0]).toMatchObject({
      createId: expect.any(String),
      sendId: expect.any(String),
    });
    if (name === 'agent.sessions.create')
      return { ...receipt(body.commandId, 'applied'), method: name };
    if (name === 'agent.sessions.get') return sessionResult('s');
    throw new RemoteAgentError('CONNECTION_LOST', true);
  });
  const original = new RemoteAgentActions('pc:grant', port, request, () => {});
  const start = await original.start(startInput);
  expect(start).toMatchObject({ status: 'pending', sessionId: 's', text: 'hello' });
  const sent = request.mock.calls.find(([name]) => name === method)![1];
  original.stop();
  const recovering = jest
    .fn()
    .mockRejectedValueOnce(new RemoteAgentError('NOT_FOUND'))
    .mockResolvedValueOnce(receipt(sent.commandId, 'applied'));
  const restored = new RemoteAgentActions('pc:grant', port, recovering, () => {});
  await restored.recover();
  expect(recovering.mock.calls).toEqual([
    ['agent.commands.get', { commandId: sent.commandId }],
    [method, sent],
  ]);
  expect(restored.getStarts()[0]).toMatchObject({ status: 'applied', sessionId: 's' });
});

it('deduplicates a start draft and preserves its created session and input after send rejection', async () => {
  const { port } = journal();
  const request = jest.fn(async (name: string, body: any) => {
    if (name === 'agent.sessions.get') return sessionResult('s');
    return { ...receipt(body.commandId, name === method ? 'rejected' : 'applied'), method: name };
  });
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const [first, second] = await Promise.all([actions.start(startInput), actions.start(startInput)]);
  expect(first.id).toBe(second.id);
  expect(first).toMatchObject({ status: 'rejected', sessionId: 's', text: 'hello' });
  await actions.recover();
  expect(request.mock.calls.map(([name]) => name)).toEqual([
    'agent.sessions.create',
    'agent.sessions.get',
    method,
  ]);
});

it('rejects different input for a start still awaiting its outcome', async () => {
  const { port } = journal();
  const request = jest.fn().mockRejectedValue(new RemoteAgentError('CONNECTION_LOST', true));
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  expect(await actions.start(startInput)).toMatchObject({ status: 'pending' });
  await expect(actions.start({ ...startInput, text: 'different' })).rejects.toMatchObject({
    code: 'IDEMPOTENCY_CONFLICT',
  });
});

it('preserves an explicit title in the durable create command and rejects a title change', async () => {
  const { port } = journal();
  const request = jest.fn(async (method: string, body: unknown) => {
    if (method === 'agent.sessions.get') return sessionResult('s');
    if (
      typeof body !== 'object' ||
      body === null ||
      !('commandId' in body) ||
      typeof body.commandId !== 'string'
    )
      throw new Error('Expected a command ID');
    return { ...receipt(body.commandId, 'applied'), method };
  });
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const input = { ...startInput, title: 'Desktop task' };
  const started = await actions.start(input);
  expect(started).toMatchObject({ title: 'Desktop task', status: 'applied' });
  expect(request).toHaveBeenCalledWith(
    'agent.sessions.create',
    expect.objectContaining({ title: 'Desktop task' }),
  );
  await expect(actions.start(input)).resolves.toEqual(started);
  await expect(actions.start({ ...input, title: 'Changed' })).rejects.toMatchObject({
    code: 'IDEMPOTENCY_CONFLICT',
  });
  expect(request.mock.calls.filter(([method]) => method === 'agent.sessions.create')).toHaveLength(
    1,
  );
});

it('replaces an undelivered start when its draft is submitted again', async () => {
  const { storage, port } = journal();
  const request = jest.fn(async (name: string, body: any) => ({
    ...receipt(body.commandId, 'rejected', {
      error: { reason: 'TARGET_UNAVAILABLE', message: 'No model' },
    }),
    method: name,
  }));
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const first = await actions.start(startInput);
  expect(first).toMatchObject({ status: 'rejected' });
  const second = await actions.start({ ...startInput, agentId: 'other', text: 'edited' });
  expect(second.id).not.toBe(first.id);
  expect(actions.getStarts()).toEqual([expect.objectContaining({ id: second.id, text: 'edited' })]);
  expect(JSON.parse(storage.read('pc:grant')!).records).toHaveLength(1);
});

it('hands a created Session its undelivered first send on release', async () => {
  const { port } = journal();
  const request = jest.fn(async (name: string, body: any) => {
    if (name === 'agent.sessions.get') return sessionResult('s');
    return { ...receipt(body.commandId, name === method ? 'rejected' : 'applied'), method: name };
  });
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const start = await actions.start(startInput);
  actions.release(start.id);
  expect(actions.getStarts()).toEqual([]);
  expect(actions.get()).toEqual([
    expect.objectContaining({ kind: 'send', sessionId: 's', status: 'rejected', text: 'hello' }),
  ]);
});

it('keeps the first send with its Session when the start fails before recording it', async () => {
  const { port } = journal();
  const request = jest.fn(async (name: string, body: any) =>
    name === 'agent.sessions.get'
      ? { session: { ...sessionResult('s').session, idleRevision: undefined } }
      : { ...receipt(body.commandId, 'applied'), method: name },
  );
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const start = await actions.start(startInput);
  expect(start).toMatchObject({ status: 'rejected', sessionId: 's', error: 'CONFLICT' });
  actions.release(start.id);
  expect(actions.get()).toEqual([
    expect.objectContaining({ kind: 'send', sessionId: 's', status: 'rejected', text: 'hello' }),
  ]);
});

it('lets a later send replace a settled start first send that was never released', async () => {
  const { port } = journal();
  const request = jest.fn(async (name: string, body: any) => {
    if (name === 'agent.sessions.get') return sessionResult('s');
    return { ...receipt(body.commandId, name === method ? 'rejected' : 'applied'), method: name };
  });
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  await actions.start(startInput);
  request.mockImplementation(async (name: string, body: any) => ({
    ...receipt(body.commandId, 'applied'),
    method: name,
    sessionId: body.sessionId,
  }));
  const resent = await actions.create('send', method, params, 'hello');
  await actions.create('cancel', 'agent.executions.cancel', { sessionId: 'o' });
  // Neither the applied resend nor the replaced first send may resurface as undelivered.
  expect(actions.get().filter((command) => command.sessionId === 's')).toEqual([]);
  expect(resent.status).toBe('applied');
});

it('keeps one undelivered send per Session and drops settled cancel and respond records', async () => {
  const { port } = journal();
  const request = jest.fn(async (name: string, body: any) => ({
    ...receipt(body.commandId, name === method ? 'rejected' : 'applied'),
    method: name,
    sessionId: body.sessionId,
  }));
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const first = await actions.create('send', method, params, 'first');
  const other = await actions.create('send', method, { ...params, sessionId: 'o' }, 'other');
  await actions.create('cancel', 'agent.executions.cancel', { sessionId: 's' });
  expect(actions.get().map((command) => command.id)).toContain(first.id);
  const second = await actions.create('send', method, params, 'second');
  expect(actions.get().map((command) => command.id)).toEqual([other.id, second.id]);
});

it('hands off created Sessions after a restart, when no route is left to do it', async () => {
  const { port } = journal();
  const request = jest.fn(async (name: string, body: any) =>
    name === 'agent.sessions.get'
      ? sessionResult('s')
      : { ...receipt(body.commandId, 'applied'), method: name },
  );
  const original = new RemoteAgentActions('pc:grant', port, request, () => {});
  expect(await original.start(startInput)).toMatchObject({ status: 'applied' });
  request.mockImplementation(async (name: string, body: any) =>
    name === 'agent.sessions.get'
      ? sessionResult('t')
      : {
          ...receipt(body.commandId, name === method ? 'rejected' : 'applied'),
          method: name,
          sessionId: 't',
        },
  );
  expect(await original.start({ ...startInput, draftId: 'other' })).toMatchObject({
    status: 'rejected',
    sessionId: 't',
  });
  original.stop();
  const restored = new RemoteAgentActions('pc:grant', port, request, () => {});
  expect(restored.getStarts()).toEqual([]);
  expect(restored.get()).toEqual([
    expect.objectContaining({ kind: 'send', sessionId: 't', status: 'rejected' }),
  ]);
});

it('drops a journal this build cannot read instead of replaying or preserving it', async () => {
  const { storage, port } = journal();
  storage.write(
    'pc:grant',
    JSON.stringify({
      version: 1,
      records: [
        {
          action: { id: 'old', kind: 'send', status: 'confirming', sessionId: 's', text: 'old' },
          method,
          params: { ...params, commandId: 'old' },
        },
      ],
    }),
  );
  const request = jest.fn().mockRejectedValue(new RemoteAgentError('CONNECTION_LOST', true));
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  expect(actions.get()).toEqual([]);
  expect(storage.read('pc:grant')).toBeUndefined();
  await actions.start(startInput);
  expect(JSON.parse(storage.read('pc:grant')!)).toMatchObject({ version: 3 });
  expect(JSON.parse(storage.read('pc:grant')!).records.map((r: any) => r.action.id)).not.toContain(
    'old',
  );
});

it('retains uncertain workflows and discards both records only after a terminal result', async () => {
  const { storage, port } = journal();
  const request = jest.fn(async (name: string, body: any) => {
    if (name === 'agent.sessions.get') return sessionResult('s');
    return { ...receipt(body.commandId, name === method ? 'rejected' : 'applied'), method: name };
  });
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  const completed = await actions.start(startInput);
  actions.discard(completed.id);
  expect(actions.getStarts()).toEqual([]);
  expect(storage.read('pc:grant')).toBeUndefined();
  request.mockRejectedValue(new RemoteAgentError('CONNECTION_LOST', true));
  const pending = await actions.start({ ...startInput, draftId: 'another' });
  actions.discard(pending.id);
  expect(actions.getStarts()).toHaveLength(1);
});

it.each([
  ['synchronously', (run: () => void) => run()],
  ['in a microtask', (run: () => void) => queueMicrotask(run)],
])('returns the applied start when an observer releases it %s', async (_timing, schedule) => {
  const { port } = journal();
  const request = jest.fn(async (name: string, body: any) =>
    name === 'agent.sessions.get'
      ? sessionResult('s')
      : { ...receipt(body.commandId, 'applied'), method: name },
  );
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  actions.subscribe(() => {
    const applied = actions.getStarts().find((start) => start.status === 'applied');
    if (applied) schedule(() => actions.release(applied.id));
  });
  await expect(actions.start(startInput)).resolves.toMatchObject({
    status: 'applied',
    sessionId: 's',
  });
  expect(actions.getStarts()).toEqual([]);
});

it('restores the exact answer payload and target after process restart', async () => {
  const { port } = journal();
  const responseMethod = 'agent.interactions.respond';
  const params = {
    sessionId: 's',
    interactionId: 'question',
    expectedExecutionId: 'execution',
    expectedRevision: '3',
    inputDigest: 'a'.repeat(64),
    response: { kind: 'answer', answers: { '目录？': 'src 🌍' } },
  };
  const request = jest.fn().mockRejectedValue(new RemoteAgentError('CONNECTION_LOST', true));
  const original = new RemoteAgentActions('binding', port, request, () => {});
  const action = await original.create('respond', responseMethod, params);
  original.stop();
  const retry = jest
    .fn()
    .mockRejectedValueOnce(new RemoteAgentError('NOT_FOUND'))
    .mockResolvedValueOnce(receipt(action.id, 'applied', { method: responseMethod }));
  const restored = new RemoteAgentActions('binding', port, retry, () => {});
  await restored.recover();
  expect(retry.mock.calls).toEqual([
    ['agent.commands.get', { commandId: action.id }],
    [responseMethod, { ...params, commandId: action.id }],
  ]);
  expect(restored.get()[0].status).toBe('applied');
});

it('validates form values before admission and journals the exact retried submit', async () => {
  const { port, storage } = journal();
  const target = {
    sessionId: 's',
    interactionId: 'approval',
    expectedRevision: '2',
    expectedExecutionId: 'execution',
    inputDigest: 'a'.repeat(64),
  };
  const request = jest.fn().mockRejectedValue(new RemoteAgentError('CONNECTION_LOST', true));
  const original = new RemoteAgentActions('binding', port, request, () => {});
  expect(() =>
    original.respond(target, {
      kind: 'submit',
      actionId: 'confirm',
      values: { invalid: { selected: ['a'], extra: true } as never },
    }),
  ).toThrow();
  expect(storage.write).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();

  const response = {
    kind: 'submit' as const,
    actionId: 'confirm',
    values: {
      reason: 'Reviewed',
      count: 2,
      note: { selected: ['a'], text: 'Keep' },
      enabled: false,
    },
  };
  const action = await original.respond(target, response);
  const method = 'agent.interactions.respond';
  const command = { ...target, commandId: action.id, response };
  expect(request).toHaveBeenCalledWith(method, command);
  original.stop();

  const retry = jest
    .fn()
    .mockRejectedValueOnce(new RemoteAgentError('NOT_FOUND'))
    .mockResolvedValueOnce(receipt(action.id, 'applied', { method }));
  const restored = new RemoteAgentActions('binding', port, retry, () => {});
  await restored.recover();
  expect(retry.mock.calls).toEqual([
    ['agent.commands.get', { commandId: action.id }],
    [method, command],
  ]);
});

it('retains the workspace, model and create command identity through a lost create response', async () => {
  const { port } = journal();
  const request = jest.fn().mockRejectedValue(new RemoteAgentError('CONNECTION_LOST', true));
  const original = new RemoteAgentActions('binding', port, request, () => {});
  const model = { providerId: 'desktop-provider', modelId: 'chat' };
  await original.start({
    model,
    draftId: 'system-draft',
    agentId: 'agent',
    workspace: { kind: 'system' },
    text: 'hello',
  });
  const create = request.mock.calls[0][1];
  expect(create).toMatchObject({ workspace: { kind: 'system' }, model });
  expect(create).not.toHaveProperty('workspaceId');
  original.stop();
  const retry = jest.fn(async (name: string, body: any) => {
    if (name === 'agent.commands.get') throw new RemoteAgentError('NOT_FOUND');
    if (name === 'agent.sessions.get') return sessionResult('s');
    return receipt(body.commandId, 'applied', { method: name });
  });
  const restored = new RemoteAgentActions('binding', port, retry, () => {});
  await restored.recover();
  expect(retry.mock.calls.filter(([name]) => name === 'agent.sessions.create')).toEqual([
    ['agent.sessions.create', create],
  ]);
  expect(restored.getStarts()[0]).toMatchObject({
    model,
    status: 'applied',
    sessionId: 's',
    workspace: { kind: 'system' },
  });
});

// A rejection must keep the desktop explanation after reconnect and process restart.
it('retains command rejection details in the journal and recovered snapshots', async () => {
  const { port } = journal();
  const request = jest.fn(async (_method: string, body: any) =>
    receipt(body.commandId, 'rejected', {
      error: { reason: 'TARGET_UNAVAILABLE', message: 'Agent has no model configured' },
    }),
  );
  const original = new RemoteAgentActions('pc:grant', port, request, () => {});
  const action = await original.create('send', method, params);
  original.stop();
  const restored = new RemoteAgentActions('pc:grant', port, request, () => {});
  expect(restored.get()).toEqual([
    expect.objectContaining({
      id: action.id,
      status: 'rejected',
      error: 'TARGET_UNAVAILABLE',
      errorMessage: 'Agent has no model configured',
    }),
  ]);
  await restored.recover();
  expect(request).toHaveBeenCalledTimes(1);
});

it('retains RPC rejection details for sends that never returned a command receipt', async () => {
  const { port } = journal();
  const request = jest
    .fn()
    .mockRejectedValue(
      new RemoteAgentError('TARGET_UNAVAILABLE', false, 'Agent has no model configured'),
    );
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  expect(await actions.create('send', method, params)).toMatchObject({
    status: 'rejected',
    errorMessage: 'Agent has no model configured',
  });
});

it('recovers first-send diagnostics from an older journal receipt', async () => {
  const { port, storage } = journal();
  const request = jest.fn(async (name: string, body: any) => {
    if (name === 'agent.sessions.get') return sessionResult('s');
    return {
      ...receipt(
        body.commandId,
        name === method ? 'rejected' : 'applied',
        name === method
          ? { error: { reason: 'TARGET_UNAVAILABLE', message: 'Agent has no model configured' } }
          : {},
      ),
      method: name,
    };
  });
  const actions = new RemoteAgentActions('pc:grant', port, request, () => {});
  expect(await actions.start(startInput)).toMatchObject({
    status: 'rejected',
    errorMessage: 'Agent has no model configured',
  });
  actions.stop();
  const saved = JSON.parse(storage.read('pc:grant')!);
  for (const start of saved.starts) delete start.errorMessage;
  for (const entry of saved.records) delete entry.action.errorMessage;
  storage.write('pc:grant', JSON.stringify(saved));
  const restored = new RemoteAgentActions('pc:grant', port, request, () => {});
  // The restart hands the created Session its first send, which keeps the receipt diagnostics.
  expect(restored.get()).toEqual([
    expect.objectContaining({
      kind: 'send',
      status: 'rejected',
      errorMessage: 'Agent has no model configured',
    }),
  ]);
});

it('freezes uploaded references before sending and recovers a lost receipt without uploading or executing again', async () => {
  const { storage, port } = journal();
  const attachments = [
    {
      fileEntryId: FileEntryIdSchema.parse('12345678-1234-4234-8234-123456789abc'),
      name: 'report.zip',
      mediaType: 'application/zip',
    },
  ];
  const uploaded = [{ uploadId: 'upload-report' }];
  const upload = jest.fn(async () => uploaded);
  let sent: unknown;
  const first = new RemoteAgentActions(
    'pc:grant',
    port,
    async (_method, body) => {
      sent = body;
      expect(JSON.parse(storage.read('pc:grant')!).records[0].params).toEqual(body);
      throw new RemoteAgentError('CONNECTION_LOST', true);
    },
    () => {},
    upload,
  );
  const action = await first.create(
    'send',
    method,
    { ...params, text: '' },
    '',
    undefined,
    attachments,
  );
  expect(action).toMatchObject({ status: 'pending', attachments });
  expect(sent).toMatchObject({ commandId: action.id, text: '', attachments: uploaded });
  first.stop();
  const calls: string[] = [];
  const recovered = new RemoteAgentActions(
    'pc:grant',
    port,
    async (name, body) => {
      calls.push(name);
      return receipt((body as { commandId: string }).commandId, 'applied') as never;
    },
    () => {},
    async () => {
      throw new Error('Must reuse the frozen upload references');
    },
  );
  await recovered.recover();
  expect(calls).toEqual(['agent.commands.get']);
  expect(recovered.get()[0]).toMatchObject({ status: 'applied', attachments });
});

const uploadAttachment = {
  fileEntryId: FileEntryIdSchema.parse('12345678-1234-4234-8234-123456789abc'),
  name: 'report.zip',
  mediaType: 'application/zip',
};

it.each(['send', 'start'] as const)(
  'persists cancellation before cleanup and never revives a cancelled %s after restart or late upload success',
  async (kind) => {
    const { storage, port } = journal();
    let finish!: (refs: { uploadId: string }[]) => void;
    const request = jest.fn(async () => {
      throw new Error('Cancelled input must never reach the desktop');
    });
    const actions = new RemoteAgentActions(
      'pc:grant',
      port,
      request,
      () => {},
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const work =
      kind === 'send'
        ? actions.create('send', method, params, params.text, undefined, [uploadAttachment])
        : actions.start({ ...startInput, attachments: [uploadAttachment] });
    const id = actions.pendingUploads()[0].id;
    expect(actions.cancelUpload(id)).toEqual([]);
    const persisted = JSON.parse(storage.read('pc:grant')!);
    expect(kind === 'send' ? persisted.records[0].action : persisted.starts[0]).toMatchObject({
      status: 'rejected',
      error: 'UPLOAD_CANCELLED',
    });
    const restored = new RemoteAgentActions(
      'pc:grant',
      port,
      request,
      () => {},
      async () => {
        throw new Error('Cancelled upload must not resume');
      },
    );
    await restored.recover();
    finish([{ uploadId: 'late-upload' }]);
    expect(await work).toMatchObject({ status: 'rejected', error: 'UPLOAD_CANCELLED' });
    expect(request.mock.calls).toEqual([]);
    expect(actions.pendingUploads()).toEqual([]);
  },
);

it('allows cancellation while waiting for reconnect but refuses it after send parameters are frozen', async () => {
  const { port } = journal();
  const request = jest.fn(async () => {
    throw new RemoteAgentError('CONNECTION_LOST', true);
  });
  let offline = true;
  const actions = new RemoteAgentActions(
    'pc:grant',
    port,
    request,
    () => {},
    async () => {
      if (offline) throw new RemoteAgentError('CONNECTION_LOST', true);
      return [{ uploadId: 'ready-upload' }];
    },
  );
  const waiting = await actions.create('send', method, params, params.text, undefined, [
    uploadAttachment,
  ]);
  expect(waiting.status).toBe('pending');
  expect(actions.pendingUploads()[0].id).toBe(waiting.id);
  actions.cancelUpload(waiting.id);
  await actions.recover();
  expect(request.mock.calls).toEqual([]);
  offline = false;
  const frozen = await actions.create('send', method, params, params.text, undefined, [
    uploadAttachment,
  ]);
  expect(frozen.status).toBe('pending');
  expect(actions.cancelUpload(frozen.id)).toBeUndefined();
  expect(actions.get().find((entry) => entry.id === frozen.id)?.status).toBe('pending');
});

it('recovers a first message after upload completed without losing its frozen references', async () => {
  const { port } = journal();
  const refs = [{ uploadId: 'verified-before-create' }];
  const original = new RemoteAgentActions(
    'pc:grant',
    port,
    async () => {
      throw new RemoteAgentError('CONNECTION_LOST', true);
    },
    () => {},
    async () => refs,
  );
  const start = await original.start({ ...startInput, attachments: [uploadAttachment] });
  expect(start.status).toBe('pending');
  expect(original.pendingUploads()).toEqual([]);
  original.stop();
  const sent: unknown[] = [];
  const recovered = new RemoteAgentActions(
    'pc:grant',
    port,
    async (name, body: any) => {
      if (name === 'agent.sessions.get') return sessionResult('s');
      if (name === 'agent.commands.get')
        return { ...receipt(body.commandId, 'applied'), method: 'agent.sessions.create' };
      if (name === method) sent.push(body);
      return { ...receipt(body.commandId, 'applied'), method: name };
    },
    () => {},
    async () => {
      throw new Error('Verified upload must not restart');
    },
  );
  await recovered.recover();
  expect(recovered.getStarts()[0].status).toBe('applied');
  expect(sent).toEqual([expect.objectContaining({ text: startInput.text, attachments: refs })]);
});

it('preserves rejection details and attachments when handing off a failed first send', async () => {
  const { port } = journal();
  const request = jest.fn(async (name: string, body: any) => {
    if (name === 'agent.sessions.get') return sessionResult('s');
    if (name === method) {
      return {
        ...receipt(body.commandId, 'rejected', {
          error: {
            reason: 'TARGET_UNAVAILABLE',
            message: 'Agent empty has no model configured',
          },
        }),
        method: name,
      };
    }
    return { ...receipt(body.commandId, 'applied'), method: name };
  });
  const actions = new RemoteAgentActions(
    'pc:grant',
    port,
    request,
    () => {},
    async () => [{ uploadId: 'u1' }],
  );
  const start = await actions.start({ ...startInput, attachments: [uploadAttachment] });
  expect(start).toMatchObject({
    status: 'rejected',
    sessionId: 's',
    error: 'TARGET_UNAVAILABLE',
    errorMessage: 'Agent empty has no model configured',
    attachments: [uploadAttachment],
  });
  actions.release(start.id);
  expect(actions.getStarts()).toEqual([]);
  expect(actions.get()).toEqual([
    expect.objectContaining({
      kind: 'send',
      sessionId: 's',
      status: 'rejected',
      text: startInput.text,
      attachments: [uploadAttachment],
      error: 'TARGET_UNAVAILABLE',
      errorMessage: 'Agent empty has no model configured',
    }),
  ]);
});
