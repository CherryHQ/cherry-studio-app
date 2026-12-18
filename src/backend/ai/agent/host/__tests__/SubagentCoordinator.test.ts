import { v7 as uuid } from 'uuid';

import type { AgentMessagePart, SubagentRun, SubagentTask } from '@/shared/contracts/agent';
import type { SwarmDelegation } from '@/shared/swarm';

import {
  createSqliteStoreHarness,
  type SqliteStoreHarness,
} from '../../sessionStore/__tests__/_sqliteStoreHarness';
import { SubagentCoordinator } from '../SubagentCoordinator';

const modelId = 'mock::mock' as const;
const facts = {
  modelId,
  inferenceSnapshot: {
    version: 1 as const,
    model: {
      uniqueModelId: modelId,
      providerId: 'mock',
      modelId: 'mock',
      apiModelId: 'mock',
      name: 'Mock',
    },
    parameters: {},
    tools: [],
  },
  userParts: [{ id: 'question', type: 'text' as const, text: 'Research', state: 'done' as const }],
};
let db: SqliteStoreHarness;
let coordinator: SubagentCoordinator;

afterEach(async () => {
  coordinator.suspend();
  db.cleanup();
  jest.useRealTimers();
});

function call(callId: string, sessionId = uuid()) {
  return { taskId: 1, callId, sessionId, userId: uuid(), answerId: uuid() };
}

async function fixture() {
  jest.useFakeTimers();
  db = createSqliteStoreHarness();
  db.seedModel(modelId);
  const agentId = db.seedAgent();
  const { store } = db;
  const parentId = uuid();
  const originId = uuid();
  await store.reserveInitialSubmission({
    ...facts,
    agentId,
    sessionId: parentId,
    userMessageId: uuid(),
    assistantMessageId: originId,
  });
  const isolated = new Set<string>();
  const submit = jest.fn(
    async (task: SubagentTask, run: SubagentRun, _steer: boolean, _signal: AbortSignal) => {
      const input = {
        ...facts,
        sessionId: task.id,
        userMessageId: run.userId,
        assistantMessageId: run.answerId,
      };
      await store.reserveSubmission(input);
    },
  );
  const settle = (
    assistantMessageId: string,
    status: 'success' | 'cancelled' | 'interrupted' = 'success',
    output?: AgentMessagePart[],
  ) =>
    store.finalizeAssistantMessage({
      assistantMessageId,
      status,
      parts:
        output ??
        (status === 'success' ? [{ id: 'text', type: 'text', text: 'Found', state: 'done' }] : []),
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
    });
  const stop = jest.fn(async (id: string) => {
    const task = coordinator.get(id);
    await settle(task!.runs.at(-1)!.answerId, 'cancelled');
  });
  const signal = new AbortController().signal;
  const create = () =>
    new SubagentCoordinator({
      store,
      tasks: store.subagents,
      submit,
      stop,
      enabled: () => true,
      resolveModel: async () => modelId,
      status: () => null,
      isIsolated: (id: string) => isolated.has(id),
    });
  coordinator = create();
  const calls = new Map<string, ReturnType<typeof call>>();
  const start = async (callId: string, abort = signal, workspaceFolderId: string | null = null) => {
    const ids = calls.get(callId) ?? call(callId);
    calls.set(callId, ids);
    const result = await coordinator.invoke(
      { parentId, originId, ...ids, workspaceFolderId },
      {
        action: 'start',
        description: 'Research',
        prompt: 'Find sources',
        fork: false,
        read_only: false,
      },
      abort,
    );
    if (Array.isArray(result)) throw new Error('Expected one task');
    return result;
  };
  const drain = async () => {
    for (const task of await coordinator.activity(parentId)) coordinator.wake(task.id);
    await jest.advanceTimersByTimeAsync(1);
  };
  return {
    start,
    drain,
    isolated,
    parentId,
    originId,
    store,
    submit,
    stop,
    settle,
    create,
    signal,
  };
}

