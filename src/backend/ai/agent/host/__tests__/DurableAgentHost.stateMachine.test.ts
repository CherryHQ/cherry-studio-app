import { randomUUID as mockRandomUUID } from 'node:crypto';

import * as fc from 'fast-check';

import type { AgentEvent, AgentMessageView } from '@/shared/contracts/agent';
import { createUniqueModelId } from '@/shared/data/types/model';
import { fastCheckParams } from '@/shared/utils/__tests__/_fastCheck';

import {
  FakeRuntime,
  type DurableAgentRuntime,
  type RuntimeConversationEvent,
  type RuntimeDurableTurn,
  type RuntimeLane,
  type RuntimePendingApproval,
} from '../../runtime';
import {
  createSqliteStoreHarness,
  type SqliteStoreHarness,
} from '../../sessionStore/__tests__/_sqliteStoreHarness';
import { DurableAgentHost } from '../DurableAgentHost';
import type { MobileAgentHostPorts } from '../MobileAgentHost';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

type Outcome = 'completed' | 'failed' | 'cancelled';
const messageStatus: Record<Outcome, AgentMessageView['status']> = {
  completed: 'success',
  failed: 'error',
  cancelled: 'cancelled',
};
const configuration = {
  model: { providerId: 'provider', modelId: 'model' },
  instructions: '',
  options: {},
  tools: [],
};

