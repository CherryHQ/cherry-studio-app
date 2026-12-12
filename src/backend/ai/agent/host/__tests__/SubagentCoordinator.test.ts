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
    await store.reserveInitialSubmission({
      ...facts,
      agentId,
      sessionId: task.id,
      userMessageId: run.userId,
      assistantMessageId: run.answerId,
    });
  });
  const deliver = jest.fn(async () => {});
  const signal = new AbortController().signal;
  const create = () =>
    new SubagentCoordinator({
      store,
      tasks: store.subagents,
      submit,
      deliver,
      stop: jest.fn(),
      settings: () => ({ enabled: true, parallelism: 1, modelId: null, maxTurns: 24 }),
      resolveModel: async () => modelId,
      status: () => null,
    });
  coordinator = create();
  const start = (callId: string) =>
    coordinator.invoke(
      { parentId, originId, callId },
      {
        action: 'start',
        description: 'Research',
        prompt: 'Find sources',
        background: true,
        fork: false,
      },
      signal,
    );
  const drain = async () => {
    coordinator.resume(signal);
    await jest.advanceTimersByTimeAsync(1);
    await coordinator.suspend();
  };
  return { start, drain, parentId, store, submit, deliver, create };
}

test('replays tool calls and restarts without duplicating child submissions or reports', async () => {
  const { start, drain, parentId, store, submit, deliver, create } = await fixture();
  await start('a');
  await start('a');
  await start('b');
  await drain();
  expect(submit).toHaveBeenCalledTimes(1);
  coordinator = create();
  await drain();
  expect(submit).toHaveBeenCalledTimes(1);
  const [first, second] = await coordinator.list(parentId);
  expect(second!.runs[0]!.state).toBe('queued');
  await store.finalizeAssistantMessage({
    assistantMessageId: first!.runs[0]!.answerId,
    status: 'success',
    parts: [{ id: 'text', type: 'text', text: 'Found', state: 'done' }],
    usage: null,
    error: null,
    contextCheckpoint: null,
    runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
  });
  await drain();
  await drain();
  expect(submit).toHaveBeenCalledTimes(2);
  expect(deliver).toHaveBeenCalledTimes(1);
  expect(deliver).toHaveBeenCalledWith(
    expect.objectContaining({ report: 'Found' }),
    expect.anything(),
  );
  await store.deleteSession(parentId);
  expect(await coordinator.list(parentId)).toEqual([]);
  expect(await store.getSession(first!.id)).toBeNull();
});

test('only the owning conversation can stop a queued task and stopping prevents admission', async () => {
  const { start, drain, parentId, submit } = await fixture();
  await start('a');
  const [task] = await coordinator.list(parentId);
  const stop = { action: 'stop' as const, id: task!.id };
  await expect(coordinator.control(uuid(), stop)).rejects.toThrow('Unknown task');
  await coordinator.control(parentId, stop);
  await drain();
  expect(submit).not.toHaveBeenCalled();
  expect((await coordinator.get(task!.id))!.runs[0]!.state).toBe('stopped');
});