test('reserves a private session before preflight and recovers the same call after restart', async () => {
  const { start, parentId, originId, store, create, drain, submit, settle } = await fixture();
  const controller = new AbortController();
  submit.mockImplementationOnce(async (_task, _run, _steer, signal) => {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
    signal.throwIfAborted();
  });
  const waiting = start('call', controller.signal);
  await jest.advanceTimersByTimeAsync(1);
  const [child] = await coordinator.activity(parentId);
  expect(child).toMatchObject({ state: 'queued', hasAnswer: false });
  expect(await store.getSession(child!.id)).toMatchObject({ name: 'Research', activeNodeId: null });
  expect(
    db.raw
      .prepare('SELECT owner_session_id, spawn_tool_call_id FROM agent_session WHERE id = ?')
      .get(child!.id),
  ).toEqual({ owner_session_id: parentId, spawn_tool_call_id: 'call' });
  controller.abort(new Error('Suspended'));
  await expect(waiting).rejects.toThrow('Suspended');
  coordinator = create();
  const replay = start('call');
  await drain();
  expect(submit).toHaveBeenCalledTimes(2);
  await settle(child!.answerId);
  await drain();
  expect(await coordinator.activity(parentId)).toMatchObject([
    { id: child!.id, state: 'completed', hasAnswer: true },
  ]);
  await drain();
  await expect(replay).resolves.toMatchObject({ id: child!.id, report: 'Found' });
  await settle(originId);
  const message = await store.getMessage(parentId, originId);
  await store.deleteTurn({ sessionId: parentId, turnId: message!.turnId! });
  expect(await store.getSession(child!.id)).not.toBeNull();
  expect(await store.getMessage(child!.id, child!.answerId)).toMatchObject({ status: 'success' });
});

test('a preflight failure with no child message remains retryable', async () => {
  const { start, parentId, originId, drain, submit, settle, signal } = await fixture();
  submit.mockRejectedValueOnce(new Error('Offline'));
  const first = start('a');
  await drain();
  const result = await first;
  expect(result.runs).toMatchObject([{ state: 'failed', error: 'Offline' }]);
  const retry = coordinator.invoke(
    { parentId, originId, ...call('retry', result.id) },
    { action: 'retry', id: result.id },
    signal,
  );
  await drain();
  const attempts = await coordinator.activity(parentId);
  expect(attempts).toMatchObject([
    { hasAnswer: false, state: 'failed' },
    { hasAnswer: true, state: 'running' },
  ]);
  await settle(attempts[1]!.answerId);
  await drain();
  await expect(retry).resolves.toMatchObject({ id: result.id, report: 'Found' });
});

test('replays an interrupted wait without resubmitting or adding a parent turn', async () => {
  const { start, drain, parentId, store, submit, create, settle, originId } = await fixture();
  const interrupted = new AbortController();
  const initial = start('a', interrupted.signal);
  await drain();
  const [first] = await coordinator.activity(parentId);
  expect(first!.state).toBe('running');
  interrupted.abort(new Error('Suspended'));
  await expect(initial).rejects.toThrow('Suspended');
  coordinator = create();
  const replay = start('a');
  await drain();
  expect(submit).toHaveBeenCalledTimes(1);
  await settle(first!.answerId);
  await drain();
  await expect(replay).resolves.toMatchObject({ report: 'Found' });
  await expect(start('a')).resolves.toMatchObject({ report: 'Found' });
  expect((await store.getSession(parentId))!.activeNodeId).toBe(originId);
  expect(submit).toHaveBeenCalledTimes(1);
  await store.deleteSession(parentId);
  coordinator.forget(parentId);
  expect(await coordinator.activity(parentId)).toEqual([]);
  expect(await store.getSession(first!.id)).toBeNull();
});

test('a restarted coordinator checks the requested branch without reading tool results', async () => {
  const { start, drain, parentId, originId, store, create, settle, signal } = await fixture();
  const first = start('original');
  await drain();
  const [child] = await coordinator.activity(parentId);
  await settle(child!.answerId);
  await drain();
  await first;
  await settle(originId, 'success', [
    {
      type: 'dynamic-tool',
      id: 'part',
      toolRef: { source: 'meta', name: 'subagent' },
      toolName: 'subagent',
      toolCallId: 'original',
      title: 'Research',
      state: 'output-available',
      input: { prompt: 'Research' },
      output: {
        value: {
          id: child!.id,
          delegation: {
            fork: false,
            readOnly: false,
            fileEntryIds: [],
            primedTools: [],
            inheritedFileEntryIds: [],
            inheritedSkillIds: [],
            inheritedWorkflowIds: [],
          },
        },
        artifacts: [],
      },
    },
  ]);
  const next = uuid();
  await store.reserveSubmission({
    ...facts,
    sessionId: parentId,
    userMessageId: uuid(),
    assistantMessageId: next,
  });
  coordinator = create();
  expect(await coordinator.activity(parentId)).toEqual([]);
  const command = { action: 'message', id: child!.id, message: 'Continue' } as const;
  const parent = await store.getMessage(parentId, originId);
  await expect(
    coordinator.invoke(
      { parentId, originId: parent!.parentId!, ...call('hidden', child!.id) },
      command,
      signal,
    ),
  ).rejects.toThrow('Unknown task');
  const current = call('continue', child!.id);
  const followUp = coordinator.invoke({ parentId, originId: next, ...current }, command, signal);
  await drain();
  expect(await coordinator.activity(parentId)).toMatchObject([
    { answerId: current.answerId, state: 'running' },
  ]);
  await settle(current.answerId);
  await drain();
  await expect(followUp).resolves.toMatchObject({ report: 'Found' });
});