function createRuntime() {
  const turns = new Map<string, RuntimeDurableTurn>();
  const starts: RuntimeDurableTurn['identity'][] = [];
  const decisions: ('approve' | 'deny')[] = [];
  let binding: { lane: RuntimeLane; revision: number } | undefined;
  let listener: ((event: RuntimeConversationEvent) => void) | undefined;
  let workListener: ((active: boolean) => void) | undefined;
  let approval: RuntimePendingApproval | undefined;
  let scheduling = false;
  let boundary = 0;

  const active = () => [...turns.values()].find(({ status }) => status === 'running');
  const queued = () => [...turns.values()].filter(({ status }) => status === 'queued');
  const hasWork = () => !!active() || queued().length > 0;
  const isWithdrawn = (turn: RuntimeDurableTurn) =>
    turn.status === 'cancelled' && turn.inputBoundary === null;

  function publish(turn: RuntimeDurableTurn) {
    turns.set(turn.identity.requestId, turn);
    listener?.({ type: 'turn.updated', turn });
  }

  function start(turn: RuntimeDurableTurn) {
    expect(scheduling).toBe(true);
    expect(active()).toBeUndefined();
    starts.push(turn.identity);
    const running = { ...turn, status: 'running' as const, inputBoundary: `input-${++boundary}` };
    publish(running);
    workListener?.(true);
    return running;
  }

  function setApproval(next?: RuntimePendingApproval) {
    approval = next;
    listener?.({ type: 'approvals.updated', approvals: next ? [next] : [] });
  }

  function settle(outcome: Outcome) {
    const turn = active();
    if (!turn) throw new Error('Expected a running turn');
    expect(scheduling).toBe(true);
    setApproval();
    publish({
      ...turn,
      status: outcome,
      timing: { startedAt: turn.createdAt, tools: [] },
      updatedAt: turn.updatedAt + 1,
      answerBoundary: `answer-${++boundary}`,
      parts:
        outcome === 'completed'
          ? [{ id: 'answer', type: 'text', text: 'Answer', state: 'done' }]
          : [],
      error:
        outcome === 'failed'
          ? { code: 'TEST_FAILURE', message: 'Runtime execution failed', retryable: false }
          : null,
    });
    const next = queued()[0];
    if (next) start(next);
    else workListener?.(false);
  }

  const runtime: DurableAgentRuntime = {
    descriptor: new FakeRuntime().descriptor,
    initialize: async () => {},
    resume: () => {
      scheduling = true;
    },
    close: async () => {
      scheduling = false;
    },
    watchWork: async (notify) => {
      workListener = notify;
      return {
        active: hasWork(),
        unsubscribe: async () => {
          workListener = undefined;
        },
      };
    },
    preflightModel: async () => ({
      contextWindow: 32768,
      maxInputTokens: 28672,
      maxOutputTokens: 4096,
      inputModalities: ['text'],
      supportsTools: true,
    }),
    estimateStoredContextUsage: () => 100,
    drainUsage: async () => {},
    sessions: async () => (binding ? [binding] : []),
    lanes: async () => (binding ? [binding] : []),
    revision: async () => binding?.revision,
    hasConversation: async () => !!binding,
    unfinishedLanes: async () => (binding && hasWork() ? [binding.lane] : []),
    hasUnfinishedWork: async () => hasWork(),
    ensureConversation: async ({ lane, revision }) => {
      binding = { lane, revision };
      return undefined;
    },
    forkConversation: async () => {
      throw new Error('Expected one linear conversation');
    },
    discardConversation: async () => {
      binding = undefined;
    },
    configuration: async () => configuration,
    configure: async () => {},
    editReply: async () => undefined,
    compactContext: async () => 'unchanged',
    resourceFileEntryIds: async () => [],
    inputParents: async (_lane, ids) =>
      [...turns.values()].flatMap((turn) => {
        const parent = turn.metadata.parentMessageId;
        return ids.includes(turn.userMessageId) && (typeof parent === 'string' || parent === null)
          ? [
              {
                userMessageId: turn.userMessageId,
                assistantMessageId: turn.assistantMessageId,
                parentMessageId: parent,
              },
            ]
          : [];
      }),
    submit: async (lane, input) => {
      expect(lane).toEqual(binding?.lane);
      const turn: RuntimeDurableTurn = {
        identity: { ...lane, turnId: input.turnId, requestId: input.requestId },
        userMessageId: input.userMessageId,
        assistantMessageId: input.assistantMessageId,
        metadata: input.metadata,
        status: 'queued',
        inputBoundary: null,
        answerBoundary: null,
        parts: [],
        usage: null,
        error: null,
        hasAssistant: true,
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
      };
      if (!active()) return start(turn);
      turns.set(input.requestId, turn);
      listener?.({ type: 'queue.updated', queue: queued() });
      return turn;
    },
    steer: async () => ({ status: 'not-found' }),
    observe: async (_lane, notify) => {
      listener = notify;
      return {
        snapshot: {
          activeTurn: active() ?? null,
          queue: queued(),
          pendingApprovals: approval ? [approval] : [],
        },
        unsubscribe: async () => {
          listener = undefined;
        },
      };
    },
    history: async (_lane, { requestIds, limit }) => ({
      turns: [...turns.values()]
        .toReversed()
        .filter(
          (turn) =>
            !isWithdrawn(turn) && (!requestIds || requestIds.includes(turn.identity.requestId)),
        )
        .slice(0, limit),
    }),
    message: async (_lane, id) => {
      const turn = [...turns.values()].find(
        ({ assistantMessageId, userMessageId }) =>
          assistantMessageId === id || userMessageId === id,
      );
      return turn && { turn, role: turn.assistantMessageId === id ? 'assistant' : 'user' };
    },
    exportTurn: async () => ({ contextCheckpoint: null }),
    stop: async (_lane, requestId) => {
      expect(active()?.identity.requestId).toBe(requestId);
      settle('cancelled');
    },
    abort: async () => {
      throw new Error('Unexpected lane-wide abort');
    },
    withdraw: async (_lane, requestId) => {
      const turn = turns.get(requestId);
      if (turn?.status !== 'queued') return 'not-found';
      for (const item of queued()) {
        if (item.metadata.parentMessageId === turn.assistantMessageId)
          turns.set(item.identity.requestId, {
            ...item,
            metadata: { ...item.metadata, parentMessageId: turn.metadata.parentMessageId },
          });
      }
      publish({ ...turn, status: 'cancelled' });
      listener?.({ type: 'queue.updated', queue: queued() });
      return 'aborted';
    },
    respondApproval: async (_lane, id, decision) => {
      if (!approval || id !== approval.id) return false;
      decisions.push(decision);
      setApproval();
      return true;
    },
  };

  return {
    runtime,
    starts,
    decisions,
    settle,
    executing: () =>
      scheduling ? [...turns.values()].filter(({ status }) => status === 'running') : [],
    requestApproval(id: string) {
      const running = active();
      if (!running) throw new Error('Expected a running turn');
      setApproval({
        id,
        turnId: running.identity.turnId,
        requestId: running.identity.requestId,
        toolCallId: id,
        toolRef: { source: 'builtin', capabilityId: 'web_search' },
        providerName: 'web_search',
        displayName: 'Web Search',
        input: { query: 'test' },
        requestedAt: Date.now(),
      });
    },
  };
}

