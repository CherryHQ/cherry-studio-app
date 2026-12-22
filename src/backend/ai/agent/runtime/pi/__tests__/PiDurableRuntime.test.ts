import { BACKGROUND_CONTEXT, type Context } from '@earendil-works/chord/context';
import type { Api, AssistantMessage, Model } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import {
  AssistantEntry,
  CompactionTask,
  createRegistry,
  CompactionEntry,
  ResetEntry,
  defineDocFamily,
  defineTask,
  defineTool,
  Harness,
  hook,
  InboxDoc,
  LiveDoc,
  GenerationTask,
  MemoryStorage,
  ProviderDoc,
  ToolResultEntry,
  ToolTask,
  UserEntry,
  type ConversationId,
  type CommitOptions,
  type SubmissionId,
  type TaskGraphNode,
  type TaskId,
  type Tx,
} from '@earendil-works/pi-durable';
import { SqliteStorage } from '@earendil-works/pi-durable/storage/sqlite';

import { projectDiagnosticLog } from '@/backend/services/diagnostics/diagnosticMetadata';
import { installLogWriter } from '@/shared/core/logger/LoggerService';

import { estimatePiContextUsage } from '../modelMessages';
import { hasRunnablePiTasks, PiDurableRuntime } from '../PiDurableRuntime';
import { emptyAssistantMessage } from '../piStreamEvents';
import { ToolInstructions } from '../piToolInstructions';
import { createPiContextCheckpoint, createWorkingPiEntries } from '../piWorkingHistory';
import { openCompactionFixture, openSqlite } from './_piSqlite';

function options() {
  return {
    models: createModels({
      authContext: { env: async () => undefined, fileExists: async () => false },
    }),
    registry: createRegistry(),
    settings: { afterFailedRun: 'continue' as const },
  };
}

const seed = {
  sessionId: 'business-session',
  revision: 0,
  agent: { instructions: 'Continue the conversation.' },
  entries: [
    {
      kind: UserEntry.kind,
      model: [{ role: 'user' as const, content: 'Remember the blue theme.', timestamp: 1 }],
    },
  ],
};

async function traceSubmissionReads(runtime: PiDurableRuntime, action: () => Promise<void>) {
  const conversation = (await runtime.conversation(seed.sessionId))!;
  const resolveConversation = jest.spyOn(runtime, 'conversation').mockResolvedValue(conversation);
  const commit = conversation.commit.bind(conversation);
  const reads: SubmissionId[] = [];
  const traced = jest
    .spyOn(conversation, 'commit')
    .mockImplementation(
      <T>(change: (tx: Tx) => T | Promise<T>, context: Context, options?: CommitOptions) =>
        commit(
          async (tx) => {
            const submission = jest.spyOn(tx, 'submission');
            try {
              return await change(tx);
            } finally {
              reads.push(...submission.mock.calls.map(([id]) => id));
              submission.mockRestore();
            }
          },
          context,
          options,
        ),
    );
  try {
    await action();
    return reads;
  } finally {
    traced.mockRestore();
    resolveConversation.mockRestore();
  }
}

test('execution protection follows runnable work, including due sleeps and cancellation', () => {
  const task: TaskGraphNode = {
    id: 1 as TaskId,
    kind: 'pi.generation',
    conversationId: 1 as ConversationId,
    background: false,
    abortRequested: false,
    conversations: [],
    state: { status: 'sleeping', phase: 'generate', until: 2000 },
  };
  expect(hasRunnablePiTasks({ tasks: { '1': task } }, 1000)).toBe(false);
  expect(hasRunnablePiTasks({ tasks: { '1': task } }, 2000)).toBe(true);
  const signalSleep: TaskGraphNode = {
    ...task,
    state: { status: 'sleeping', phase: 'generate', signals: [{ signal: 'resume', key: 'key' }] },
  };
  expect(hasRunnablePiTasks({ tasks: { '1': signalSleep } }, 3000)).toBe(false);
  const joining = {
    ...task,
    id: 3 as TaskId,
    state: { status: 'waiting', phase: 'generate', on: [task.id, 2 as TaskId], policy: 'any' },
  } satisfies TaskGraphNode;
  expect(hasRunnablePiTasks({ tasks: { '1': task, '3': joining } }, 1000)).toBe(true);
  expect(
    hasRunnablePiTasks(
      {
        tasks: {
          '1': task,
          '3': { ...joining, state: { ...joining.state, policy: 'allSettled' } },
        },
      },
      1000,
    ),
  ).toBe(false);
  expect(hasRunnablePiTasks({ tasks: { '1': { ...task, abortRequested: true } } }, 1000)).toBe(
    true,
  );
  const pending: TaskGraphNode = { ...task, state: { status: 'pending', phase: 'generate' } };
  expect(hasRunnablePiTasks({ tasks: { '1': { ...pending, blocked: 'migration_failed' } } })).toBe(
    false,
  );
  expect(hasRunnablePiTasks({ tasks: { '1': { ...pending, blocked: 'missing_task' } } })).toBe(
    false,
  );
  const blockedAbort: TaskGraphNode = { ...pending, blocked: 'missing_task', abortRequested: true };
  expect(hasRunnablePiTasks({ tasks: { '1': blockedAbort } })).toBe(false);
  expect(hasRunnablePiTasks({ tasks: { '1': { ...pending, abortRequested: true } } })).toBe(true);
  expect(hasRunnablePiTasks({ tasks: { '1': pending, '2': task } }, 1000)).toBe(true);
  expect(hasRunnablePiTasks({ tasks: {} })).toBe(false);
});