test('Swarm reattaches after suspend only on the owning branch with the original spawn receipt', async () => {
  const { parentId, originId, create, drain, settle, signal, store, submit } = await fixture();
  let delegation!: SwarmDelegation;
  const swarm = {
    id: 'team',
    memberName: 'lead',
    fork: false,
    bind: async (record: SwarmDelegation) => {
      delegation = record;
    },
  };
  const first = call(`swarm:team:lead:${originId}:fresh:${uuid()}`);
  const start = coordinator.invoke(
    { parentId, originId, ...first, swarm },
    { action: 'start', description: '@lead', prompt: 'Research', fork: false, read_only: false },
    signal,
  );
  await drain();
  await settle(first.answerId);
  await drain();
  await start;
  await settle(originId);
  coordinator.suspend();
  coordinator = create();
  const next = call('follow-up', first.sessionId);
  const context = {
    parentId,
    originId,
    ...next,
    swarm: { ...swarm, delegation, previousAnswerId: first.answerId },
  };
  const command = { action: 'message', id: first.sessionId, message: 'Continue' } as const;
  const origin = await store.getMessage(parentId, originId);
  await expect(
    coordinator.invoke({ ...context, originId: origin!.parentId! }, command, signal),
  ).rejects.toThrow('Unknown task');
  await expect(
    coordinator.invoke({ ...context, parentId: uuid() }, command, signal),
  ).rejects.toThrow('Unknown task');
  await expect(
    coordinator.invoke(
      {
        ...context,
        swarm: { ...context.swarm, delegation: { ...delegation, callId: delegation.callId + 'x' } },
      },
      command,
      signal,
    ),
  ).rejects.toThrow('Unknown task');
  expect(submit).toHaveBeenCalledTimes(1);
  const pending = coordinator.invoke(context, command, signal);
  await drain();
  expect(submit).toHaveBeenCalledTimes(2);
  await settle(next.answerId);
  await drain();
  await expect(pending).resolves.toMatchObject({
    id: first.sessionId,
    report: 'Found',
    fileEntryIds: [],
    primedTools: [],
  });
});

test('all independent calls start before any sibling finishes', async () => {
  const { start, drain, parentId, submit, settle } = await fixture();
  const results = Promise.all(['a', 'b', 'c', 'd'].map((call) => start(call)));
  await drain();
  const tasks = await coordinator.activity(parentId);
  expect(tasks.map((task) => task.state)).toEqual(['running', 'running', 'running', 'running']);
  expect(submit).toHaveBeenCalledTimes(4);
  for (const task of tasks) await settle(task.answerId);
  await drain();
  await expect(results).resolves.toHaveLength(4);
});

test('a child cannot delegate even if a recursive call reaches the coordinator', async () => {
  const { start, drain, parentId, settle, signal } = await fixture();
  const result = start('a');
  await drain();
  const [child] = await coordinator.activity(parentId);
  await expect(
    coordinator.invoke(
      { parentId: child!.id, originId: child!.answerId, ...call('nested') },
      {
        action: 'start',
        description: 'Nested',
        prompt: 'Delegate again',
        fork: false,
        read_only: false,
      },
      signal,
    ),
  ).rejects.toThrow('Recursive delegation is disabled');
  expect(await coordinator.activity(child!.id)).toEqual([]);
  await settle(child!.answerId);
  await drain();
  await result;
});

async function withQueuedSibling() {
  const context = await fixture();
  const running = ['a', 'b', 'c'].map((call) => context.start(call));
  await context.drain();
  context.submit.mockImplementationOnce(async (_task, _run, _steer, signal) => {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
    signal.throwIfAborted();
  });
  const results = Promise.all([...running, context.start('d')]);
  await jest.advanceTimersByTimeAsync(1);
  const tasks = await coordinator.activity(context.parentId);
  expect(tasks.map((task) => task.state)).toEqual(['running', 'running', 'running', 'queued']);
  return { ...context, tasks, results };
}