async function setup(harness: SqliteStoreHarness) {
  const { store } = harness;
  const { model } = configuration;
  const modelId = createUniqueModelId(model.providerId, model.modelId);
  harness.seedModel(modelId);
  const agentId = harness.seedAgent();
  const { id: sessionId } = await harness.createEmptySession({ agentId });
  const fake = createRuntime();
  let leases = 0;
  let minLeases = 0;
  let duplicateReleases = 0;
  const ports: MobileAgentHostPorts = {
    agents: {
      getAgent: async () => ({
        id: agentId,
        name: 'Agent',
        instructions: '',
        mode: 'standard',
        model,
        options: {},
        toolApprovalMode: 'default',
      }),
    },
    appLanguage: () => 'zh-CN',
    documentParserMode: () => 'builtin',
    files: {
      resolveAvailable: async () => new Map(),
      readAsBytes: async () => undefined,
      readDocumentText: async () => undefined,
      readImageText: async () => undefined,
      readAsDataUrl: async () => undefined,
    },
    inferenceModel: async () => ({
      ...model,
      apiModelId: model.modelId,
      name: 'Model',
      uniqueModelId: modelId,
    }),
    runtimeTools: { resolve: async () => ({ tools: [], pluginGuides: [] }) },
    tools: { getTools: async () => [] },
    usage: { record: async () => {}, drain: async () => {} },
    naming: () => ({
      drain: async () => {},
      maybeRenameFromFirstUserMessage: async () => null,
      maybeRenameFromConversationSummary: async () => null,
    }),
    durableStorage: {
      open: async () => ({}) as never,
      size: () => 0,
      discard: () => {},
      notifyTranscript: () => {},
    },
    recordDurableUsage: async () => true,
    executionLease: () => {
      leases++;
      let released = false;
      return {
        release() {
          if (released) duplicateReleases++;
          released = true;
          minLeases = Math.min(minLeases, --leases);
        },
      };
    },
  };
  const reply = {
    setInteraction: () => {},
    updateContent: () => {},
    awaitApproval: () => {},
    finish: () => {},
    retire: () => {},
    update: () => {},
  };
  const host = new DurableAgentHost(
    store,
    ports,
    {
      prepareSession: () => () => {},
      clearSession: () => {},
      updateSessionTitle: () => {},
      startTurn: () => reply,
    },
    fake.runtime,
  );
  const events: AgentEvent[] = [];
  let unsubscribe: (() => void) | undefined;
  return {
    host,
    store,
    sessionId,
    fake,
    events,
    leaseCounts: () => ({ leases, minLeases, duplicateReleases }),
    async start() {
      await host.initialize();
      unsubscribe = (await host.observeSession(sessionId, (event) => events.push(event)))
        .unsubscribe;
    },
    async snapshot() {
      const observation = await host.observeSession(sessionId, () => {});
      observation.unsubscribe();
      return observation.snapshot;
    },
    async close() {
      unsubscribe?.();
      await host.close();
    },
  };
}

type Real = Awaited<ReturnType<typeof setup>>;
type Input = { turnId: string; assistantId: string; userId: string };
type Model = {
  active: Input | undefined;
  queue: Input[];
  started: string[];
  withdrawn: Input[];
  terminal: Map<string, AgentMessageView['status']>;
  suspended: boolean;
  approval: string | undefined;
  approvalCount: number;
  decisions: ('approve' | 'deny')[];
};

function finish(model: Model, outcome: Outcome) {
  model.terminal.set(model.active!.assistantId, messageStatus[outcome]);
  model.approval = undefined;
  model.active = model.queue.shift();
  if (model.active) model.started.push(model.active.turnId);
}