describe('durable work and retirement on Pi SQLite', () => {
  const { sessionId } = seed;

  test.each(['stop', 'abort'])(
    '%s withdraws the queued summary once its generation ends',
    async (operation) => {
      const storage = await SqliteStorage.open(openSqlite(':memory:'));
      const { runtime, queueSummary } = await openCompactionFixture(storage);
      try {
        const { conversation, taskId, writeId } = await queueSummary(sessionId);
        expect(await storage.task(taskId, BACKGROUND_CONTEXT)).toMatchObject({
          kind: CompactionTask.definition.name,
          background: true,
          state: {
            status: 'terminal',
            outcome: { status: 'completed', result: { submissionId: writeId } },
          },
        });
        expect((await runtime.inspect()).submissions).toMatchObject([
          { type: 'input', status: 'placed', requestId: 'turn-1' },
          { type: 'write', status: 'queued', id: writeId, requestId: `compaction:${taskId}` },
        ]);
        expect((await runtime.snapshotDocument(InboxDoc, conversation.id))?.items).toMatchObject([
          { id: writeId, mode: 'write', entry: { kind: CompactionEntry.kind } },
        ]);

        if (operation === 'stop') await runtime.stop(sessionId, 'turn-1');
        else await runtime.abort(sessionId);

        expect(await runtime.inspect()).toMatchObject({ tasks: [], submissions: [] });
        expect(await storage.submission(writeId, BACKGROUND_CONTEXT)).toMatchObject({
          status: 'unanswered',
          reason: 'aborted',
        });
        expect((await runtime.snapshotDocument(InboxDoc, conversation.id))?.items).toEqual([]);
        await runtime.retireSession(sessionId);
        expect(await runtime.binding(sessionId)).toBeUndefined();
        expect((await runtime.inspect()).submissions).toEqual([]);
      } finally {
        await runtime.close();
      }
    },
  );

  test('leaves a summary for an active run or its queued follow-up and reconciles it only once both are gone', async () => {
    const { runtime, queueSummary, prepare } = await openCompactionFixture(
      await SqliteStorage.open(openSqlite(':memory:')),
    );
    try {
      const { writeId } = await queueSummary(sessionId);
      expect(await runtime.reconcileStrandedWork()).toBe(0);
      const waiting = await runtime.submit(
        sessionId,
        { type: 'input', requestId: 'next', content: 'Next question', whenBusy: 'followUp' },
        { userMessageId: 'user-2', assistantMessageId: 'assistant-2' },
      );
      await runtime.stop(sessionId, 'turn-1');
      expect(await runtime.inspect()).toMatchObject({
        tasks: [],
        submissions: [
          { id: writeId, status: 'queued', type: 'write' },
          { id: waiting.id, status: 'queued', type: 'input' },
        ],
      });
      expect(await runtime.reconcileStrandedWork()).toBe(0);
      expect(await runtime.withdrawInput(sessionId, 'next')).toBe('aborted');
      await prepare('other');
      const aborted = await runtime.abort('other');
      expect(aborted).toEqual({ withdrawn: [] });
      expect((await runtime.inspect()).submissions).toMatchObject([{ id: writeId }]);
      expect(await runtime.reconcileStrandedWork()).toBe(1);
      expect(await runtime.reconcileStrandedWork()).toBe(0);
      expect((await runtime.inspect()).submissions).toEqual([]);
    } finally {
      await runtime.close();
    }
  });

  test('abort returns withdrawn queued inputs with their request IDs', async () => {
    const { runtime, queueSummary } = await openCompactionFixture(
      await SqliteStorage.open(openSqlite(':memory:')),
    );
    try {
      await queueSummary(sessionId);
      const waiting = await runtime.submit(
        sessionId,
        {
          type: 'input',
          requestId: 'queued-follow-up',
          content: 'Wait here',
          whenBusy: 'followUp',
        },
        { userMessageId: 'user-2', assistantMessageId: 'assistant-2' },
      );
      const aborted = await runtime.abort(sessionId);
      expect(aborted).toEqual({
        withdrawn: [{ submissionId: waiting.id, requestId: 'queued-follow-up' }],
      });
      expect(await runtime.inspect()).toMatchObject({ tasks: [], submissions: [] });
    } finally {
      await runtime.close();
    }
  });

  test.each(['task', 'input'])(
    'keeps a summary if a new %s arrives during the proof',
    async (work) => {
      const storage = await SqliteStorage.open(openSqlite(':memory:'));
      const { runtime, queueSummary } = await openCompactionFixture(storage);
      try {
        const { conversation, writeId } = await queueSummary(sessionId);
        await conversation.abort(BACKGROUND_CONTEXT, { background: true });
        // The first inspection is already stale by the time the owner lookup returns.
        const lookup = storage.conversation.bind(storage);
        jest.spyOn(storage, 'conversation').mockImplementationOnce(async (...args) => {
          const record = await lookup(...args);
          await conversation.commit(async (tx) => {
            if (work === 'task') {
              const missing = defineTask({ ...GenerationTask.definition, name: 'test.late-task' });
              await tx.createTask(missing, {}, { ownership: { kind: 'conversation' } });
            } else {
              await tx.createSubmission({
                conversationId: conversation.id,
                type: 'input',
                status: 'queued',
              });
            }
          }, BACKGROUND_CONTEXT);
          return record;
        });
        expect(await runtime.reconcileStrandedWork()).toBe(0);
        expect((await storage.submission(writeId, BACKGROUND_CONTEXT))?.status).toBe('queued');
      } finally {
        await runtime.close();
      }
    },
  );

  test('keeps the summary while compactContext is still waiting for its submission', async () => {
    const fixture = await openCompactionFixture(await SqliteStorage.open(openSqlite(':memory:')));
    const { runtime } = fixture;
    const caller = new AbortController();
    try {
      await fixture.prepare(sessionId);
      const cancelled = expect(runtime.compactContext(sessionId, caller.signal)).rejects.toThrow();
      await fixture.compactStarted;
      const { writeId } = await fixture.queueSummary(sessionId);
      await runtime.stop(sessionId, 'turn-1');
      expect(await runtime.reconcileStrandedWork()).toBe(0);
      expect(await runtime.inspect()).toMatchObject({
        tasks: [],
        submissions: [{ id: writeId, status: 'queued', type: 'write' }],
      });
      caller.abort();
      await cancelled;
      expect(await runtime.reconcileStrandedWork()).toBe(1);
      expect((await runtime.inspect()).submissions).toEqual([]);
    } finally {
      caller.abort();
      fixture.finishSummary();
      await runtime.close();
    }
  });

  test.each([
    'missing inbox item',
    'wrong entry kind',
    'live run',
    'live compaction',
    'placed continue',
    'blocked task',
  ])(
    'leaves a completed summary queued when evidence conflicts with its receipt (%s)',
    async (conflict) => {
      const storage = await SqliteStorage.open(openSqlite(':memory:'));
      const { runtime, queueSummary } = await openCompactionFixture(storage);
      try {
        const { conversation, taskId, writeId } = await queueSummary(sessionId);
        const { id } = conversation;
        const run = (await runtime.snapshotDocument(LiveDoc, id))!.run!;
        // Native abort leaves the write. Change one fact at a time while retaining its genuine receipt.
        await conversation.abort(BACKGROUND_CONTEXT, { background: true });
        await conversation.commit(async (tx) => {
          const live = await tx.doc(LiveDoc, id);
          const inbox = await tx.doc(InboxDoc, id);
          if (conflict === 'missing inbox item') inbox.items = [];
          if (conflict === 'wrong entry kind')
            inbox.items = [
              { id: writeId, mode: 'write', entry: { kind: ResetEntry.kind, head: 'self' } },
            ];
          if (conflict === 'live run') live.run = { ...run, inputs: [...run.inputs] };
          if (conflict === 'live compaction')
            live.compactions = [{ taskId, trigger: 'threshold', blocking: false, attempt: 1 }];
          if (conflict === 'placed continue')
            await tx.createSubmission({ conversationId: id, type: 'continue', status: 'placed' });
          if (conflict === 'blocked task') {
            const missing = defineTask({ ...GenerationTask.definition, name: 'test.unregistered' });
            await tx.createTask(missing, {}, { ownership: { kind: 'conversation' } });
          }
        }, BACKGROUND_CONTEXT);
        expect(await runtime.reconcileStrandedWork()).toBe(0);
        expect(await storage.submission(writeId, BACKGROUND_CONTEXT)).toMatchObject({
          status: 'queued',
        });
      } finally {
        await runtime.close();
      }
    },
  );

  test('retains unrelated writes and lookalikes lacking the matching compaction receipt', async () => {
    const { runtime, queueSummary } = await openCompactionFixture(
      await SqliteStorage.open(openSqlite(':memory:')),
    );
    try {
      const { conversation, taskId } = await queueSummary(sessionId);
      await conversation.reset('Keep this reset', BACKGROUND_CONTEXT);
      // The numeric task is real, but its terminal receipt belongs to the original write.
      const lookalike = await conversation.submit(
        {
          type: 'write',
          requestId: `compaction:0${taskId}`,
          entry: { kind: CompactionEntry.kind, head: 'self' },
        },
        BACKGROUND_CONTEXT,
      );
      await runtime.abort(sessionId);
      expect(await runtime.reconcileStrandedWork()).toBe(0);
      expect((await runtime.snapshotDocument(InboxDoc, conversation.id))?.items).toMatchObject([
        { mode: 'write', entry: { kind: ResetEntry.kind } },
        { mode: 'write', id: lookalike.id, entry: { kind: CompactionEntry.kind } },
      ]);
      await expect(runtime.retireSession(sessionId)).rejects.toThrow(/unfinished/i);
      expect(await runtime.binding(sessionId)).toMatchObject({ conversationId: conversation.id });
      expect((await runtime.inspect()).submissions).toHaveLength(2);
    } finally {
      await runtime.close();
    }
  });

  test.each(['task', 'queued write', 'placed continue'])(
    'preserves the binding for an unfinished %s even without a live or inbox reference',
    async (work) => {
      const runtime = await PiDurableRuntime.open(
        await SqliteStorage.open(openSqlite(':memory:')),
        options(),
      );
      try {
        const { id: conversationId } = await runtime.ensureConversation(seed);
        await runtime.commitConversation(sessionId, async (tx) => {
          if (work === 'task') {
            await tx.createTask(
              GenerationTask,
              {},
              { ownership: { kind: 'conversation' }, conversationId },
            );
          } else if (work === 'queued write') {
            await tx.createSubmission({ conversationId, type: 'write', status: 'queued' });
          } else {
            await tx.createSubmission({ conversationId, type: 'continue', status: 'placed' });
          }
        });
        const before = await runtime.inspect();
        expect(before.tasks.length + before.submissions.length).toBe(1);
        await expect(runtime.retireSession(sessionId)).rejects.toThrow(/unfinished/i);
        expect(await runtime.binding(sessionId)).toMatchObject({
          conversationId,
          revision: seed.revision,
        });
        expect(await runtime.inspect()).toEqual(before);
      } finally {
        await runtime.close();
      }
    },
  );

  test('a write arriving after the retirement scan keeps its binding and logs only the refusal reason', async () => {
    const storage = await SqliteStorage.open(openSqlite(':memory:'));
    const runtime = await PiDurableRuntime.open(storage, options());
    const writer = jest.fn(projectDiagnosticLog);
    const detach = installLogWriter(writer);
    try {
      const conversation = await runtime.ensureConversation(seed);
      const scan = storage.scanSubmissions.bind(storage);
      jest.spyOn(storage, 'scanSubmissions').mockImplementationOnce(async (...args) => {
        const page = await scan(...args);
        await conversation.commit(
          (tx) =>
            tx.createSubmission({
              conversationId: conversation.id,
              type: 'write',
              requestId: 'private-request',
              status: 'queued',
            }),
          BACKGROUND_CONTEXT,
        );
        return page;
      });
      await expect(runtime.retireSession(sessionId)).rejects.toThrow(/unfinished/i);
      expect((await runtime.binding(sessionId))?.conversationId).toBe(conversation.id);
      expect((await runtime.inspect()).submissions).toMatchObject([{ status: 'queued' }]);
      expect(writer).toHaveReturnedWith(
        expect.objectContaining({
          message: 'Pi working copy retirement refused',
          facts: expect.objectContaining({
            operation: 'pi.retire',
            reasonCode: 'unfinished_submission',
            phase: 'queued',
          }),
        }),
      );
      expect(JSON.stringify(writer.mock.calls)).not.toMatch(/private-request|business-session/);
    } finally {
      detach();
      await runtime.close();
    }
  });

  test.each(['conversation', 'revision'])(
    'retirement rechecks a changed binding %s inside its commit',
    async (change) => {
      const runtime = await PiDurableRuntime.open(
        await SqliteStorage.open(openSqlite(':memory:')),
        options(),
      );
      try {
        const original = await runtime.ensureConversation(seed);
        const binding = runtime.binding.bind(runtime);
        jest.spyOn(runtime, 'binding').mockImplementationOnce(async (...args) => {
          const captured = await binding(...args);
          if (change === 'conversation') {
            await runtime.retireSession(sessionId);
            await runtime.ensureConversation(seed);
          } else {
            const [entry] = (await original.context(BACKGROUND_CONTEXT)).entries;
            await runtime.editReply(sessionId, {
              latest: undefined,
              revision: seed.revision,
              tail: entry!.id,
              edits: [{ action: 'omit', target: entry!.id }],
            });
          }
          return captured;
        });
        await expect(runtime.retireSession(sessionId)).rejects.toThrow();
        const current = await runtime.binding(sessionId);
        expect(current).toBeDefined();
        if (change === 'conversation') expect(current!.conversationId).not.toBe(original.id);
        else
          expect(current).toMatchObject({
            conversationId: original.id,
            revision: seed.revision + 1,
          });
      } finally {
        await runtime.close();
      }
    },
  );
});