test('stopping one task is scoped to the selected attempt and leaves siblings running', async () => {
  const { drain, parentId, stop, settle, submit, tasks, results } = await withQueuedSibling();
  const running = tasks[0]!;
  const queued = tasks[3]!;
  await coordinator.stopTask(uuid(), running.id, running.answerId);
  await coordinator.stopTask(parentId, running.id, queued.answerId);
  expect((await coordinator.get(running.id))!.runs[0]!.state).toBe('running');

  await coordinator.stopTask(parentId, queued.id, queued.answerId);
  await Promise.all([
    coordinator.stopTask(parentId, running.id, running.answerId),
    coordinator.stopTask(parentId, running.id, running.answerId),
  ]);
  await drain();
  await drain();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledWith(running.id, expect.any(String));
  expect(submit).toHaveBeenCalledTimes(4);
  expect((await coordinator.activity(parentId)).map((task) => task.state)).toEqual([
    'stopped',
    'running',
    'running',
    'stopped',
  ]);
  for (const task of tasks.slice(1, 3)) await settle(task.answerId);
  // A tap racing a saved answer must not turn completed work into a cancellation.
  await coordinator.stopTask(parentId, tasks[1]!.id, tasks[1]!.answerId);
  await drain();
  await expect(results).resolves.toMatchObject([
    { runs: [{ state: 'stopped' }] },
    { report: 'Found' },
    { report: 'Found' },
    { runs: [{ state: 'stopped' }] },
  ]);
});

test('a failed stop leaves the selected child available for another stop', async () => {
  const { start, drain, parentId, stop } = await fixture();
  const result = start('a');
  await drain();
  const [child] = await coordinator.activity(parentId);
  const cancel = () => coordinator.stopTask(parentId, child!.id, child!.answerId);
  stop.mockRejectedValueOnce(new Error('Temporarily unavailable'));
  await expect(cancel()).rejects.toThrow('Temporarily unavailable');
  expect(await coordinator.activity(parentId)).toMatchObject([{ state: 'running' }]);
  await cancel();
  await drain();
  await expect(result).resolves.toMatchObject({ runs: [{ state: 'stopped' }] });
});

test('stopping an answer cancels admitted and queued work, never another answer', async () => {
  const { drain, parentId, originId, submit, stop, signal, tasks, results } =
    await withQueuedSibling();
  const [first] = tasks;
  await expect(
    coordinator.invoke(
      { parentId: uuid(), originId, ...call('foreign', first!.id) },
      { action: 'stop', id: first!.id },
      signal,
    ),
  ).rejects.toThrow('Unknown task');
  await coordinator.stopOwned(parentId, uuid());
  expect(await coordinator.activity(parentId)).toEqual(tasks);
  expect(coordinator.isStopping(first!.id, first!.answerId)).toBe(false);
  await coordinator.stopOwned(parentId, originId);

  await drain();
  await drain();
  expect(submit).toHaveBeenCalledTimes(4);
  expect(stop).toHaveBeenCalledTimes(3);
  expect((await coordinator.activity(parentId)).every((item) => item.state === 'stopped')).toBe(
    true,
  );
  expect((await coordinator.activity(parentId)).map((task) => task.hasAnswer)).toEqual([
    true,
    true,
    true,
    false,
  ]);
  await results;
});

test('recovery never admits work after its owning answer stopped', async () => {
  const { start, drain, originId, submit, settle } = await fixture();
  const pending = start('late');
  await settle(originId, 'cancelled');
  await drain();
  await expect(pending).resolves.toMatchObject({ runs: [{ state: 'stopped' }] });
  expect(submit).not.toHaveBeenCalled();
});

test('retry replies and cancellation belong to the retrying answer', async () => {
  const { start, drain, parentId, originId, store, settle, signal } = await fixture();
  const initial = start('a');
  await drain();
  const [first] = await coordinator.activity(parentId);
  await settle(first!.answerId, 'interrupted');
  await drain();
  await initial;
  await settle(originId);
  const next = uuid();
  await store.reserveSubmission({
    ...facts,
    sessionId: parentId,
    userMessageId: uuid(),
    assistantMessageId: next,
  });
  const retry = coordinator.invoke(
    { parentId, originId: next, ...call('b', first!.id) },
    { action: 'retry', id: first!.id },
    signal,
  );
  await drain();
  await coordinator.stopTask(parentId, first!.id, first!.answerId);
  await drain();
  expect((await coordinator.activity(parentId)).at(-1)?.state).toBe('running');
  await coordinator.stopOwned(parentId, next);
  await drain();
  await drain();
  await retry;
  expect(await coordinator.activity(parentId)).toMatchObject([
    { originId, callId: 'a', state: 'interrupted' },
    { originId: next, callId: 'b', state: 'stopped' },
  ]);
});