async function assertInvariants(model: Model, real: Real) {
  // The real store uses a synchronous SQLite driver behind asynchronous ports.
  // One event-loop turn drains the host's promise-based settlement and lease cleanup.
  await new Promise<void>((resolve) => setImmediate(resolve));
  const expectedRunning = !model.suspended && model.active ? [model.active.turnId] : [];
  expect(real.fake.executing().map(({ identity }) => identity.turnId)).toEqual(expectedRunning);
  expect(real.fake.starts.map(({ turnId }) => turnId)).toEqual(model.started);
  expect(
    real.fake.starts.every(({ slot, sessionId }) => slot === 0 && sessionId === real.sessionId),
  ).toBe(true);
  expect(real.fake.decisions).toEqual(model.decisions);
  expect(real.leaseCounts()).toMatchObject({ minLeases: 0, duplicateReleases: 0 });

  if (model.suspended || !model.active) expect(real.leaseCounts().leases).toBe(0);
  else expect(real.leaseCounts().leases).toBeGreaterThan(0);

  if (!model.suspended) {
    const snapshot = await real.snapshot();
    expect(snapshot.activeTurn?.id).toBe(model.active?.turnId);
    expect(snapshot.queuedInputs.map(({ turnId }) => turnId)).toEqual(
      model.queue.map(({ turnId }) => turnId),
    );
    expect(snapshot.pendingApprovals.map(({ id }) => id)).toEqual(
      model.approval ? [model.approval] : [],
    );
  }
  for (const [id, status] of model.terminal) {
    expect((await real.store.getMessage(real.sessionId, id))?.status).toBe(status);
  }
  for (const { assistantId, userId, turnId } of model.withdrawn) {
    expect(real.fake.starts.some((started) => started.turnId === turnId)).toBe(false);
    expect(await real.store.getMessage(real.sessionId, assistantId)).toBeNull();
    expect(await real.store.getMessage(real.sessionId, userId)).toBeNull();
  }

  const finalized = new Set<string>();
  for (const event of real.events) {
    if (event.type === 'message.finalized') finalized.add(event.message.id);
    if (
      (event.type === 'message.created' || event.type === 'message.finalized') &&
      finalized.has(event.message.id)
    )
      expect(['pending', 'streaming']).not.toContain(event.message.status);
    if (event.type === 'message.delta') expect(finalized.has(event.messageId)).toBe(false);
  }
}

const action = fc.oneof(
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('submit') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('cancelQueued'), index: fc.nat(6) }) },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('decide'),
      decision: fc.constantFrom('approve', 'deny'),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('settle'),
      outcome: fc.constantFrom<Outcome>('completed', 'failed', 'cancelled'),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constantFrom('requestApproval', 'cancelActive', 'suspend', 'resume'),
    }),
  },
);
type Action = ReturnType<typeof action.generate>['value'];

function command(step: Action): fc.AsyncCommand<Model, Real> {
  return {
    check(model) {
      if (step.kind === 'resume') return model.suspended;
      if (model.suspended) return false;
      switch (step.kind) {
        case 'submit':
          return model.queue.length < 3;
        case 'suspend':
          return true;
        case 'cancelQueued':
          return model.queue.length > 0;
        case 'requestApproval':
          return !!model.active && !model.approval;
        case 'decide':
          return !!model.approval;
        default:
          return !!model.active;
      }
    },
    async run(model, real) {
      const { host, sessionId, fake } = real;
      switch (step.kind) {
        case 'submit': {
          const assistantId = mockRandomUUID();
          const userId = mockRandomUUID();
          const { turnId } = await host.submitMessage({
            sessionId,
            userMessageId: userId,
            assistantMessageId: assistantId,
            parts: [{ type: 'text', text: 'Follow up' }],
          });
          const input = { turnId, assistantId, userId };
          if (model.active) model.queue.push(input);
          else {
            model.active = input;
            model.started.push(turnId);
          }
          break;
        }
        case 'cancelActive':
          await host.cancelTurn({ sessionId, turnId: model.active!.turnId });
          finish(model, 'cancelled');
          break;
        case 'cancelQueued': {
          const [withdrawn] = model.queue.splice(step.index % model.queue.length, 1);
          expect(await host.cancelQueuedInput({ sessionId, turnId: withdrawn.turnId })).toBe(
            'withdrawn',
          );
          model.withdrawn.push(withdrawn);
          break;
        }
        case 'requestApproval':
          model.approval = `approval-${++model.approvalCount}`;
          fake.requestApproval(model.approval);
          break;
        case 'decide':
          await host.respondApproval({
            sessionId,
            turnId: model.active!.turnId,
            approvalId: model.approval!,
            decision: step.decision,
          });
          model.decisions.push(step.decision);
          model.approval = undefined;
          break;
        case 'settle':
          fake.settle(step.outcome);
          finish(model, step.outcome);
          break;
        case 'suspend':
          await host.suspend();
          model.suspended = true;
          break;
        case 'resume':
          await host.resumeSuspended();
          model.suspended = false;
          break;
      }
      await assertInvariants(model, real);
    },
    toString: () => JSON.stringify(step),
  };
}

