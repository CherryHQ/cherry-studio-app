import { v7 as uuid } from 'uuid';

import type { SubagentRun, SubagentTask } from '@/shared/contracts/agent';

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
  await coordinator.suspend();
  db.cleanup();
  jest.useRealTimers();
});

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
  const submit = jest.fn(async (task: SubagentTask, run: SubagentRun) => {
    const input = {
      ...facts,
      sessionId: task.id,
      userMessageId: run.userId,
      assistantMessageId: run.answerId,
    };
    if (await store.getSession(task.id)) await store.reserveSubmission(input);
    else await store.reserveInitialSubmission({ ...input, agentId });
  });
  const settle = (
    assistantMessageId: string,
    status: 'success' | 'cancelled' | 'interrupted' = 'success',
  ) =>
    store.finalizeAssistantMessage({
      assistantMessageId,
      status,
      parts:
        status === 'success' ? [{ id: 'text', type: 'text', text: 'Found', state: 'done' }] : [],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
    });
  const stop = jest.fn(async (id: string) => {
    const task = await store.subagents.get(id);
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
    });
  coordinator = create();
  const start = (callId: string, abort = signal) =>
    coordinator.invoke(
      { parentId, originId, callId },
      {
        action: 'start',
        description: 'Research',
        prompt: 'Find sources',
        fork: false,
      },
      abort,
    );
  const drain = async () => {
    coordinator.resume(signal);
    await jest.advanceTimersByTimeAsync(1);
    await coordinator.suspend();
  };
  return { start, drain, parentId, originId, store, submit, stop, settle, create, signal };
}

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
  expect(await coordinator.activity(parentId)).toEqual([]);
  expect(await store.getSession(first!.id)).toBeNull();
});

test('parallel calls return independent results, respecting the cap and releasing a slot', async () => {
  const { start, drain, parentId, submit, settle } = await fixture();
  const results = Promise.all(['a', 'b', 'c', 'd'].map((call) => start(call)));
  await drain();
  const tasks = await coordinator.activity(parentId);
  expect(tasks.map((task) => task.state)).toEqual(['running', 'running', 'running', 'queued']);
  await settle(tasks[1]!.answerId);
  await drain();
  expect(submit).toHaveBeenCalledTimes(4);
  for (const task of tasks.filter((item) => item !== tasks[1])) await settle(task.answerId);
  await drain();
  await expect(results).resolves.toHaveLength(4);
});

test('stopping an answer cancels admitted and queued work, never another answer', async () => {
  const { start, drain, parentId, originId, submit, stop, signal } = await fixture();
  const results = Promise.all(['a', 'b', 'c', 'd'].map((call) => start(call)));
  await drain();
  const [first] = await coordinator.activity(parentId);
  await expect(
    coordinator.invoke(
      { parentId: uuid(), originId, callId: 'foreign' },
      { action: 'stop', id: first!.id },
      signal,
    ),
  ).rejects.toThrow('Unknown task');
  await coordinator.stopOwned(parentId, uuid());
  await drain();
  expect(stop).not.toHaveBeenCalled();
  await coordinator.stopOwned(parentId, originId);
  await drain();
  await drain();
  expect(submit).toHaveBeenCalledTimes(3);
  expect(stop).toHaveBeenCalledTimes(3);
  expect((await coordinator.activity(parentId)).every((item) => item.state === 'stopped')).toBe(
    true,
  );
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
    { parentId, originId: next, callId: 'b' },
    { action: 'retry', id: first!.id },
    signal,
  );
  await drain();
  await coordinator.stopOwned(parentId, next);
  await drain();
  await drain();
  await retry;
  expect(await coordinator.activity(parentId)).toMatchObject([
    { originId, callId: 'a', state: 'interrupted' },
    { originId: next, callId: 'b', state: 'stopped' },
  ]);
});