test('stop interrupts a slow admission without holding back siblings', async () => {
  const { start, parentId, originId, submit, drain } = await fixture();
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let cancelled = false;
  submit.mockImplementationOnce(async (_task, _run, _steer, abort) => {
    abort?.addEventListener('abort', () => {
      cancelled = true;
      release();
    });
    await wait;
    abort?.throwIfAborted();
  });
  const results = Promise.all(['a', 'b', 'c', 'd'].map((id) => start(id)));
  await jest.advanceTimersByTimeAsync(5);
  expect(submit).toHaveBeenCalledTimes(4);
  const stopping = coordinator.stopOwned(parentId, originId);
  const abortedAtStop = cancelled;
  release();
  await stopping;
  await drain();
  await drain();
  await results;
  expect(abortedAtStop).toBe(true);
});

test('an isolated session cannot block another task when cancellation fails', async () => {
  const { start, parentId, originId, isolated, drain, settle, stop } = await fixture();
  const first = start('a');
  await drain();
  const [blocked] = await coordinator.activity(parentId);
  isolated.add(blocked!.id);
  stop.mockRejectedValue(new Error('Failed to recover'));
  await coordinator.stopOwned(parentId, originId);
  const second = start('b');
  await drain();
  const [, other] = await coordinator.activity(parentId);
  expect(other?.state).toBe('running');
  await settle(other!.answerId);
  await drain();
  await expect(first).resolves.toMatchObject({ runs: [{ state: 'interrupted' }] });
  await expect(second).resolves.toMatchObject({ report: 'Found' });
});

test('each attempt owns its workspace, files and citation links', async () => {
  const { start, parentId, originId, signal, drain, settle } = await fixture();
  const folder = uuid();
  const first = start('a', signal, folder);
  await drain();
  const [child] = await coordinator.activity(parentId);
  await settle(child!.answerId, 'success', [
    { id: 'text', type: 'text', state: 'done', text: 'Evidence [cite:web-1]' },
    { id: 'source', type: 'source-url', sourceId: 'web-1', url: 'https://example.org/page' },
    {
      id: 'file',
      type: 'file',
      purpose: 'artifact',
      fileEntryId: uuid(),
      filename: 'result.txt',
      mediaType: 'text/plain',
    },
  ]);
  await drain();
  const result = await first;
  expect(result).toMatchObject({ files: [{ filename: 'result.txt' }] });
  const next = coordinator.invoke(
    { parentId, originId, ...call('b', child!.id), workspaceFolderId: null },
    { action: 'message', id: child!.id, message: 'Only text' },
    signal,
  );
  await drain();
  const [, follow] = await coordinator.activity(parentId);
  await settle(follow!.answerId);
  await drain();
  expect(await next).toMatchObject({ report: 'Found', files: [] });
  expect(result).toMatchObject({ report: expect.stringContaining('https://example.org/page') });
  expect(coordinator.get(child!.id)?.runs.map((run) => run.workspaceFolderId)).toEqual([
    folder,
    null,
  ]);
});

test.each(['origin', 'follow-up'])(
  'deleting the %s leaves the private session intact until the parent is deleted',
  async (target) => {
    const { start, drain, parentId, originId, store, settle, signal } = await fixture();
    const first = start('a');
    await drain();
    const [child] = await coordinator.activity(parentId);
    await settle(child!.answerId);
    await drain();
    await first;
    await settle(originId);
    const next = uuid();
    await store.reserveSubmission({
      ...facts,
      sessionId: parentId,
      userMessageId: uuid(),
      assistantMessageId: next,
    });
    const follow = coordinator.invoke(
      { parentId, originId: next, ...call('follow', child!.id) },
      { action: 'message', id: child!.id, message: 'Delete this' },
      signal,
    );
    await drain();
    const [, deleted] = await coordinator.activity(parentId);
    await settle(deleted!.answerId);
    await drain();
    await follow;
    await settle(next);
    const revision = await store.getRuntimeRevision(child!.id);
    const message = await store.getMessage(parentId, target === 'origin' ? originId : next);
    await store.deleteTurn({ sessionId: parentId, turnId: message!.turnId! });
    expect(await store.getMessage(child!.id, deleted!.answerId)).toMatchObject({
      status: 'success',
    });
    expect((await store.getSession(child!.id))?.activeNodeId).toBe(deleted!.answerId);
    expect(await store.getRuntimeRevision(child!.id)).toBe(revision);
    expect(await store.subagents.list(parentId)).toEqual([{ id: child!.id, callId: 'a' }]);
    await store.deleteSession(parentId);
    expect(await store.getSession(child!.id)).toBeNull();
    expect(await store.listMessages(child!.id)).toEqual([]);
  },
);