it('retains the approval wait across suspension, then settles once without restarting execution', async () => {
  const harness = createSqliteStoreHarness();
  const real = await setup(harness);
  try {
    const { host, sessionId, store, fake } = real;
    await real.start();
    const assistantMessageId = mockRandomUUID();
    const { turnId } = await host.submitMessage({
      sessionId,
      userMessageId: mockRandomUUID(),
      assistantMessageId,
      parts: [{ type: 'text', text: 'Search' }],
    });
    fake.requestApproval('search');
    await host.respondApproval({ sessionId, turnId, approvalId: 'search', decision: 'approve' });
    const finalize = jest
      .spyOn(store, 'finalizeAssistantMessage')
      .mockRejectedValueOnce(new Error('Write failed'))
      .mockRejectedValueOnce(new Error('Retry failed'));
    fake.settle('completed');
    await host.suspend();
    expect(real.leaseCounts()).toEqual({ leases: 0, minLeases: 0, duplicateReleases: 0 });
    expect(finalize).toHaveBeenCalledTimes(2);
    expect((await store.getMessage(sessionId, assistantMessageId))?.status).toBe('pending');
    const { spans } = finalize.mock.calls[0]![0].runtimeStats.runtimeTiming;
    expect(spans).toMatchObject([
      { kind: 'approval-wait', approvalId: 'search', completedAt: expect.any(Number) },
    ]);

    await host.resumeSuspended();
    await host.quiesce();
    expect(finalize).toHaveBeenCalledTimes(3);
    expect(await store.getMessage(sessionId, assistantMessageId)).toMatchObject({
      status: 'success',
      stats: { runtimeTiming: { spans } },
    });
    expect(fake.starts).toHaveLength(1);
    expect(fake.decisions).toEqual(['approve']);
    expect(real.leaseCounts()).toEqual({ leases: 0, minLeases: 0, duplicateReleases: 0 });
  } finally {
    await real.close();
    harness.cleanup();
  }
});

it('keeps active turns, queued follow-ups, terminal messages and execution leases consistent', async () => {
  const harness = createSqliteStoreHarness();
  try {
    await fc.assert(
      fc.asyncProperty(
        fc.commands([action.map(command)], { maxCommands: 22, size: 'max' }),
        async (commands) => {
          harness.raw.exec('DELETE FROM agent_session; DELETE FROM agent;');
          const real = await setup(harness);
          const model: Model = {
            active: undefined,
            queue: [],
            started: [],
            withdrawn: [],
            terminal: new Map(),
            suspended: false,
            approval: undefined,
            approvalCount: 0,
            decisions: [],
          };
          try {
            await real.start();
            await fc.asyncModelRun(() => ({ model, real }), commands);
            if (model.suspended) {
              await real.host.resumeSuspended();
              model.suspended = false;
            }
            while (model.active) {
              real.fake.settle('completed');
              finish(model, 'completed');
              await assertInvariants(model, real);
            }
            await assertInvariants(model, real);
            const orphan = harness.raw
              .prepare(
                "SELECT id FROM agent_session_message WHERE session_id = ? AND role = 'assistant' AND status IN ('pending', 'streaming')",
              )
              .all(real.sessionId);
            expect(orphan).toEqual([]);
          } finally {
            await real.close();
            expect(real.leaseCounts().leases).toBe(0);
          }
        },
      ),
      {
        ...fastCheckParams(41303, 12),
        examples: [
          [
            [
              command({ kind: 'submit' }),
              command({ kind: 'submit' }),
              command({ kind: 'submit' }),
              command({ kind: 'submit' }),
              command({ kind: 'cancelQueued', index: 1 }),
              command({ kind: 'requestApproval' }),
              command({ kind: 'suspend' }),
              command({ kind: 'resume' }),
              command({ kind: 'decide', decision: 'approve' }),
              command({ kind: 'settle', outcome: 'failed' }),
              command({ kind: 'requestApproval' }),
              command({ kind: 'decide', decision: 'deny' }),
              command({ kind: 'cancelActive' }),
              command({ kind: 'settle', outcome: 'completed' }),
            ],
          ],
        ],
      },
    );
  } finally {
    harness.cleanup();
  }
}, 30_000);