describe('PiDurableRuntime identity and handoff', () => {
  test('repeated usage delivery checkpoints every change to the pending list', async () => {
    const storage = new MemoryStorage();
    const runtime = await PiDurableRuntime.open(storage, options());
    const commit = jest.spyOn(storage, 'commit');
    try {
      for (let index = 0; index < 5; index++) {
        const id = `usage-${index}`;
        const value = { tokens: index + 1 };
        await runtime.saveUsage(id, value);
        expect(await runtime.pendingUsage()).toEqual([{ id, value }]);
        await runtime.acknowledgeUsage(id);
        expect(await runtime.pendingUsage()).toEqual([]);
      }
      const pending = await storage.findDocument(
        { kind: 'cherry.usage-pending', scope: { kind: 'session' }, key: 'pending' },
        'current',
        BACKGROUND_CONTEXT,
      );
      const revisionKinds = commit.mock.calls
        .flatMap(([batches]) => batches.flat())
        .flatMap((write) =>
          write.type === 'document.change' && write.id === pending!.id ? [write.content.kind] : [],
        );
      expect(revisionKinds).toEqual(Array(9).fill('base'));
    } finally {
      await runtime.close();
    }
  });

  test('withdrawal uses the current predecessor after a different queued input is steered', async () => {
    class ReopenableStorage extends MemoryStorage {
      override async close() {}
    }
    const storage = new ReopenableStorage();
    const configuration = options();
    const hold = defineTask({
      name: 'test.idle-steer',
      version: 1,
      initial: () => ({ phase: 'wait' as const }),
      phases: {
        wait: (_task, taskRuntime, context) =>
          taskRuntime.sleepUntil(Date.now() + 60_000, { phase: 'wait' }, context),
      },
      abort: (_task, taskRuntime, context) =>
        taskRuntime.commit(async (tx) => {
          const live = await tx.doc(LiveDoc, taskRuntime.conversationId);
          delete live.run;
          return { status: 'terminal', outcome: { status: 'aborted' } };
        }, context),
    });
    configuration.registry.install({ name: 'test.idle-steer', tasks: [hold] });
    const runtimeOptions = {
      ...configuration,
      settings: { afterFailedRun: 'keep' as const },
    };
    let runtime = await PiDurableRuntime.open(storage, runtimeOptions);
    try {
      const conversation = await runtime.ensureConversation(seed);
      await conversation.commit(async (tx) => {
        const live = await tx.doc(LiveDoc, conversation.id);
        const taskId = await tx.createTask(
          hold,
          {},
          { ownership: { kind: 'conversation' }, conversationId: conversation.id },
        );
        live.run = { taskId, inputs: [], turns: 0 };
      }, BACKGROUND_CONTEXT);
      for (const [id, parent] of [
        ['waiting', 'active-answer'],
        ['guided', 'waiting-answer'],
        ['last', 'guided-answer'],
      ] as const) {
        await runtime.submit(
          seed.sessionId,
          { type: 'input', requestId: id, content: id, whenBusy: 'followUp' },
          {
            requestId: id,
            userMessageId: `${id}-user`,
            assistantMessageId: `${id}-answer`,
            metadata: { parentMessageId: parent },
          },
          { userMessageId: `${id}-user`, assistantMessageId: `${id}-answer` },
        );
      }
      // A caller captured waiting -> active before promotion. Withdrawal must not use it.
      const stale = await runtime.submissionMetadata(
        (await runtime.inputRecord(seed.sessionId, 'waiting'))!,
      );
      expect(stale).toMatchObject({ metadata: { parentMessageId: 'active-answer' } });
      await runtime.steerInput(seed.sessionId, 'guided');
      const fail = jest.spyOn(storage, 'commit').mockRejectedValueOnce(new Error('disk full'));
      await expect(runtime.withdrawInput(seed.sessionId, 'waiting')).rejects.toThrow('disk full');
      fail.mockRestore();
      // Pi fences a storage-failed harness; recovery reopens its last committed state.
      await runtime.close();
      runtime = await PiDurableRuntime.open(storage, runtimeOptions);
      expect((await runtime.inputRecord(seed.sessionId, 'waiting'))?.status).toBe('queued');
      expect(await runtime.inputParents(seed.sessionId, ['last-user'])).toEqual([
        {
          userMessageId: 'last-user',
          assistantMessageId: 'last-answer',
          parentMessageId: 'waiting-answer',
        },
      ]);
      const last = (await runtime.inputRecord(seed.sessionId, 'last'))!;
      const reads = await traceSubmissionReads(runtime, async () => {
        expect(await runtime.withdrawInput(seed.sessionId, 'waiting')).toBe('aborted');
      });
      expect(reads).toContain(last.id);
      expect(
        await runtime.submissionMetadata((await runtime.inputRecord(seed.sessionId, 'last'))!),
      ).toMatchObject({
        metadata: { parentMessageId: 'guided-answer' },
      });
      await runtime.close();
      runtime = await PiDurableRuntime.open(storage, runtimeOptions);
      expect(await runtime.inputParents(seed.sessionId, ['guided-user', 'last-user'])).toEqual([
        {
          userMessageId: 'guided-user',
          assistantMessageId: 'guided-answer',
          parentMessageId: 'active-answer',
        },
        {
          userMessageId: 'last-user',
          assistantMessageId: 'last-answer',
          parentMessageId: 'guided-answer',
        },
      ]);
      expect(await runtime.withdrawInput(seed.sessionId, 'waiting')).toBe('settled');
    } finally {
      await runtime.close();
    }
  });

  test('promotion after the run ends starts the steer without consuming an older follow-up', async () => {
    const configuration = options();
    const hold = defineTask({
      name: 'test.idle-steer',
      version: 1,
      initial: () => ({ phase: 'wait' as const }),
      phases: {
        wait: (_task, taskRuntime, context) =>
          taskRuntime.sleepUntil(Date.now() + 60_000, { phase: 'wait' }, context),
      },
      abort: (_task, taskRuntime, context) =>
        taskRuntime.commit(async (tx) => {
          const live = await tx.doc(LiveDoc, taskRuntime.conversationId);
          delete live.run;
          return { status: 'terminal', outcome: { status: 'aborted' } };
        }, context),
    });
    configuration.registry.install({ name: 'test.idle-steer', tasks: [hold] });
    const runtime = await PiDurableRuntime.open(new MemoryStorage(), {
      ...configuration,
      settings: { afterFailedRun: 'keep' },
    });
    try {
      const conversation = await runtime.ensureConversation(seed);
      await conversation.commit(async (tx) => {
        const live = await tx.doc(LiveDoc, conversation.id);
        const taskId = await tx.createTask(
          hold,
          {},
          { ownership: { kind: 'conversation' }, conversationId: conversation.id },
        );
        live.run = { taskId, inputs: [], turns: 0 };
      }, BACKGROUND_CONTEXT);
      for (const [id, parent] of [
        ['waiting', 'active-answer'],
        ['guided', 'waiting-answer'],
      ] as const) {
        await runtime.submit(
          seed.sessionId,
          { type: 'input', requestId: id, content: id, whenBusy: 'followUp' },
          {
            requestId: id,
            userMessageId: `${id}-user`,
            assistantMessageId: `${id}-answer`,
            metadata: { parentMessageId: parent },
          },
          { userMessageId: `${id}-user`, assistantMessageId: `${id}-answer` },
        );
      }
      // Model an ended run whose inbox has not resumed yet.
      await conversation.commit(async (tx) => {
        const live = await tx.doc(LiveDoc, conversation.id);
        for (const id of live.run!.inputs)
          tx.settleSubmission(id, { status: 'unanswered', reason: 'interrupted' });
        delete live.run;
      }, BACKGROUND_CONTEXT);
      expect(await runtime.steerInput(seed.sessionId, 'guided')).toMatchObject({
        status: 'accepted',
      });
      const guided = await runtime.inputRecord(seed.sessionId, 'guided:steer');
      expect(guided).toMatchObject({ entry: expect.any(Number) });
      // Starting a queued input while idle is a fresh turn, not a steer of an earlier turn.
      expect(await runtime.submissionMetadata(guided!)).toMatchObject({
        metadata: { parentMessageId: 'active-answer' },
      });
      expect(
        (
          (await runtime.submissionMetadata(guided!))?.metadata as
            | Record<string, unknown>
            | undefined
        )?.steer,
      ).toBeUndefined();
      expect(await runtime.inputRecord(seed.sessionId, 'waiting')).toMatchObject({
        status: 'queued',
      });
      expect(
        await runtime.submissionMetadata((await runtime.inputRecord(seed.sessionId, 'waiting'))!),
      ).toMatchObject({
        metadata: { parentMessageId: 'guided-answer' },
      });
      const watch = await runtime.watch(seed.sessionId);
      expect(watch.value.docs['pi.inbox']).toEqual({
        items: [expect.objectContaining({ mode: 'followUp', content: 'waiting' })],
      });
      await watch.stop();
      expect(await runtime.steerInput(seed.sessionId, 'guided')).toMatchObject({
        status: 'accepted',
      });
      expect(await runtime.inputRecord(seed.sessionId, 'guided:steer')).toMatchObject({
        id: guided!.id,
        entry: guided!.entry,
      });
    } finally {
      await runtime.close();
    }
  });

  test('task-scoped stop keeps pre-upgrade inputs and restores a pending steer in place', async () => {
    class ReopenableStorage extends MemoryStorage {
      override async close() {}
    }
    const storage = new ReopenableStorage();
    const configuration = options();
    const hold = defineTask({
      name: 'test.stop-keep',
      version: 1,
      initial: () => ({ phase: 'wait' as const }),
      phases: {
        wait: (_task, taskRuntime, context) =>
          taskRuntime.sleepUntil(Date.now() + 60_000, { phase: 'wait' }, context),
      },
      abort: (_task, taskRuntime, context) =>
        taskRuntime.commit(async (tx) => {
          const live = await tx.doc(LiveDoc, taskRuntime.conversationId);
          for (const id of live.run!.inputs)
            tx.settleSubmission(id, { status: 'unanswered', reason: 'aborted' });
          delete live.run;
          return { status: 'terminal', outcome: { status: 'aborted' } };
        }, context),
    });
    configuration.registry.install({ name: 'test.stop-keep', tasks: [hold] });
    let runtime = await PiDurableRuntime.open(storage, configuration);
    try {
      const conversation = await runtime.ensureConversation(seed);
      await conversation.commit(async (tx) => {
        const live = await tx.doc(LiveDoc, conversation.id);
        const taskId = await tx.createTask(
          hold,
          {},
          { ownership: { kind: 'conversation' }, conversationId: conversation.id },
        );
        const entry = await tx.appendEntry(UserEntry, conversation.id, {
          model: [{ role: 'user', content: 'active', timestamp: 1 }],
        });
        const active = await tx.createSubmission({
          conversationId: conversation.id,
          requestId: 'active',
          type: 'input',
          status: 'placed',
          entry: entry.id,
        });
        live.run = { taskId, inputs: [active.id], turns: 0 };
      }, BACKGROUND_CONTEXT);
      for (const [id, parent] of [
        ['older', 'active-answer'],
        ['guided', 'older-answer'],
      ]) {
        await runtime.submit(
          seed.sessionId,
          { type: 'input', requestId: id, content: id, whenBusy: 'followUp' },
          {
            requestId: id,
            userMessageId: `${id}-user`,
            assistantMessageId: `${id}-answer`,
            metadata: { parentMessageId: parent },
          },
          { userMessageId: `${id}-user`, assistantMessageId: `${id}-answer` },
        );
      }
      expect(await runtime.steerInput(seed.sessionId, 'guided')).toMatchObject({
        status: 'accepted',
      });
      const before = (await runtime.snapshotDocument(InboxDoc, conversation.id))!.items;
      expect(before.map((item) => item.mode)).toEqual(['steer', 'followUp']);
      expect(before.every((item) => !('onAbort' in item))).toBe(true);
      await runtime.close();
      runtime = await PiDurableRuntime.open(storage, configuration);

      await runtime.stop(seed.sessionId, 'active');
      expect(await runtime.inputRecord(seed.sessionId, 'active')).toMatchObject({
        status: 'unanswered',
        reason: 'aborted',
      });
      expect((await runtime.snapshotDocument(InboxDoc, conversation.id))?.items).toEqual(
        before.map((item) => ({ ...item, mode: 'followUp' })),
      );
      const guided = (await runtime.inputRecord(seed.sessionId, 'guided:steer'))!;
      expect(guided).toMatchObject({ id: before[0]!.id, status: 'queued' });
      expect(await runtime.submissionMetadata(guided)).toMatchObject({
        metadata: { parentMessageId: 'active-answer' },
      });
      expect((await runtime.submissionMetadata(guided))?.metadata).not.toHaveProperty('steer');
      expect(await runtime.inputRecord(seed.sessionId, 'older')).toMatchObject({
        id: before[1]!.id,
        status: 'queued',
      });
      expect(await runtime.inputParents(seed.sessionId, ['older-user'])).toMatchObject([
        { parentMessageId: 'guided-answer' },
      ]);
    } finally {
      await runtime.close();
    }
  });

  test('reports recovered content without writing display estimates into execution history', async () => {
    const runtime = await PiDurableRuntime.open(new MemoryStorage(), options());
    try {
      const conversation = await runtime.ensureConversation({
        ...seed,
        entries: createWorkingPiEntries(
          {
            instructions: '',
            input: [],
            contextCheckpoint: null,
            history: [
              {
                turnId: 'earlier',
                messages: [
                  { role: 'user', parts: [{ type: 'text', text: 'Question.' }] },
                  {
                    role: 'assistant',
                    parts: [{ type: 'text', text: 'Searching. Cherries are red.' }],
                    contextTokens: 100,
                  },
                ],
              },
            ],
          },
          { api: 'cherry', id: 'model', provider: 'provider', input: ['text'] },
        ),
      });
      const before = await conversation.context(BACKGROUND_CONTEXT);
      expect(await runtime.contextUsageEstimate(seed.sessionId, before.entries.at(-1)!.id)).toEqual(
        { tokens: 11, estimated: true },
      );
      const after = await conversation.context(BACKGROUND_CONTEXT);
      expect(after.messages).toEqual(before.messages);
      expect(after.messages.at(-1)).toMatchObject({
        usage: { input: 100, output: 0, totalTokens: 100 },
      });
    } finally {
      await runtime.close();
    }
  });

  test('steering atomically replaces one queued input, preserves display IDs and deduplicates clicks', async () => {
    class ReopenableStorage extends MemoryStorage {
      override async close() {}
    }
    const storage = new ReopenableStorage();
    const hold = defineTask<Record<string, never>, { phase: 'wait' }, null>({
      name: 'test.hold-steer',
      version: 1,
      initial: () => ({ phase: 'wait' }),
      phases: {
        wait: (_task, taskRuntime, context) =>
          taskRuntime.sleepUntil(Date.now() + 60_000, { phase: 'wait' }, context),
      },
      abort: (_task, taskRuntime, context) =>
        taskRuntime.commit(async (tx) => {
          const live = await tx.doc(LiveDoc, taskRuntime.conversationId);
          delete live.run;
          return { status: 'terminal', outcome: { status: 'aborted' } };
        }, context),
    });
    const configuration = options();
    configuration.registry.install({ name: 'test.steer', tasks: [hold] });
    let runtime = await PiDurableRuntime.open(storage, configuration);
    try {
      const conversation = await runtime.ensureConversation(seed);
      await conversation.commit(async (tx) => {
        const live = await tx.doc(LiveDoc, conversation.id);
        const taskId = await tx.createTask(
          hold,
          {},
          { ownership: { kind: 'conversation' }, conversationId: conversation.id },
        );
        live.run = { taskId, inputs: [], turns: 0 };
      }, BACKGROUND_CONTEXT);
      for (const [id, parent] of [
        ['active', null],
        ['first', 'active-answer'],
        ['second', 'first-answer'],
      ] as const) {
        await runtime.submit(
          seed.sessionId,
          { type: 'input', requestId: id, content: id, whenBusy: 'followUp' },
          {
            requestId: id,
            userMessageId: `${id}-user`,
            assistantMessageId: `${id}-answer`,
            metadata: { parentMessageId: parent },
          },
          { userMessageId: `${id}-user`, assistantMessageId: `${id}-answer` },
        );
      }
      const active = (await runtime.inputRecord(seed.sessionId, 'active'))!;
      const first = (await runtime.inputRecord(seed.sessionId, 'first'))!;
      await conversation.commit(async (tx) => {
        const entry = await tx.appendEntry(UserEntry, conversation.id, {
          model: [{ role: 'user', content: 'active', timestamp: 1 }],
        });
        tx.placeSubmission(active.id, entry.id);
        (await tx.doc(LiveDoc, conversation.id)).run!.inputs.push(active.id);
        const inbox = await tx.doc(InboxDoc, conversation.id);
        inbox.items = inbox.items.filter(({ id }) => id !== active.id);
      }, BACKGROUND_CONTEXT);
      const original = await runtime.inputRecord(seed.sessionId, 'second');
      expect(original?.status).toBe('queued');
      const reads = await traceSubmissionReads(runtime, async () => {
        await expect(
          Promise.all([
            runtime.steerInput(seed.sessionId, 'second'),
            runtime.steerInput(seed.sessionId, 'second'),
          ]),
        ).resolves.toEqual([
          expect.objectContaining({ status: 'accepted' }),
          expect.objectContaining({ status: 'accepted' }),
        ]);
      });
      expect(reads).toEqual(expect.arrayContaining([first.id, original!.id, active.id]));
      const replacement = await runtime.inputRecord(seed.sessionId, 'second:steer');
      expect(replacement?.status).toBe('queued');
      expect(await runtime.inputRecord(seed.sessionId, 'second')).toMatchObject({
        status: 'unanswered',
        reason: 'aborted',
      });
      expect(await runtime.submissionForMessage(seed.sessionId, 'second-answer')).toMatchObject({
        record: { id: replacement!.id },
      });
      expect(await runtime.submissionMetadata(replacement!)).toMatchObject({
        metadata: { steer: true, parentMessageId: 'active-answer' },
      });
      expect(
        await runtime.submissionMetadata((await runtime.inputRecord(seed.sessionId, 'first'))!),
      ).toMatchObject({ metadata: { parentMessageId: 'second-answer' } });
      const watch = await runtime.watch(seed.sessionId);
      expect(watch.value.docs['pi.inbox']).toEqual({
        items: [
          expect.objectContaining({ id: replacement!.id, mode: 'steer', content: 'second' }),
          expect.objectContaining({ mode: 'followUp', content: 'first' }),
        ],
      });
      await watch.stop();
      const fail = jest.spyOn(storage, 'commit').mockRejectedValueOnce(new Error('disk full'));
      await expect(runtime.steerInput(seed.sessionId, 'first')).rejects.toThrow('disk full');
      fail.mockRestore();
      await runtime.close();
      runtime = await PiDurableRuntime.open(storage, configuration);
      expect((await runtime.inputRecord(seed.sessionId, 'first'))?.status).toBe('queued');
      expect(await runtime.inputRecord(seed.sessionId, 'first:steer')).toBeUndefined();
      expect(await runtime.steerInput(seed.sessionId, 'first')).toMatchObject({
        status: 'accepted',
      });
      expect(
        await runtime.submissionMetadata(
          (await runtime.inputRecord(seed.sessionId, 'second:steer'))!,
        ),
      ).toMatchObject({ metadata: { parentMessageId: 'active-answer' } });
      expect(
        await runtime.submissionMetadata(
          (await runtime.inputRecord(seed.sessionId, 'first:steer'))!,
        ),
      ).toMatchObject({ metadata: { parentMessageId: 'second-answer' } });
    } finally {
      await runtime.close();
    }
  });

  test('counts measured input, cached input and output, then follows compaction and reset context', async () => {
    const storage = new MemoryStorage();
    const runtime = await PiDurableRuntime.open(storage, options());
    try {
      const conversation = await runtime.ensureConversation({ ...seed, resourceFileEntryIds: [] });
      const response = {
        role: 'assistant',
        api: 'openai-completions',
        provider: 'provider',
        model: 'model',
        content: [{ type: 'text', text: 'Answer.' }],
        stopReason: 'stop',
        timestamp: 2,
        usage: {
          input: 100,
          cacheRead: 200,
          cacheWrite: 50,
          output: 25,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      } satisfies AssistantMessage;
      await conversation.commit(async (tx) => {
        for (let index = 0; index < 40; index++) {
          await tx.appendEntry(conversation.id, {
            kind: UserEntry.kind,
            model: [{ role: 'user', content: 'Older context', timestamp: 1 }],
          });
        }
      }, BACKGROUND_CONTEXT);
      const answer = await conversation.commit(
        (tx) => tx.appendEntry(conversation.id, { kind: 'pi.assistant', model: [response] }),
        BACKGROUND_CONTEXT,
      );
      const scan = jest.spyOn(storage, 'scanEntries');
      expect((await runtime.contextUsageEstimate(seed.sessionId, answer.id)).tokens).toBe(375);
      expect(scan.mock.calls.map(([query, , cursor]) => [query.order, cursor])).toEqual([
        ['descending', undefined],
      ]);
      const tail = await conversation.commit(
        (tx) =>
          tx.appendEntry(conversation.id, {
            kind: UserEntry.kind,
            model: [{ role: 'user', content: 'Next...', timestamp: 3 }],
          }),
        BACKGROUND_CONTEXT,
      );
      expect((await runtime.contextUsageEstimate(seed.sessionId, tail.id)).tokens).toBe(377);
      const later = await conversation.commit(async (tx) => {
        let last = tail;
        for (let index = 0; index < 16; index++)
          last = await tx.appendEntry(conversation.id, { kind: 'test.bookkeeping' });
        return last;
      }, BACKGROUND_CONTEXT);
      scan.mockClear();
      expect(await runtime.contextUsageEstimate(seed.sessionId, later.id)).toEqual({
        tokens: 377,
        estimated: true,
      });
      expect(scan).toHaveBeenCalledTimes(2);
      expect(scan.mock.calls.every(([query]) => query.order === 'descending')).toBe(true);
      expect(scan.mock.calls[1]?.[2]).toEqual({ after: expect.any(Number), order: 'descending' });
      const compacted = await conversation.commit(
        (tx) =>
          tx.appendEntry(conversation.id, {
            kind: CompactionEntry.kind,
            head: answer.id,
            data: { reason: 'manual' },
            model: [{ role: 'user', content: 'Summary', timestamp: 4 }],
          }),
        BACKGROUND_CONTEXT,
      );
      // The summary precedes retained messages, invalidating their older usage measurement.
      expect((await runtime.contextUsageEstimate(seed.sessionId, compacted.id)).tokens).toBe(6);
      // Reads remain tied to their captured watch frame even after a later compaction.
      expect((await runtime.contextUsageEstimate(seed.sessionId, answer.id)).tokens).toBe(375);
      const reset = await conversation.commit(
        (tx) => tx.appendEntry(conversation.id, { kind: ResetEntry.kind, head: 'self' }),
        BACKGROUND_CONTEXT,
      );
      expect((await runtime.contextUsageEstimate(seed.sessionId, reset.id)).tokens).toBe(0);
      const toolResult = await conversation.commit(async (tx) => {
        await tx.appendEntry(conversation.id, {
          kind: AssistantEntry.kind,
          model: [
            {
              ...response,
              timestamp: 5,
              stopReason: 'toolUse',
              content: [{ type: 'toolCall', id: 'lookup', name: 'search', arguments: {} }],
            },
          ],
        });
        return tx.appendEntry(conversation.id, {
          kind: ToolResultEntry.kind,
          model: [
            {
              role: 'toolResult',
              toolCallId: 'lookup',
              toolName: 'search',
              content: [{ type: 'text', text: 'Found.' }],
              isError: false,
              timestamp: 6,
            },
          ],
        });
      }, BACKGROUND_CONTEXT);
      scan.mockClear();
      expect(await runtime.contextUsageEstimate(seed.sessionId, toolResult.id)).toEqual({
        tokens: 377,
        estimated: true,
      });
      expect(scan.mock.calls.map(([query]) => query.order)).toEqual(['descending', 'ascending']);

      const rebuiltSeed = {
        ...seed,
        sessionId: 'checkpoint-rebuilt',
        entries: createWorkingPiEntries(
          {
            instructions: '',
            history: [],
            input: [],
            contextCheckpoint: createPiContextCheckpoint('prior-turn', [
              { role: 'user', content: 'Summary of the older conversation.', timestamp: 4 },
              response,
            ]),
          },
          { api: 'cherry', id: 'model', provider: 'provider', input: ['text'] },
        ),
      };
      const rebuilt = await runtime.ensureConversation(rebuiltSeed);
      jest.spyOn(runtime, 'conversation').mockResolvedValue(rebuilt);
      const view = await rebuilt.context(BACKGROUND_CONTEXT);
      const at = view.entries.at(-1)!.id;
      const expected = estimatePiContextUsage(view.messages);
      const fullContext = jest.spyOn(rebuilt, 'context');
      expect(await runtime.contextUsageEstimate(rebuiltSeed.sessionId, at)).toEqual({
        tokens: expected.tokens,
        estimated: true,
      });
      expect(fullContext).toHaveBeenCalledWith(BACKGROUND_CONTEXT, { at });

      fullContext.mockClear();
      const fresh = await rebuilt.commit(
        (tx) =>
          tx.appendEntry(rebuilt.id, {
            kind: AssistantEntry.kind,
            model: [{ ...response, timestamp: 5 }],
          }),
        BACKGROUND_CONTEXT,
      );
      expect(await runtime.contextUsageEstimate(rebuiltSeed.sessionId, fresh.id)).toEqual({
        tokens: 375,
      });
      expect(fullContext).not.toHaveBeenCalled();
    } finally {
      await runtime.close();
    }
  });
  test('forks replace current source grants with the supplied history prefix grants', async () => {
    const runtime = await PiDurableRuntime.open(new MemoryStorage(), options());
    try {
      const source = await runtime.ensureConversation({
        ...seed,
        resourceFileEntryIds: ['earlier-file'],
      });
      const at = await source.commit(
        async (tx) => (await tx.appendEntry(source.id, seed.entries[0]!)).id,
        BACKGROUND_CONTEXT,
      );
      await runtime.grantFiles(seed.sessionId, ['later-file']);
      await runtime.forkConversation(seed.sessionId, {
        ...seed,
        sessionId: 'fork',
        at,
        resourceFileEntryIds: ['earlier-file'],
      });
      expect(await runtime.resourceFileEntryIds('fork')).toEqual(['earlier-file']);
      expect(await runtime.resourceFileEntryIds(seed.sessionId)).toEqual([
        'earlier-file',
        'later-file',
      ]);
      await runtime.forkConversation(seed.sessionId, {
        ...seed,
        sessionId: 'empty-grants',
        at,
        resourceFileEntryIds: [],
      });
      expect(await runtime.resourceFileEntryIds('empty-grants')).toEqual([]);
    } finally {
      await runtime.close();
    }
  });

  test('file grants use bounded deltas and keep all grants at the next checkpoint', async () => {
    const storage = new MemoryStorage();
    const runtime = await PiDurableRuntime.open(storage, options());
    try {
      const conversation = await runtime.ensureConversation(seed);
      const document = await storage.findDocument(
        {
          kind: 'cherry.resources',
          scope: { kind: 'conversation', conversationId: conversation.id },
        },
        'current',
        BACKGROUND_CONTEXT,
      );
      if (!document) throw new Error('Expected a file grant document');

      const fileIds = Array.from({ length: 32 }, (_, index) => `file-${index}`);
      for (const id of fileIds) await runtime.grantFiles(seed.sessionId, [id]);
      const before = await storage.document(document.id, 'current', BACKGROUND_CONTEXT);
      expect(before?.deltasSinceBase).toBe(32);

      await runtime.grantFiles(seed.sessionId, ['last-file']);
      const after = await storage.document(document.id, 'current', BACKGROUND_CONTEXT);
      expect(after).toMatchObject({
        deltasSinceBase: 0,
        value: { fileEntryIds: [...fileIds, 'last-file'] },
      });
    } finally {
      await runtime.close();
    }
  });

  test.each(['1.4.0', '1.5.0'])(
    'reopens a %s run and advances waiting input after a missing-model failure',
    async (version) => {
      class ReopenableStorage extends MemoryStorage {
        override async close() {}
      }
      const generationVersion = version === '1.4.0' ? 1 : 2;
      const legacyGeneration = defineTask({
        ...GenerationTask.definition,
        version: generationVersion,
      });
      const storage = new ReopenableStorage();
      const first = await Harness.open(storage, options(), BACKGROUND_CONTEXT);
      const conversation = await first.createConversation(
        { ownership: { kind: 'ownerless' } },
        BACKGROUND_CONTEXT,
      );
      const savedRun = await conversation.commit(async (tx) => {
        const inbox = await tx.doc(InboxDoc, conversation.id);
        const live = await tx.doc(LiveDoc, conversation.id);
        const entry = await tx.appendEntry(conversation.id, seed.entries[0]!);
        const active = await tx.createSubmission({
          conversationId: conversation.id,
          type: 'input',
          status: 'placed',
          requestId: 'active',
          entry: entry.id,
        });
        const taskId = await tx.createTask(
          legacyGeneration,
          {},
          {
            ownership: { kind: 'conversation' },
            conversationId: conversation.id,
          },
        );
        const run = { taskId, inputs: [active.id] };
        live.run = { ...run, turns: 0 };
        const queued = await tx.createSubmission({
          conversationId: conversation.id,
          type: 'input',
          status: 'queued',
          requestId: 'waiting',
        });
        inbox.items.push({ id: queued.id, mode: 'followUp', content: 'Waiting' });
        return run;
      }, BACKGROUND_CONTEXT);
      await first.close(BACKGROUND_CONTEXT);
      if (version === '1.4.0') {
        // The current Harness initializes pi.live at v4. Replace its checkpoint only after close
        // with the published v1.4.0 shape, so no current reader migrates it before reopen.
        // https://github.com/earendil-works/pi/blob/v1.4.0/packages/durable/src/harness/live.ts
        const live = await storage.findDocument(
          { kind: 'pi.live', scope: { kind: 'conversation', conversationId: conversation.id } },
          'current',
          BACKGROUND_CONTEXT,
        );
        await storage.commit(
          [
            [
              {
                type: 'document.change',
                id: live!.id,
                content: { kind: 'base', version: 1, value: { run: savedRun } },
              },
            ],
          ],
          () => {},
          BACKGROUND_CONTEXT,
        );
        expect((await storage.document(live!.id, 'current', BACKGROUND_CONTEXT))?.version).toBe(1);
      }
      expect((await storage.task(savedRun.taskId, BACKGROUND_CONTEXT))?.version).toBe(
        generationVersion,
      );
      const reopened = await Harness.open(storage, options(), BACKGROUND_CONTEXT);
      try {
        const inspected = await reopened.inspect(BACKGROUND_CONTEXT);
        expect(inspected.submissions.map((record) => [record.requestId, record.status])).toEqual([
          ['active', 'placed'],
          ['waiting', 'queued'],
        ]);
        expect(inspected.tasks).toHaveLength(1);
        expect(
          (await reopened.snapshot(LiveDoc, conversation.id, BACKGROUND_CONTEXT))?.run?.turns,
        ).toBe(0);
        reopened.resume();
        expect(await reopened.waitForTask(savedRun.taskId, BACKGROUND_CONTEXT)).toMatchObject({
          version: 3,
        });
        await reopened.waitForIdle(BACKGROUND_CONTEXT);
        const records = await Promise.all(
          inspected.submissions.map(async ({ id }) =>
            (await reopened.submission(id, BACKGROUND_CONTEXT))!.status(BACKGROUND_CONTEXT),
          ),
        );
        expect(records.map((record) => record.status)).toEqual(['unanswered', 'unanswered']);
        expect(records.every((record) => record.entry !== undefined)).toBe(true);
        expect((await reopened.inspect(BACKGROUND_CONTEXT)).submissions).toEqual([]);
      } finally {
        await reopened.close(BACKGROUND_CONTEXT);
      }
    },
  );

  test('reopens a v3 live document and persists v4 generation and compaction backoffs', async () => {
    class ReopenableStorage extends MemoryStorage {
      override async close() {}
    }
    const context = BACKGROUND_CONTEXT;
    const storage = new ReopenableStorage();
    const first = await Harness.open(storage, options(), context);
    const conversation = await first.createConversation(
      { ownership: { kind: 'ownerless' } },
      context,
    );
    await first.close(context);
    const address = {
      kind: 'pi.live',
      scope: { kind: 'conversation' as const, conversationId: conversation.id },
    };
    const live = (await storage.findDocument(address, 'current', context))!;
    const generationRetry = { at: 1_000, error: 'Generation throttled' };
    const compactionRetry = { at: 2_000, error: 'Summarizer busy' };
    const generation = { attempt: 1, retry: generationRetry };
    const compaction = {
      taskId: 99,
      trigger: 'manual',
      blocking: false,
      attempt: 1,
      retry: compactionRetry,
    };
    await storage.commit(
      [
        [
          {
            type: 'document.change',
            id: live.id,
            content: { kind: 'base', version: 3, value: { generation, compactions: [compaction] } },
          },
        ],
      ],
      () => {},
      context,
    );
    const reopened = await Harness.open(storage, options(), context);
    try {
      const expectedGeneration = {
        ...generation,
        retry: { ...generationRetry, from: generationRetry.at },
      };
      const expectedCompaction = {
        ...compaction,
        retry: { ...compactionRetry, from: compactionRetry.at },
      };
      expect(await reopened.snapshot(LiveDoc, conversation.id, context)).toMatchObject({
        generation: expectedGeneration,
        compactions: [expectedCompaction],
      });
      await reopened.commit(async (tx) => {
        const state = await tx.doc(LiveDoc, conversation.id);
        state.generation!.attempt = 2;
      }, context);
      expect(await storage.document(live.id, 'current', context)).toMatchObject({
        version: 4,
        value: {
          generation: { ...expectedGeneration, attempt: 2 },
          compactions: [expectedCompaction],
        },
      });
    } finally {
      await reopened.close(context);
    }
  });

  test.each([3, 4])(
    'migrates a v%i tool task to v5 and preserves its unoffered flag',
    async (version) => {
      class ReopenableStorage extends MemoryStorage {
        override async close() {}
      }
      const storage = new ReopenableStorage();
      const configuration = options();
      const execute = jest.fn(async () => ({
        output: [{ type: 'text' as const, text: 'Executed' }],
      }));
      configuration.registry.install({
        name: 'test.lookup',
        tools: [
          defineTool({
            name: 'lookup',
            description: 'Look up an item.',
            parameters: { type: 'object' },
            execute,
          }),
        ],
      });
      const first = await Harness.open(storage, configuration, BACKGROUND_CONTEXT);
      const conversation = await first.createConversation(
        { ownership: { kind: 'ownerless' } },
        BACKGROUND_CONTEXT,
      );
      const taskId = await conversation.commit(async (tx) => {
        const assistant = await tx.appendEntry(AssistantEntry, conversation.id, {
          model: [
            {
              ...emptyAssistantMessage({
                api: 'openai-responses',
                provider: 'test',
                id: 'model',
                name: 'Model',
                baseUrl: '',
                input: ['text'],
                reasoning: false,
                contextWindow: 1024,
                maxTokens: 128,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              }),
              stopReason: 'toolUse',
              content: [{ type: 'toolCall', id: 'call', name: 'lookup', arguments: {} }],
            },
          ],
        });
        const legacyTool = defineTask({ ...ToolTask.definition, version });
        return tx.createTask(
          legacyTool,
          { kind: 'model', assistant: assistant.id, callId: 'call', unoffered: true },
          { ownership: { kind: 'conversation' } },
        );
      }, BACKGROUND_CONTEXT);
      await first.close(BACKGROUND_CONTEXT);
      expect(await storage.task(taskId, BACKGROUND_CONTEXT)).toMatchObject({ version });

      const reopened = await Harness.open(storage, configuration, BACKGROUND_CONTEXT);
      try {
        reopened.resume();
        expect(await reopened.waitForTask(taskId, BACKGROUND_CONTEXT)).toMatchObject({
          version: 5,
        });
        const restored = (await reopened.conversation(conversation.id, BACKGROUND_CONTEXT))!;
        expect((await restored.context(BACKGROUND_CONTEXT)).messages.at(-1)).toMatchObject({
          role: 'toolResult',
          toolCallId: 'call',
          isError: true,
        });
        expect(execute).not.toHaveBeenCalled();
      } finally {
        await reopened.close(BACKGROUND_CONTEXT);
      }
    },
  );

  test.each(['provider', 'hook', 'disabled'])('blocking compaction (%s)', async (source) => {
    const configuration = options();
    const beforeCompact = jest.fn(() => ({
      kind: 'failure' as const,
      failure: 'Compaction provider failed',
    }));
    if (source !== 'provider') {
      configuration.registry.install({
        name: 'test.summary-failure',
        hooks: [hook(CompactionTask, { beforeCompact })],
      });
    }
    const model: Model<Api> = {
      api: 'openai-responses',
      provider: 'test',
      id: 'small-context',
      name: 'Small context',
      baseUrl: '',
      contextWindow: 128,
      maxTokens: 32,
      input: ['text'],
      reasoning: false,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
    jest.spyOn(configuration.models, 'getModel').mockReturnValue(model);
    const summarize = jest.spyOn(configuration.models, 'completeSimple').mockResolvedValue({
      ...emptyAssistantMessage(model),
      stopReason: 'error',
      errorMessage: 'Compaction provider failed',
    });
    const generate = jest.spyOn(configuration.models, 'streamSimple').mockImplementation(() => {
      if (source !== 'disabled')
        throw new Error('A failed blocking compaction must not send oversized context');
      const stream = new AssistantMessageEventStream();
      stream.push({
        type: 'done',
        reason: 'stop',
        message: {
          ...emptyAssistantMessage(model),
          content: [{ type: 'text', text: 'Answered' }],
        },
      });
      stream.end();
      return stream;
    });
    const harness = await Harness.open(
      new MemoryStorage(),
      {
        ...configuration,
        settings: {
          ...configuration.settings,
          compaction: {
            enabled: true,
            reserveTokens: 32,
            keepRecentTokens: 1,
            backgroundTokens: 0,
            modelOverrides: { [`${model.provider}/${model.id}`]: { enabled: true } },
          },
          retry: { enabled: false },
        },
      },
      BACKGROUND_CONTEXT,
    );
    try {
      const conversation = await harness.createConversation(
        {
          ownership: { kind: 'ownerless' },
          agent: {
            model: { provider: model.provider, modelId: model.id },
            ...(source === 'disabled' ? { compaction: { enabled: false } } : {}),
          },
          init: async (tx, conversationId) => {
            await tx.appendEntry(UserEntry, conversationId, {
              model: [{ role: 'user', content: 'Old context '.repeat(200), timestamp: 1 }],
            });
          },
        },
        BACKGROUND_CONTEXT,
      );
      const first = await conversation.submit(
        {
          type: 'input',
          requestId: 'first',
          content: 'First input',
        },
        BACKGROUND_CONTEXT,
      );
      const second = await conversation.submit(
        {
          type: 'input',
          requestId: 'second',
          content: 'Queued input',
        },
        BACKGROUND_CONTEXT,
      );
      expect((await second.status(BACKGROUND_CONTEXT)).status).toBe('queued');
      harness.resume();
      await harness.waitForIdle(BACKGROUND_CONTEXT);
      for (const submission of [first, second]) {
        expect(await submission.status(BACKGROUND_CONTEXT)).toMatchObject(
          source === 'disabled'
            ? { status: 'done' }
            : {
                status: 'unanswered',
                reason: 'model_error',
                detail: expect.stringContaining('Compaction provider failed'),
                entry: expect.any(Number),
              },
        );
      }
      expect(beforeCompact).toHaveBeenCalledTimes(source === 'hook' ? 2 : 0);
      expect(summarize).toHaveBeenCalledTimes(source === 'provider' ? 2 : 0);
      expect(generate).toHaveBeenCalledTimes(source === 'disabled' ? 2 : 0);
      expect((await harness.inspect(BACKGROUND_CONTEXT)).submissions).toEqual([]);
    } finally {
      await harness.close(BACKGROUND_CONTEXT);
    }
  });

  test('reopening does not promote queued input in a task-owned conversation', async () => {
    class ReopenableStorage extends MemoryStorage {
      override async close() {}
    }
    const storage = new ReopenableStorage();
    const first = await Harness.open(storage, options(), BACKGROUND_CONTEXT);
    const parent = await first.createConversation(
      { ownership: { kind: 'ownerless' } },
      BACKGROUND_CONTEXT,
    );
    const childId = await parent.commit(async (tx) => {
      const owner = await tx.createTask(
        GenerationTask,
        {},
        { ownership: { kind: 'conversation' }, conversationId: parent.id },
      );
      const child = await tx.createConversation({ ownership: { kind: 'task', taskId: owner } });
      const inbox = await tx.doc(InboxDoc, child.id);
      const queued = await tx.createSubmission({
        conversationId: child.id,
        type: 'input',
        status: 'queued',
        requestId: 'child-input',
      });
      inbox.items.push({ id: queued.id, mode: 'followUp', content: 'Child input' });
      return child.id;
    }, BACKGROUND_CONTEXT);
    await first.close(BACKGROUND_CONTEXT);
    const reopened = await Harness.open(storage, options(), BACKGROUND_CONTEXT);
    try {
      const state = await reopened.inspect(BACKGROUND_CONTEXT);
      expect(state.submissions).toEqual([
        expect.objectContaining({
          conversationId: childId,
          requestId: 'child-input',
          status: 'queued',
        }),
      ]);
      expect(state.tasks).toHaveLength(1);
      expect(state.tasks.every((task) => task.record.conversationId !== childId)).toBe(true);
    } finally {
      await reopened.close(BACKGROUND_CONTEXT);
    }
  });

  test('seeds selected instructions and replaces the entire applicable set on the next configuration', async () => {
    const runtime = await PiDurableRuntime.open(new MemoryStorage(), options());
    try {
      const initial = [
        { key: 'skill:selected', text: 'Selected body.' },
        { key: 'skill:previous', text: 'Previous body.' },
      ];
      const conversation = await runtime.ensureConversation({
        ...seed,
        initialInstructions: initial,
      });
      const read = () =>
        conversation.commit(
          async (tx) =>
            (await tx.doc(ToolInstructions, conversation.id)).sections.map(({ key, text }) => ({
              key,
              text,
            })),
          BACKGROUND_CONTEXT,
        );
      expect(await read()).toEqual(initial);
      const current = [{ key: 'skill:selected', text: 'Adapted body.' }];
      await runtime.configure(
        seed.sessionId,
        seed.agent,
        {},
        BACKGROUND_CONTEXT,
        undefined,
        current,
      );
      expect(await read()).toEqual(current);
    } finally {
      await runtime.close();
    }
  });
  test('refuses the earlier authoritative binding and preserves its history for explicit migration', async () => {
    class ReopenableStorage extends MemoryStorage {
      override async close() {}
    }
    const storage = new ReopenableStorage();
    const oldBinding = defineDocFamily<{ conversationId: ConversationId | null }, null>({
      kind: 'cherry.session',
      version: 1,
      scope: 'session',
      checkpointWhen: () => false,
      family: true,
      initial: () => ({ conversationId: null }),
    });
    const old = await Harness.open(storage, options(), BACKGROUND_CONTEXT);
    const id = await old.commit(async (tx) => {
      const binding = await tx.doc(oldBinding, seed.sessionId, null);
      const conversation = await tx.createConversation({ ownership: { kind: 'ownerless' } });
      await tx.appendEntry(conversation.id, seed.entries[0]!);
      binding.conversationId = conversation.id;
      return conversation.id;
    }, BACKGROUND_CONTEXT);
    await old.close(BACKGROUND_CONTEXT);
    const runtime = await PiDurableRuntime.open(storage, options());
    try {
      await expect(runtime.sessions()).rejects.toThrow('predates Cherry-owned transcripts');
      const history = await storage.scanEntries(
        { conversationId: id },
        10,
        undefined,
        BACKGROUND_CONTEXT,
      );
      expect(history.items[0]?.model).toEqual(seed.entries[0]?.model);
    } finally {
      await runtime.close();
    }
  });

  test('history correlation scans each source once and follows later native submission commits', async () => {
    const storage = new MemoryStorage();
    const runtime = await PiDurableRuntime.open(storage, options());
    try {
      const conversation = await runtime.ensureConversation(seed);
      const scan = jest.spyOn(storage, 'scanSubmissions');
      await runtime.history(seed.sessionId, 1);
      const metadata = { userMessageId: 'user', assistantMessageId: 'assistant' };
      const input = await runtime.submit(
        seed.sessionId,
        { type: 'input', requestId: 'new', content: 'Continue' },
        metadata,
      );
      const record = await input.wait(BACKGROUND_CONTEXT);
      const history = await runtime.history(seed.sessionId, 256);
      expect(history.submissions).toContainEqual({ record, metadata });
      const compaction = await conversation.commit(
        (tx) =>
          tx.appendEntry(conversation.id, {
            kind: CompactionEntry.kind,
            head: 'self',
            data: { reason: 'manual' },
            model: [{ role: 'user', content: 'Summary', timestamp: Date.now() }],
          }),
        BACKGROUND_CONTEXT,
      );
      const scanEntries = jest.spyOn(storage, 'scanEntries');
      expect(await runtime.latestInput(seed.sessionId, compaction.id)).toEqual({
        record,
        metadata,
      });
      expect(scanEntries).not.toHaveBeenCalled();
      await runtime.history(seed.sessionId, 1);
      expect(
        scan.mock.calls.filter(([query]) => query.conversationId === conversation.id),
      ).toHaveLength(1);
      expect(await runtime.withdrawInput(seed.sessionId, 'new')).toBe('settled');
      expect(await runtime.withdrawInput(seed.sessionId, 'missing')).toBe('not_found');
      expect(await runtime.sessions()).toEqual([
        { sessionId: seed.sessionId, binding: await runtime.binding(seed.sessionId) },
      ]);
    } finally {
      await runtime.close();
    }
  });

  test('latest input waits for a stored submission to reach the warm index', async () => {
    class PublicationStorage extends MemoryStorage {
      publishing(publish: () => void) {
        publish();
      }
    }
    const storage = new PublicationStorage();
    const configuration = options();
    const harness = await Harness.open(storage, configuration, BACKGROUND_CONTEXT);
    const open = jest.spyOn(Harness, 'open').mockResolvedValueOnce(harness);
    const runtime = await PiDurableRuntime.open(storage, configuration).finally(() =>
      open.mockRestore(),
    );
    let releasePublication: (() => void) | undefined;
    try {
      const conversation = await runtime.ensureConversation(seed);
      expect(await runtime.placedInputs(seed.sessionId, { limit: 1 })).toEqual([]);

      const publication = Promise.withResolvers<() => void>();
      jest.spyOn(storage, 'publishing').mockImplementationOnce(publication.resolve);
      const submitted = conversation.commit(async (tx) => {
        const entry = await tx.appendEntry(conversation.id, seed.entries[0]!);
        return tx.createSubmission({
          conversationId: conversation.id,
          type: 'input',
          status: 'placed',
          requestId: 'stored-input',
          entry: entry.id,
        });
      }, BACKGROUND_CONTEXT);
      const publish = await Promise.race([publication.promise, submitted.then(() => undefined)]);
      if (!publish) throw new Error('Expected publication to be held');
      releasePublication = publish;
      const stored = await storage.submissionByRequest(
        conversation.id,
        'stored-input',
        BACKGROUND_CONTEXT,
      );
      if (stored?.entry === undefined)
        throw new Error('Expected a stored input before publication');

      // Model a lookup that resolved the session before the writer was admitted.
      jest.spyOn(runtime, 'conversation').mockResolvedValueOnce(conversation);
      const commit = harness.commit.bind(harness);
      jest.spyOn(harness, 'commit').mockImplementationOnce((read, context, commitOptions) =>
        commit(
          async (tx) => {
            const waitForEntryPublication = tx.waitForEntryPublication.bind(tx);
            jest.spyOn(tx, 'waitForEntryPublication').mockImplementationOnce((id) => {
              const publicationWait = waitForEntryPublication(id);
              publish();
              return publicationWait;
            });
            try {
              return await read(tx);
            } finally {
              // If the gate is omitted, release only after the callback has selected from the stale index.
              publish();
            }
          },
          context,
          commitOptions,
        ),
      );
      const latest = await runtime.latestInput(seed.sessionId, stored.entry);
      expect(latest?.record).toEqual(await submitted);
    } finally {
      releasePublication?.();
      await runtime.close();
    }
  });

  test('placed inputs respect fork boundaries and avoid bulk entry scans', async () => {
    const storage = new MemoryStorage();
    const runtime = await PiDurableRuntime.open(storage, options());
    const place = async (sessionId: string, requestId: string) => {
      const metadata = { requestId };
      const submission = await runtime.submit(
        sessionId,
        { type: 'input', requestId, content: requestId },
        metadata,
      );
      return { record: await submission.wait(BACKGROUND_CONTEXT), metadata };
    };
    try {
      const root = await runtime.ensureConversation(seed);
      const inherited = await place(seed.sessionId, 'inherited');
      const hidden = await place(seed.sessionId, 'hidden');
      const child = await runtime.forkConversation(seed.sessionId, {
        ...seed,
        sessionId: 'child',
        at: inherited.record.entry!,
        resourceFileEntryIds: [],
      });
      const newer = await place('child', 'newer');
      expect(newer.record.entry!).toBeGreaterThan(hidden.record.entry!);
      const grandchild = await runtime.forkConversation('child', {
        ...seed,
        sessionId: 'grandchild',
        at: newer.record.entry!,
        resourceFileEntryIds: [],
      });
      await grandchild.commit(async (tx) => {
        await tx.createSubmission({
          conversationId: grandchild.id,
          type: 'input',
          status: 'queued',
          requestId: 'queued',
        });
      }, BACKGROUND_CONTEXT);
      const scanEntries = jest.spyOn(storage, 'scanEntries');
      const readEntry = jest.spyOn(storage, 'entry');
      const scanSubmissions = jest.spyOn(storage, 'scanSubmissions');
      const byRequest = jest.spyOn(storage, 'submissionByRequest');
      const readMetadata = jest.spyOn(runtime, 'submissionMetadata');
      expect(
        await runtime.placedInputs('grandchild', {
          limit: 2,
          requestIds: ['inherited', 'hidden', 'inherited', 'newer', 'queued'],
        }),
      ).toEqual([newer, inherited]);
      expect(byRequest).toHaveBeenCalledTimes(3 * 4);
      expect(scanSubmissions).not.toHaveBeenCalled();
      expect(scanEntries).not.toHaveBeenCalled();
      expect(
        await runtime.placedInputs('grandchild', {
          limit: 2,
          maxEntryId: hidden.record.entry!,
          requestIds: ['newer', 'inherited'],
        }),
      ).toEqual([inherited]);
      expect(await runtime.placedInputs('grandchild', { limit: 1, requestIds: [] })).toEqual([]);
      readMetadata.mockClear();
      expect(await runtime.placedInputs('grandchild', { limit: 1 })).toEqual([newer]);
      expect(readMetadata).toHaveBeenCalledTimes(1);
      expect(scanSubmissions.mock.calls.map(([query]) => query.conversationId)).toEqual([
        grandchild.id,
        child.id,
      ]);
      expect(await runtime.placedInputs('grandchild', { limit: 3 })).toEqual([newer, inherited]);
      expect(await runtime.latestInput('grandchild', hidden.record.entry!)).toEqual(inherited);
      expect(scanEntries).not.toHaveBeenCalled();
      expect(readEntry).not.toHaveBeenCalledWith(
        grandchild.id,
        hidden.record.entry,
        BACKGROUND_CONTEXT,
      );
      expect(scanSubmissions.mock.calls.map(([query]) => query.conversationId)).toEqual([
        grandchild.id,
        child.id,
        root.id,
      ]);
    } finally {
      await runtime.close();
    }
  });

  test('native admission deduplicates retries and keeps immutable display identities', async () => {
    const runtime = await PiDurableRuntime.open(new MemoryStorage(), options());
    const metadata = { userMessageId: 'user', assistantMessageId: 'assistant', version: 1 };
    const draft = { type: 'input' as const, requestId: 'request', content: 'Continue' };
    try {
      await runtime.ensureConversation(seed);
      const [first, repeated] = await Promise.all([
        runtime.submit(seed.sessionId, draft, metadata),
        runtime.submit(seed.sessionId, draft, {
          version: 1,
          assistantMessageId: 'assistant',
          userMessageId: 'user',
        }),
      ]);
      expect(first.id).toBe(repeated.id);
      const record = await first.wait(BACKGROUND_CONTEXT);
      expect(record.status).toBe('unanswered'); // No model is registered in this storage-only fixture.
      if (record.entry === undefined) throw new Error('Expected a durably placed user input');
      expect(await runtime.submissionMetadata(record)).toEqual(metadata);
      await expect(
        runtime.submit(seed.sessionId, draft, { ...metadata, userMessageId: 'different-user' }),
      ).rejects.toThrow('different display metadata');
      const sourceHistory = await runtime.history(seed.sessionId, 256);
      expect(sourceHistory.entries.filter((entry) => entry.kind === UserEntry.kind)).toHaveLength(
        2,
      );
    } finally {
      await runtime.close();
    }
  });

  test('reset changes model context while full history remains available and paginates without loss', async () => {
    const runtime = await PiDurableRuntime.open(new MemoryStorage(), options());
    try {
      const conversation = await runtime.ensureConversation(seed);
      await conversation.reset('Start a fresh subject.', BACKGROUND_CONTEXT);
      expect((await conversation.context(BACKGROUND_CONTEXT)).messages).toEqual([
        expect.objectContaining({ content: 'Start a fresh subject.' }),
      ]);
      const first = await runtime.history(seed.sessionId, 1);
      expect(first.next).toBeDefined();
      const second = await runtime.history(seed.sessionId, 1, first.next);
      expect(second.entries).toEqual([
        expect.objectContaining({ kind: UserEntry.kind, model: seed.entries[0]?.model }),
      ]);
      expect(second.next).toBeUndefined();
    } finally {
      await runtime.close();
    }
  });

  test('request options survive reconfiguration without persisting credentials', async () => {
    const runtime = await PiDurableRuntime.open(new MemoryStorage(), options());
    try {
      const source = await runtime.ensureConversation(seed);
      const selected = { maxOutputTokens: 512, temperature: 0.3, apiKey: 'must-not-persist' };
      await runtime.configure(seed.sessionId, seed.agent, selected);
      const affinity = await source.commit(
        async (tx) => (await tx.doc(ProviderDoc, source.id)).sessionId,
        BACKGROUND_CONTEXT,
      );
      expect(await runtime.requestOptions(affinity)).toEqual({
        maxOutputTokens: 512,
        temperature: 0.3,
      });
      await expect(runtime.requestOptions('unknown-affinity')).rejects.toThrow(
        'no application configuration',
      );
    } finally {
      await runtime.close();
    }
  });

  test('concurrent continuation creates one conversation and imports history once without execution', async () => {
    const runtime = await PiDurableRuntime.open(new MemoryStorage(), options());
    try {
      const [first, second] = await Promise.all([
        runtime.ensureConversation(seed),
        runtime.ensureConversation(seed),
      ]);
      expect(first.id).toBe(second.id);
      const history = await first.context(BACKGROUND_CONTEXT);
      expect(history.messages).toEqual(seed.entries[0]?.model);
      expect(await runtime.binding(seed.sessionId)).toMatchObject({
        conversationId: first.id,
        revision: seed.revision,
      });
      expect(await runtime.inspect()).toMatchObject({
        scheduling: 'paused',
        tasks: [],
        submissions: [],
      });
    } finally {
      await runtime.close();
    }
  });

  test('failed creation leaves no binding or imported history and can be retried', async () => {
    let fail = true;
    const runtime = await PiDurableRuntime.open(new MemoryStorage(), {
      ...options(),
      conversationCreated: () => {
        if (fail) throw new Error('preparation failed');
      },
    });
    try {
      await expect(runtime.ensureConversation(seed)).rejects.toThrow('preparation failed');
      expect(await runtime.binding(seed.sessionId)).toBeUndefined();
      fail = false;
      const conversation = await runtime.ensureConversation(seed);
      const history = await conversation.context(BACKGROUND_CONTEXT);
      expect(history.messages).toEqual(seed.entries[0]?.model);
    } finally {
      await runtime.close();
    }
  });

  test('retiring a working copy allows a fresh revision without inheriting deleted history', async () => {
    const runtime = await PiDurableRuntime.open(new MemoryStorage(), options());
    try {
      const first = await runtime.ensureConversation(seed);
      await runtime.retireSession(seed.sessionId);
      expect(await runtime.conversation(seed.sessionId)).toBeUndefined();
      const rebuilt = await runtime.ensureConversation({ ...seed, revision: 1, entries: [] });
      expect(rebuilt.id).not.toBe(first.id);
      expect((await rebuilt.context(BACKGROUND_CONTEXT)).messages).toEqual([]);
      expect(await runtime.binding(seed.sessionId)).toMatchObject({ revision: 1 });
      await expect(runtime.ensureConversation(seed)).rejects.toThrow('obsolete');
    } finally {
      await runtime.close();
    }
  });

  test('retiring fork ancestors preserves inherited metadata and selected message reads after reopen', async () => {
    class ReopenableStorage extends MemoryStorage {
      override async close() {}
    }
    const storage = new ReopenableStorage();
    let runtime = await PiDurableRuntime.open(storage, options());
    const metadata = { userMessageId: 'user', assistantMessageId: 'assistant' };
    try {
      await runtime.ensureConversation(seed);
      const submission = await runtime.submit(
        seed.sessionId,
        { type: 'input', requestId: 'original', content: 'Synthetic input' },
        metadata,
        metadata,
      );
      const record = await submission.wait(BACKGROUND_CONTEXT);
      await runtime.forkConversation(seed.sessionId, {
        ...seed,
        sessionId: 'child',
        at: record.entry!,
        resourceFileEntryIds: [],
      });
      await runtime.forkConversation('child', {
        ...seed,
        sessionId: 'grandchild',
        at: record.entry!,
        resourceFileEntryIds: [],
      });
      await runtime.retireSession('child');
      await runtime.retireSession(seed.sessionId);
      await runtime.close();
      runtime = await PiDurableRuntime.open(storage, options());

      expect(await runtime.conversation(seed.sessionId)).toBeUndefined();
      expect((await runtime.history('grandchild', 256)).submissions).toContainEqual({
        record,
        metadata,
      });
      for (const [messageId, role] of [
        ['user', 'user'],
        ['assistant', 'assistant'],
      ] as const)
        expect(await runtime.submissionForMessage('grandchild', messageId)).toEqual({
          record,
          role,
          metadata,
        });
    } finally {
      await runtime.close();
    }
  });

  test('rejects a fork when its source retires after the initial identity read', async () => {
    const runtime = await PiDurableRuntime.open(new MemoryStorage(), options());
    let release!: () => void;
    let entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    try {
      await runtime.ensureConversation(seed);
      const [entry] = (await runtime.history(seed.sessionId, 1)).entries;
      const conversation = runtime.conversation.bind(runtime);
      jest.spyOn(runtime, 'conversation').mockImplementationOnce(async (...args) => {
        const result = await conversation(...args);
        entered();
        await waiting;
        return result;
      });
      const fork = runtime.forkConversation(seed.sessionId, {
        ...seed,
        sessionId: 'child',
        at: entry!.id,
        resourceFileEntryIds: [],
      });
      await started;
      const scanDocuments = jest.spyOn(runtime['storage'], 'scanDocuments');
      await runtime.retireSession(seed.sessionId);
      expect(scanDocuments).not.toHaveBeenCalled();
      scanDocuments.mockRestore();
      release();
      await expect(fork).rejects.toThrow('source working copy changed');
      expect(await runtime.conversation('child')).toBeUndefined();
      expect(await runtime.binding(seed.sessionId)).toBeUndefined();
    } finally {
      release();
      await runtime.close();
    }
  });

  test('retireSession scans transactions directly and keeps metadata if a fork commits concurrently', async () => {
    const storage = new MemoryStorage();
    const runtime = await PiDurableRuntime.open(storage, options());
    const metadata = { userMessageId: 'user', assistantMessageId: 'assistant' };
    try {
      await runtime.ensureConversation(seed);
      const submission = await runtime.submit(
        seed.sessionId,
        { type: 'input', requestId: 'original', content: 'Synthetic input' },
        metadata,
        metadata,
      );
      const record = await submission.wait(BACKGROUND_CONTEXT);
      const scanDocuments = jest.spyOn(storage, 'scanDocuments');
      await runtime.forkConversation(seed.sessionId, {
        ...seed,
        sessionId: 'child',
        at: record.entry!,
        resourceFileEntryIds: [],
      });
      scanDocuments.mockClear();
      await runtime.retireSession(seed.sessionId);
      expect(scanDocuments).not.toHaveBeenCalled();
      expect((await runtime.history('child', 256)).submissions).toContainEqual({
        record,
        metadata,
      });
    } finally {
      await runtime.close();
    }
  });

  test('joins an idle background compaction instead of reporting busy and spares it on caller abort', async () => {
    const fixture = await openCompactionFixture(await SqliteStorage.open(openSqlite(':memory:')));
    const { runtime, beforeCompact } = fixture;
    try {
      const { conversation, turn } = await fixture.startTurn(seed.sessionId);
      fixture.finishTurn();
      expect((await turn.wait(BACKGROUND_CONTEXT)).status).toBe('done');
      const compactSignal = await fixture.compactStarted;

      const aborted = new AbortController();
      const cancelled = runtime.compactContext(seed.sessionId, aborted.signal);
      aborted.abort();
      await expect(cancelled).rejects.toThrow();
      expect(compactSignal.aborted).toBe(false);
      expect(beforeCompact).toHaveBeenCalledTimes(1);

      const joined = runtime.compactContext(seed.sessionId, new AbortController().signal);
      expect(beforeCompact).toHaveBeenCalledTimes(1);
      fixture.finishSummary();
      await expect(joined).resolves.toBe('compacted');
      expect((await conversation.context(BACKGROUND_CONTEXT)).messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'user',
            content: [
              {
                type: 'text',
                text: expect.stringContaining('Background compacted summary'),
              },
            ],
          }),
        ]),
      );
    } finally {
      fixture.finishSummary();
      await runtime.close();
    }
  });
});