test('preserves read_only, file_entry_ids, and primed tools across start and restart continuations', async () => {
  const { parentId, originId, store, submit, settle, create, drain, signal } = await fixture();
  const fileId = uuid();
  const startCall = call('start-read-only');
  const first = coordinator.invoke(
    { parentId, originId, ...startCall, workspaceFolderId: null },
    {
      action: 'start',
      description: 'Audit report',
      prompt: 'Inspect the attachment',
      fork: false,
      read_only: true,
      file_entry_ids: [fileId],
      tools: ['inspect_office_file'],
    },
    signal,
  );
  await drain();
  const [child] = await coordinator.activity(parentId);
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      id: child!.id,
      readOnly: true,
      fileEntryIds: [fileId],
      primedTools: ['inspect_office_file'],
    }),
    expect.anything(),
    false,
    expect.anything(),
  );
  await settle(child!.answerId);
  await drain();
  await first;

  // Record the parent's subagent tool call and simulate process restart.
  await settle(originId, 'success', [
    {
      id: 'tool-1',
      type: 'dynamic-tool',
      toolCallId: startCall.callId,
      toolRef: { source: 'meta', name: 'subagent' },
      toolName: 'subagent',
      title: 'Audit report',
      state: 'output-available',
      input: {
        description: 'Audit report',
        prompt: 'Inspect the attachment',
        fork: false,
        read_only: true,
        file_entry_ids: [fileId],
        tools: ['inspect_office_file'],
      },
      output: {
        value: {
          id: child!.id,
          delegation: {
            fork: false,
            readOnly: true,
            fileEntryIds: [fileId],
            primedTools: ['inspect_office_file'],
            inheritedFileEntryIds: [],
            inheritedSkillIds: [],
            inheritedWorkflowIds: [],
          },
        },
        artifacts: [],
      },
    },
  ]);
  const followOrigin = uuid();
  await store.reserveSubmission({
    ...facts,
    sessionId: parentId,
    userMessageId: uuid(),
    assistantMessageId: followOrigin,
  });
  coordinator.suspend();
  coordinator = create();
  submit.mockClear();

  const continued = coordinator.invoke(
    { parentId, originId: followOrigin, ...call('follow-read-only', child!.id) },
    { action: 'message', id: child!.id, message: 'Check section 2' },
    signal,
  );
  await drain();
  const [resumed] = await coordinator.activity(parentId);
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      id: child!.id,
      readOnly: true,
      fileEntryIds: [fileId],
      primedTools: ['inspect_office_file'],
    }),
    expect.anything(),
    false,
    expect.anything(),
  );
  await settle(resumed!.answerId);
  await drain();
  await continued;
});

test('model validation failure leaves no orphan private session row', async () => {
  const { parentId, originId, store, submit, stop, isolated, signal } = await fixture();
  const resolveModel = jest.fn(async () => {
    throw new Error('Model is not allowed.');
  });
  coordinator.suspend();
  coordinator = new SubagentCoordinator({
    store,
    tasks: store.subagents,
    submit,
    stop,
    enabled: () => true,
    resolveModel,
    status: () => null,
    isIsolated: (id: string) => isolated.has(id),
  });
  const ids = call('bad-model');
  await expect(
    coordinator.invoke(
      { parentId, originId, ...ids, workspaceFolderId: null },
      {
        action: 'start',
        description: 'Run with bad model',
        prompt: 'Analyze',
        fork: false,
        read_only: false,
        model: 'blocked::model',
      },
      signal,
    ),
  ).rejects.toThrow('Model is not allowed.');
  expect(resolveModel).toHaveBeenCalledWith(
    'blocked::model',
    expect.objectContaining({ fallbackModelId: modelId }),
  );
  expect(await store.getSession(ids.sessionId)).toBeNull();
  expect(await store.subagents.list(parentId)).toEqual([]);
});
