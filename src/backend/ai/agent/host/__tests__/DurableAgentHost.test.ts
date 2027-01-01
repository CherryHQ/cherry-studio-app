import { v4 as uuidv4, v7 as uuid } from 'uuid';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { subscribeDataApiChanges } from '@/backend/data/dataApiChanges';
import { replaceMessageParts } from '@/backend/data/services/__tests__/_testDb';
import type { FileLibraryService } from '@/backend/data/services/fileLibrary';
import type { BackgroundReplyTurnInput } from '@/backend/services/backgroundReply';
import {
  projectDiagnosticLog,
  projectDiagnosticTrace,
} from '@/backend/services/diagnostics/diagnosticMetadata';
import type { KeepAliveLease } from '@/backend/services/keepAlive';
import { KeepAliveInterruptionError } from '@/backend/services/keepAlive/KeepAliveInterruptionError';
import type { AgentSkillWorkflow } from '@/backend/services/skills';
import {
  AgentEventSchema,
  AgentProtocolError,
  type AgentEvent,
  type AgentInferenceSnapshotV1,
  type AgentMessagePart,
  type AgentSubmitMessageInput,
} from '@/shared/contracts/agent';
import { AiRequestError } from '@/shared/contracts/aiFailure';
import { BackupError } from '@/shared/contracts/backup';
import { installAppFailureReporter } from '@/shared/core/logger/appFailureReporting';
import { installLogWriter } from '@/shared/core/logger/LoggerService';
import type { FileEntryId } from '@/shared/data/types/file';
import { createUniqueModelId } from '@/shared/data/types/model';
import { createAiFailure } from '@/shared/utils/createAiFailure';

import { createTraceRecorder } from '../../../observability/__tests__/_traceRecorder';
import {
  FakeRuntime,
  LANES_PER_SESSION,
  RuntimeCorruptLaneError,
  RuntimeToolDiscoveryError,
  RuntimeToolUnavailableError,
  laneKey,
  parseLaneKey,
  runtimeLane,
  type DurableAgentRuntime,
  type RuntimeArtifact,
  type RuntimeConversationEvent,
  type RuntimeConversationConfiguration,
  type RuntimeDurableTurn,
  type RuntimeExecutionPorts,
  type RuntimePendingApproval,
  type RuntimePendingQuestion,
  type RuntimeError,
  type RuntimeSqlDatabase,
  type RuntimeTool,
  type RuntimeToolResult,
  type RuntimeUsageReport,
  type RuntimeWebTools,
} from '../../runtime';
import {
  createSqliteStoreHarness,
  type SqliteStoreHarness,
} from '../../sessionStore/__tests__/_sqliteStoreHarness';
import { createAskUserQuestionTool } from '../../tools/askUserQuestion';
import { createFileLibraryTools } from '../../tools/file/library';
import { FileScopeError, WorkspaceFileAccess } from '../../tools/workspaceFileAccess';
import { buildAgentSystemPrompt } from '../agentSystemPrompt';
import { DurableAgentHost } from '../DurableAgentHost';
import type { MobileAgentHostPorts } from '../MobileAgentHost';
import type { SkillTurnScope } from '../skillScope';

const inferenceSnapshot: AgentInferenceSnapshotV1 = {
  version: 1,
  model: {
    uniqueModelId: createUniqueModelId('provider', 'model'),
    providerId: 'provider',
    modelId: 'model',
    name: 'Model',
  },
  parameters: {},
  tools: [],
};
const configuration = {
  model: { providerId: 'provider', modelId: 'model' },
  instructions: '',
  options: {},
  tools: [],
};

const harnesses: SqliteStoreHarness[] = [];
afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.cleanup();
});

function executionProtection() {
  const lease = { release: jest.fn() };
  const acquire = jest.fn<
    KeepAliveLease,
    Parameters<NonNullable<MobileAgentHostPorts['executionLease']>>
  >(() => lease);
  return { lease, acquire };
}

function fixture(overrides: Partial<MobileAgentHostPorts> = {}) {
  const harness = createSqliteStoreHarness();
  harnesses.push(harness);
  const { store } = harness;
  for (const modelId of ['model', 'second-model'])
    harness.seedModel(createUniqueModelId('provider', modelId));
  const agentId = harness.seedAgent(uuid());
  const sessionId = uuid();
  const steps: string[] = [];
  const copies = new Map<string, { revision: number; turns: RuntimeDurableTurn[] }>();
  const unboundWork = new Set<'stranded' | 'blocked'>();
  const hasUnfinishedTurn = (copy: { turns: RuntimeDurableTurn[] }) =>
    copy.turns.some((turn) => turn.status === 'running' || turn.status === 'queued');
  const listeners = new Map<string, (event: RuntimeConversationEvent) => void>();
  let execution: RuntimeExecutionPorts | undefined;
  const emit = (turn: RuntimeDurableTurn) => {
    const copy = copies.get(laneKey(turn.identity))!;
    copy.turns = [
      ...copy.turns.filter((item) => item.identity.requestId !== turn.identity.requestId),
      turn,
    ];
    listeners.get(laneKey(turn.identity))?.({ type: 'turn.updated', turn });
  };
  const conversations: DurableAgentRuntime = {
    steer: jest.fn(async () => ({ status: 'not-found' as const })),
    inputParents: async (lane, ids) =>
      (copies.get(laneKey(lane))?.turns ?? []).flatMap((turn) => {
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
    descriptor: new FakeRuntime().descriptor,
    estimateStoredContextUsage: jest.fn(() => 100),
    preflightModel: async () => ({
      contextWindow: 32768,
      maxInputTokens: 28672,
      maxOutputTokens: 4096,
      inputModalities: ['text'],
      supportsTools: true,
    }),
    initialize: jest.fn(async (_database, ports) => {
      execution = ports;
      steps.push('open');
    }),
    resume: jest.fn(() => {
      steps.push('resume');
    }),
    close: jest.fn(async () => {
      steps.push('close');
    }),
    sessions: async () =>
      [...copies].map(([key, copy]) => ({ lane: parseLaneKey(key), revision: copy.revision })),
    lanes: async (id) =>
      Array.from({ length: LANES_PER_SESSION }, (_, slot) => runtimeLane(id, slot)).flatMap(
        (lane) => {
          const copy = copies.get(laneKey(lane));
          return copy ? [{ lane, revision: copy.revision }] : [];
        },
      ),
    revision: async (lane) => copies.get(laneKey(lane))?.revision,
    hasConversation: async (lane) => copies.has(laneKey(lane)),
    unfinishedLanes: async () =>
      [...copies].filter(([, copy]) => hasUnfinishedTurn(copy)).map(([key]) => parseLaneKey(key)),
    hasUnfinishedWork: async () =>
      unboundWork.size > 0 || [...copies.values()].some(hasUnfinishedTurn),
    reconcileStrandedWork: jest.fn(async () => Number(unboundWork.delete('stranded'))),
    watchWork: async () => ({ active: false, unsubscribe: async () => {} }),
    configuration: async () => configuration,
    compactContext: jest.fn(async () => 'unchanged' as const),
    configure: async () => {},
    editReply: jest.fn(async () => undefined),
    resourceFileEntryIds: async () => [],
    ensureConversation: async (seed) => {
      copies.set(laneKey(seed.lane), { revision: seed.revision, turns: [] });
      return seed.history ? 'pi:imported' : undefined;
    },
    forkConversation: async (seed) => {
      copies.set(laneKey(seed.lane), { revision: seed.revision, turns: [] });
    },
    submit: jest.fn(async (lane, input) => {
      expect((await store.getMessage(lane.sessionId, input.assistantMessageId))?.status).toBe(
        'pending',
      );
      const turn: RuntimeDurableTurn = {
        identity: { ...lane, turnId: input.turnId, requestId: input.requestId },
        userMessageId: input.userMessageId,
        assistantMessageId: input.assistantMessageId,
        inputBoundary: 'pi:1',
        answerBoundary: null,
        metadata: input.metadata,
        status: 'running',
        parts: [],
        usage: null,
        error: null,
        hasAssistant: true,
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
      };
      emit(turn);
      return turn;
    }),
    observe: async (lane, listener) => {
      listeners.set(laneKey(lane), listener);
      const turns = copies.get(laneKey(lane))?.turns ?? [];
      return {
        snapshot: {
          activeTurn: turns.find((turn) => turn.status === 'running') ?? null,
          queue: turns.filter((turn) => turn.status === 'queued'),
        },
        unsubscribe: async () => {
          listeners.delete(laneKey(lane));
        },
      };
    },
    history: async (lane, query) => ({
      turns: (copies.get(laneKey(lane))?.turns ?? [])
        .toReversed()
        .filter((turn) => !query.requestIds || query.requestIds.includes(turn.identity.requestId))
        .slice(0, query.limit),
    }),
    message: async (lane, messageId) => {
      const turn = copies
        .get(laneKey(lane))
        ?.turns.find(
          (turn) => turn.assistantMessageId === messageId || turn.userMessageId === messageId,
        );
      return turn
        ? { turn, role: turn.assistantMessageId === messageId ? 'assistant' : 'user' }
        : undefined;
    },
    exportTurn: async () => ({ contextCheckpoint: null }),
    drainUsage: async () => {
      steps.push('usage');
    },
    stop: jest.fn(async (lane, requestId) => {
      const turn = copies
        .get(laneKey(lane))
        ?.turns.find((item) => item.identity.requestId === requestId && item.status === 'running');
      if (turn) emit({ ...turn, status: 'cancelled' });
    }),
    abort: jest.fn(async (lane) => {
      for (const turn of copies.get(laneKey(lane))?.turns ?? [])
        if (turn.status === 'running' || turn.status === 'queued')
          emit({ ...turn, status: 'cancelled' });
    }),
    discardConversation: jest.fn(async (lane) => {
      copies.delete(laneKey(lane));
      steps.push('discard');
    }),
    withdraw: async () => 'aborted',
  };
  const ports: MobileAgentHostPorts = {
    agents: {
      getAgent: async (id) =>
        id === agentId
          ? {
              id,
              name: 'Agent',
              instructions: '',
              mode: 'standard',
              model: configuration.model,
              options: {},
              toolApprovalMode: 'default',
            }
          : null,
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
    inferenceModel: async (model) => ({
      ...model,
      apiModelId: model.modelId,
      name: 'Model',
      uniqueModelId: createUniqueModelId(model.providerId, model.modelId),
    }),
    runtimeTools: { resolve: async () => ({ tools: [], pluginGuides: [] }) },
    tools: { getTools: async () => [] },
    usage: { record: jest.fn(), drain: async () => {} },
    naming: () => ({
      drain: async () => {},
      maybeRenameFromFirstUserMessage: async () => null,
      maybeRenameFromConversationSummary: async () => null,
    }),
    durableStorage: {
      open: async () => ({}) as never,
      size: () => 0,
      discard: () => {},
      notifyTranscript: () => {
        steps.push('persisted');
      },
    },
    recordDurableUsage: async () => true,
    ...overrides,
  };
  const reply = {
    setInteraction: jest.fn(),
    updateContent: jest.fn(),
    awaitApproval: jest.fn(),
    finish: jest.fn(),
    retire: jest.fn(),
    update: jest.fn(),
  };
  const background = {
    prepareSession: () => () => {},
    clearSession() {},
    updateSessionTitle() {},
    startTurn: jest.fn((_input: BackgroundReplyTurnInput) => reply),
  };
  const host = new DurableAgentHost(store, ports, background, conversations);
  const reserve = async (
    status: RuntimeDurableTurn['status'] = 'completed',
    userParts: AgentMessagePart[] = [
      { id: 'question', type: 'text', text: 'Question', state: 'done' },
    ],
    workspaceFolderId?: string,
  ) => {
    const reserved = await store.reserveInitialSubmission({
      sessionId,
      agentId,
      ...(workspaceFolderId ? { workspaceFolderId } : {}),

      userMessageId: uuid(),
      assistantMessageId: uuid(),
      userParts,
      modelId: inferenceSnapshot.model.uniqueModelId,
      inferenceSnapshot,
    });
    const turn: RuntimeDurableTurn = {
      identity: { sessionId, slot: 0, turnId: reserved.turnId, requestId: reserved.turnId },
      userMessageId: reserved.userMessage.id,
      assistantMessageId: reserved.assistantMessage.id,
      inputBoundary: 'pi:1',
      answerBoundary: 'pi:2',
      status,
      hasAssistant: true,
      usage: null,
      error: null,
      createdAt: 20,
      updatedAt: 30,
      parts: [
        { id: 'reasoning', type: 'reasoning', text: 'Reasoning', state: 'done' },
        { id: 'answer', type: 'text', text: 'Answer', state: 'done' },
      ],
      metadata: {
        userParts: reserved.userMessage.parts as never,
        referencedFileEntryIds: [],
        hasHistoryBeforeActiveTurn: false,
        inferenceSnapshot,
        workspaceFolderId: workspaceFolderId ?? null,
      },
    };
    copies.set(sessionId, { revision: 0, turns: [turn] });
    return turn;
  };
  return {
    host,
    ports,
    store,
    raw: harness.raw,
    seedFolder: harness.seedFolder,
    conversations,
    sessionId,
    agentId,
    steps,
    copies,
    unboundWork,
    listeners,
    emit,
    emitContextUsage: (tokens: number, messageId: string) =>
      listeners.get(sessionId)?.({
        type: 'context.usage.updated',
        usage: { messageId, tokens },
      }),
    reserve,
    background,
    reply,
    execution: () => execution,
  };
}

/** Lets settlement and background presentation finish their store round trips. */
async function settle() {
  for (let round = 0; round < 20; round++) await new Promise((resolve) => setImmediate(resolve));
}

function queueWithoutObserver(state: ReturnType<typeof fixture>) {
  return jest.spyOn(state.conversations, 'submit').mockImplementation(async (lane, input) => {
    const turn: RuntimeDurableTurn = {
      identity: { ...lane, turnId: input.turnId, requestId: input.requestId },
      userMessageId: input.userMessageId,
      assistantMessageId: input.assistantMessageId,
      inputBoundary: null,
      answerBoundary: null,
      metadata: input.metadata,
      status: 'queued',
      parts: [],
      usage: null,
      error: null,
      hasAssistant: true,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
    };
    state.copies.get(laneKey(lane))!.turns.push(turn);
    return turn;
  });
}

describe.each([true, false])('screen-awake generation demand (port provided: %s)', (provided) => {
  function screenFixture(overrides: Partial<MobileAgentHostPorts> = {}) {
    const release = jest.fn();
    const generationLease = jest.fn(() => ({ release }));
    const state = fixture({
      ...overrides,
      generationLease: provided ? generationLease : undefined,
    });
    return {
      ...state,
      generationLease,
      release,
      expectLeases(acquired: number, released: number) {
        expect(generationLease).toHaveBeenCalledTimes(provided ? acquired : 0);
        expect(release).toHaveBeenCalledTimes(provided ? released : 0);
      },
    };
  }

  async function reserveNext(
    state: ReturnType<typeof screenFixture>,
    previous: RuntimeDurableTurn,
    status: 'running' | 'queued',
  ): Promise<RuntimeDurableTurn> {
    const reserved = await state.store.reserveSubmission({
      sessionId: state.sessionId,
      userMessageId: uuid(),
      assistantMessageId: uuid(),
      userParts: [{ id: 'next', type: 'text', text: 'Continue', state: 'done' }],
      modelId: inferenceSnapshot.model.uniqueModelId,
      inferenceSnapshot,
    });
    return {
      ...previous,
      identity: { ...previous.identity, turnId: reserved.turnId, requestId: reserved.turnId },
      userMessageId: reserved.userMessage.id,
      assistantMessageId: reserved.assistantMessage.id,
      status,
      parts: [],
    };
  }

  function requestApproval(state: ReturnType<typeof screenFixture>, turn: RuntimeDurableTurn) {
    const approvalId = uuid();
    const controller = new AbortController();
    const response = state.execution()!.requestApproval(
      turn.identity,
      {
        id: approvalId,
        turnId: turn.identity.turnId,
        toolCallId: 'search',
        toolRef: { source: 'mcp', serverId: 'server-1', rawToolName: 'search' },
        displayName: 'Search',
        input: {},
        status: 'pending',
      },
      controller.signal,
    );
    const approve = () =>
      state.host.respondApproval({
        sessionId: state.sessionId,
        turnId: turn.identity.turnId,
        approvalId,
        decision: 'approve',
      });
    return { response, approve };
  }

  test('new running answers share one lease across lanes until the last answer finishes', async () => {
    const state = screenFixture();
    await state.reserve('completed');
    await state.host.initialize();
    state.expectLeases(0, 0);
    await state.host.submitMessage({
      sessionId: state.sessionId,
      userMessageId: uuid(),
      assistantMessageId: uuid(),
      parts: [{ type: 'text', text: 'Compare' }],
      modelId: inferenceSnapshot.model.uniqueModelId,
      additionalReplies: [
        { modelId: createUniqueModelId('provider', 'second-model'), assistantMessageId: uuid() },
      ],
    });
    const running = [...state.copies.values()].flatMap((copy) =>
      copy.turns.filter((turn) => turn.status === 'running'),
    );
    expect(running).toHaveLength(2);
    state.expectLeases(1, 0);
    state.emit({ ...running[0]!, status: 'completed' });
    state.expectLeases(1, 0);
    state.emit({ ...running[1]!, status: 'completed' });
    state.expectLeases(1, 1);
    await state.host.close();
    state.expectLeases(1, 1);
  });

  test.each(['completed', 'failed', 'cancelled', 'interrupted'] as const)(
    'restored running turn acquires at initialize and releases once on %s',
    async (status) => {
      const state = screenFixture();
      const turn = await state.reserve('running');
      await state.host.initialize();
      state.expectLeases(1, 0);
      state.emit({ ...turn, status });
      state.expectLeases(1, 1);
      state.emit({ ...turn, status });
      await state.host.close();
      state.expectLeases(1, 1);
    },
  );

  test('approval wait releases demand and resolving the last approval restores it', async () => {
    const state = screenFixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const first = requestApproval(state, turn);
    const second = requestApproval(state, turn);
    await settle();
    state.expectLeases(1, 1);
    await first.approve();
    await expect(first.response).resolves.toBe('approve');
    state.expectLeases(1, 1);
    await second.approve();
    await expect(second.response).resolves.toBe('approve');
    state.expectLeases(2, 1);
    await state.host.close();
    state.expectLeases(2, 2);
  });

  test('question wait releases demand and answering restores it', async () => {
    const state = screenFixture({
      tools: { getTools: async ({ askUser }) => [createAskUserQuestionTool(askUser)] },
    });
    const turn = await state.reserve('running');
    await state.host.initialize();
    const controller = new AbortController();
    const tool = await state
      .execution()!
      .resolveTool(
        turn.identity,
        { source: 'builtin', capabilityId: 'ask_user_question' },
        controller.signal,
      );
    const response = tool.execute({
      turnId: turn.identity.turnId,
      toolCallId: 'question',
      signal: controller.signal,
      input: {
        questions: [{ id: 'choice', question: 'Which one?', selection: 'single', options: [] }],
      },
    });
    state.expectLeases(1, 1);
    await state.host.respondQuestion({
      sessionId: state.sessionId,
      turnId: turn.identity.turnId,
      toolCallId: 'question',
      answer: {
        answers: [{ questionId: 'choice', selectedOptionIds: [], text: 'First', skipped: false }],
      },
    });
    await response;
    state.expectLeases(2, 1);
    await state.host.close();
    state.expectLeases(2, 2);
  });

  test('resolveTool throws RuntimeToolUnavailableError when the capability is absent from the rebuilt catalog', async () => {
    const state = fixture({
      tools: { getTools: async () => [] },
    });
    const turn = await state.reserve('running');
    await state.host.initialize();
    try {
      await expect(
        state
          .execution()!
          .resolveTool(
            turn.identity,
            { source: 'builtin', capabilityId: 'generate_image' },
            new AbortController().signal,
          ),
      ).rejects.toBeInstanceOf(RuntimeToolUnavailableError);
    } finally {
      await state.host.close();
    }
  });

  test('resolveTool throws a plain Error and clears cached preparation on transient MCP discovery failure, allowing recovery', async () => {
    const mcpTool: RuntimeTool = {
      ref: { source: 'mcp', serverId: 'srv-transient', rawToolName: 'search' },
      providerName: 'mcp_srv_search',
      displayName: 'Search',
      description: 'Search records.',
      inputSchema: { type: 'object' },
      approval: 'ask',
      execute: async () => ({ value: 'ok', artifacts: [] }),
    };
    let available = false;
    const state = fixture({
      runtimeTools: {
        resolve: async () =>
          available
            ? { tools: [mcpTool], pluginGuides: [], unavailableServerIds: [] }
            : { tools: [], pluginGuides: [], unavailableServerIds: ['srv-transient'] },
      },
    });
    const turn = await state.reserve('running');
    await state.host.initialize();
    try {
      const error = await state
        .execution()!
        .resolveTool(turn.identity, mcpTool.ref, new AbortController().signal)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(RuntimeToolDiscoveryError);
      expect(error).not.toBeInstanceOf(RuntimeToolUnavailableError);

      available = true;
      await expect(
        state.execution()!.resolveTool(turn.identity, mcpTool.ref, new AbortController().signal),
      ).resolves.toMatchObject({ providerName: mcpTool.providerName });
    } finally {
      await state.host.close();
    }
  });

  test('resolveTool distinguishes transient system-capability errors from recovery', async () => {
    const builtinTool: RuntimeTool = {
      ref: { source: 'builtin', capabilityId: 'generate_image' },
      providerName: 'generate_image',
      displayName: 'Generate image',
      description: 'Generate an image.',
      inputSchema: { type: 'object' },
      approval: 'ask',
      execute: async () => ({ value: 'ok', artifacts: [] }),
    };
    let shouldThrow = true;
    const state = fixture({
      tools: {
        getTools: async () => {
          if (shouldThrow) throw new Error('DB busy');
          return [builtinTool];
        },
      },
    });
    const turn = await state.reserve('running');
    await state.host.initialize();
    try {
      const firstError = await state
        .execution()!
        .resolveTool(turn.identity, builtinTool.ref, new AbortController().signal)
        .catch((caught: unknown) => caught);
      expect(firstError).toBeInstanceOf(RuntimeToolDiscoveryError);
      expect(firstError).not.toBeInstanceOf(RuntimeToolUnavailableError);

      shouldThrow = false;
      await expect(
        state
          .execution()!
          .resolveTool(turn.identity, builtinTool.ref, new AbortController().signal),
      ).resolves.toMatchObject({ providerName: 'generate_image' });
    } finally {
      await state.host.close();
    }
  });

  test('an offline sibling does not block a newly connected tool or cache incomplete discovery', async () => {
    const connect: RuntimeTool = {
      ref: { source: 'builtin', capabilityId: 'service_connect' },
      providerName: 'service_connect',
      displayName: 'Connect',
      description: 'Connect',
      approval: 'auto',
      inputSchema: {},
      execute: async () => ({ value: {}, artifacts: [] }),
    };
    const lookup: RuntimeTool = {
      ...connect,
      ref: { source: 'mcp', serverId: 'calendar', rawToolName: 'lookup' },
      providerName: 'calendar_lookup',
      approval: 'ask',
    };
    const other: RuntimeTool = {
      ...lookup,
      ref: { source: 'mcp', serverId: 'offline', rawToolName: 'lookup' },
      providerName: 'other_lookup',
    };
    let recovered = false;
    const state = fixture({
      tools: { getTools: async () => [connect] },
      runtimeTools: {
        resolve: async () => ({
          tools: recovered ? [lookup, other] : [lookup],
          pluginGuides: [],
          unavailableServerIds: recovered ? [] : ['offline'],
        }),
      },
    });
    const turn = await state.reserve('running');
    await state.host.initialize();
    const signal = new AbortController().signal;
    try {
      const execution = state.execution()!;
      const catalog = await execution.refreshConnectedTools!(turn.identity, 'calendar', signal);
      expect(catalog?.tools.map((t) => t.providerName)).toEqual(['calendar_lookup']);
      expect(await execution.resolveTool(turn.identity, lookup.ref, signal)).toMatchObject({
        approval: 'ask',
      });
      expect(
        await execution.refreshConnectedTools!(turn.identity, 'offline', signal),
      ).toBeUndefined();
      recovered = true;
      expect(await execution.resolveTool(turn.identity, other.ref, signal)).toMatchObject({
        providerName: 'other_lookup',
      });
    } finally {
      await state.host.close();
    }
  });

  test('only the connected server is added to a prepared request and its plugin guide remains mandatory', async () => {
    const connect: RuntimeTool = {
      ref: { source: 'builtin', capabilityId: 'service_connect' },
      providerName: 'service_connect',
      displayName: 'Connect',
      description: 'Connect',
      approval: 'auto',
      inputSchema: {},
      execute: async () => ({ value: {}, artifacts: [] }),
    };
    const calendar: RuntimeTool = {
      ...connect,
      ref: { source: 'mcp', serverId: 'calendar', rawToolName: 'lookup' },
      providerName: 'calendar_lookup',
      approval: 'ask',
    };
    const denied: RuntimeTool = {
      ...calendar,
      ref: { source: 'mcp', serverId: 'calendar', rawToolName: 'denied' },
      providerName: 'denied',
      approval: 'deny',
    };
    const other: RuntimeTool = {
      ...calendar,
      ref: { source: 'mcp', serverId: 'other', rawToolName: 'lookup' },
      providerName: 'other_lookup',
    };
    let ready = false;
    const state = fixture({
      tools: { getTools: async () => [connect] },
      runtimeTools: {
        resolve: async () =>
          ready
            ? {
                tools: [calendar, denied, other],
                pluginGuides: [
                  {
                    pluginId: 'calendar',
                    serverId: 'calendar',
                    revision: 1,
                    content: 'calendar policy',
                  },
                ],
                mcpNamespaces: [
                  {
                    name: 'calendar',
                    serverId: 'calendar',
                    description: 'Calendar',
                    instructions: 'Read the guide first.',
                  },
                ],
              }
            : { tools: [], pluginGuides: [] },
      },
    });
    const turn = await state.reserve('running');
    await state.host.initialize();
    const signal = new AbortController().signal;
    try {
      const execution = state.execution()!;
      await execution.resolveTool(turn.identity, connect.ref, signal);
      ready = true;
      const catalog = await execution.refreshConnectedTools!(turn.identity, 'calendar', signal);
      expect(catalog?.tools.map((t) => t.providerName)).toEqual(['calendar_lookup']);
      expect(await execution.resolveTool(turn.identity, calendar.ref, signal)).toMatchObject({
        approval: 'ask',
        requiredInstructions: { key: 'workflow:plugin:calendar' },
      });
      await expect(execution.resolveTool(turn.identity, other.ref, signal)).rejects.toBeInstanceOf(
        RuntimeToolUnavailableError,
      );
      await expect(execution.resolveTool(turn.identity, denied.ref, signal)).rejects.toBeInstanceOf(
        RuntimeToolUnavailableError,
      );
    } finally {
      await state.host.close();
    }
  });

  test('restricts native connection setup to the active local approval and drops it on cancellation', async () => {
    const state = screenFixture();
    const turn = await state.reserve('running');
    const pending: RuntimePendingApproval = {
      id: 'pi:10:connect',
      turnId: turn.identity.turnId,
      requestId: turn.identity.requestId,
      toolCallId: 'connect',
      toolRef: { source: 'builtin', capabilityId: 'service_connect' },
      providerName: 'service_connect',
      displayName: 'Connect',
      input: { kind: 'plugin', target: 'calendar' },
      requestedAt: 123,
    };
    await state.host.initialize();
    try {
      const publish = (approvals: RuntimePendingApproval[]) =>
        state.listeners.get(state.sessionId)?.({ type: 'approvals.updated', approvals });
      publish([pending]);
      expect(state.host.pendingServiceApproval(state.sessionId, pending.id)).toEqual(pending.input);
      expect(state.host.pendingServiceApproval('different', pending.id)).toBeUndefined();
      publish([{ ...pending, toolRef: { source: 'builtin', capabilityId: 'write_file' } }]);
      expect(state.host.pendingServiceApproval(state.sessionId, pending.id)).toBeUndefined();
      publish([]);
      expect(state.host.pendingServiceApproval(state.sessionId, pending.id)).toBeUndefined();
    } finally {
      await state.host.close();
    }
  });

  test.each([
    ['approve', true, 'approved'],
    ['deny', true, 'denied'],
    ['approve', false, 'cancelled'],
  ] as const)(
    'reconciles a restored approval when %s is delivered=%s',
    async (decision, delivered, status) => {
      const state = screenFixture();
      const turn = await state.reserve('running');
      const approval: RuntimePendingApproval = {
        id: 'pi:10:save',
        turnId: turn.identity.turnId,
        requestId: turn.identity.requestId,
        toolCallId: 'save',
        toolRef: { source: 'builtin', capabilityId: 'write_file' },
        providerName: 'write_file',
        displayName: 'Write file',
        input: {},
        requestedAt: 123,
      };
      const originalObserve = state.conversations.observe;
      state.conversations.observe = async (lane, listener) => {
        const observation = await originalObserve(lane, listener);
        return {
          ...observation,
          snapshot: { ...observation.snapshot, pendingApprovals: [approval] },
        };
      };
      const respond = jest.fn(async () => {
        state.listeners.get(state.sessionId)?.({ type: 'approvals.updated', approvals: [] });
        return delivered;
      });
      state.conversations.respondApproval = respond;
      await state.host.initialize();
      const events: AgentEvent[] = [];
      const observation = await state.host.observeSession(state.sessionId, (event) =>
        events.push(event),
      );
      try {
        expect(observation.snapshot.activeTurn?.status).toBe('awaiting-approval');
        expect(observation.snapshot.pendingApprovals).toEqual([
          expect.objectContaining({ id: approval.id, status: 'pending' }),
        ]);
        state.expectLeases(0, 0);
        await settle();
        expect(state.reply.setInteraction).toHaveBeenCalledWith(
          expect.objectContaining({ kind: 'approval', id: approval.id }),
        );
        const response = state.host.respondApproval({
          sessionId: state.sessionId,
          turnId: approval.turnId,
          approvalId: approval.id,
          decision,
        });
        if (delivered) await response;
        else await expect(response).rejects.toMatchObject({ view: { code: 'APPROVAL_NOT_FOUND' } });
        expect(respond).toHaveBeenCalledWith(runtimeLane(state.sessionId), approval.id, decision);
        expect(events.filter((event) => event.type === 'approval.resolved')).toEqual([
          {
            type: 'approval.resolved',
            approval: expect.objectContaining({ id: approval.id, status }),
          },
        ]);
        expect(events).toContainEqual(
          expect.objectContaining({
            type: 'turn.updated',
            turn: expect.objectContaining({ status: 'running' }),
          }),
        );
        state.expectLeases(1, 0);
      } finally {
        await observation.unsubscribe();
        await state.host.close();
      }
    },
  );

  test('rejects an opposite concurrent approval decision instead of resolving both', async () => {
    const state = screenFixture();
    const turn = await state.reserve('running');
    const approval: RuntimePendingApproval = {
      id: 'pi:10:save',
      turnId: turn.identity.turnId,
      requestId: turn.identity.requestId,
      toolCallId: 'save',
      toolRef: { source: 'builtin', capabilityId: 'run_workspace' },
      providerName: 'run_workspace',
      displayName: 'Run in workspace',
      input: { action: 'run', args: ['node', '-v'] },
      canRemember: true,
      requestedAt: 123,
    };
    const originalObserve = state.conversations.observe;
    state.conversations.observe = async (lane, listener) => {
      const observation = await originalObserve(lane, listener);
      return {
        ...observation,
        snapshot: { ...observation.snapshot, pendingApprovals: [approval] },
      };
    };
    let resolveRespond!: (delivered: boolean) => void;
    const respond = jest.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveRespond = resolve;
        }),
    );
    state.conversations.respondApproval = respond;
    await state.host.initialize();
    const observation = await state.host.observeSession(state.sessionId, () => undefined);
    try {
      await settle();
      const input = {
        sessionId: state.sessionId,
        turnId: approval.turnId,
        approvalId: approval.id,
        decision: 'approve',
      } as const;
      const first = state.host.respondApproval({ ...input, rememberForSession: true });
      await expect(state.host.respondApproval(input)).rejects.toMatchObject({
        view: { code: 'APPROVAL_NOT_FOUND' },
      });
      expect(respond).toHaveBeenCalledWith(
        runtimeLane(state.sessionId),
        approval.id,
        'approve',
        true,
      );
      await expect(
        state.host.respondApproval({
          sessionId: state.sessionId,
          turnId: approval.turnId,
          approvalId: approval.id,
          decision: 'deny',
        }),
      ).rejects.toMatchObject({ view: { code: 'APPROVAL_NOT_FOUND' } });
      expect(respond).toHaveBeenCalledTimes(1);
      state.listeners.get(state.sessionId)?.({ type: 'approvals.updated', approvals: [] });
      resolveRespond(true);
      await expect(first).resolves.toBeUndefined();
    } finally {
      await observation.unsubscribe();
      await state.host.close();
    }
  });

  test('projects a durable question and validates answers before routing to its lane', async () => {
    const state = screenFixture();
    const turn = await state.reserve('running');
    const question: RuntimePendingQuestion = {
      turnId: turn.identity.turnId,
      requestId: turn.identity.requestId,
      toolCallId: 'choice',
      question: {
        questions: [{ id: 'choice', question: 'Which one?', selection: 'single', options: [] }],
      },
      requestedAt: 123,
    };
    const respond = jest.fn(async () => {
      state.listeners.get(state.sessionId)?.({ type: 'question.updated', question: null });
      return true;
    });
    state.conversations.respondQuestion = respond;
    await state.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await state.host.observeSession(state.sessionId, (event) =>
      events.push(event),
    );
    try {
      await settle();
      state.listeners.get(state.sessionId)?.({ type: 'question.updated', question });
      expect(events).toContainEqual({
        type: 'question.updated',
        question: {
          turnId: question.turnId,
          toolCallId: question.toolCallId,
          question: question.question,
        },
      });
      expect(events).toContainEqual(
        expect.objectContaining({
          type: 'turn.updated',
          turn: expect.objectContaining({ status: 'awaiting-input' }),
        }),
      );
      expect(state.reply.setInteraction).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'question', id: question.toolCallId }),
      );
      state.expectLeases(1, 1);
      const response = {
        sessionId: state.sessionId,
        turnId: question.turnId,
        toolCallId: question.toolCallId,
        answer: {
          answers: [{ questionId: 'choice', selectedOptionIds: [], text: 'First', skipped: false }],
        },
      };
      await expect(
        state.host.respondQuestion({
          ...response,
          answer: { answers: [{ ...response.answer.answers[0]!, text: '' }] },
        }),
      ).rejects.toThrow('Invalid answer for this question.');
      expect(respond).not.toHaveBeenCalled();
      await state.host.respondQuestion(response);
      expect(respond).toHaveBeenCalledWith(
        runtimeLane(state.sessionId),
        question.toolCallId,
        response.answer,
        question.turnId,
      );
      expect(events).toContainEqual({ type: 'question.updated', question: null });
      state.expectLeases(2, 1);
    } finally {
      await observation.unsubscribe();
      await state.host.close();
    }
  });

  test('passes turnId into durable respondQuestion and rejects mismatched turns', async () => {
    const state = screenFixture();
    const turn = await state.reserve('running');
    const question: RuntimePendingQuestion = {
      turnId: turn.identity.turnId,
      requestId: turn.identity.requestId,
      toolCallId: 'choice',
      question: {
        questions: [{ id: 'choice', question: 'Which one?', selection: 'single', options: [] }],
      },
      requestedAt: 123,
    };
    const respond = jest.fn(async (_lane, _toolCallId, _answer, turnId?: string) => {
      const matched = turnId === question.turnId;
      if (matched)
        state.listeners.get(state.sessionId)?.({ type: 'question.updated', question: null });
      return matched;
    });
    state.conversations.respondQuestion = respond;
    await state.host.initialize();
    const observation = await state.host.observeSession(state.sessionId, () => undefined);
    try {
      await settle();
      state.listeners.get(state.sessionId)?.({ type: 'question.updated', question });
      const answer = {
        answers: [{ questionId: 'choice', selectedOptionIds: [], text: 'First', skipped: false }],
      };
      await expect(
        state.host.respondQuestion({
          sessionId: state.sessionId,
          turnId: `${question.turnId}-stale`,
          toolCallId: question.toolCallId,
          answer,
        }),
      ).rejects.toMatchObject({ view: { code: 'QUESTION_NOT_FOUND' } });
      expect(respond).not.toHaveBeenCalled();

      state.conversations.respondQuestion = jest.fn(async () => false);
      await expect(
        state.host.respondQuestion({
          sessionId: state.sessionId,
          turnId: question.turnId,
          toolCallId: question.toolCallId,
          answer,
        }),
      ).rejects.toMatchObject({ view: { code: 'QUESTION_NOT_FOUND' } });
      expect(state.conversations.respondQuestion).toHaveBeenCalledWith(
        runtimeLane(state.sessionId),
        question.toolCallId,
        answer,
        question.turnId,
      );
    } finally {
      await observation.unsubscribe();
      await state.host.close();
    }
  });

  test('shares single-question exclusion between durable questions and in-memory askUser callers', async () => {
    let checkRuntimePending: () => Promise<boolean> = async () => false;
    const state = screenFixture({
      tools: { getTools: async ({ askUser }) => [createAskUserQuestionTool(askUser)] },
    });
    state.conversations.hasPendingQuestion = () => checkRuntimePending();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await state.host.observeSession(state.sessionId, (event) =>
      events.push(event),
    );
    const controller = new AbortController();
    const askQuestion = {
      questions: [
        { id: 'choice', question: 'Which one?', selection: 'single' as const, options: [] },
      ],
    };
    const durableQuestion: RuntimePendingQuestion = {
      turnId: turn.identity.turnId,
      requestId: turn.identity.requestId,
      toolCallId: 'durable-q',
      question: askQuestion,
      requestedAt: 123,
    };
    try {
      await settle();
      const ports = state.execution()!;
      expect(ports.hasPendingHostQuestion?.(turn.identity)).toBe(false);
      const tool = await ports.resolveTool(
        turn.identity,
        { source: 'builtin', capabilityId: 'ask_user_question' },
        controller.signal,
      );

      // (a) When a durable question is projected, an in-memory caller (e.g. adapt_skill) is rejected.
      state.listeners.get(state.sessionId)?.({
        type: 'question.updated',
        question: durableQuestion,
      });
      await expect(
        tool.execute({
          turnId: turn.identity.turnId,
          toolCallId: 'in-memory-q-1',
          signal: controller.signal,
          input: askQuestion,
        }),
      ).rejects.toThrow('Wait for the current question before asking another.');
      expect(events.findLast((event) => event.type === 'question.updated')).toEqual({
        type: 'question.updated',
        question: {
          turnId: durableQuestion.turnId,
          toolCallId: durableQuestion.toolCallId,
          question: durableQuestion.question,
        },
      });
      state.listeners.get(state.sessionId)?.({ type: 'question.updated', question: null });

      // (b) When runtime reports a parked question in-flight before projection, askUser claims then rejects,
      //     and hasPendingHostQuestion stays true while claiming and while an in-memory question waits.
      let releaseCheck!: (pending: boolean) => void;
      checkRuntimePending = () =>
        new Promise<boolean>((resolve) => {
          releaseCheck = resolve;
        });
      const pendingRejection = tool.execute({
        turnId: turn.identity.turnId,
        toolCallId: 'in-memory-q-2',
        signal: controller.signal,
        input: askQuestion,
      });
      expect(ports.hasPendingHostQuestion?.(turn.identity)).toBe(true);
      releaseCheck(true);
      await expect(pendingRejection).rejects.toThrow(
        'Wait for the current question before asking another.',
      );
      expect(ports.hasPendingHostQuestion?.(turn.identity)).toBe(false);

      // An ordinary in-memory question sets hasPendingHostQuestion=true until answered.
      checkRuntimePending = async () => false;
      const activeInMemory = tool.execute({
        turnId: turn.identity.turnId,
        toolCallId: 'in-memory-q-3',
        signal: controller.signal,
        input: askQuestion,
      });
      await settle();
      expect(ports.hasPendingHostQuestion?.(turn.identity)).toBe(true);
      await state.host.respondQuestion({
        sessionId: state.sessionId,
        turnId: turn.identity.turnId,
        toolCallId: 'in-memory-q-3',
        answer: {
          answers: [{ questionId: 'choice', selectedOptionIds: [], text: 'Ok', skipped: false }],
        },
      });
      await activeInMemory;
      expect(ports.hasPendingHostQuestion?.(turn.identity)).toBe(false);
    } finally {
      await observation.unsubscribe();
      await state.host.close();
    }
  });

  test('cancel suppresses late running deltas and a new successor restores demand', async () => {
    const state = screenFixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    jest.spyOn(state.conversations, 'stop').mockResolvedValue(undefined);
    await state.host.cancelTurn({ sessionId: state.sessionId, turnId: turn.identity.turnId });
    state.expectLeases(1, 1);
    state.emit({ ...turn, parts: [] });
    state.listeners.get(state.sessionId)!({
      type: 'snapshot',
      snapshot: { activeTurn: turn, queue: [] },
    });
    state.expectLeases(1, 1);
    state.emit(await reserveNext(state, turn, 'running'));
    state.expectLeases(2, 1);
    state.emit({ ...turn, status: 'cancelled' });
    state.expectLeases(2, 1);
    await state.host.close();
    state.expectLeases(2, 2);
  });

  test('queued input behind approval holds no demand until it actually starts', async () => {
    const state = screenFixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const approval = requestApproval(state, turn);
    await settle();
    state.expectLeases(1, 1);
    const queued = await reserveNext(state, turn, 'queued');
    state.emit(queued);
    state.listeners.get(state.sessionId)!({ type: 'queue.updated', queue: [queued] });
    state.expectLeases(1, 1);
    const approved = approval.approve();
    state.emit({ ...turn, status: 'completed' });
    await approved;
    await approval.response;
    state.expectLeases(1, 1);
    state.emit({ ...queued, status: 'running' });
    state.expectLeases(2, 1);
    await state.host.close();
    state.expectLeases(2, 2);
  });

  test('cancel suppression survives suspension and stale terminal callbacks after reopening', async () => {
    const state = screenFixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const stale = state.listeners.get(state.sessionId)!;
    jest.spyOn(state.conversations, 'stop').mockResolvedValue(undefined);
    await state.host.cancelTurn({ sessionId: state.sessionId, turnId: turn.identity.turnId });
    state.execution()!.onFailure!({
      code: 'unknown',
      message: 'Storage unavailable',
      retryable: false,
    });
    await state.host.resumeSuspended();
    state.expectLeases(1, 1);
    stale({ type: 'turn.updated', turn: { ...turn, status: 'cancelled' } });
    state.expectLeases(1, 1);
    state.emit(await reserveNext(state, turn, 'running'));
    state.expectLeases(2, 1);
    await state.host.close();
    state.expectLeases(2, 2);
  });

  test('retry backoff releases execution protection while retaining screen demand', async () => {
    const executionRelease = jest.fn();
    const state = screenFixture({ executionLease: () => ({ release: executionRelease }) });
    let watchWork!: (active: boolean) => void;
    jest.spyOn(state.conversations, 'watchWork').mockImplementation(async (listener) => {
      watchWork = listener;
      return { active: true, unsubscribe: async () => {} };
    });
    const turn = await state.reserve('running');
    await state.host.initialize();
    watchWork(false);
    expect(executionRelease).toHaveBeenCalledTimes(1);
    state.expectLeases(1, 0);
    state.emit({ ...turn, updatedAt: turn.updatedAt + 1 });
    state.expectLeases(1, 0);
    state.emit({ ...turn, status: 'completed' });
    state.expectLeases(1, 1);
    await state.host.close();
  });

  test.each(['suspend', 'close'] as const)(
    '%s releases before slow cleanup and stale callbacks cannot restore demand',
    async (operation) => {
      let interrupt!: (reason: Error) => void | Promise<void>;
      const state = screenFixture({
        executionLease: (onInterrupt) => {
          interrupt = onInterrupt;
          return { release() {} };
        },
      });
      let finishCleanup!: () => void;
      const cleanup = new Promise<void>((resolve) => {
        finishCleanup = resolve;
      });
      const unsubscribe = jest.fn(async () => cleanup);
      jest
        .spyOn(state.conversations, 'watchWork')
        .mockResolvedValueOnce({ active: true, unsubscribe });
      const turn = await state.reserve('running');
      await state.host.initialize();
      const stale = state.listeners.get(state.sessionId)!;
      state.expectLeases(1, 0);
      const stopping =
        operation === 'suspend' ? interrupt(new Error('Expired')) : state.host.close();
      state.expectLeases(1, 1);
      stale({ type: 'turn.updated', turn });
      state.expectLeases(1, 1);
      expect(state.conversations.close).not.toHaveBeenCalled();
      finishCleanup();
      await stopping;
      stale({ type: 'turn.updated', turn });
      state.expectLeases(1, 1);
      if (operation === 'suspend') {
        await state.host.resumeSuspended();
        state.expectLeases(2, 1);
        stale({ type: 'snapshot', snapshot: { activeTurn: null, queue: [] } });
        state.expectLeases(2, 1);
      }
      await state.host.close();
      state.expectLeases(operation === 'suspend' ? 2 : 1, operation === 'suspend' ? 2 : 1);
    },
  );

  test('snapshot removal releases demand and restored snapshot reacquires it', async () => {
    const state = screenFixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const listener = state.listeners.get(state.sessionId)!;
    listener({ type: 'snapshot', snapshot: { activeTurn: null, queue: [] } });
    state.expectLeases(1, 1);
    listener({ type: 'snapshot', snapshot: { activeTurn: turn, queue: [] } });
    state.expectLeases(2, 1);
    await state.host.close();
    state.expectLeases(2, 2);
  });

  test('resuming an idle copy does not reacquire from its previous running callback', async () => {
    const state = screenFixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const stale = state.listeners.get(state.sessionId)!;
    state.execution()!.onFailure!({
      code: 'unknown',
      message: 'Storage unavailable',
      retryable: false,
    });
    state.expectLeases(1, 1);
    state.copies.get(state.sessionId)!.turns = [{ ...turn, status: 'completed' }];
    await state.host.resumeSuspended();
    state.expectLeases(1, 1);
    stale({ type: 'turn.updated', turn });
    state.expectLeases(1, 1);
    await state.host.close();
  });

  test('detaching the last running lane releases demand even without a terminal delta', async () => {
    const state = screenFixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const stale = state.listeners.get(state.sessionId)!;
    jest.spyOn(state.conversations, 'abort').mockResolvedValue(undefined);
    await state.host.deleteSession({ sessionId: state.sessionId });
    state.expectLeases(1, 1);
    stale({ type: 'turn.updated', turn });
    state.expectLeases(1, 1);
    await state.host.close();
  });
});

test('publishes submission readiness as the host initializes, reopens, and closes', async () => {
  const { host } = fixture();
  const onAccepting = jest.fn(() => host.isAccepting());
  const unsubscribe = host.subscribeAccepting(onAccepting);
  const initializing = host.initialize();
  expect(host.isAccepting()).toBe(false);
  expect(onAccepting).not.toHaveBeenCalled();

  await initializing;
  expect(host.isAccepting()).toBe(true);
  expect(onAccepting.mock.results.map(({ value }) => value)).toEqual([true]);

  await host.suspend(new Error('Suspended'));
  expect(host.isAccepting()).toBe(true);
  expect(onAccepting).toHaveBeenCalledTimes(1);
  await host.resumeSuspended();
  expect(onAccepting.mock.results.map(({ value }) => value)).toEqual([true, false, true]);

  await host.close();
  expect(host.isAccepting()).toBe(false);
  expect(onAccepting.mock.results.map(({ value }) => value)).toEqual([true, false, true, false]);
  unsubscribe();
});

test('screen-awake port failures do not throw into generation transitions', async () => {
  const release = jest.fn(() => {
    throw new Error('Release failed');
  });
  const generationLease = jest
    .fn(() => ({ release }))
    .mockImplementationOnce(() => {
      throw new Error('Acquire failed');
    });
  const state = fixture({ generationLease });
  const turn = await state.reserve('running');
  await expect(state.host.initialize()).resolves.toBeUndefined();
  expect(() => state.emit(turn)).not.toThrow();
  expect(generationLease).toHaveBeenCalledTimes(2);
  expect(() => state.emit({ ...turn, status: 'completed' })).not.toThrow();
  expect(release).toHaveBeenCalledTimes(1);
  await state.host.close();
  expect(release).toHaveBeenCalledTimes(1);
});

describe('durable context usage', () => {
  test('publishes compaction status only on the working copy that owns the answer', async () => {
    const f = fixture();
    const answerId = uuid();
    const siblingId = uuid();
    await f.host.initialize();
    await f.host.startSession({
      sessionId: f.sessionId,
      agentId: f.agentId,
      userMessageId: uuid(),
      assistantMessageId: answerId,
      modelId: inferenceSnapshot.model.uniqueModelId,
      additionalReplies: [
        { modelId: createUniqueModelId('provider', 'second-model'), assistantMessageId: siblingId },
      ],
      parts: [{ type: 'text', text: 'Compare' }],
    });
    const events: AgentEvent[] = [];
    const observed = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    try {
      const answer = { messageId: answerId, tokens: 90_000 };
      const sibling = { messageId: siblingId, tokens: 4_000 };
      const firstLane = f.listeners.get(laneKey(runtimeLane(f.sessionId, 0)))!;
      const siblingLane = laneKey(runtimeLane(f.sessionId, 1));
      const secondLane = f.listeners.get(siblingLane)!;
      firstLane({ type: 'context.usage.updated', usage: answer });
      secondLane({ type: 'context.usage.updated', usage: sibling });

      firstLane({ type: 'context.updated', status: 'compacting' });
      const compactingAnswer = { ...answer, contextStatus: 'compacting' };
      expect(events.slice(-2)).toEqual([
        { type: 'context.updated', status: 'compacting' },
        { type: 'context.usage.updated', usages: [compactingAnswer, sibling] },
      ]);

      const failedSibling = { ...sibling, contextStatus: 'compaction-failed' };
      secondLane({
        type: 'snapshot',
        snapshot: {
          activeTurn: f.copies.get(siblingLane)!.turns.at(-1)!,
          queue: [],
          contextUsage: sibling,
          contextStatus: 'compaction-failed',
        },
      });
      expect(events).toContainEqual({ type: 'context.updated', status: 'compaction-failed' });
      expect(events.findLast((event) => event.type === 'context.usage.updated')).toEqual({
        type: 'context.usage.updated',
        usages: [compactingAnswer, failedSibling],
      });

      firstLane({ type: 'context.updated', status: null });
      expect(events.slice(-2)).toEqual([
        { type: 'context.updated', status: null },
        { type: 'context.usage.updated', usages: [answer, failedSibling] },
      ]);
      const reopened = await f.host.observeSession(f.sessionId, () => {});
      try {
        expect(reopened.snapshot.contextUsages).toEqual([answer, failedSibling]);
      } finally {
        reopened.unsubscribe();
      }
    } finally {
      observed.unsubscribe();
      await f.host.close();
    }
  });

  test('publishes idle context changes and includes the latest count when observing again', async () => {
    const f = fixture();
    const turn = await f.reserve();
    await f.host.initialize();
    const events: AgentEvent[] = [];
    const observed = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    try {
      f.emitContextUsage(90_000, turn.assistantMessageId);
      f.emitContextUsage(12_000, turn.assistantMessageId);
      expect(events.filter((event) => event.type === 'context.usage.updated')).toEqual([
        {
          type: 'context.usage.updated',
          usages: [{ messageId: turn.assistantMessageId, tokens: 90_000 }],
        },
        {
          type: 'context.usage.updated',
          usages: [{ messageId: turn.assistantMessageId, tokens: 12_000 }],
        },
      ]);
      const reopened = await f.host.observeSession(f.sessionId, () => {});
      try {
        expect(reopened.snapshot.activeTurn).toBeNull();
        expect(reopened.snapshot.contextUsages).toEqual([
          { messageId: turn.assistantMessageId, tokens: 12_000 },
        ]);
      } finally {
        reopened.unsubscribe();
      }
    } finally {
      observed.unsubscribe();
      await f.host.close();
    }
  });

  test.each([false, true])(
    'estimates a missing copy from saved context without blocking observeSession and caches reopens (checkpoint: %s)',
    async (compacted) => {
      const f = fixture();
      const turn = await f.reserve();
      await f.host.initialize();
      const checkpoint = {
        version: 1 as const,
        anchorTurnId: turn.identity.turnId,
        payload: {
          kind: 'pi-durable-context-v1',
          messages: [{ role: 'user', content: 'Summary', timestamp: 1 }],
        },
      };
      if (compacted)
        await f.store.saveContextCheckpoint(
          turn.assistantMessageId,
          turn.identity.turnId,
          checkpoint,
        );
      f.copies.clear();
      const createCopy = jest.spyOn(f.conversations, 'ensureConversation');
      const loadContext = jest.spyOn(f.store, 'loadRuntimeTurnContext');
      const listFiles = jest.spyOn(f.store, 'listReferencedFileEntryIds');
      const events: AgentEvent[] = [];
      let releaseEstimate!: () => void;
      const estimateStarted = new Promise<void>((resolve) => {
        const original = f.store.loadRuntimeTurnContext.bind(f.store);
        loadContext.mockImplementationOnce(async (...args) => {
          resolve();
          await new Promise<void>((next) => {
            releaseEstimate = next;
          });
          return original(...args);
        });
      });
      const observed = await f.host.observeSession(f.sessionId, (event) => events.push(event));
      try {
        // Initial observe returns immediately before stored-history estimation completes.
        expect(observed.snapshot.contextUsages).toEqual([]);
        await estimateStarted;
        releaseEstimate();
        for (let attempt = 0; attempt < 20; attempt += 1) {
          if (events.some((event) => event.type === 'context.usage.updated')) break;
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        expect(events.findLast((event) => event.type === 'context.usage.updated')).toEqual({
          type: 'context.usage.updated',
          usages: [{ messageId: turn.assistantMessageId, tokens: 100, estimated: true }],
        });
        expect(f.conversations.estimateStoredContextUsage).toHaveBeenCalledTimes(1);
        expect(f.conversations.estimateStoredContextUsage).toHaveBeenCalledWith(
          expect.objectContaining({
            contextCheckpoint: compacted ? checkpoint : null,
            history: compacted
              ? []
              : expect.arrayContaining([expect.objectContaining({ turnId: turn.identity.turnId })]),
          }),
        );
        expect(listFiles).not.toHaveBeenCalled();
        expect(createCopy).not.toHaveBeenCalled();
        expect(f.conversations.submit).not.toHaveBeenCalled();

        // Leaving and reopening hits the cached stored estimate immediately with no history reload.
        observed.unsubscribe();
        const reopened = await f.host.observeSession(f.sessionId, () => {});
        try {
          expect(reopened.snapshot.contextUsages).toEqual([
            { messageId: turn.assistantMessageId, tokens: 100, estimated: true },
          ]);
          expect(f.conversations.estimateStoredContextUsage).toHaveBeenCalledTimes(1);
        } finally {
          reopened.unsubscribe();
        }
      } finally {
        observed.unsubscribe();
        await f.host.close();
      }
    },
  );

  test('cancels in-flight stored context estimation when the last observer unsubscribes', async () => {
    const f = fixture();
    await f.reserve();
    await f.host.initialize();
    f.copies.clear();
    let capturedSignal: AbortSignal | undefined;
    const loadStarted = new Promise<void>((resolve) => {
      jest
        .spyOn(f.store, 'loadRuntimeTurnContext')
        .mockImplementationOnce(async (_sessionId, _afterTurnId, _through, options) => {
          capturedSignal = options?.signal;
          resolve();
          return new Promise((_res, reject) => {
            options?.signal?.addEventListener(
              'abort',
              () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })),
              { once: true },
            );
          });
        });
    });
    const events: AgentEvent[] = [];
    const observed = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    try {
      await loadStarted;
      observed.unsubscribe();
      expect(capturedSignal?.aborted).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(events.filter((event) => event.type === 'context.usage.updated')).toEqual([]);
      expect(f.conversations.estimateStoredContextUsage).not.toHaveBeenCalled();
    } finally {
      await f.host.close();
    }
  });

  test('ignores out-of-order stored context checks so stale observations cannot abort newer refreshes', async () => {
    const f = fixture();
    const turn = await f.reserve();
    await f.host.initialize();
    f.copies.clear();
    const events: AgentEvent[] = [];
    const originalGetMessage = f.store.getMessage.bind(f.store);
    let releaseFirstGetMessage!: () => void;
    const firstGetMessageStarted = new Promise<void>((resolve) => {
      jest.spyOn(f.store, 'getMessage').mockImplementationOnce(async (...args) => {
        resolve();
        await new Promise<void>((next) => {
          releaseFirstGetMessage = next;
        });
        return originalGetMessage(...args);
      });
    });

    const staleObservePromise = f.host.observeSession(f.sessionId, (event) => events.push(event));
    await firstGetMessageStarted;

    // A newer selectMessage advances updatedAt and schedules a refresh before the first observe resumes.
    await f.host.selectMessage({ sessionId: f.sessionId, messageId: turn.assistantMessageId });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (events.some((event) => event.type === 'context.usage.updated' && event.usages.length > 0))
        break;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(events.findLast((event) => event.type === 'context.usage.updated')).toEqual({
      type: 'context.usage.updated',
      usages: [{ messageId: turn.assistantMessageId, tokens: 100, estimated: true }],
    });
    const estimateCallsBeforeResume = (f.conversations.estimateStoredContextUsage as jest.Mock).mock
      .calls.length;

    // Resuming the older observe must not wipe or re-trigger stored context usage estimation.
    releaseFirstGetMessage();
    const observed = await staleObservePromise;
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(observed.snapshot.contextUsages).toEqual([
        { messageId: turn.assistantMessageId, tokens: 100, estimated: true },
      ]);
      expect(f.conversations.estimateStoredContextUsage).toHaveBeenCalledTimes(
        estimateCallsBeforeResume,
      );
    } finally {
      observed.unsubscribe();
      await f.host.close();
    }
  });

  test('replaces an already observed count with a stored estimate after clearing the working file', async () => {
    const discard = jest.fn();
    const f = fixture({
      durableStorage: {
        open: async () => ({}) as never,
        size: () => 0,
        discard,
        notifyTranscript() {},
      },
    });
    const turn = await f.reserve();
    discard.mockImplementation(() => f.copies.clear());
    await f.host.initialize();
    const events: AgentEvent[] = [];
    const observed = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    const createCopy = jest.spyOn(f.conversations, 'ensureConversation');
    try {
      f.emitContextUsage(90_000, turn.assistantMessageId);
      await f.host.clearWorkingStorage();
      expect(events.findLast((event) => event.type === 'context.usage.updated')).toEqual({
        type: 'context.usage.updated',
        usages: [{ messageId: turn.assistantMessageId, tokens: 100, estimated: true }],
      });
      expect(createCopy).not.toHaveBeenCalled();
      expect(f.conversations.submit).not.toHaveBeenCalled();
    } finally {
      observed.unsubscribe();
      await f.host.close();
    }
  });
});

describe('durable tool diagnostics', () => {
  test.each(['completed', 'running'] as const)(
    'reads full tool output from the authoritative %s turn',
    async (status) => {
      const f = fixture();
      const turn = await f.reserve(status);
      const output = { value: { stdout: 'result'.repeat(6_000), exitCode: 0 }, artifacts: [] };
      turn.parts = [
        {
          id: 'tool',
          type: 'tool',
          toolCallId: 'call',
          providerName: 'ssh_execute',
          displayName: 'SSH',
          toolRef: { source: 'builtin', capabilityId: 'ssh_execute' },
          state: 'output-available',
          output,
        },
      ];
      await f.host.initialize();
      const observation = await f.host.observeSession(f.sessionId, () => {});
      try {
        const lookup = {
          sessionId: f.sessionId,
          messageId: turn.assistantMessageId,
          toolCallId: 'call',
        };
        if (status === 'running') {
          await settle();
          expect(
            f.raw.prepare('SELECT count(*) AS count FROM agent_session_tool_output').get(),
          ).toEqual({ count: 1 });
          await expect(f.host.readToolOutput({ ...lookup, partId: 'tool' })).resolves.toEqual({
            output,
          });
          await expect(f.host.readToolOutput({ ...lookup, partId: 'storage-id' })).resolves.toEqual(
            { output },
          );
        } else {
          f.copies.clear();
          const stored = f.raw
            .prepare('SELECT part_id AS partId FROM agent_session_tool_output')
            .get() as { partId: string };
          await expect(
            f.host.readToolOutput({ ...lookup, partId: stored.partId }),
          ).resolves.toEqual({ output });
        }
        await expect(
          f.host.readToolOutput({ ...lookup, toolCallId: 'missing' }),
        ).rejects.toMatchObject({
          view: { code: 'MESSAGE_NOT_FOUND', message: 'The tool output no longer exists.' },
        });
      } finally {
        observation.unsubscribe();
        await f.host.close();
      }
    },
  );

  test('reads valid saved reasoning around an unsupported part without relaxing execution reads', async () => {
    const f = fixture();
    const turn = await f.reserve();
    await f.host.initialize();
    try {
      f.copies.clear();
      const text = 'Full saved reasoning.\n'.repeat(500);
      replaceMessageParts(f.raw, turn.assistantMessageId, [
        { id: 'first', type: 'reasoning', text, state: 'done' },
        { id: 'future', type: 'future' },
        { id: 'later', type: 'reasoning', text: 'A separate phase.', state: 'done' },
      ]);

      const readParts = () =>
        f.raw
          .prepare(
            'SELECT payload FROM agent_session_message_part WHERE message_id = ? ORDER BY seq',
          )
          .all(turn.assistantMessageId);
      const storedParts = readParts();
      for (const [partId, expected] of [
        ['first', text],
        ['later', 'A separate phase.'],
      ] as const) {
        await expect(
          f.host.readReasoning({
            sessionId: f.sessionId,
            messageId: turn.assistantMessageId,
            partId,
          }),
        ).resolves.toEqual({ text: expected, state: 'done' });
      }
      await expect(
        f.host.readReasoning({
          sessionId: f.sessionId,
          messageId: turn.assistantMessageId,
          partId: 'future',
        }),
      ).rejects.toMatchObject({ view: { code: 'MESSAGE_NOT_FOUND' } });
      await expect(f.store.getMessage(f.sessionId, turn.assistantMessageId)).rejects.toThrow();
      expect(readParts()).toEqual(storedParts);
    } finally {
      await f.host.close();
    }
  });

  test('reads a full saved reasoning phase without including the next phase or answer', async () => {
    const f = fixture();
    const turn = await f.reserve();
    const text = 'Earlier reasoning.\n'.repeat(500);
    turn.parts = [
      { id: 'first', type: 'reasoning', text, state: 'done' },
      { id: 'summary', type: 'reasoning', text: 'A continuation.', state: 'done' },
      { id: 'answer', type: 'text', text: 'Answer', state: 'done' },
      { id: 'later', type: 'reasoning', text: 'Another phase.', state: 'done' },
    ];
    await f.host.initialize();
    try {
      f.copies.clear();
      await expect(
        f.host.readReasoning({
          sessionId: f.sessionId,
          messageId: turn.assistantMessageId,
          partId: 'first',
        }),
      ).resolves.toEqual({ text: `${text}\n\nA continuation.`, state: 'done' });
      for (const { messageId, partId } of [
        { messageId: turn.userMessageId, partId: 'question' },
        { messageId: turn.assistantMessageId, partId: 'answer' },
      ])
        await expect(
          f.host.readReasoning({ sessionId: f.sessionId, messageId, partId }),
        ).rejects.toMatchObject({
          view: { code: 'MESSAGE_NOT_FOUND' },
        });
    } finally {
      await f.host.close();
    }
  });

  test('reads full live reasoning without expanding the normal observation payload', async () => {
    const f = fixture();
    const turn = await f.reserve('running');
    const text = 'Full live thinking.\n'.repeat(500);
    turn.parts = [{ id: 'phase', type: 'reasoning', text, state: 'streaming' }];
    const read = jest.spyOn(f.conversations, 'message');
    await f.host.initialize();
    const observation = await f.host.observeSession(f.sessionId, () => {});
    try {
      expect(observation.snapshot.streamingMessage?.parts[0]).toMatchObject({
        text: '',
        hasText: true,
      });
      await expect(
        f.host.readReasoning({
          sessionId: f.sessionId,
          messageId: turn.assistantMessageId,
          partId: 'phase',
        }),
      ).resolves.toEqual({ text, state: 'streaming' });
      expect(read).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: f.sessionId }),
        turn.assistantMessageId,
        { fullReasoning: true },
      );
      expect(observation.snapshot.streamingMessage?.parts[0]).toMatchObject({
        text: '',
        hasText: true,
      });
    } finally {
      observation.unsubscribe();
      await f.host.close();
    }
  });

  test.each(['completed', 'cancelled', 'failed', 'interrupted'] as const)(
    'quiesce captures the current checkpoint on a %s turn that entered context',
    async (status) => {
      const f = fixture();
      const turn = await f.reserve(status);
      await f.host.initialize();
      const checkpoint = { version: 1 as const, anchorTurnId: turn.identity.turnId, payload: {} };
      jest
        .spyOn(f.conversations, 'exportTurn')
        .mockResolvedValue({ contextCheckpoint: checkpoint });
      try {
        await f.host.quiesce();
        await expect(f.store.getLatestContextCheckpoint(f.sessionId)).resolves.toEqual({
          assistantMessageId: turn.assistantMessageId,
          checkpoint,
        });
      } finally {
        await f.host.close();
      }
    },
  );

  test('quiesce skips a withdrawn turn that never entered context', async () => {
    const f = fixture();
    const turn = await f.reserve('cancelled');
    turn.inputBoundary = null;
    await f.host.initialize();
    const exportTurn = jest.spyOn(f.conversations, 'exportTurn');
    try {
      await f.host.quiesce();
      expect(exportTurn).not.toHaveBeenCalled();
      await expect(f.store.getMessage(f.sessionId, turn.assistantMessageId)).resolves.toBeNull();
    } finally {
      await f.host.close();
    }
  });

  test.each(['failed', 'cancelled', 'interrupted'] as const)(
    'atomically persists the bounded checkpoint when a %s turn settles without waiting for quiesce',
    async (status) => {
      const f = fixture();
      const turn = await f.reserve('running');
      const checkpoint = {
        version: 1 as const,
        anchorTurnId: turn.identity.turnId,
        payload: { ok: true },
      };
      const saveSpy = jest.spyOn(f.store, 'saveContextCheckpoint');
      const exportSpy = jest.spyOn(f.conversations, 'exportTurn').mockResolvedValue({
        contextCheckpoint: checkpoint,
      });
      await f.host.initialize();
      try {
        const observation = await f.host.observeSession(f.sessionId, () => {});
        const terminal: RuntimeDurableTurn = { ...turn, status };
        f.copies.get(f.sessionId)!.turns = [terminal];
        f.emit(terminal);
        await settle();
        expect(exportSpy).toHaveBeenCalledWith(turn.identity, turn.identity.requestId, {
          includeUnanswered: true,
        });
        // Committed in the same finalizeAssistantMessage transaction, never a crash-prone second tx.
        expect(saveSpy).not.toHaveBeenCalled();
        await expect(f.store.getLatestContextCheckpoint(f.sessionId)).resolves.toEqual({
          assistantMessageId: turn.assistantMessageId,
          checkpoint,
        });
        observation.unsubscribe();
      } finally {
        await f.host.close();
      }
    },
  );

  test('immediately captures the checkpoint when background compaction commits on an idle lane', async () => {
    const f = fixture();
    const turn = await f.reserve('completed');
    await f.host.initialize();
    const checkpoint = {
      version: 1 as const,
      anchorTurnId: turn.identity.turnId,
      payload: { bg: true },
    };
    jest.spyOn(f.conversations, 'exportTurn').mockImplementation(async (_lane, _req, options) => ({
      contextCheckpoint: options?.currentContext ? checkpoint : null,
    }));
    try {
      const observation = await f.host.observeSession(f.sessionId, () => {});
      f.listeners.get(f.sessionId)?.({ type: 'compaction.committed', entryId: 10 });
      await settle();
      await expect(f.store.getLatestContextCheckpoint(f.sessionId)).resolves.toEqual({
        assistantMessageId: turn.assistantMessageId,
        checkpoint,
      });
      observation.unsubscribe();
    } finally {
      await f.host.close();
    }
  });

  test('serializes new submissions behind an in-flight idle compaction checkpoint capture', async () => {
    const f = fixture();
    const turn = await f.reserve('completed');
    await f.host.initialize();
    const checkpoint = {
      version: 1 as const,
      anchorTurnId: turn.identity.turnId,
      payload: { bg: 'serialized' },
    };
    const exportStarted = Promise.withResolvers<void>();
    const releaseExport = Promise.withResolvers<void>();
    const order: string[] = [];
    jest.spyOn(f.conversations, 'exportTurn').mockImplementation(async (_lane, _req, options) => {
      if (!options?.currentContext) return { contextCheckpoint: null };
      order.push('export:start');
      exportStarted.resolve();
      await releaseExport.promise;
      order.push('export:end');
      return { contextCheckpoint: checkpoint };
    });
    const submitMock = f.conversations.submit as jest.MockedFunction<typeof f.conversations.submit>;
    const originalSubmit = submitMock.getMockImplementation();
    submitMock.mockImplementation(async (...args) => {
      order.push('submit');
      return originalSubmit!(...args);
    });
    try {
      const observation = await f.host.observeSession(f.sessionId, () => {});
      f.listeners.get(f.sessionId)?.({ type: 'compaction.committed', entryId: 11 });
      await exportStarted.promise;

      const submitting = f.host.submitMessage({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Next turn' }],
      });
      await settle();
      expect(order).toEqual(['export:start']);

      releaseExport.resolve();
      await submitting;
      expect(order).toEqual(['export:start', 'export:end', 'submit']);
      await expect(f.store.getLatestContextCheckpoint(f.sessionId)).resolves.toEqual({
        assistantMessageId: turn.assistantMessageId,
        checkpoint,
      });
      observation.unsubscribe();
    } finally {
      await f.host.close();
    }
  });

  test('editing a completed answer invalidates an uneditable copy and publishes only committed text', async () => {
    const f = fixture();
    const turn = await f.reserve();
    await f.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    try {
      const message = await f.host.editMessage({
        sessionId: f.sessionId,
        messageId: turn.assistantMessageId,
        parts: [{ id: 'answer', expectedText: 'Answer', text: 'Corrected' }],
      });
      expect(message.parts).toContainEqual({
        id: 'answer',
        type: 'text',
        text: 'Corrected',
        state: 'done',
      });
      expect(message.parts[0]).toMatchObject({ type: 'reasoning', text: 'Reasoning' });
      expect(await f.store.getRuntimeRevision(f.sessionId)).toBe(1);
      expect(f.copies.has(f.sessionId)).toBe(false);
      expect(events.filter((event) => event.type === 'message.edited')).toEqual([
        { type: 'message.edited', message },
      ]);
      expect(f.conversations.submit).not.toHaveBeenCalled();
    } finally {
      observation.unsubscribe();
      await f.host.close();
    }
  });

  test('a native edit keeps its copy current and saves its refreshed context', async () => {
    const f = fixture();
    const turn = await f.reserve();
    await f.host.initialize();
    const checkpoint = {
      version: 1 as const,
      anchorTurnId: turn.identity.turnId,
      payload: { edited: true },
    };
    f.conversations.editReply = async (lane, input) => {
      f.copies.get(laneKey(lane))!.revision = input.revision + 1;
      return { contextCheckpoint: { assistantMessageId: turn.assistantMessageId, checkpoint } };
    };
    try {
      await f.host.editMessage({
        sessionId: f.sessionId,
        messageId: turn.assistantMessageId,
        parts: [{ id: 'answer', expectedText: 'Answer', text: 'Corrected' }],
      });
      expect(await f.store.getRuntimeRevision(f.sessionId)).toBe(1);
      expect(f.copies.get(f.sessionId)?.revision).toBe(1);
      expect(await f.store.getLatestContextCheckpoint(f.sessionId)).toEqual({
        assistantMessageId: turn.assistantMessageId,
        checkpoint,
      });
    } finally {
      await f.host.close();
    }
  });

  test('editing keeps every copy that holds the answer and retires only the copies that cannot represent it', async () => {
    const f = fixture();
    const turn = await f.reserve();
    for (const slot of [1, 2])
      f.copies.set(laneKey(runtimeLane(f.sessionId, slot)), { revision: 0, turns: [] });
    await f.host.initialize();
    const checkpoint = {
      version: 1 as const,
      anchorTurnId: turn.identity.turnId,
      payload: { edited: true },
    };
    const editReply = jest.fn<
      ReturnType<DurableAgentRuntime['editReply']>,
      Parameters<DurableAgentRuntime['editReply']>
    >(async (lane, input) => {
      // Slot 2 does not hold a native copy of the answer.
      if (lane.slot === 2) return undefined;
      f.copies.get(laneKey(lane))!.revision = input.revision + 1;
      return {
        contextCheckpoint:
          lane.slot === 0 ? { assistantMessageId: turn.assistantMessageId, checkpoint } : null,
      };
    });
    f.conversations.editReply = editReply;
    try {
      await f.host.editMessage({
        sessionId: f.sessionId,
        messageId: turn.assistantMessageId,
        parts: [{ id: 'answer', expectedText: 'Answer', text: 'Corrected' }],
      });
      expect(editReply.mock.calls.map(([lane]) => lane.slot).sort()).toEqual([0, 1, 2]);
      expect([...f.copies].map(([key, copy]) => [key, copy.revision])).toEqual([
        [laneKey(runtimeLane(f.sessionId, 0)), 1],
        [laneKey(runtimeLane(f.sessionId, 1)), 1],
      ]);
      expect(await f.store.getRuntimeRevision(f.sessionId)).toBe(1);
      expect(await f.store.getLatestContextCheckpoint(f.sessionId)).toEqual({
        assistantMessageId: turn.assistantMessageId,
        checkpoint,
      });
    } finally {
      await f.host.close();
    }
  });

  test('a failed Cherry edit cannot leave a revised native copy eligible for execution', async () => {
    const f = fixture();
    const turn = await f.reserve();
    await f.host.initialize();
    f.conversations.editReply = async (lane, input) => {
      f.copies.get(laneKey(lane))!.revision = input.revision + 1;
      return { contextCheckpoint: null };
    };
    jest.spyOn(f.store, 'editMessage').mockRejectedValueOnce(new Error('disk full'));
    try {
      await expect(
        f.host.editMessage({
          sessionId: f.sessionId,
          messageId: turn.assistantMessageId,
          parts: [{ id: 'answer', expectedText: 'Answer', text: 'Unsaved' }],
        }),
      ).rejects.toThrow('disk full');
      expect(await f.store.getRuntimeRevision(f.sessionId)).toBe(0);
      expect(
        (await f.store.getMessage(f.sessionId, turn.assistantMessageId))?.parts,
      ).toContainEqual({ id: 'answer', type: 'text', text: 'Answer', state: 'done' });
      expect(f.copies.has(f.sessionId)).toBe(false);
    } finally {
      await f.host.close();
    }
  });
  test.each([
    'initial plan',
    'after approval',
    'partial MCP outage',
    'replaced package',
    'revoked tool',
  ])('Cherry Office respects the live offer and the current scope (%s)', async (scenario) => {
    const id = uuidv4();
    const office = {
      id,
      name: 'cherry-office',
      folderName: 'cherry-office',
      description: 'Office files',
      contentHash: 'directory-sha256:abc',
      files: ['SKILL.md', 'references/presentation.md'],
      invocation: { modelInvocable: true, userInvocable: true },
      limitations: { scripts: [], unavailableTools: [] },
    };
    const enable = jest.fn(async () => true);
    const claim = jest.fn(async () => true);
    let revision = office.contentHash;
    let canWrite = true;
    const state = fixture({
      runtimeTools: {
        resolve: async () => ({
          tools: [],
          pluginGuides: [],
          unavailableServerIds: scenario === 'partial MCP outage' ? ['unrelated-server'] : [],
        }),
      },
      tools: {
        getTools: async () =>
          !canWrite
            ? []
            : [
                {
                  ref: { source: 'builtin', capabilityId: 'run_office_script' },
                  providerName: 'run_office_script',
                  displayName: 'Office',
                  description: 'Create a deck.',
                  deferred: true,
                  inputSchema: { type: 'object' },
                  approval: 'auto',
                  execute: async () => ({ value: null, artifacts: [] }),
                },
              ],
      },
      skills: {
        resolve: async () => ({
          entries: enable.mock.calls.length ? [office] : [],
          readInstructions: async () => 'Create editable slides.',
          readFile: async () => null,
        }),
      },
    });
    state.host.configureSkills({
      getBuiltInOffer: async () => ({
        name: 'cherry-office',
        id,
        claim,
        instructionLength: async () => 23,
        contentHash: revision,
        checkLibrary: false,
        enable,
      }),
    } as unknown as AgentSkillWorkflow);
    await state.host.initialize();
    try {
      await state.host.startSession({
        sessionId: state.sessionId,
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Create a deck for the board.' }],
      });
      const [turn] = state.copies.get(state.sessionId)!.turns;
      const signal = new AbortController().signal;
      if (scenario !== 'initial plan' && scenario !== 'partial MCP outage') {
        const approvalId = uuid();
        const approval = state.execution()!.requestApproval(
          turn.identity,
          {
            id: approvalId,
            turnId: turn.identity.turnId,
            toolCallId: 'search',
            toolRef: { source: 'mcp', serverId: 'unrelated-server', rawToolName: 'search' },
            displayName: 'Search',
            input: {},
            status: 'pending',
          },
          signal,
        );
        await settle();
        if (scenario === 'replaced package') revision = 'directory-sha256:updated';
        if (scenario === 'revoked tool') canWrite = false;
        await state.host.respondApproval({
          sessionId: state.sessionId,
          turnId: turn.identity.turnId,
          approvalId,
          decision: 'approve',
        });
        await approval;
      }
      const load = await state
        .execution()!
        .resolveTool(turn.identity, { source: 'builtin', capabilityId: 'load_skill' }, signal);
      const request = { turnId: turn.identity.turnId, toolCallId: 'load-office' };
      const response = load.execute({ ...request, input: { skill_id: id }, signal });
      await settle();
      expect(enable).not.toHaveBeenCalled();
      if (scenario === 'replaced package' || scenario === 'revoked tool') {
        expect(claim).not.toHaveBeenCalled();
        expect((await response).value).toMatchObject({ status: 'error' });
        return;
      }
      expect(claim).toHaveBeenCalledTimes(1);
      await state.host.respondQuestion({
        sessionId: state.sessionId,
        ...request,
        answer: {
          answers: [
            {
              questionId: 'cherry-office',
              selectedOptionIds: ['enable'],
              text: '',
              skipped: false,
            },
          ],
        },
      });
      expect((await response).instructions?.text).toContain('Create editable slides.');
      expect(enable).toHaveBeenCalledTimes(1);
      const list = await state
        .execution()!
        .resolveTool(
          turn.identity,
          { source: 'builtin', capabilityId: 'list_skill_files' },
          signal,
        );
      const result = await list.execute({
        ...request,
        toolCallId: 'list-office',
        input: { skill_id: id },
        signal,
      });
      expect(result.value).toMatchObject({ files: ['SKILL.md', 'references/presentation.md'] });
    } finally {
      await state.host.close();
    }
  });

  test('a follow-up can queue during a skill load and use the skill once the turn settles', async () => {
    const skill = {
      id: uuidv4(),
      name: 'outline',
      description: 'Outline a document.',
      invocation: { modelInvocable: true, userInvocable: true },
      contentHash: 'directory-sha256:abc',
      folderName: 'outline',
      files: ['SKILL.md', 'reference.md'],
      limitations: { scripts: [], unavailableTools: [] },
    };
    const scope: SkillTurnScope = {
      entries: [skill],
      readInstructions: async () => 'Use a concise outline.',
      readFile: async () => new TextEncoder().encode('Heading template'),
    };
    const resolveSkills = jest.fn(async () => scope);
    const f = fixture({ skills: { resolve: resolveSkills } });
    const ensure = jest.spyOn(f.conversations, 'ensureConversation');
    const settlementStarted = Promise.withResolvers<void>();
    const releaseSettlement = Promise.withResolvers<void>();
    const finalize = f.store.finalizeAssistantMessage.bind(f.store);
    jest.spyOn(f.store, 'finalizeAssistantMessage').mockImplementationOnce(async (input) => {
      settlementStarted.resolve();
      await releaseSettlement.promise;
      return finalize(input);
    });
    await f.host.initialize();
    try {
      await f.host.startSession({
        sessionId: f.sessionId,
        agentId: f.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Load the outline skill.' }],
      });
      const [running] = f.copies.get(f.sessionId)!.turns;
      jest
        .spyOn(f.conversations, 'configuration')
        .mockResolvedValue(ensure.mock.lastCall![0].configuration);
      const signal = new AbortController().signal;
      const toolRef = { source: 'builtin', capabilityId: 'load_skill' } as const;
      const loadSkill = await f.execution()!.resolveTool(running.identity, toolRef, signal);
      const input = { skill_id: skill.id };
      const output = await loadSkill.execute({
        input,
        signal,
        toolCallId: 'load',
        turnId: running.identity.turnId,
      });
      const withSkill: RuntimeDurableTurn = {
        ...running,
        parts: [
          {
            id: 'load',
            type: 'tool',
            toolCallId: 'load',
            toolRef,
            providerName: 'load_skill',
            displayName: 'Read Skill',
            state: 'output-available',
            input,
            output,
          },
        ],
      };
      f.emit(withSkill);
      await settle();
      await expect(
        f.store.getMessage(f.sessionId, running.assistantMessageId),
      ).resolves.toMatchObject({
        status: 'pending',
        parts: [{ type: 'dynamic-tool', toolRef, state: 'output-available' }],
      });

      resolveSkills.mockClear();
      const loadActivations = jest.spyOn(f.store, 'loadSkillActivations');
      queueWithoutObserver(f);
      const followUp = await f.host.submitMessage({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Read the skill reference.' }],
      });
      const secondFollowUp = await f.host.submitMessage({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Read the skill reference again.' }],
      });
      const queued = f.copies.get(f.sessionId)!.turns[1];
      const secondQueued = f.copies.get(f.sessionId)!.turns[2];
      expect(queued).toMatchObject({ status: 'queued', identity: { turnId: followUp.turnId } });
      expect(secondQueued).toMatchObject({
        status: 'queued',
        identity: { turnId: secondFollowUp.turnId },
      });
      f.listeners.get(f.sessionId)!({ type: 'queue.updated', queue: [queued, secondQueued] });

      f.emit({ ...withSkill, status: 'completed', answerBoundary: 'pi:2' });
      f.emit({ ...queued, status: 'running', inputBoundary: 'pi:3' });
      await settlementStarted.promise;
      const readFilePromise = f
        .execution()!
        .resolveTool(
          queued.identity,
          { source: 'builtin', capabilityId: 'read_skill_file' },
          signal,
        );
      void readFilePromise.catch(() => {});
      await settle();
      expect(loadActivations).not.toHaveBeenCalled();
      expect(resolveSkills).not.toHaveBeenCalled();
      releaseSettlement.resolve();
      const readFile = await readFilePromise;
      expect(loadActivations).toHaveBeenCalledWith(f.sessionId, running.assistantMessageId);
      expect(resolveSkills).toHaveBeenCalledTimes(1);
      await expect(f.store.loadSkillActivations(f.sessionId)).resolves.toEqual([
        {
          messageId: running.assistantMessageId,
          activation: expect.objectContaining({ skillId: skill.id }),
        },
      ]);
      await expect(
        readFile.execute({
          input: { skill_id: skill.id, path: 'reference.md' },
          signal,
          toolCallId: 'read',
          turnId: followUp.turnId,
        }),
      ).resolves.toMatchObject({ value: { status: 'ok', text: 'Heading template' } });

      f.emit({ ...queued, status: 'completed', inputBoundary: 'pi:3', answerBoundary: 'pi:4' });
      f.emit({ ...secondQueued, status: 'running', inputBoundary: 'pi:5' });
      await settle();
      const readFileSecond = await f
        .execution()!
        .resolveTool(
          secondQueued.identity,
          { source: 'builtin', capabilityId: 'read_skill_file' },
          signal,
        );
      await expect(
        readFileSecond.execute({
          input: { skill_id: skill.id, path: 'reference.md' },
          signal,
          toolCallId: 'read-second',
          turnId: secondFollowUp.turnId,
        }),
      ).resolves.toMatchObject({ value: { status: 'ok', text: 'Heading template' } });
    } finally {
      releaseSettlement.resolve();
      await f.host.close();
    }
  });

  test('registers consecutive queued submissions before the observer publishes them', async () => {
    const { traces, records } = createTraceRecorder();
    const f = fixture({ traces });
    const running = await f.reserve('running');
    jest.spyOn(f.conversations, 'configuration').mockResolvedValue({
      ...configuration,
      instructions: buildAgentSystemPrompt({
        agentInstructions: '',
        appLanguage: 'zh-CN',
        tools: [],
      }),
    });
    const submit = queueWithoutObserver(f);
    await f.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    try {
      const assistantIds: string[] = [];
      for (const text of ['First follow-up', 'Second follow-up']) {
        const assistantMessageId = uuid();
        await f.host.submitMessage({
          sessionId: f.sessionId,
          userMessageId: uuid(),
          assistantMessageId,
          parts: [{ type: 'text', text }],
        });
        assistantIds.push(assistantMessageId);
        expect(f.host.pendingTurns(f.sessionId).map((turn) => turn.assistantMessageId)).toEqual(
          assistantIds,
        );
      }
      const queue = f.copies.get(f.sessionId)!.turns.filter((turn) => turn.status === 'queued');
      expect(submit.mock.calls.map(([lane]) => lane)).toEqual([
        runtimeLane(f.sessionId),
        runtimeLane(f.sessionId),
      ]);
      expect(queue.map((turn) => turn.metadata.parentMessageId)).toEqual([
        running.assistantMessageId,
        assistantIds[0],
      ]);
      f.listeners.get(f.sessionId)!({
        type: 'queue.updated',
        queue: queue.map((turn) => ({ ...turn, metadata: { ...turn.metadata } })),
      });
      expect(
        events
          .filter((event) => event.type === 'queue.updated')
          .map((event) => event.inputs.map((input) => input.assistantMessageId)),
      ).toEqual([[assistantIds[0]], assistantIds]);
      expect(
        records.filter((record) => record.name === 'ai.queue' && record.status === 'ok'),
      ).toHaveLength(2);
    } finally {
      await observation.unsubscribe();
      await f.host.close();
    }
  });

  test('does not register a queued response when the turn already completed during submission', async () => {
    const f = fixture();
    const running = await f.reserve('running');
    jest.spyOn(f.conversations, 'configuration').mockResolvedValue({
      ...configuration,
      instructions: buildAgentSystemPrompt({
        agentInstructions: '',
        appLanguage: 'zh-CN',
        tools: [],
      }),
    });
    const submit = queueWithoutObserver(f);
    const queue = submit.getMockImplementation()!;
    submit.mockImplementationOnce(async (lane, input) => {
      const queued = await queue(lane, input);
      f.emit({ ...running, status: 'completed' });
      f.emit({ ...queued, status: 'running', inputBoundary: 'pi:3' });
      f.emit({
        ...queued,
        status: 'completed',
        inputBoundary: 'pi:3',
        answerBoundary: 'pi:4',
        parts: [{ id: 'quick', type: 'text', text: 'Quick answer', state: 'done' }],
      });
      return queued;
    });
    await f.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    try {
      const assistantMessageId = uuid();
      await f.host.submitMessage({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId,
        parts: [{ type: 'text', text: 'Quick follow-up' }],
      });
      expect(f.host.pendingTurns(f.sessionId)).toEqual([]);
      expect(events.filter((event) => event.type === 'queue.updated')).toEqual([]);
      await settle();
      await expect(f.store.getMessage(f.sessionId, assistantMessageId)).resolves.toMatchObject({
        status: 'success',
      });
    } finally {
      await observation.unsubscribe();
      await f.host.close();
    }
  });

  describe('busy follow-ups', () => {
    const mcpTool: RuntimeTool = {
      ref: { source: 'mcp', serverId: 'srv-1', rawToolName: 'search' },
      providerName: 'mcp_search',
      displayName: 'Search',
      description: 'Search records.',
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object', required: ['fileEntryId'] },
      executionSettingsKey: 'remote:conn-a',
      approval: 'auto',
      effect: 'read',
      execute: async () => ({ value: null, artifacts: [] }),
    };
    const namespace = { serverId: 'srv-1', name: 'srv_1', description: 'Search server' };
    const webPolicy: RuntimeWebTools = {
      modelTools: 'preferred',
      clientSearchAvailable: true,
      clientFetchAvailable: false,
    };
    const active: RuntimeConversationConfiguration = {
      ...configuration,
      instructions: 'Earlier prompt and tool guidance.',
      options: { temperature: 0.7 },
      tools: [mcpTool],
      mcpNamespaces: [namespace],
      webTools: webPolicy,
    };

    test.each<{
      drift: string;
      current?: RuntimeConversationConfiguration;
      offered?: Partial<RuntimeConversationConfiguration>;
    }>([
      { drift: 'output schema', offered: { tools: [{ ...mcpTool, outputSchema: undefined }] } },
      { drift: 'web policy', offered: { webTools: { ...webPolicy, modelTools: 'disabled' } } },
      {
        drift: 'MCP approval and binding',
        offered: {
          tools: [{ ...mcpTool, approval: 'ask', executionSettingsKey: 'remote:conn-b' }],
        },
      },
      { drift: 'MCP namespaces', offered: { mcpNamespaces: [] } },
      {
        drift: 'an older MCP configuration without namespaces',
        current: { ...active, mcpNamespaces: undefined },
        offered: { mcpNamespaces: [namespace] },
      },
      { drift: 'tool effect', offered: { tools: [{ ...mcpTool, effect: 'write' }] } },
      { drift: 'a transient discovery failure' },
    ])(
      'queues despite $drift and ambient prompt drift without rediscovery',
      async ({ current = active, offered }) => {
        const resolve = jest.fn(async () => {
          if (!offered) throw new Error('Temporary discovery failure');
          return {
            tools: [...(offered.tools ?? active.tools)],
            mcpNamespaces: offered.mcpNamespaces ?? active.mcpNamespaces,
            pluginGuides: [],
          };
        });
        const getTools = jest.fn(async () => []);
        const webTools = jest.fn(async () => offered?.webTools ?? webPolicy);
        const f = fixture({ runtimeTools: { resolve }, tools: { getTools }, webTools });
        await f.reserve('running');
        jest.spyOn(f.conversations, 'configuration').mockResolvedValue(current);
        const configure = jest.spyOn(f.conversations, 'configure');
        const submit = queueWithoutObserver(f);
        await f.host.initialize();
        try {
          const result = await f.host.submitMessage({
            sessionId: f.sessionId,
            userMessageId: uuid(),
            assistantMessageId: uuid(),
            parts: [{ type: 'text', text: 'Next.' }],
          });
          expect(f.host.pendingTurns(f.sessionId)).toMatchObject([
            { identity: { turnId: result.turnId } },
          ]);
          expect(submit).toHaveBeenCalledTimes(1);
          expect(submit.mock.lastCall?.[1].metadata.inferenceSnapshot).toMatchObject({
            parameters: { temperature: 0.7 },
            tools: [{ ref: mcpTool.ref, approval: 'auto' }],
          });
          expect(configure).not.toHaveBeenCalled();
          expect(resolve).not.toHaveBeenCalled();
          expect(getTools).not.toHaveBeenCalled();
          expect(webTools).not.toHaveBeenCalled();
        } finally {
          await f.host.close();
        }
      },
    );

    test.each<{ change: string; input: Partial<AgentSubmitMessageInput> }>([
      { change: 'model', input: { modelId: createUniqueModelId('provider', 'second-model') } },
      { change: 'reasoning effort', input: { reasoningEffort: 'high' } },
      { change: 'Skill action', input: { skillAction: 'create' } },
      { change: 'unloaded Skill', input: { skillIds: ['00000000-0000-4000-8000-000000000124'] } },
      { change: 'image mode', input: { imageGeneration: { mode: 'generate', paramValues: {} } } },
    ])(
      'rejects an explicit $change change before submitting or configuring Pi',
      async ({ input }) => {
        const f = fixture({ skills: { resolve: jest.fn() } });
        f.host.configureSkills({ create: jest.fn() } as unknown as AgentSkillWorkflow);
        await f.reserve('running');
        const configure = jest.spyOn(f.conversations, 'configure');
        const reserve = jest.spyOn(f.store, 'reserveSubmission');
        await f.host.initialize();
        try {
          await expect(
            f.host.submitMessage({
              sessionId: f.sessionId,
              userMessageId: uuid(),
              assistantMessageId: uuid(),
              parts: [{ type: 'text', text: 'Next.' }],
              ...input,
            }),
          ).rejects.toMatchObject({ view: { code: 'SESSION_BUSY', retryable: true } });
          expect(reserve).not.toHaveBeenCalled();
          expect(f.conversations.submit).not.toHaveBeenCalled();
          expect(configure).not.toHaveBeenCalled();
        } finally {
          await f.host.close();
        }
      },
    );

    test('resolves fresh tools when a queued turn executes and rejects a revoked MCP binding', async () => {
      const builtin: RuntimeTool = {
        ...mcpTool,
        ref: { source: 'builtin', capabilityId: 'read_file' },
        providerName: 'read_file',
        execute: async () => ({ value: 'Current result', artifacts: [] }),
      };
      const getTools = jest.fn(async () => [{ ...builtin, execute: mcpTool.execute }]);
      const resolve = jest.fn(async (): Promise<{ tools: RuntimeTool[]; pluginGuides: [] }> => ({
        tools: [mcpTool],
        pluginGuides: [],
      }));
      const f = fixture({ runtimeTools: { resolve }, tools: { getTools } });
      const first = await f.reserve('running');
      jest.spyOn(f.conversations, 'configuration').mockResolvedValue({
        ...active,
        tools: [mcpTool, builtin],
      });
      queueWithoutObserver(f);
      await f.host.initialize();
      try {
        await f.host.submitMessage({
          sessionId: f.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Next.' }],
        });
        const queued = f.copies.get(f.sessionId)!.turns[1];
        expect(queued.status).toBe('queued');
        expect(resolve).not.toHaveBeenCalled();
        expect(getTools).not.toHaveBeenCalled();

        getTools.mockResolvedValue([builtin]);
        resolve.mockResolvedValue({ tools: [], pluginGuides: [] });
        f.emit({ ...first, status: 'completed' });
        f.emit({ ...queued, status: 'running', inputBoundary: 'pi:3' });
        const signal = new AbortController().signal;
        const tool = await f.execution()!.resolveTool(queued.identity, builtin.ref, signal);
        await expect(
          tool.execute({
            input: {},
            signal,
            toolCallId: 'read',
            turnId: queued.identity.turnId,
          }),
        ).resolves.toMatchObject({ value: 'Current result' });
        await expect(
          f.execution()!.resolveTool(queued.identity, mcpTool.ref, signal),
        ).rejects.toBeInstanceOf(RuntimeToolUnavailableError);
        expect(resolve).toHaveBeenCalledTimes(1);
        expect(getTools).toHaveBeenCalledTimes(1);
      } finally {
        await f.host.close();
      }
    });
  });

  test('refreshes cached turn preparation on respondApproval so in-process MCP binding revocation blocks wakeup while keeping admitted files', async () => {
    const mcpTool: RuntimeTool = {
      ref: { source: 'mcp', serverId: 'srv-1', rawToolName: 'search' },
      providerName: 'mcp_srv1_search',
      displayName: 'Search',
      description: 'Search records.',
      inputSchema: { type: 'object' },
      approval: 'ask',
      execute: async () => ({ value: 'ok', artifacts: [] }),
    };
    let bound = true;
    const resolveRuntimeTools = jest.fn(async () => ({
      tools: bound ? [mcpTool] : [],
      pluginGuides: [],
      mcpNamespaces: [{ serverId: 'srv-1', name: 'srv_1', description: 'Server 1' }],
      unavailableServerIds: [],
    }));
    const grantedId = uuid();
    let capturedResources: { fileEntryIds: ReadonlySet<string> } | undefined;
    const f = fixture({
      runtimeTools: { resolve: resolveRuntimeTools },
      tools: {
        getTools: async ({ resources }) => {
          capturedResources = resources;
          return [];
        },
      },
      files: {
        resolveAvailable: async (ids) =>
          ids.includes(grantedId)
            ? new Map([
                [
                  grantedId,
                  { fileEntryId: grantedId, name: 'spec.txt', mediaType: 'text/plain', size: 12 },
                ],
              ])
            : new Map(),
        readAsBytes: async () => undefined,
        readDocumentText: async () => undefined,
        readImageText: async () => undefined,
        readAsDataUrl: async () => undefined,
      },
    });
    const respond = jest.fn(async () => true);
    f.conversations.respondApproval = respond;
    await f.reserve('completed');
    await f.host.initialize();
    const submitted = await f.host.submitMessage({
      sessionId: f.sessionId,
      userMessageId: uuid(),
      assistantMessageId: uuid(),
      parts: [{ type: 'text', text: 'Run search' }],
    });
    const turn = f.copies.get(f.sessionId)!.turns.at(-1)!;
    const approval: RuntimePendingApproval = {
      id: 'pi:10:search',
      turnId: submitted.turnId,
      requestId: turn.identity.requestId,
      toolCallId: 'search-call',
      toolRef: mcpTool.ref,
      providerName: mcpTool.providerName,
      displayName: mcpTool.displayName,
      input: {},
      requestedAt: 123,
    };
    const observation = await f.host.observeSession(f.sessionId, () => undefined);
    try {
      f.listeners.get(f.sessionId)?.({ type: 'approvals.updated', approvals: [approval] });
      await expect(
        f.execution()!.resolveTool(turn.identity, mcpTool.ref, new AbortController().signal),
      ).resolves.toMatchObject({ providerName: mcpTool.providerName });
      expect(resolveRuntimeTools).toHaveBeenCalledTimes(1);

      await f.execution()!.admitArtifacts(
        turn.identity,
        [
          {
            ref: { kind: 'managed-file', fileEntryId: grantedId },
            name: 'spec.txt',
            mediaType: 'text/plain',
            kind: 'created',
          },
        ],
        new AbortController().signal,
      );
      expect(capturedResources?.fileEntryIds.has(grantedId)).toBe(true);

      // Revoke the Agent's MCP binding in-process before approving the parked call.
      bound = false;
      await f.host.respondApproval({
        sessionId: f.sessionId,
        turnId: submitted.turnId,
        approvalId: approval.id,
        decision: 'approve',
      });

      await expect(
        f.execution()!.resolveTool(turn.identity, mcpTool.ref, new AbortController().signal),
      ).rejects.toBeInstanceOf(RuntimeToolUnavailableError);
      expect(resolveRuntimeTools).toHaveBeenCalledTimes(2);
      expect(capturedResources?.fileEntryIds.has(grantedId)).toBe(true);
    } finally {
      await observation.unsubscribe();
      await f.host.close();
    }
  });

  test('preserves library_authorize_file grants across consecutive respondApproval refreshes for multi-file processing without leaking across turns', async () => {
    const fileAId = uuid();
    const entryAId = uuid() as FileEntryId;
    const fileBId = uuid();
    const entryBId = uuid() as FileEntryId;
    const logicalFiles = new Map([
      [
        fileAId,
        {
          id: fileAId,
          name: 'A.jpg',
          nameKey: 'a.jpg',
          folderId: null,
          currentEntryId: entryAId,
          deletedAt: null,
        },
      ],
      [
        fileBId,
        {
          id: fileBId,
          name: 'B.jpg',
          nameKey: 'b.jpg',
          folderId: null,
          currentEntryId: entryBId,
          deletedAt: null,
        },
      ],
    ]);
    const entryToFile = new Map([
      [entryAId, logicalFiles.get(fileAId)!],
      [entryBId, logicalFiles.get(fileBId)!],
    ]);
    const library = {
      contains: jest.fn(async () => false),
      folder: jest.fn(async () => null),
      file: jest.fn(async (id: string) => logicalFiles.get(id)!),
      fileForEntry: jest.fn(async (id: string) => entryToFile.get(id as FileEntryId) ?? null),
    };
    const fileFacts = new Map([
      [
        entryAId,
        { fileEntryId: entryAId, name: 'A.jpg', mediaType: 'image/jpeg', size: 100, revision: 1 },
      ],
      [
        entryBId,
        { fileEntryId: entryBId, name: 'B.jpg', mediaType: 'image/jpeg', size: 200, revision: 2 },
      ],
    ]);
    const resolver = {
      resolveAvailable: jest.fn(async (ids: readonly FileEntryId[]) => {
        const result = new Map();
        for (const id of ids) {
          const fact = fileFacts.get(id);
          if (fact) result.set(id, fact);
        }
        return result;
      }),
      readAsBytes: jest.fn(async () => undefined),
      readDocumentText: jest.fn(async () => undefined),
      readImageText: jest.fn(async () => undefined),
      readAsDataUrl: jest.fn(async () => undefined),
    };

    let latestAccess: WorkspaceFileAccess | undefined;
    let latestResources: { fileEntryIds: ReadonlySet<string> } | undefined;
    const getTools = jest.fn(
      async ({ resources, approvedOperationReads, approvedLibraryReads }) => {
        latestResources = resources;
        const access = new WorkspaceFileAccess(
          null,
          resources,
          library as unknown as FileLibraryService,
          undefined,
          resolver,
          approvedOperationReads,
          'interactive',
          approvedLibraryReads,
        );
        latestAccess = access;
        const libraryTools = createFileLibraryTools(access, resolver, 'anydoc');
        const combineTool: RuntimeTool = {
          ref: { source: 'builtin', capabilityId: 'process_pdf' },
          providerName: 'process_pdf',
          displayName: 'Process PDF',
          description: 'Combine images into PDF.',
          inputSchema: { type: 'object' },
          approval: 'auto',
          async execute({ input }) {
            const sources = (input as { sources: { file_entry_id: string }[] }).sources;
            const resolved = await Promise.all(
              sources.map((source) =>
                access.resolveOperationRead({ file_entry_id: source.file_entry_id }),
              ),
            );
            return {
              value: { status: 'created', resolvedIds: resolved.map((item) => item.id) },
              artifacts: [],
            };
          },
        };
        return [...libraryTools, combineTool];
      },
    );

    const f = fixture({ tools: { getTools }, files: resolver });
    f.conversations.respondApproval = jest.fn(async () => true);
    await f.reserve('completed');
    await f.host.initialize();

    const submitted = await f.host.submitMessage({
      sessionId: f.sessionId,
      userMessageId: uuid(),
      assistantMessageId: uuid(),
      parts: [{ type: 'text', text: 'Merge A.jpg and B.jpg into PDF' }],
    });
    const turn = f.copies.get(f.sessionId)!.turns.at(-1)!;
    const authRef = { source: 'builtin' as const, capabilityId: 'library_authorize_file' };
    const pdfRef = { source: 'builtin' as const, capabilityId: 'process_pdf' };
    const observation = await f.host.observeSession(f.sessionId, () => undefined);
    try {
      // Simulate an earlier library_read_file grant for A.jpg in the same turn.
      latestAccess!.approveLibraryRead(entryAId);

      const approvalA: RuntimePendingApproval = {
        id: 'pi:1:authA',
        turnId: submitted.turnId,
        requestId: turn.identity.requestId,
        toolCallId: 'auth-a',
        toolRef: authRef,
        providerName: 'library_authorize_file',
        displayName: 'Authorize library file',
        input: { name: 'A.jpg', file_id: fileAId, file_entry_id: entryAId, revision: 1 },
        requestedAt: 1,
      };
      f.listeners.get(f.sessionId)?.({ type: 'approvals.updated', approvals: [approvalA] });
      expect(f.reply.setInteraction).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'approval',
          id: approvalA.id,
          requiresApp: true,
        }),
      );
      await f.host.respondApproval({
        sessionId: f.sessionId,
        turnId: submitted.turnId,
        approvalId: approvalA.id,
        decision: 'approve',
      });
      const authToolA = await f
        .execution()!
        .resolveTool(turn.identity, authRef, new AbortController().signal);
      await expect(
        authToolA.execute({
          input: { name: 'A.jpg', file_id: fileAId, file_entry_id: entryAId, revision: 1 },
          signal: new AbortController().signal,
          toolCallId: 'auth-a',
          turnId: submitted.turnId,
        }),
      ).resolves.toMatchObject({ value: { status: 'authorized', fileEntryId: entryAId } });

      const approvalB: RuntimePendingApproval = {
        id: 'pi:2:authB',
        turnId: submitted.turnId,
        requestId: turn.identity.requestId,
        toolCallId: 'auth-b',
        toolRef: authRef,
        providerName: 'library_authorize_file',
        displayName: 'Authorize library file',
        input: { name: 'B.jpg', file_id: fileBId, file_entry_id: entryBId, revision: 2 },
        requestedAt: 2,
      };
      f.listeners.get(f.sessionId)?.({ type: 'approvals.updated', approvals: [approvalB] });
      await f.host.respondApproval({
        sessionId: f.sessionId,
        turnId: submitted.turnId,
        approvalId: approvalB.id,
        decision: 'approve',
      });
      const authToolB = await f
        .execution()!
        .resolveTool(turn.identity, authRef, new AbortController().signal);
      await expect(
        authToolB.execute({
          input: { name: 'B.jpg', file_id: fileBId, file_entry_id: entryBId, revision: 2 },
          signal: new AbortController().signal,
          toolCallId: 'auth-b',
          turnId: submitted.turnId,
        }),
      ).resolves.toMatchObject({ value: { status: 'authorized', fileEntryId: entryBId } });

      // Both approvals cleared `prepared` and rebuilt fresh WorkspaceFileAccess instances,
      // yet both A.jpg and B.jpg remain authorized for local processing in this request.
      expect(getTools).toHaveBeenCalledTimes(3);
      const pdfTool = await f
        .execution()!
        .resolveTool(turn.identity, pdfRef, new AbortController().signal);
      await expect(
        pdfTool.execute({
          input: { sources: [{ file_entry_id: entryAId }, { file_entry_id: entryBId }] },
          signal: new AbortController().signal,
          toolCallId: 'pdf-1',
          turnId: submitted.turnId,
        }),
      ).resolves.toMatchObject({
        value: { status: 'created', resolvedIds: [entryAId, entryBId] },
      });

      // Earlier library_read_file edit eligibility for A.jpg survives approval refreshes independently,
      // while B.jpg (authorized only for processing) cannot be edited and neither widens resolveRead.
      await expect(latestAccess!.resolveEdit({ file_entry_id: entryAId })).resolves.toBe(entryAId);
      await expect(latestAccess!.resolveEdit({ file_entry_id: entryBId })).rejects.toThrow();
      expect(latestResources?.fileEntryIds.has(entryAId)).toBe(false);
      expect(latestResources?.fileEntryIds.has(entryBId)).toBe(false);
      await expect(latestAccess!.resolveRead({ file_entry_id: entryAId })).rejects.toThrow();
      await expect(latestAccess!.resolveRead({ file_entry_id: entryBId })).rejects.toThrow();

      // Completing turn 1 clears request-local grants; turn 2 does not inherit A.jpg or B.jpg.
      f.emit({ ...turn, status: 'completed' });
      await settle();
      await f.host.submitMessage({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Next turn' }],
      });
      const turn2 = f.copies.get(f.sessionId)!.turns.at(-1)!;
      const pdfToolTurn2 = await f
        .execution()!
        .resolveTool(turn2.identity, pdfRef, new AbortController().signal);
      await expect(
        pdfToolTurn2.execute({
          input: { sources: [{ file_entry_id: entryAId }] },
          signal: new AbortController().signal,
          toolCallId: 'pdf-2',
          turnId: turn2.identity.turnId,
        }),
      ).rejects.toBeInstanceOf(FileScopeError);
      await expect(latestAccess!.resolveOperationRead({ file_entry_id: entryBId })).rejects.toThrow(
        FileScopeError,
      );
      await expect(latestAccess!.resolveEdit({ file_entry_id: entryAId })).rejects.toThrow();
    } finally {
      await observation.unsubscribe();
      await f.host.close();
    }
  });

  test('respondApproval refresh exposes updated SSH tool approval and diagnostics grant on resolveTool', async () => {
    let granted = false;
    const f = fixture({
      tools: {
        getTools: async () => [
          {
            ref: { source: 'builtin', capabilityId: 'ssh_execute' },
            providerName: 'ssh_execute',
            displayName: 'SSH · host',
            description: 'Run command.',
            inputSchema: { type: 'object' },
            approval: granted ? 'auto' : 'ask',
            executionSettingsKey: JSON.stringify([
              'prof-1',
              'rev-1',
              'sel-1',
              granted ? 'diag-1' : null,
            ]),
            execute: async () => ({ value: null, artifacts: [] }),
          },
        ],
      },
    });
    f.conversations.respondApproval = jest.fn(async () => true);
    await f.reserve('completed');
    await f.host.initialize();
    const submitted = await f.host.submitMessage({
      sessionId: f.sessionId,
      userMessageId: uuid(),
      assistantMessageId: uuid(),
      parts: [{ type: 'text', text: 'Check host' }],
    });
    const turn = f.copies.get(f.sessionId)!.turns.at(-1)!;
    const approval: RuntimePendingApproval = {
      id: 'pi:10:ssh',
      turnId: submitted.turnId,
      requestId: turn.identity.requestId,
      toolCallId: 'ssh-call',
      toolRef: { source: 'builtin', capabilityId: 'ssh_execute' },
      providerName: 'ssh_execute',
      displayName: 'SSH · host',
      input: { command: 'uname -a' },
      requestedAt: 123,
    };
    const observation = await f.host.observeSession(f.sessionId, () => undefined);
    try {
      f.listeners.get(f.sessionId)?.({ type: 'approvals.updated', approvals: [approval] });
      await expect(
        f
          .execution()!
          .resolveTool(
            turn.identity,
            { source: 'builtin', capabilityId: 'ssh_execute' },
            new AbortController().signal,
          ),
      ).resolves.toMatchObject({
        approval: 'ask',
        executionSettingsKey: JSON.stringify(['prof-1', 'rev-1', 'sel-1', null]),
      });

      granted = true;
      await f.host.respondApproval({
        sessionId: f.sessionId,
        turnId: submitted.turnId,
        approvalId: approval.id,
        decision: 'approve',
      });

      await expect(
        f
          .execution()!
          .resolveTool(
            turn.identity,
            { source: 'builtin', capabilityId: 'ssh_execute' },
            new AbortController().signal,
          ),
      ).resolves.toMatchObject({
        approval: 'auto',
        executionSettingsKey: JSON.stringify(['prof-1', 'rev-1', 'sel-1', 'diag-1']),
      });
    } finally {
      await observation.unsubscribe();
      await f.host.close();
    }
  });

  test('publishes the recovered queue to observations installed before initialization', async () => {
    const f = fixture();
    const queued = { ...(await f.reserve('queued')), inputBoundary: null, answerBoundary: null };
    f.copies.get(f.sessionId)!.turns = [queued];
    const events: AgentEvent[] = [];
    const observation = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    try {
      expect(observation.snapshot.queuedInputs).toEqual([]);
      await f.host.initialize();
      expect(events).toContainEqual({
        type: 'queue.updated',
        inputs: [
          expect.objectContaining({
            turnId: queued.identity.turnId,
            assistantMessageId: queued.assistantMessageId,
          }),
        ],
      });
    } finally {
      observation.unsubscribe();
      await f.host.close();
    }
  });

  test('recovery finishes withdrawal when the process stopped before the reservation was removed', async () => {
    const f = fixture();
    const turn = {
      ...(await f.reserve('cancelled')),
      inputBoundary: null,
      answerBoundary: null,
      parts: [],
    };
    f.copies.get(f.sessionId)!.turns = [turn];
    try {
      await f.host.initialize();
      expect(await f.store.listMessages(f.sessionId)).toEqual([]);
      expect(await f.store.getRuntimeRevision(f.sessionId)).toBe(0);
      expect(f.conversations.abort).not.toHaveBeenCalled();
    } finally {
      await f.host.close();
    }
  });

  test('restores a queued-only input with a withdrawal control and removes only its reservation', async () => {
    const f = fixture();
    const turn = {
      ...(await f.reserve('queued')),
      inputBoundary: null,
      answerBoundary: null,
      parts: [],
    };
    f.copies.get(f.sessionId)!.turns = [turn];
    await f.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    try {
      expect(observation.snapshot.activeTurn).toBeNull();
      expect(observation.snapshot.queuedInputs).toMatchObject([
        {
          turnId: turn.identity.turnId,
          userMessage: { id: turn.userMessageId },
          assistantMessageId: turn.assistantMessageId,
        },
      ]);
      const revision = await f.store.getRuntimeRevision(f.sessionId);
      jest.spyOn(f.conversations, 'withdraw').mockImplementation(async () => {
        f.emit({ ...turn, status: 'cancelled' });
        return 'aborted';
      });
      await expect(
        f.host.cancelQueuedInput({ sessionId: f.sessionId, turnId: turn.identity.turnId }),
      ).resolves.toBe('withdrawn');
      expect(await f.store.listMessages(f.sessionId)).toEqual([]);
      expect(await f.store.getRuntimeRevision(f.sessionId)).toBe(revision);
      expect(f.conversations.abort).not.toHaveBeenCalled();
      expect(events).toContainEqual({ type: 'queue.updated', inputs: [] });
      expect(
        events.some(
          (event) => event.type === 'message.created' || event.type === 'message.finalized',
        ),
      ).toBe(false);
    } finally {
      observation.unsubscribe();
      await f.host.close();
    }
  });

  test('a withdrawn input hands the questions queued below it to its own parent', async () => {
    const f = fixture();
    const running = await f.reserve('running');
    const follow = async (text: string): Promise<RuntimeDurableTurn> => {
      const reserved = await f.store.reserveSubmission({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        userParts: [{ id: text, type: 'text', text, state: 'done' }],
        modelId: inferenceSnapshot.model.uniqueModelId,
        inferenceSnapshot,
      });
      return {
        ...running,
        identity: { ...running.identity, turnId: reserved.turnId, requestId: reserved.turnId },
        userMessageId: reserved.userMessage.id,
        assistantMessageId: reserved.assistantMessage.id,
        inputBoundary: null,
        answerBoundary: null,
        status: 'queued',
        parts: [],
        metadata: {
          ...running.metadata,
          userParts: reserved.userMessage.parts as never,
          parentMessageId: reserved.userMessage.parentId ?? null,
        },
      };
    };
    const withdrawn = await follow('B');
    const remaining = await follow('C');
    f.copies.get(f.sessionId)!.turns = [running, withdrawn, remaining];
    await f.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    jest.spyOn(f.conversations, 'withdraw').mockImplementation(async () => {
      remaining.metadata = { ...remaining.metadata, parentMessageId: running.assistantMessageId };
      f.copies.get(f.sessionId)!.turns = [running, remaining];
      f.emit({ ...withdrawn, status: 'cancelled' });
      return 'aborted';
    });
    try {
      await expect(
        f.host.cancelQueuedInput({ sessionId: f.sessionId, turnId: withdrawn.identity.turnId }),
      ).resolves.toBe('withdrawn');
      const queue = [
        { userMessage: { id: remaining.userMessageId, parentId: running.assistantMessageId } },
      ];
      expect(events.findLast((event) => event.type === 'queue.updated')).toMatchObject({
        inputs: queue,
      });
      const refreshed = await f.host.observeSession(f.sessionId, () => {});
      expect(refreshed.snapshot.queuedInputs).toMatchObject(queue);
      refreshed.unsubscribe();
      expect(await f.store.getMessage(f.sessionId, remaining.userMessageId)).toMatchObject({
        parentId: running.assistantMessageId,
      });
    } finally {
      observation.unsubscribe();
      await f.host.close();
    }
  });

  test('accepted steering survives a Cherry write failure and later repair preserves selection', async () => {
    const f = fixture();
    const running = await f.reserve('running');
    const follow = async (text: string): Promise<RuntimeDurableTurn> => {
      const reserved = await f.store.reserveSubmission({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        userParts: [{ id: text, type: 'text', text, state: 'done' }],
        modelId: inferenceSnapshot.model.uniqueModelId,
        inferenceSnapshot,
      });
      return {
        ...running,
        identity: { ...running.identity, turnId: reserved.turnId, requestId: reserved.turnId },
        userMessageId: reserved.userMessage.id,
        assistantMessageId: reserved.assistantMessage.id,
        inputBoundary: null,
        answerBoundary: null,
        status: 'queued',
        parts: [],
        metadata: {
          ...running.metadata,
          userParts: reserved.userMessage.parts as never,
          parentMessageId: reserved.userMessage.parentId ?? null,
        },
      };
    };
    const withdrawn = await follow('B');
    const remaining = await follow('C');
    f.copies.get(f.sessionId)!.turns = [running, withdrawn, remaining];
    await f.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    jest.spyOn(f.conversations, 'steer').mockImplementation(async () => {
      remaining.metadata = {
        ...remaining.metadata,
        steer: true,
        parentMessageId: running.assistantMessageId,
      };
      withdrawn.metadata = { ...withdrawn.metadata, parentMessageId: remaining.assistantMessageId };
      f.copies.get(f.sessionId)!.turns = [running, remaining, withdrawn];
      return {
        status: 'accepted',
        selection: { from: remaining.assistantMessageId, to: withdrawn.assistantMessageId },
      };
    });
    try {
      const failure = jest
        .spyOn(f.store, 'syncInputParents')
        .mockRejectedValueOnce(new Error('disk full'));
      await expect(
        f.host.steerQueuedInput({ sessionId: f.sessionId, turnId: remaining.identity.turnId }),
      ).resolves.toBe('accepted');
      failure.mockRestore();
      // Reconciliation is retryable, but must not guess a new user selection on retry.
      f.listeners.get(f.sessionId)!({ type: 'queue.updated', queue: [remaining, withdrawn] });
      await settle();
      expect((await f.store.getSession(f.sessionId))?.activeNodeId).toBe(
        remaining.assistantMessageId,
      );
      expect(
        (await f.store.listMessages(f.sessionId, withdrawn.assistantMessageId)).map(
          (row) => row.id,
        ),
      ).toEqual(
        [running, remaining, withdrawn].flatMap((turn) => [
          turn.userMessageId,
          turn.assistantMessageId,
        ]),
      );
    } finally {
      observation.unsubscribe();
      await f.host.close();
    }
  });

  test('steering cannot move a tail selected by the user only after the operation began', async () => {
    const f = fixture();
    const running = await f.reserve('running');
    const follow = async (text: string): Promise<RuntimeDurableTurn> => {
      const reserved = await f.store.reserveSubmission({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        userParts: [{ id: text, type: 'text', text, state: 'done' }],
        modelId: inferenceSnapshot.model.uniqueModelId,
        inferenceSnapshot,
      });
      return {
        ...running,
        identity: { ...running.identity, turnId: reserved.turnId, requestId: reserved.turnId },
        userMessageId: reserved.userMessage.id,
        assistantMessageId: reserved.assistantMessage.id,
        inputBoundary: null,
        answerBoundary: null,
        status: 'queued',
        parts: [],
        metadata: {
          ...running.metadata,
          userParts: reserved.userMessage.parts as never,
          parentMessageId: reserved.userMessage.parentId ?? null,
        },
      };
    };
    const withdrawn = await follow('B');
    const remaining = await follow('C');
    f.copies.get(f.sessionId)!.turns = [running, withdrawn, remaining];
    await f.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    f.raw
      .prepare('UPDATE agent_session SET active_node_id = ? WHERE id = ?')
      .run(running.assistantMessageId, f.sessionId);
    jest.spyOn(f.conversations, 'steer').mockImplementation(async () => {
      remaining.metadata = {
        ...remaining.metadata,
        steer: true,
        parentMessageId: running.assistantMessageId,
      };
      withdrawn.metadata = { ...withdrawn.metadata, parentMessageId: remaining.assistantMessageId };
      f.copies.get(f.sessionId)!.turns = [running, remaining, withdrawn];
      await f.store.selectMessage(f.sessionId, remaining.assistantMessageId);
      return {
        status: 'accepted',
        selection: { from: remaining.assistantMessageId, to: withdrawn.assistantMessageId },
      };
    });
    try {
      await expect(
        f.host.steerQueuedInput({ sessionId: f.sessionId, turnId: remaining.identity.turnId }),
      ).resolves.toBe('accepted');
      // Reconciliation is retryable, but must not guess a new user selection on retry.
      f.listeners.get(f.sessionId)!({ type: 'queue.updated', queue: [remaining, withdrawn] });
      await settle();
      expect((await f.store.getSession(f.sessionId))?.activeNodeId).toBe(
        remaining.assistantMessageId,
      );
      expect(
        (await f.store.listMessages(f.sessionId, withdrawn.assistantMessageId)).map(
          (row) => row.id,
        ),
      ).toEqual(
        [running, remaining, withdrawn].flatMap((turn) => [
          turn.userMessageId,
          turn.assistantMessageId,
        ]),
      );
    } finally {
      observation.unsubscribe();
      await f.host.close();
    }
  });

  test('withdrawal racing steering and a delayed queue event preserve the confirmed continuation', async () => {
    const f = fixture();
    const running = await f.reserve('running');
    const follow = async (text: string): Promise<RuntimeDurableTurn> => {
      const reserved = await f.store.reserveSubmission({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        userParts: [{ id: text, type: 'text', text, state: 'done' }],
        modelId: inferenceSnapshot.model.uniqueModelId,
        inferenceSnapshot,
      });
      return {
        ...running,
        identity: { ...running.identity, turnId: reserved.turnId, requestId: reserved.turnId },
        userMessageId: reserved.userMessage.id,
        assistantMessageId: reserved.assistantMessage.id,
        inputBoundary: null,
        answerBoundary: null,
        status: 'queued',
        parts: [],
        metadata: {
          ...running.metadata,
          userParts: reserved.userMessage.parts as never,
          parentMessageId: reserved.userMessage.parentId ?? null,
        },
      };
    };
    const withdrawn = await follow('B');
    const guided = await follow('C');
    const remaining = await follow('D');
    f.copies.get(f.sessionId)!.turns = [running, withdrawn, guided, remaining];
    await f.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const originalRemaining = { ...remaining, metadata: { ...remaining.metadata } };
    jest.spyOn(f.conversations, 'withdraw').mockImplementation(async () => {
      entered.resolve();
      await release.promise;
      // Confirmed native withdrawal repairs D using B's new predecessor C.
      remaining.metadata = { ...remaining.metadata, parentMessageId: guided.assistantMessageId };
      const cancelled = { ...withdrawn, status: 'cancelled' as const };
      f.copies.get(f.sessionId)!.turns = [running, guided, remaining, cancelled];
      return 'aborted';
    });
    jest.spyOn(f.conversations, 'steer').mockImplementation(async () => {
      guided.metadata = {
        ...guided.metadata,
        steer: true,
        parentMessageId: running.assistantMessageId,
      };
      withdrawn.metadata = { ...withdrawn.metadata, parentMessageId: guided.assistantMessageId };
      remaining.metadata = { ...remaining.metadata, parentMessageId: withdrawn.assistantMessageId };
      f.copies.get(f.sessionId)!.turns = [running, guided, withdrawn, remaining];
      f.listeners.get(f.sessionId)!({
        type: 'queue.updated',
        queue: [guided, withdrawn, remaining],
      });
      return { status: 'accepted' };
    });
    try {
      const withdrawal = f.host.cancelQueuedInput({
        sessionId: f.sessionId,
        turnId: withdrawn.identity.turnId,
      });
      await entered.promise;
      await expect(
        f.host.steerQueuedInput({ sessionId: f.sessionId, turnId: guided.identity.turnId }),
      ).resolves.toBe('accepted');
      release.resolve();
      await expect(withdrawal).resolves.toBe('withdrawn');
      // A queued observer callback from before the promotion must not put old parents back.
      f.listeners.get(f.sessionId)!({ type: 'queue.updated', queue: [guided, originalRemaining] });
      await settle();
      expect(
        (await f.store.listMessages(f.sessionId, remaining.assistantMessageId)).map(
          (row) => row.id,
        ),
      ).toEqual(
        [running, guided, remaining].flatMap((turn) => [
          turn.userMessageId,
          turn.assistantMessageId,
        ]),
      );
      const queue = [
        { userMessage: { id: remaining.userMessageId, parentId: guided.assistantMessageId } },
      ];
      const refreshed = await f.host.observeSession(f.sessionId, () => {});
      expect(refreshed.snapshot.queuedInputs).toMatchObject(queue);
      refreshed.unsubscribe();
      expect(await f.store.getMessage(f.sessionId, remaining.userMessageId)).toMatchObject({
        parentId: guided.assistantMessageId,
      });
    } finally {
      release.resolve();
      observation.unsubscribe();
      await f.host.close();
    }
  });

  test('recovery preserves the selected parallel answer across repeated reconciliation', async () => {
    const f = fixture();
    const first = await f.reserve('running');
    first.metadata.parentMessageId = null;
    const reserved = await f.store.reserveAnswer({
      sessionId: f.sessionId,
      userMessageId: first.userMessageId,
      assistantMessageId: uuid(),
      modelId: inferenceSnapshot.model.uniqueModelId,
      inferenceSnapshot,
    });
    const second: RuntimeDurableTurn = {
      ...first,
      identity: { ...first.identity, slot: 1, requestId: reserved.assistantMessage.id },
      assistantMessageId: reserved.assistantMessage.id,
    };
    f.copies.set(laneKey(second.identity), { revision: 0, turns: [second] });
    await f.store.selectMessage(f.sessionId, first.assistantMessageId);
    await f.host.initialize();
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const observation = await f.host.observeSession(f.sessionId, () => {});
        expect(observation.snapshot.session.activeNodeId).toBe(first.assistantMessageId);
        observation.unsubscribe();
      }
    } finally {
      await f.host.close();
    }
  });

  test('recovery repairs promoted queue parents and shows the accepted question with its waiting reply', async () => {
    const f = fixture();
    const running = await f.reserve('running');
    const queued: RuntimeDurableTurn[] = [];
    for (const text of ['Waiting', 'Guided']) {
      const reserved = await f.store.reserveSubmission({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        userParts: [{ id: text, type: 'text', text, state: 'done' }],
        modelId: inferenceSnapshot.model.uniqueModelId,
        inferenceSnapshot,
      });
      queued.push({
        ...running,
        identity: { ...running.identity, turnId: reserved.turnId, requestId: reserved.turnId },
        userMessageId: reserved.userMessage.id,
        assistantMessageId: reserved.assistantMessage.id,
        inputBoundary: null,
        answerBoundary: null,
        status: 'queued',
        parts: [],
        metadata: {
          ...running.metadata,
          userParts: reserved.userMessage.parts as never,
          parentMessageId: reserved.userMessage.parentId ?? null,
        },
      });
    }
    const [waiting, guided] = queued;
    guided.identity.requestId += ':steer';
    guided.metadata = {
      ...guided.metadata,
      steer: true,
      parentMessageId: running.assistantMessageId,
    };
    waiting.metadata = { ...waiting.metadata, parentMessageId: guided.assistantMessageId };
    // Native promotion committed, but the process died before Cherry persisted its parent changes.
    f.copies.get(f.sessionId)!.turns = [running, guided, waiting];
    await f.host.initialize();
    try {
      expect(
        (await f.store.listMessages(f.sessionId, waiting.assistantMessageId)).map(
          (message) => message.id,
        ),
      ).toEqual(
        [running, guided, waiting].flatMap((turn) => [turn.userMessageId, turn.assistantMessageId]),
      );
      const events: AgentEvent[] = [];
      const observation = await f.host.observeSession(f.sessionId, (event) => events.push(event));
      expect(observation.snapshot.queuedInputs.map((input) => input.turnId)).toEqual([
        waiting.identity.turnId,
      ]);
      expect(observation.snapshot.additionalMessages?.map((message) => message.id)).toEqual([
        guided.userMessageId,
        guided.assistantMessageId,
      ]);
      expect(observation.snapshot.additionalMessages?.[1]).toMatchObject({
        parentId: guided.userMessageId,
        role: 'assistant',
        status: 'pending',
        parts: [],
      });
      expect(observation.snapshot.streamingMessage?.id).toBe(running.assistantMessageId);
      f.emit(guided);
      expect(events).toContainEqual({
        type: 'message.created',
        message: expect.objectContaining({
          id: guided.assistantMessageId,
          parentId: guided.userMessageId,
          status: 'pending',
          parts: [],
        }),
      });
      observation.unsubscribe();
    } finally {
      await f.host.close();
    }
  });

  test.each([0, 1])(
    'steering queued item %s keeps the remaining task selected before it streams',
    async (index) => {
      const f = fixture();
      const running = await f.reserve('running');
      const queued: RuntimeDurableTurn[] = [];
      for (const text of ['First', 'Second']) {
        const reserved = await f.store.reserveSubmission({
          sessionId: f.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          userParts: [{ id: text, type: 'text', text, state: 'done' }],
          modelId: inferenceSnapshot.model.uniqueModelId,
          inferenceSnapshot,
        });
        queued.push({
          ...running,
          identity: { ...running.identity, turnId: reserved.turnId, requestId: reserved.turnId },
          userMessageId: reserved.userMessage.id,
          assistantMessageId: reserved.assistantMessage.id,
          inputBoundary: null,
          answerBoundary: null,
          status: 'queued',
          parts: [],
          metadata: {
            ...running.metadata,
            userParts: reserved.userMessage.parts as never,
            parentMessageId: reserved.userMessage.parentId ?? null,
          },
        });
      }
      f.copies.get(f.sessionId)!.turns = [running, ...queued];
      const observe = jest.spyOn(f.conversations, 'observe');
      await f.host.initialize();
      const events: AgentEvent[] = [];
      let selected: string | null | undefined;
      const observation = await f.host.observeSession(f.sessionId, (event) => {
        events.push(event);
        if (event.type === 'session.updated') selected = event.session.activeNodeId;
      });
      selected = observation.snapshot.session.activeNodeId;
      const guided: RuntimeDurableTurn = {
        ...queued[index],
        identity: {
          ...queued[index].identity,
          requestId: `${queued[index].identity.requestId}:steer`,
        },
        metadata: {
          ...queued[index].metadata,
          steer: true,
          parentMessageId: running.assistantMessageId,
        },
      };
      const waiting: RuntimeDurableTurn = {
        ...queued[1 - index],
        metadata: { ...queued[1 - index].metadata, parentMessageId: guided.assistantMessageId },
      };
      jest.spyOn(f.conversations, 'steer').mockImplementation(async () => {
        f.copies.get(f.sessionId)!.turns = [running, guided, waiting];
        observe.mock.calls.find(([lane]) => lane.slot === 0)![1]({
          type: 'queue.updated',
          queue: [guided, waiting],
        });
        return {
          status: 'accepted',
          selection: { from: queued[1].assistantMessageId, to: waiting.assistantMessageId },
        };
      });
      try {
        const readSession = f.store.getSession.bind(f.store);
        jest.spyOn(f.store, 'getSession').mockImplementationOnce(async (...args) => {
          const before = await readSession(...args);
          // Promotion commits while a new screen observation is being assembled.
          await expect(
            f.host.steerQueuedInput({ sessionId: f.sessionId, turnId: guided.identity.turnId }),
          ).resolves.toBe('accepted');
          return before;
        });
        const mounted = await f.host.observeSession(f.sessionId, () => {});
        expect(mounted.snapshot.session.activeNodeId).toBe(waiting.assistantMessageId);
        mounted.unsubscribe();
        expect((await f.store.getSession(f.sessionId))?.activeNodeId).toBe(
          waiting.assistantMessageId,
        );
        expect(selected).toBe(waiting.assistantMessageId);
        f.emit({ ...running, status: 'completed' });
        f.emit({ ...guided, status: 'completed', inputBoundary: 'pi:3', answerBoundary: 'pi:4' });
        await settle();
        events.length = 0;
        f.emit({ ...waiting, status: 'running', inputBoundary: 'pi:5' });
        expect(selected).toBe(waiting.assistantMessageId);
        expect(events).toContainEqual({
          type: 'message.created',
          message: expect.objectContaining({
            id: waiting.userMessageId,
            parentId: guided.assistantMessageId,
          }),
        });
        expect(events).toContainEqual({
          type: 'message.created',
          message: expect.objectContaining({
            id: waiting.assistantMessageId,
            status: 'streaming',
            parts: [],
          }),
        });
      } finally {
        observation.unsubscribe();
        await f.host.close();
      }
    },
  );

  test('a queued removal that loses the placement race never aborts the active run', async () => {
    const f = fixture();
    const turn = {
      ...(await f.reserve('queued')),
      inputBoundary: null,
      answerBoundary: null,
      parts: [],
    };
    f.copies.get(f.sessionId)!.turns = [turn];
    await f.host.initialize();
    jest.spyOn(f.conversations, 'withdraw').mockImplementation(async () => {
      f.emit({ ...turn, status: 'running', inputBoundary: 'pi:1' });
      return 'already-placed';
    });
    try {
      await expect(
        f.host.cancelQueuedInput({ sessionId: f.sessionId, turnId: turn.identity.turnId }),
      ).resolves.toBe('already-started');
      expect(f.conversations.abort).not.toHaveBeenCalled();
      expect(await f.store.listMessages(f.sessionId)).toHaveLength(2);
      const observation = await f.host.observeSession(f.sessionId, () => {});
      expect(observation.snapshot.queuedInputs).toEqual([]);
      expect(observation.snapshot.activeTurn?.id).toBe(turn.identity.turnId);
      observation.unsubscribe();
    } finally {
      await f.host.close();
    }
  });

  test('withdrawing an input leaves a concurrent reservation pending until native admission', async () => {
    const f = fixture();
    const queued = { ...(await f.reserve('queued')), inputBoundary: null, answerBoundary: null };
    f.copies.get(f.sessionId)!.turns = [queued];
    jest.spyOn(f.conversations, 'configuration').mockResolvedValue({
      ...configuration,
      instructions: buildAgentSystemPrompt({
        agentInstructions: '',
        appLanguage: 'zh-CN',
        tools: [],
      }),
    });
    await f.host.initialize();
    let reachedAdmission!: () => void;
    const admissionStarted = new Promise<void>((resolve) => {
      reachedAdmission = resolve;
    });
    let resumeAdmission!: () => void;
    const admissionReleased = new Promise<void>((resolve) => {
      resumeAdmission = resolve;
    });
    const submit = jest.mocked(f.conversations.submit).getMockImplementation()!;
    jest.spyOn(f.conversations, 'submit').mockImplementation(async (sessionId, input) => {
      reachedAdmission();
      await admissionReleased;
      return submit(sessionId, input);
    });
    jest.spyOn(f.conversations, 'withdraw').mockImplementation(async () => {
      f.emit({ ...queued, status: 'cancelled' });
      return 'aborted';
    });
    const assistantMessageId = uuid();
    const submitting = f.host.submitMessage({
      sessionId: f.sessionId,
      userMessageId: uuid(),
      assistantMessageId,
      parts: [{ type: 'text', text: 'A concurrent follow-up' }],
    });
    try {
      await admissionStarted;
      await expect(
        f.host.cancelQueuedInput({
          sessionId: f.sessionId,
          turnId: queued.identity.turnId,
        }),
      ).resolves.toBe('withdrawn');
      const rows = await f.store.listMessages(f.sessionId);
      expect(rows).toHaveLength(2);
      expect(rows.find((row) => row.id === assistantMessageId)).toMatchObject({
        status: 'pending',
        parts: [],
      });
      expect(f.conversations.abort).not.toHaveBeenCalled();
    } finally {
      resumeAdmission();
      try {
        await submitting;
      } finally {
        await f.host.close();
      }
    }
  });

  test('stores Code Mode outputs in the workspace the turn captured', async () => {
    const writeToolOutput = jest.fn(async (): Promise<RuntimeArtifact> => ({
      ref: { kind: 'managed-file', fileEntryId: uuid() },
      name: 'result.csv',
      mediaType: 'text/plain',
      kind: 'created',
    }));
    const state = fixture({ writeToolOutput });
    const workspaceFolderId = state.seedFolder();
    const turn = await state.reserve('running', undefined, workspaceFolderId);
    await state.host.initialize();
    try {
      const signal = new AbortController().signal;
      await state.execution()!.writeToolOutput!(
        turn.identity,
        { name: 'result.csv', data: 'a,b' },
        signal,
      );
      expect(writeToolOutput).toHaveBeenCalledWith(
        { name: 'result.csv', data: 'a,b', folderId: workspaceFolderId },
        signal,
      );
    } finally {
      await state.host.close();
    }
  });

  test('blocks Code Mode writeToolOutput during read-only turns', async () => {
    const writeToolOutput = jest.fn();
    const state = fixture({ writeToolOutput });
    const turn = await state.reserve('running');
    turn.metadata = { ...turn.metadata, readOnlyTools: true };
    await state.host.initialize();
    try {
      await expect(
        state.execution()!.writeToolOutput!(
          turn.identity,
          { name: 'result.csv', data: 'a,b' },
          new AbortController().signal,
        ),
      ).rejects.toThrow('Read-only turns cannot save files.');
      expect(writeToolOutput).not.toHaveBeenCalled();
    } finally {
      await state.host.close();
    }
  });

  test.each(['bound', 'unbound'] as const)(
    'preserves an admitted %s workspace through rebinding and host suspension',
    async (binding) => {
      let interrupt!: (reason: Error) => void | Promise<void>;
      const getTools = jest.fn(async () => []);
      const resolveTools = jest.fn(async () => ({ tools: [], pluginGuides: [] }));
      const writeToolOutput = jest.fn(async (): Promise<RuntimeArtifact> => ({
        ref: { kind: 'managed-file', fileEntryId: uuid() },
        name: 'result.csv',
        mediaType: 'text/plain',
        kind: 'created',
      }));
      const state = fixture({
        executionLease: (onInterrupt) => {
          interrupt = onInterrupt;
          return { release() {} };
        },
        tools: { getTools },
        runtimeTools: { resolve: resolveTools },
        writeToolOutput,
      });
      const originalFolderId = binding === 'bound' ? state.seedFolder() : null;
      const nextFolderId = state.seedFolder();
      state.conversations.watchWork = async () => ({ active: true, unsubscribe: async () => {} });
      await state.host.initialize();
      try {
        await state.host.startSession({
          sessionId: state.sessionId,
          agentId: state.agentId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Write a CSV' }],
          ...(originalFolderId ? { workspaceFolderId: originalFolderId } : {}),
        });
        const turn = state.copies.get(state.sessionId)!.turns[0]!;
        expect(turn.metadata.workspaceFolderId).toBe(originalFolderId);
        const getSession = state.store.getSession.bind(state.store);
        jest.spyOn(state.store, 'getSession').mockImplementation(async (id) => {
          const session = await getSession(id);
          return session ? { ...session, workspaceFolderId: nextFolderId } : null;
        });
        await interrupt(new Error('Background window expired'));
        await state.host.resumeSuspended();
        const signal = new AbortController().signal;
        await state.execution()!.writeToolOutput!(
          turn.identity,
          { name: 'result.csv', data: 'a,b' },
          signal,
        );
        expect(writeToolOutput).toHaveBeenLastCalledWith(
          { name: 'result.csv', data: 'a,b', folderId: originalFolderId },
          signal,
        );
        await state
          .execution()!
          .resolveTool(turn.identity, { source: 'builtin', capabilityId: 'missing' }, signal)
          .catch(() => undefined);
        expect(getTools).toHaveBeenLastCalledWith(
          expect.objectContaining({ workspaceFolderId: originalFolderId }),
        );
        expect(resolveTools).toHaveBeenLastCalledWith(
          state.agentId,
          expect.any(Function),
          signal,
          originalFolderId,
        );
        state.emit({ ...turn, status: 'completed' });
        await state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Write in the new workspace' }],
        });
        expect(state.copies.get(state.sessionId)!.turns.at(-1)!.metadata.workspaceFolderId).toBe(
          nextFolderId,
        );
      } finally {
        await state.host.close();
      }
    },
  );

  test('overlaps independent workspace writes and queues normalized paths and entry aliases in order', async () => {
    const starts: string[] = [];
    const release = Promise.withResolvers<void>();
    const write: RuntimeTool = {
      ref: { source: 'builtin', capabilityId: 'write_file' },
      providerName: 'write_file',
      displayName: 'Write',
      description: '',
      inputSchema: { type: 'object' },
      approval: 'auto',
      effect: 'write',
      async execute({ toolCallId }) {
        starts.push(toolCallId);
        if (toolCallId === 'first') await release.promise;
        return { value: true, artifacts: [] };
      },
    };
    const move: RuntimeTool = {
      ...write,
      ref: { source: 'builtin', capabilityId: 'library_move_item' },
      providerName: 'library_move_item',
    };
    const state = fixture({ tools: { getTools: async () => [write, move] } });
    const turn = await state.reserve('running', undefined, state.seedFolder());
    await state.host.initialize();
    try {
      const signal = new AbortController().signal;
      const tool = await state.execution()!.resolveTool(turn.identity, write.ref, signal);
      const run = (toolCallId: string, filename: string, base_file_entry_id?: string) =>
        tool.execute({
          toolCallId,
          signal,
          turnId: turn.identity.turnId,
          input: base_file_entry_id ? { filename, base_file_entry_id } : { filename },
        });
      // New notes acquire .txt, but an existing extensionless file stays distinct.
      const first = run('first', 'sub/../Notes');
      const samePath = run('path', './notes.txt', 'next');
      const sameEntry = run('entry', 'other.txt', 'next');
      await run('independent', 'notes', 'other');
      const structural = await state.execution()!.resolveTool(turn.identity, move.ref, signal);
      const barrier = structural.execute({
        toolCallId: 'move',
        input: {},
        signal,
        turnId: turn.identity.turnId,
      });
      const later = run('later', 'later.txt', 'later');
      expect(starts).toEqual(['first', 'independent']);
      release.resolve();
      await Promise.all([first, samePath, sameEntry, barrier, later]);
      expect(starts).toEqual(['first', 'independent', 'path', 'entry', 'move', 'later']);
    } finally {
      release.resolve();
      await state.host.close();
    }
  });

  test('a connected workspace write queues with direct writes to the same plugin and project', async () => {
    const starts: string[] = [];
    const release = Promise.withResolvers<void>();
    const plugin: RuntimeTool = {
      ref: { source: 'mcp', serverId: 'github', rawToolName: 'issue_write' },
      providerName: 'mcp_github_issue_write',
      displayName: 'Edit issue',
      description: '',
      inputSchema: {},
      effect: 'write',
      approval: 'auto',
      async execute({ toolCallId }) {
        starts.push(toolCallId);
        if (toolCallId === 'direct') await release.promise;
        return { value: true, artifacts: [] };
      },
    };
    const workspace: RuntimeTool = {
      ...plugin,
      ref: { source: 'builtin', capabilityId: 'run_workspace' },
      providerName: 'run_workspace',
      connectionTarget: (input) => (input === 'connected' ? plugin : undefined),
    };
    const state = fixture({
      runtimeTools: {
        resolve: async () => ({
          tools: [plugin, workspace],
          pluginGuides: [],
          unavailableServerIds: [],
        }),
      },
    });
    const turn = await state.reserve('running');
    await state.host.initialize();
    try {
      const signal = new AbortController().signal;
      const direct = await state.execution()!.resolveTool(turn.identity, plugin.ref, signal);
      const local = await state.execution()!.resolveTool(turn.identity, workspace.ref, signal);
      const run = (tool: RuntimeTool, id: string) =>
        tool.execute({ toolCallId: id, input: id, signal, turnId: turn.identity.turnId });
      const writes = [
        run(direct, 'direct'),
        run(local, 'connected'),
        run(local, 'plain'),
        run(direct, 'later'),
      ];
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(starts).toEqual(['direct']);
      release.resolve();
      await Promise.all(writes);
      expect(starts[1]).toBe('connected');
    } finally {
      release.resolve();
      await state.host.close();
    }
  });

  test('serializes MCP writes per agent and server while other servers run concurrently', async () => {
    const starts: string[] = [];
    const release = Promise.withResolvers<void>();
    const tools = ['one', 'two'].map((serverId): RuntimeTool => ({
      ref: { source: 'mcp', serverId, rawToolName: 'update' },
      providerName: 'mcp_' + serverId + '_update',
      displayName: 'Update',
      description: '',
      inputSchema: { type: 'object' },
      approval: 'auto',
      effect: 'write',
      async execute({ toolCallId }) {
        starts.push(toolCallId);
        if (toolCallId === 'first') await release.promise;
        return { value: true, artifacts: [] };
      },
    }));
    const state = fixture({
      runtimeTools: {
        resolve: async () => ({ tools, pluginGuides: [], unavailableServerIds: [] }),
      },
    });
    const turn = await state.reserve('running');
    await state.host.initialize();
    try {
      const signal = new AbortController().signal;
      const [one, two] = await Promise.all(
        tools.map(({ ref }) => state.execution()!.resolveTool(turn.identity, ref, signal)),
      );
      const run = (tool: RuntimeTool, toolCallId: string) =>
        tool.execute({ toolCallId, input: {}, signal, turnId: turn.identity.turnId });
      const first = run(one, 'first');
      const same = run(one, 'same');
      await run(two, 'other');
      expect(starts).toEqual(['first', 'other']);
      release.resolve();
      await Promise.all([first, same]);
      expect(starts).toEqual(['first', 'other', 'same']);
    } finally {
      release.resolve();
      await state.host.close();
    }
  });

  test('records returned installation errors without changing execution failure policy', async () => {
    const { traces, records } = createTraceRecorder();
    const output: RuntimeToolResult = {
      value: { status: 'error', code: 'package-invalid', message: 'private package details' },
      artifacts: [],
    };
    const tool: RuntimeTool = {
      ref: { source: 'builtin', capabilityId: 'install_skill' },
      providerName: 'install_skill',
      displayName: 'Install Skill',
      description: '',
      inputSchema: { type: 'object' },
      approval: 'auto',
      execute: async () => output,
    };
    const state = fixture({ traces, tools: { getTools: async () => [tool] } });
    const turn = await state.reserve('running');
    await state.host.initialize();
    try {
      const signal = new AbortController().signal;
      const resolved = await state.execution()!.resolveTool(turn.identity, tool.ref, signal);
      const result = await resolved.execute({
        input: { url: 'https://private.example' },
        signal,
        toolCallId: 'call-1',
        turnId: turn.identity.turnId,
      });
      expect(result).toBe(output);
      expect(result.failure).toBeUndefined();
      expect(records.at(-1)).toMatchObject({
        name: 'pi.execute_tool',
        status: 'error',
        attributes: {
          'tool.result.status': 'error',
          'error.code': 'package-invalid',
          'error.origin': 'tool',
        },
      });
      expect(JSON.stringify(records)).not.toContain('private');
    } finally {
      await state.host.close();
    }
  });

  test.each(['returned', 'thrown', 'cancelled'] as const)(
    'retains safe facts for a %s tool failure without changing the result',
    async (outcome) => {
      const { traces, records } = createTraceRecorder();
      const controller = new AbortController();
      const failure: NonNullable<RuntimeToolResult['failure']> = {
        scope: 'tool',
        error: {
          name: 'HttpError',
          code: 'page_http_error',
          message: 'private failure message',
          retryable: false,
          origin: 'tool',
          context: { statusCode: 403, responseBody: 'private response body' },
        },
      };
      const output: RuntimeToolResult = { value: 'private tool result', artifacts: [], failure };
      const error = Object.assign(new Error(failure.error.message), failure.error);
      const tool: RuntimeTool = {
        ref: { source: 'builtin', capabilityId: 'fetch_url' },
        providerName: 'fetch_url',
        displayName: 'Fetch URL',
        description: '',
        inputSchema: { type: 'object' },
        approval: 'auto',
        execute: async () => {
          if (outcome === 'cancelled') controller.abort();
          if (outcome !== 'returned') throw error;
          return output;
        },
      };
      const state = fixture({
        traces,
        tools: { getTools: async () => [tool] },
      });
      const turn = await state.reserve('running');
      await state.host.initialize();
      try {
        const resolved = await state
          .execution()!
          .resolveTool(turn.identity, tool.ref, controller.signal);
        const result = resolved.execute({
          input: { url: 'https://private.example' },
          signal: controller.signal,
          toolCallId: 'call-1',
          turnId: turn.identity.turnId,
        });
        if (outcome === 'returned') await expect(result).resolves.toBe(output);
        else await expect(result).rejects.toBe(error);
        expect(records.at(-1)).toMatchObject({
          name: 'pi.execute_tool',
          status: outcome === 'cancelled' ? 'cancelled' : 'error',
          context: {
            agentId: state.agentId,
            sessionId: state.sessionId,
            turnId: turn.identity.turnId,
            requestId: turn.identity.requestId,
          },
          attributes: {
            'tool.name': 'fetch_url',
            'tool.call.id': 'call-1',
            'error.type': 'HttpError',
            'error.code': 'page_http_error',
            'error.origin': 'tool',
            'error.retryable': false,
            'http.status_code': 403,
          },
        });
        expect(JSON.stringify(records)).not.toMatch(/private|responseBody/);
      } finally {
        await state.host.close();
      }
    },
  );
});

describe('Cherry-owned transcript and disposable execution recovery', () => {
  const runJs = {
    id: 'pi:41:block:0',
    type: 'tool',
    toolCallId: 'call_00_run|fc_run',
    toolRef: { source: 'builtin', capabilityId: 'run_js' },
    providerName: 'run_js',
    displayName: 'Run JavaScript',
    state: 'output-available',
    input: { code: 'return "found";' },
    output: { value: 'found', artifacts: [] },
  } satisfies RuntimeDurableTurn['parts'][number];
  const nestedSearch = {
    id: 'pi:42:mcp-result',
    type: 'tool',
    toolCallId: `${runJs.toolCallId}/c1`,
    toolRef: { source: 'mcp', serverId: 'server-1', rawToolName: 'search' },
    providerName: 'search',
    displayName: 'Search',
    state: 'output-available',
    input: { query: 'example' },
    output: { value: { items: ['found'] }, artifacts: [] },
  } satisfies RuntimeDurableTurn['parts'][number];

  const usageReceipt = {
    requestId: 'usage-receipt',
    usage: { inputTokens: 1 },
    completedAt: 30,
    context: {
      providerId: 'provider',
      providerName: null,
      modelId: 'model',
      modelName: null,
      pricingSnapshot: null,
      trustProviderReportedCost: false,
      reportedCostCurrency: null,
      credentialReceipt: { attribution: 'unknown' },
    },
  } satisfies RuntimeUsageReport;

  test('keeps an oversized admission reservation and blocks further reads of that Session', async () => {
    const state = fixture();
    await state.reserve();
    await state.host.initialize();
    const assistantMessageId = uuid();
    const input = {
      sessionId: state.sessionId,
      userMessageId: uuid(),
      assistantMessageId,
      parts: [{ type: 'text' as const, text: 'Continue' }],
    };
    const error = new AggregateError(
      [new Error('Error code 7: out of memory'), new Error('Rollback failed')],
      'Transaction failed',
    );
    const submit = jest.spyOn(state.conversations, 'submit').mockRejectedValueOnce(error);
    const read = jest.spyOn(state.conversations, 'message');
    try {
      await expect(state.host.submitMessage(input)).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED', retryable: false },
      });
      expect(await state.store.getMessage(state.sessionId, assistantMessageId)).toMatchObject({
        status: 'pending',
      });
      const reads = read.mock.calls.length;
      await expect(state.host.observeSession(state.sessionId, () => {})).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED', retryable: false },
      });
      await expect(async () => state.host.submitMessage(input)).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED', retryable: false },
      });
      expect(read).toHaveBeenCalledTimes(reads);
      expect(submit).toHaveBeenCalledTimes(1);
      expect(state.host.isReady).toBe(true);
    } finally {
      await state.host.close();
    }
  });

  test('skips an oversized session on startup and keeps healthy sessions available', async () => {
    const state = fixture();
    const turn = await state.reserve('running');
    const observe = jest
      .spyOn(state.conversations, 'observe')
      .mockRejectedValueOnce(new Error('Row too big to fit into CursorWindow'));
    try {
      await state.host.initialize();
      expect(state.host.isReady).toBe(true);
      await expect(state.host.observeSession(state.sessionId, () => {})).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED', retryable: false },
      });
      await state.host.suspend(new Error('Backgrounded'));
      await state.host.resumeSuspended();
      expect(state.execution()!.shouldRestoreLane!(runtimeLane(state.sessionId))).toBe(false);
      expect(observe).toHaveBeenCalledTimes(1);
      expect(await state.store.getMessage(state.sessionId, turn.assistantMessageId)).toMatchObject({
        status: 'pending',
      });
      await state.host.startSession({
        sessionId: uuid(),
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'New conversation' }],
      });
      expect(state.conversations.submit).toHaveBeenCalledTimes(1);
    } finally {
      await state.host.close();
    }
  });

  test('isolates a stale copy whose retirement runs out of memory and keeps cleaning up', async () => {
    const state = fixture();
    const turn = await state.reserve('completed');
    state.copies.get(state.sessionId)!.revision = 1;
    const otherStaleSessionId = uuid();
    state.copies.set(otherStaleSessionId, { revision: 0, turns: [] });
    jest
      .mocked(state.conversations.discardConversation)
      .mockRejectedValueOnce(new Error('SQLITE_NOMEM'));
    try {
      await state.host.initialize();
      expect(state.host.isReady).toBe(true);
      expect(state.copies.has(state.sessionId)).toBe(true);
      expect(state.copies.has(otherStaleSessionId)).toBe(false);
      expect((await state.store.getMessage(state.sessionId, turn.assistantMessageId))?.status).toBe(
        'pending',
      );
      await expect(state.host.observeSession(state.sessionId, () => {})).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED', retryable: false },
      });
      await state.host.suspend(new Error('Backgrounded'));
      await state.host.resumeSuspended();
      expect(state.host.isReady).toBe(true);
    } finally {
      await state.host.close();
    }
  });

  test('reopens after Cherry transcript reconciliation temporarily runs out of memory', async () => {
    const state = fixture();
    const turn = await state.reserve('completed');
    const error = new Error('SQLITE_NOMEM');
    jest.spyOn(state.store, 'listUnsettledAssistantMessages').mockRejectedValueOnce(error);
    try {
      await expect(state.host.initialize()).rejects.toBe(error);
      expect(state.host.isReady).toBe(false);
      await state.host.resumeSuspended();
      expect(state.host.isReady).toBe(true);
      expect((await state.store.getMessage(state.sessionId, turn.assistantMessageId))?.status).toBe(
        'success',
      );
    } finally {
      await state.host.close();
    }
  });

  test('reopens after Cherry usage delivery temporarily runs out of memory during the Pi drain', async () => {
    const error = new Error('SQLITE_NOMEM');
    const recordDurableUsage = jest.fn(async () => true).mockRejectedValueOnce(error);
    const state = fixture({ recordDurableUsage });
    const turn = await state.reserve('completed');
    jest.spyOn(state.conversations, 'drainUsage').mockImplementation(async () => {
      await state.execution()!.recordUsage(turn.identity, usageReceipt);
    });
    try {
      await expect(state.host.initialize()).rejects.toBe(error);
      await state.host.resumeSuspended();
      expect(state.host.isReady).toBe(true);
      expect(recordDurableUsage).toHaveBeenCalledTimes(2);
    } finally {
      await state.host.close();
    }
  });

  test('delivers startup usage with session attribution when the answer lookup runs out of memory', async () => {
    const recordDurableUsage = jest.fn(async () => true);
    const state = fixture({ recordDurableUsage });
    const turn = await state.reserve('completed');
    state.conversations.assistantMessageIdForRequest = jest
      .fn()
      .mockRejectedValue(new Error('Read failed', { cause: new Error('SQLITE_NOMEM') }));
    jest.spyOn(state.conversations, 'drainUsage').mockImplementation(async () => {
      await state.execution()!.recordUsage(turn.identity, usageReceipt);
    });
    try {
      await state.host.initialize();
      expect(state.host.isReady).toBe(true);
      expect(state.conversations.assistantMessageIdForRequest).toHaveBeenCalledWith(
        turn.identity,
        turn.identity.requestId,
      );
      expect(recordDurableUsage).toHaveBeenCalledWith(turn.identity, usageReceipt, {
        agentId: state.agentId,
        agentName: null,
        assistantMessageId: null,
      });
    } finally {
      await state.host.close();
    }
  });

  test('does not cache a tool plan that finishes preparing after its session was isolated', async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const state = fixture({
      runtimeTools: {
        resolve: async () => {
          entered.resolve();
          await release.promise;
          return { tools: [], pluginGuides: [] };
        },
      },
    });
    const turn = await state.reserve('running');
    await state.host.initialize();
    try {
      const preparing = state
        .execution()!
        .resolveTool(
          turn.identity,
          { source: 'builtin', capabilityId: 'missing' },
          new AbortController().signal,
        );
      await entered.promise;
      state.listeners.get(state.sessionId)!({
        type: 'projection.failed',
        error: new Error('SQLITE_NOMEM'),
      });
      release.resolve();
      await expect(preparing).rejects.toMatchObject({ view: { code: 'SESSION_RECOVERY_FAILED' } });
      expect(state.host['prepared'].size).toBe(0);
    } finally {
      release.resolve();
      await state.host.close();
    }
  });

  test('rejects a previously resolved tool after session isolation before invoking it', async () => {
    const execute = jest.fn(async () => ({ value: 'done', artifacts: [] }));
    const tool: RuntimeTool = {
      ref: { source: 'builtin', capabilityId: 'test-tool' },
      providerName: 'test_tool',
      displayName: 'Test tool',
      description: '',
      inputSchema: { type: 'object' },
      approval: 'auto',
      execute,
    };
    const state = fixture({ tools: { getTools: async () => [tool] } });
    const turn = await state.reserve('running');
    await state.host.initialize();
    try {
      const signal = new AbortController().signal;
      const resolved = await state.execution()!.resolveTool(turn.identity, tool.ref, signal);
      state.listeners.get(state.sessionId)!({
        type: 'projection.failed',
        error: new Error('SQLITE_NOMEM'),
      });
      await expect(
        resolved.execute({
          input: {},
          signal,
          toolCallId: 'call-1',
          turnId: turn.identity.turnId,
        }),
      ).rejects.toMatchObject({ view: { code: 'SESSION_RECOVERY_FAILED' } });
      expect(execute).not.toHaveBeenCalled();
    } finally {
      await state.host.close();
    }
  });

  test('detaches an exhausted projection and publishes a terminal failure for that Session', async () => {
    const state = fixture();
    await state.reserve('running');
    await state.host.initialize();
    let reportFailure!: (event: AgentEvent) => void;
    const failed = new Promise<AgentEvent>((resolve) => {
      reportFailure = resolve;
    });
    const observation = await state.host.observeSession(state.sessionId, (event) => {
      if (event.type === 'runtime.failed') reportFailure(event);
    });
    try {
      state.listeners.get(state.sessionId)!({
        type: 'projection.failed',
        error: new Error('Native read failed', {
          cause: new Error('CursorWindowAllocationException'),
        }),
      });
      await expect(failed).resolves.toEqual({ type: 'runtime.failed', reason: 'session-isolated' });
      expect(state.listeners.has(state.sessionId)).toBe(false);
      expect(state.host.getSessionStatus(state.sessionId)).toBeNull();
      await expect(state.host.observeSession(state.sessionId, () => {})).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED', retryable: false },
      });
    } finally {
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('isolates configuration restore failures reported before startup observation', async () => {
    const state = fixture();
    const unreadable = await state.reserve('running');
    const original = await state.store.getMessage(state.sessionId, unreadable.assistantMessageId);
    const initialize = jest.mocked(state.conversations.initialize).getMockImplementation()!;
    jest
      .spyOn(state.conversations, 'initialize')
      .mockImplementation(async (database, ports, signal) => {
        await initialize(database, ports, signal);
        await ports.onRecoveryFailure!(
          runtimeLane(state.sessionId),
          new RuntimeCorruptLaneError('corrupt lane'),
        );
      });
    const observe = jest.spyOn(state.conversations, 'observe');
    try {
      await state.host.initialize();
      expect(state.host.isReady).toBe(true);
      expect(observe).not.toHaveBeenCalled();
      expect(state.conversations.discardConversation).not.toHaveBeenCalled();
      expect(await state.store.getMessage(state.sessionId, unreadable.assistantMessageId)).toEqual(
        original,
      );
      await expect(state.host.observeSession(state.sessionId, () => {})).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED' },
      });
      await state.host.startSession({
        sessionId: uuid(),
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Synthetic healthy input' }],
      });
      expect(state.conversations.submit).toHaveBeenCalledTimes(1);
    } finally {
      await state.host.close();
    }
  });

  test('isolates an idle RuntimeCorruptLaneError without leaking schema error internals', async () => {
    const state = fixture();
    const completed = await state.reserve();
    await state.host.initialize();
    const lane = runtimeLane(state.sessionId);
    jest
      .spyOn(state.conversations, 'observe')
      .mockRejectedValueOnce(new RuntimeCorruptLaneError('corrupt lane', { lane }));
    try {
      await expect(state.host.observeSession(state.sessionId, () => {})).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED' },
      });
      expect(state.host.isReady).toBe(true);
      await state.host.startSession({
        sessionId: uuid(),
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Synthetic healthy input' }],
      });
      expect(state.conversations.submit).toHaveBeenCalledTimes(1);
      expect(
        await state.store.getMessage(state.sessionId, completed.assistantMessageId),
      ).not.toBeNull();
    } finally {
      await state.host.close();
    }
  });

  test('isolates an idle observation failure without changing history or blocking other Sessions', async () => {
    const state = fixture();
    const completed = await state.reserve();
    await state.host.initialize();
    const original = await state.store.getMessage(state.sessionId, completed.assistantMessageId);
    const observe = jest
      .spyOn(state.conversations, 'observe')
      .mockRejectedValueOnce(new RuntimeCorruptLaneError('corrupt lane'));
    try {
      const observations = await Promise.allSettled([
        state.host.observeSession(state.sessionId, () => {}),
        state.host.observeSession(state.sessionId, () => {}),
      ]);
      for (const observed of observations)
        expect(observed).toMatchObject({
          status: 'rejected',
          reason: { view: { code: 'SESSION_RECOVERY_FAILED' } },
        });
      await expect(state.host.observeSession(state.sessionId, () => {})).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED' },
      });
      await expect(async () =>
        state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Must stay unreserved' }],
        }),
      ).rejects.toMatchObject({ view: { code: 'SESSION_RECOVERY_FAILED' } });
      expect(observe).toHaveBeenCalledTimes(1);
      expect(state.host.isReady).toBe(true);
      expect(state.host.hasPendingStorageWork()).toBe(true);
      expect(state.conversations.abort).not.toHaveBeenCalled();
      expect(state.conversations.discardConversation).not.toHaveBeenCalled();
      expect(await state.store.getMessage(state.sessionId, completed.assistantMessageId)).toEqual(
        original,
      );
      await state.host.startSession({
        sessionId: uuid(),
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Synthetic healthy input' }],
      });
      expect(state.conversations.submit).toHaveBeenCalledTimes(1);
    } finally {
      await state.host.close();
    }
  });

  test('keeps an idle storage failure retryable without isolating its Session', async () => {
    const state = fixture();
    await state.reserve();
    await state.host.initialize();
    jest
      .spyOn(state.conversations, 'observe')
      .mockRejectedValueOnce(new Error('Storage unavailable'));
    try {
      await expect(state.host.observeSession(state.sessionId, () => {})).rejects.toThrow(
        'Storage unavailable',
      );
      const observation = await state.host.observeSession(state.sessionId, () => {});
      observation.unsubscribe();
      expect(state.host.isReady).toBe(true);
      expect(state.host.hasPendingStorageWork()).toBe(false);
    } finally {
      await state.host.close();
    }
  });

  test('seals in-flight admission and concurrent sibling attach when observation hits RuntimeCorruptLaneError', async () => {
    const state = fixture();
    await state.reserve();
    await state.host.initialize();
    let releasePreflight!: () => void;
    let enteredPreflight!: () => void;
    const preflightGate = new Promise<void>((resolve) => {
      releasePreflight = resolve;
    });
    const preflightStarted = new Promise<void>((resolve) => {
      enteredPreflight = resolve;
    });
    jest.spyOn(state.conversations, 'preflightModel').mockImplementationOnce(async () => {
      enteredPreflight();
      await preflightGate;
      return {
        contextWindow: 32768,
        maxInputTokens: 28672,
        maxOutputTokens: 4096,
        inputModalities: ['text'],
        supportsTools: true,
      };
    });
    const siblingUnsubscribe = jest.fn(async () => {});
    let releaseSiblingObserve!: () => void;
    let enteredSiblingObserve!: () => void;
    const siblingGate = new Promise<void>((resolve) => {
      releaseSiblingObserve = resolve;
    });
    const siblingStarted = new Promise<void>((resolve) => {
      enteredSiblingObserve = resolve;
    });
    jest.spyOn(state.conversations, 'observe').mockImplementation(async (lane) => {
      if (lane.slot === 1) {
        enteredSiblingObserve();
        await siblingGate;
        return {
          snapshot: { activeTurn: null, queue: [], contextStatus: null, contextUsage: null },
          unsubscribe: siblingUnsubscribe,
        };
      }
      throw new RuntimeCorruptLaneError('corrupt lane');
    });

    try {
      const pendingAdmission = state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Must fail safely' }],
      });
      await preflightStarted;
      const messagesBefore = await state.store.listMessages(state.sessionId);

      // Start an in-flight sibling lane attach that settles only after slot 0 isolates the session.
      const attachHost = state.host as unknown as {
        attach: (lane: ReturnType<typeof runtimeLane>) => Promise<unknown>;
        live: Map<string, unknown>;
      };
      const pendingSibling = attachHost.attach(runtimeLane(state.sessionId, 1));
      await siblingStarted;

      await expect(state.host.observeSession(state.sessionId, () => {})).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED' },
      });

      releaseSiblingObserve();
      await expect(pendingSibling).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED' },
      });
      expect(siblingUnsubscribe).toHaveBeenCalledTimes(1);
      expect(attachHost.live.has(laneKey(runtimeLane(state.sessionId, 1)))).toBe(false);

      releasePreflight();
      await expect(pendingAdmission).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED' },
      });
      expect(await state.store.listMessages(state.sessionId)).toEqual(messagesBefore);
    } finally {
      releaseSiblingObserve?.();
      releasePreflight?.();
      await state.host.close();
    }
  });

  test('isolates an unreadable observer before resuming unrelated work and denies its execution', async () => {
    const state = fixture();
    const unreadable = await state.reserve('running');
    const unadmitted = await state.store.reserveSubmission({
      sessionId: state.sessionId,
      userMessageId: uuid(),
      assistantMessageId: uuid(),
      userParts: [{ id: 'queued', type: 'text', text: 'Keep this input', state: 'done' }],
      modelId: inferenceSnapshot.model.uniqueModelId,
      inferenceSnapshot,
    });
    const readAffected = () =>
      state.raw
        .prepare(
          'SELECT id, status, data, parent_id FROM agent_session_message WHERE session_id = ? ORDER BY id',
        )
        .all(state.sessionId);
    const original = readAffected();
    const healthy = await state.store.reserveInitialSubmission({
      sessionId: uuid(),
      agentId: state.agentId,
      userMessageId: uuid(),
      assistantMessageId: uuid(),
      userParts: [{ id: 'healthy', type: 'text', text: 'Hello', state: 'done' }],
      modelId: inferenceSnapshot.model.uniqueModelId,
      inferenceSnapshot,
    });
    state.copies.set(healthy.session.id, {
      revision: 0,
      turns: [
        {
          ...unreadable,
          identity: {
            sessionId: healthy.session.id,
            slot: 0,
            turnId: healthy.turnId,
            requestId: healthy.turnId,
          },
          userMessageId: healthy.userMessage.id,
          assistantMessageId: healthy.assistantMessage.id,
          status: 'completed',
          metadata: { ...unreadable.metadata, userParts: healthy.userMessage.parts as never },
        },
      ],
    });
    const observe = state.conversations.observe;
    const observing = jest
      .spyOn(state.conversations, 'observe')
      .mockImplementation(async (lane, listener) => {
        if (lane.sessionId === state.sessionId) throw new RuntimeCorruptLaneError('corrupt lane');
        return observe(lane, listener);
      });

    try {
      await state.host.initialize();
      expect(state.host.isReady).toBe(true);
      expect(state.host.hasPendingStorageWork()).toBe(true);
      expect(state.conversations.resume).toHaveBeenCalledTimes(1);
      expect(readAffected()).toEqual(original);
      expect(
        (await state.store.getMessage(healthy.session.id, healthy.assistantMessage.id))?.status,
      ).toBe('success');
      expect(state.conversations.abort).not.toHaveBeenCalled();
      expect(state.conversations.discardConversation).not.toHaveBeenCalled();
      await expect(state.host.observeSession(state.sessionId, () => {})).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED', retryable: false },
      });
      await expect(
        state
          .execution()!
          .assertExecutionAllowed(unreadable.identity, new AbortController().signal),
      ).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED' },
      });
      await expect(
        state
          .execution()!
          .assertExecutionAllowed(
            { sessionId: state.sessionId, slot: 0, turnId: null, requestId: null },
            new AbortController().signal,
          ),
      ).rejects.toMatchObject({ view: { code: 'SESSION_RECOVERY_FAILED' } });
      await expect(
        state
          .execution()!
          .resolveTool(
            unreadable.identity,
            { source: 'builtin', capabilityId: 'unsafe' },
            new AbortController().signal,
          ),
      ).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED' },
      });
      await expect(async () =>
        state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Must not reserve another input' }],
        }),
      ).rejects.toMatchObject({ view: { code: 'SESSION_RECOVERY_FAILED' } });
      expect(observing).toHaveBeenCalledTimes(1);
      expect(readAffected()).toEqual(original);
      expect(
        (await state.store.getMessage(state.sessionId, unadmitted.assistantMessage.id))?.status,
      ).toBe('pending');
      await expect(state.host.quiesce()).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED' },
      });
      await state.host.startSession({
        sessionId: uuid(),
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'An unrelated conversation still works.' }],
      });
      expect(state.conversations.submit).toHaveBeenCalledTimes(1);
    } finally {
      await state.host.close();
    }
  });

  test.each(['isolating', 'isolated', 'deleted'] as const)(
    'drops sibling observation and prevents delayed background presentation while %s',
    async (stage) => {
      const state = fixture();
      const first = await state.reserve('running');
      const next = await state.store.reserveSubmission({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        userParts: [{ id: 'next', type: 'text', text: 'Next', state: 'done' }],
        modelId: inferenceSnapshot.model.uniqueModelId,
        inferenceSnapshot,
      });
      const lane = runtimeLane(state.sessionId, 1);
      state.copies.set(laneKey(lane), {
        revision: 0,
        turns: [
          {
            ...first,
            identity: { ...lane, turnId: next.turnId, requestId: next.turnId },
            userMessageId: next.userMessage.id,
            assistantMessageId: next.assistantMessage.id,
            status: 'queued',
          },
        ],
      });
      let finishLookup!: () => void;
      const lookup = new Promise<void>((resolve) => {
        finishLookup = resolve;
      });
      let lookupStarted!: () => void;
      const lookupEntered = new Promise<void>((resolve) => {
        lookupStarted = resolve;
      });
      const getSession = state.store.getSession.bind(state.store);
      jest.spyOn(state.store, 'getSession').mockImplementationOnce(async (sessionId) => {
        // Preserve the read result even if the Session is deleted before presentation catches up.
        const session = await getSession(sessionId);
        lookupStarted();
        await lookup;
        return session;
      });
      const observe = state.conversations.observe;
      jest.spyOn(state.conversations, 'observe').mockImplementation(async (lane, listener) => {
        if (lane.slot === 1) {
          await lookupEntered;
          throw new RuntimeCorruptLaneError('corrupt lane');
        }
        const observation = await observe(lane, listener);
        return {
          ...observation,
          unsubscribe: async () => {
            if (stage === 'isolating') {
              finishLookup();
              await settle();
            }
            await observation.unsubscribe();
          },
        };
      });
      try {
        await state.host.initialize();
        expect(state.listeners.has(state.sessionId)).toBe(false);
        expect(state.host.pendingTurns(state.sessionId)).toEqual([]);
        expect(state.conversations.abort).not.toHaveBeenCalled();
        expect(state.conversations.discardConversation).not.toHaveBeenCalled();
        expect(
          (await state.store.getMessage(state.sessionId, first.assistantMessageId))?.status,
        ).toBe('pending');
        expect(
          (await state.store.getMessage(state.sessionId, next.assistantMessage.id))?.status,
        ).toBe('pending');
        if (stage === 'deleted') await state.host.deleteSession({ sessionId: state.sessionId });
        finishLookup();
        await settle();
        expect(state.background.startTurn).not.toHaveBeenCalled();
        expect(state.host.isReady).toBe(true);
      } finally {
        finishLookup();
        await state.host.close();
      }
    },
  );

  test('keeps non-validation observation failures fatal', async () => {
    const state = fixture();
    await state.reserve('running');
    jest
      .spyOn(state.conversations, 'observe')
      .mockRejectedValueOnce(new Error('Storage unavailable'));
    try {
      await expect(state.host.initialize()).rejects.toThrow('Storage unavailable');
      expect(state.conversations.resume).not.toHaveBeenCalled();
    } finally {
      await state.host.close();
    }
  });

  test('does not turn observation validation after cancellation into successful startup', async () => {
    const state = fixture();
    await state.reserve('running');
    let rejectObservation!: (error: unknown) => void;
    let observing!: () => void;
    const entered = new Promise<void>((resolve) => {
      observing = resolve;
    });
    jest.spyOn(state.conversations, 'observe').mockImplementation(() => {
      observing();
      return new Promise((_resolve, reject) => {
        rejectObservation = reject;
      });
    });
    const controller = new AbortController();
    const initializing = state.host.initialize(controller.signal);
    await entered;
    controller.abort(new Error('Host replaced'));
    rejectObservation(new RuntimeCorruptLaneError('corrupt lane'));
    await expect(initializing).rejects.toThrow('Host replaced');
    await state.host.close();
    expect(state.conversations.resume).not.toHaveBeenCalled();
  });

  test('retries isolated data when a fresh runtime generation can observe it', async () => {
    const state = fixture();
    await state.reserve('running');
    jest
      .spyOn(state.conversations, 'observe')
      .mockRejectedValueOnce(new RuntimeCorruptLaneError('corrupt lane'));
    try {
      await state.host.initialize();
      await state.host.suspend();
      await state.host.resumeSuspended();
      const observation = await state.host.observeSession(state.sessionId, () => {});
      expect(state.host.isReady).toBe(true);
      observation.unsubscribe();
    } finally {
      await state.host.close();
    }
  });

  test.each(['runtime-metadata', 'stored-parts', 'stored-stats'] as const)(
    'isolates invalid %s at startup without rewriting it or relaxing backup reads',
    async (source) => {
      const state = fixture();
      const unreadable = await state.reserve();
      if (source === 'runtime-metadata') unreadable.metadata = {};
      else if (source === 'stored-parts') {
        state.copies.clear();
        replaceMessageParts(state.raw, unreadable.assistantMessageId, [
          { id: 'future', type: 'unsupported-part' },
        ]);
      } else {
        state.raw
          .prepare('UPDATE agent_session_message SET stats = ? WHERE id = ?')
          .run(JSON.stringify({ requestCount: 'invalid' }), unreadable.assistantMessageId);
      }
      const readUnreadable = () =>
        state.raw
          .prepare('SELECT status, data, stats FROM agent_session_message WHERE id = ?')
          .get(unreadable.assistantMessageId);
      const original = readUnreadable();
      const healthy = await state.store.reserveInitialSubmission({
        sessionId: uuid(),
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        userParts: [{ id: 'healthy-question', type: 'text', text: 'Hello', state: 'done' }],
        modelId: inferenceSnapshot.model.uniqueModelId,
        inferenceSnapshot,
      });

      try {
        await state.host.initialize();
        expect(state.conversations.resume).toHaveBeenCalledTimes(1);
        expect(readUnreadable()).toEqual(original);
        expect(
          (await state.store.getMessage(healthy.session.id, healthy.assistantMessage.id))?.status,
        ).toBe('interrupted');
        await expect(state.host.quiesce()).rejects.toBeInstanceOf(RuntimeCorruptLaneError);
        await state.host.startSession({
          sessionId: uuid(),
          agentId: state.agentId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'An unrelated conversation still works.' }],
        });
        expect(state.conversations.submit).toHaveBeenCalledTimes(1);
      } finally {
        await state.host.close();
      }
    },
  );

  test.each(['native-read', 'input-parents'] as const)(
    'preserves a whole Session when %s validation prevents complete parent repair',
    async (source) => {
      const state = fixture();
      const first = await state.reserve();
      const next = await state.store.reserveSubmission({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        userParts: [{ id: 'next', type: 'text', text: 'Continue', state: 'done' }],
        modelId: inferenceSnapshot.model.uniqueModelId,
        inferenceSnapshot,
      });
      state.copies.get(state.sessionId)!.turns.push({
        ...first,
        identity: { ...first.identity, turnId: next.turnId, requestId: next.turnId },
        userMessageId: next.userMessage.id,
        assistantMessageId: next.assistantMessage.id,
        metadata: {
          ...first.metadata,
          userParts: next.userMessage.parts as never,
          parentMessageId: first.assistantMessageId,
        },
      });
      const readAffected = () =>
        Promise.all(
          [first.assistantMessageId, next.assistantMessage.id].map((id) =>
            state.store.getMessage(state.sessionId, id),
          ),
        );
      const original = await readAffected();
      const healthy = await state.store.reserveInitialSubmission({
        sessionId: uuid(),
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        userParts: [{ id: 'healthy', type: 'text', text: 'Hello', state: 'done' }],
        modelId: inferenceSnapshot.model.uniqueModelId,
        inferenceSnapshot,
      });
      const failure = new RuntimeCorruptLaneError('corrupt lane');
      if (source === 'native-read') {
        const message = state.conversations.message;
        jest.spyOn(state.conversations, 'message').mockImplementation(async (lane, id) => {
          if (id === first.assistantMessageId) throw failure;
          return message(lane, id);
        });
      } else {
        const inputParents = state.conversations.inputParents;
        jest.spyOn(state.conversations, 'inputParents').mockImplementation(async (lane, ids) => {
          if (lane.sessionId === state.sessionId) throw failure;
          return inputParents(lane, ids);
        });
      }

      try {
        await state.host.initialize();
        expect(await readAffected()).toEqual(original);
        expect(
          (await state.store.getMessage(healthy.session.id, healthy.assistantMessage.id))?.status,
        ).toBe('interrupted');
      } finally {
        await state.host.close();
      }
    },
  );

  test('isolates a live turn that fails host schema projection during present or settlement without crashing the observer', async () => {
    for (const phase of ['present', 'settle'] as const) {
      const state = fixture();
      const active = await state.reserve('running');
      const events: unknown[] = [];
      await state.host.initialize();
      try {
        const observation = await state.host.observeSession(state.sessionId, (event) => {
          events.push(event);
        });
        const corruptTurn: RuntimeDurableTurn = {
          ...active,
          status: phase === 'present' ? 'running' : 'completed',
          metadata: {},
        };
        recordApprovalWait(state, active);
        expect(() => state.emit(corruptTurn)).not.toThrow();
        await settle();
        expect(state.host['approvalWaits'].size).toBe(0);
        expect(events).toContainEqual({ type: 'runtime.failed', reason: 'session-isolated' });
        await expect(async () =>
          state.host.submitMessage({
            sessionId: state.sessionId,
            userMessageId: uuid(),
            assistantMessageId: uuid(),
            parts: [{ type: 'text', text: 'Follow-up after isolation' }],
          }),
        ).rejects.toMatchObject({ view: { code: 'SESSION_RECOVERY_FAILED' } });
        observation.unsubscribe();
      } finally {
        await state.host.close();
      }
    }
  });

  test('isolates a corrupt unsettled reservation during submitMessage with SESSION_RECOVERY_FAILED instead of leaking raw RuntimeCorruptLaneError', async () => {
    const state = fixture();
    const unreadable = await state.reserve();
    unreadable.metadata = {};
    await state.host.initialize();
    try {
      await expect(
        state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Try sending on corrupt session' }],
        }),
      ).rejects.toMatchObject({ view: { code: 'SESSION_RECOVERY_FAILED' } });
    } finally {
      await state.host.close();
    }
  });

  test('rejects waitForOwner execution gate when live projection isolates a corrupt running turn', async () => {
    const state = fixture();
    const initial = await state.reserve('completed');
    state.copies.set(state.sessionId, { revision: 0, turns: [initial] });
    await state.host.initialize();
    try {
      const requestId = uuid();
      const waiting = state
        .execution()!
        .assertExecutionAllowed(
          { sessionId: state.sessionId, slot: 0, turnId: initial.identity.turnId, requestId },
          new AbortController().signal,
        );
      await settle();

      state.emit({
        ...initial,
        identity: { ...initial.identity, requestId },
        status: 'running',
        metadata: {},
      });

      await expect(waiting).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED' },
      });
    } finally {
      await state.host.close();
    }
  });

  test('isolates corrupt queued turns delivered via queue.updated instead of throwing unhandled errors', async () => {
    const state = fixture();
    const initial = await state.reserve('completed');
    state.copies.set(state.sessionId, { revision: 0, turns: [initial] });
    await state.host.initialize();
    try {
      const events: unknown[] = [];
      const observation = await state.host.observeSession(state.sessionId, (event) =>
        events.push(event),
      );
      await settle();

      expect(() =>
        state.listeners.get(state.sessionId)?.({
          type: 'queue.updated',
          queue: [
            {
              ...initial,
              identity: { ...initial.identity, turnId: uuid(), requestId: uuid() },
              status: 'queued',
              metadata: {},
            },
          ],
        }),
      ).not.toThrow();
      await settle();

      expect(events).toContainEqual({ type: 'runtime.failed', reason: 'session-isolated' });
      observation.unsubscribe();
    } finally {
      await state.host.close();
    }
  });

  test('isolates a corrupt pending approval snapshot during startup without failing Host initialization', async () => {
    const state = fixture();
    const initial = await state.reserve('running');
    state.copies.set(state.sessionId, { revision: 0, turns: [initial] });
    const observe = state.conversations.observe;
    jest.spyOn(state.conversations, 'observe').mockImplementationOnce(async (lane, listener) => {
      const observed = await observe(lane, listener);
      return {
        ...observed,
        snapshot: {
          ...observed.snapshot,
          pendingApprovals: [
            {
              id: 'approval-bad',
              turnId: initial.identity.turnId,
              requestId: initial.identity.requestId,
              toolCallId: 123 as unknown as string,
              toolRef: { source: 'builtin', capabilityId: 'files' },
              providerName: 'write_file',
              displayName: 'write_file',
              input: {},
              requestedAt: Date.now(),
            },
          ],
        },
      };
    });
    try {
      await expect(state.host.initialize()).resolves.toBeUndefined();
      await expect(
        Promise.resolve().then(() =>
          state.host.submitMessage({
            sessionId: state.sessionId,
            userMessageId: uuid(),
            assistantMessageId: uuid(),
            parts: [{ type: 'text', text: 'Next' }],
          }),
        ),
      ).rejects.toMatchObject({ view: { code: 'SESSION_RECOVERY_FAILED' } });
    } finally {
      await state.host.close();
    }
  });

  test('keeps storage failures fatal while reconciling startup reservations', async () => {
    const state = fixture();
    await state.reserve();
    jest
      .spyOn(state.conversations, 'message')
      .mockRejectedValueOnce(
        Object.assign(new Error('Storage unavailable'), { code: 'SQLITE_IOERR' }),
      );

    try {
      await expect(state.host.initialize()).rejects.toThrow('Storage unavailable');
      expect(state.conversations.resume).not.toHaveBeenCalled();
    } finally {
      await state.host.close();
    }
  });

  test('closes a database that opens after startup cancellation without opening the runtime', async () => {
    const close = jest.fn(async () => {});
    let finishOpen!: (database: RuntimeSqlDatabase) => void;
    const database = new Promise<RuntimeSqlDatabase>((resolve) => {
      finishOpen = resolve;
    });
    const state = fixture({
      durableStorage: {
        open: () => database,
        size: () => 0,
        discard: () => {},
        notifyTranscript: jest.fn(),
      },
    });
    const controller = new AbortController();
    const initializing = state.host.initialize(controller.signal);
    controller.abort(new Error('Host replaced'));
    finishOpen({ close } as unknown as RuntimeSqlDatabase);

    await expect(initializing).rejects.toThrow('Host replaced');
    await state.host.close();

    expect(close).toHaveBeenCalledTimes(1);
    expect(state.conversations.initialize).not.toHaveBeenCalled();
    expect(state.conversations.resume).not.toHaveBeenCalled();
  });

  test('does not settle recovered reservations when their startup read finishes after cancellation', async () => {
    const notifyTranscript = jest.fn();
    const state = fixture({
      durableStorage: {
        open: async () => ({}) as RuntimeSqlDatabase,
        size: () => 0,
        discard: () => {},
        notifyTranscript,
      },
    });
    const turn = await state.reserve('completed');
    let finishRead!: () => void;
    let markReading!: () => void;
    const reading = new Promise<void>((resolve) => {
      markReading = resolve;
    });
    const readGate = new Promise<void>((resolve) => {
      finishRead = resolve;
    });
    const listUnsettled = state.store.listUnsettledAssistantMessages.bind(state.store);
    jest.spyOn(state.store, 'listUnsettledAssistantMessages').mockImplementationOnce(async () => {
      const rows = await listUnsettled();
      markReading();
      await readGate;
      return rows;
    });
    const controller = new AbortController();
    const initializing = state.host.initialize(controller.signal);
    await reading;
    controller.abort(new Error('Host replaced'));
    finishRead();

    await expect(initializing).rejects.toThrow('Host replaced');
    await state.host.close();

    expect((await state.store.getMessage(state.sessionId, turn.assistantMessageId))?.status).toBe(
      'pending',
    );
    expect(notifyTranscript).not.toHaveBeenCalled();
    expect(state.conversations.resume).not.toHaveBeenCalled();
  });

  test('releases a late startup work subscription without resuming or acquiring a lease', async () => {
    const executionLease = jest.fn(() => ({ release: jest.fn() }));
    const state = fixture({ executionLease });
    const unsubscribe = jest.fn(async () => {});
    let finishWatch!: () => void;
    let markWatching!: () => void;
    const watching = new Promise<void>((resolve) => {
      markWatching = resolve;
    });
    const watchGate = new Promise<void>((resolve) => {
      finishWatch = resolve;
    });
    jest.spyOn(state.conversations, 'watchWork').mockImplementationOnce(async () => {
      markWatching();
      await watchGate;
      return { active: true, unsubscribe };
    });
    const controller = new AbortController();
    const initializing = state.host.initialize(controller.signal);
    await watching;
    controller.abort(new Error('Host replaced'));
    finishWatch();

    await expect(initializing).rejects.toThrow('Host replaced');
    await state.host.close();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(executionLease).not.toHaveBeenCalled();
    expect(state.conversations.resume).not.toHaveBeenCalled();
  });

  test('foreground reopen and re-observation share one recovery and resume the same Session', async () => {
    const release = jest.fn();
    const state = fixture({ executionLease: () => ({ release }) });
    jest
      .spyOn(state.conversations, 'watchWork')
      .mockResolvedValue({ active: true, unsubscribe: async () => {} });
    const turn = await state.reserve('running');
    await state.host.initialize();
    const events: AgentEvent[] = [];
    const original = await state.host.observeSession(state.sessionId, (event) =>
      events.push(event),
    );
    state.execution()!.onFailure!({
      code: 'unknown',
      message: 'Storage unavailable',
      retryable: false,
    });
    expect(events).toContainEqual({ type: 'runtime.failed' });
    original.unsubscribe();
    const [, observation] = await Promise.all([
      state.host.resumeSuspended(),
      state.host.observeSession(state.sessionId, () => {}),
    ]);
    expect(state.conversations.initialize).toHaveBeenCalledTimes(2);
    expect(state.conversations.abort).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
    expect(
      (await state.store.listMessages(state.sessionId)).find(
        (message) => message.id === turn.assistantMessageId,
      )?.status,
    ).toBe('pending');
    expect(observation.snapshot.activeTurn?.id).toBe(turn.identity.turnId);
    const userMessageId = uuid();
    await state.host.submitMessage({
      sessionId: state.sessionId,
      userMessageId,
      assistantMessageId: uuid(),
      parts: [{ type: 'text', text: 'Continue after foregrounding' }],
    });
    expect(await state.store.getMessage(state.sessionId, userMessageId)).toBeDefined();
    observation.unsubscribe();
    await state.host.close();
  });

  test('a submission from a new chat reopens the engine after a storage failure', async () => {
    const state = fixture();
    await state.host.initialize();
    state.execution()!.onFailure!({
      code: 'unknown',
      message: 'Storage unavailable',
      retryable: false,
    });
    try {
      // No session is observed, so nothing on screen carries a retry action.
      await state.host.startSession({
        sessionId: state.sessionId,
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Hello' }],
      });
      expect(state.conversations.initialize).toHaveBeenCalledTimes(2);
      expect(state.conversations.submit).toHaveBeenCalledTimes(1);
    } finally {
      await state.host.close();
    }
  });

  test('reopens failed storage once without resubmitting the saved turn', async () => {
    const state = fixture({ shouldRecoverStorage: () => true });
    const turn = await state.reserve('running');
    await state.host.initialize();
    const events: AgentEvent[] = [];
    let finishRecovery!: () => void;
    const recovered = new Promise<void>((resolve) => {
      finishRecovery = resolve;
    });
    const observation = await state.host.observeSession(state.sessionId, (event) => {
      events.push(event);
      if (event.type === 'runtime.recovered') finishRecovery();
    });
    const failure = {
      code: 'runtime_storage_failed',
      message: 'Storage unavailable',
      retryable: true,
    };

    try {
      state.execution()!.onFailure!(failure);
      await recovered;
      expect(events).not.toContainEqual({ type: 'runtime.failed' });
      expect(state.conversations.initialize).toHaveBeenCalledTimes(2);
      expect(state.conversations.submit).not.toHaveBeenCalled();
      expect(state.conversations.abort).not.toHaveBeenCalled();
      expect(
        (await state.store.listMessages(state.sessionId)).find(
          (message) => message.id === turn.assistantMessageId,
        )?.status,
      ).toBe('pending');

      state.execution()!.onFailure!(failure);
      expect(events).toContainEqual({ type: 'runtime.failed' });
      expect(state.host.isReady).toBe(false);
      expect(state.conversations.initialize).toHaveBeenCalledTimes(2);
    } finally {
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('offers a manual retry when the automatic storage reopen fails', async () => {
    const state = fixture({ shouldRecoverStorage: () => true });
    await state.reserve('running');
    await state.host.initialize();
    const error = new Error('Storage unavailable');
    jest.spyOn(state.conversations, 'initialize').mockRejectedValueOnce(error);
    let reportFailure!: (event: AgentEvent) => void;
    const failed = new Promise<AgentEvent>((resolve) => {
      reportFailure = resolve;
    });
    const observation = await state.host.observeSession(state.sessionId, (event) => {
      if (event.type === 'runtime.failed') reportFailure(event);
    });
    const reporter = jest.fn();
    const writer = jest.fn(projectDiagnosticLog);
    const removeReporter = installAppFailureReporter(reporter);
    const removeWriter = installLogWriter(writer);
    try {
      state.execution()!.onFailure!({
        code: 'runtime_storage_failed',
        message: 'Storage unavailable',
        retryable: true,
      });
      await expect(failed).resolves.toEqual({ type: 'runtime.failed' });
      expect(state.host.isReady).toBe(false);
      expect(state.conversations.initialize).toHaveBeenCalledTimes(2);
      expect(reporter).toHaveBeenCalledWith(error, {
        module: 'DurableAgentHost',
        operation: 'ai.storage_recovery',
      });
      expect(writer).toHaveReturnedWith(
        expect.objectContaining({
          module: 'DurableAgentHost',
          facts: expect.objectContaining({
            operation: 'ai.storage_recovery',
            'error.type': 'Error',
          }),
        }),
      );
    } finally {
      removeWriter();
      removeReporter();
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test.each(['runtime closure', 'automatic reopen'] as const)(
    'blocks further reopens after storage exhaustion during %s',
    async (path) => {
      const reportedFailures: {
        error: Error;
        context: { module: string; operation: string };
      }[] = [];
      const uninstallReporter = installAppFailureReporter((error, context) => {
        reportedFailures.push({ error, context });
      });
      const state = fixture({ shouldRecoverStorage: () => true });
      const turn = await state.reserve('running');
      await state.host.initialize();
      recordApprovalWait(state, turn);
      expect(state.host['approvalWaits'].size).toBe(1);
      const memoryError = new Error('NativeDatabase rejected the read: SQLITE_NOMEM');
      const initialize = jest.spyOn(state.conversations, 'initialize');
      if (path === 'automatic reopen') initialize.mockRejectedValueOnce(memoryError);
      let reportFailure!: (event: AgentEvent) => void;
      const failed = new Promise<AgentEvent>((resolve) => {
        reportFailure = resolve;
      });
      const observation = await state.host.observeSession(state.sessionId, (event) => {
        if (event.type === 'runtime.failed') reportFailure(event);
      });
      try {
        state.execution()!.onFailure!(
          { code: 'runtime_storage_failed', message: 'Storage unavailable', retryable: true },
          path === 'runtime closure' ? memoryError : undefined,
        );
        await expect(failed).resolves.toEqual({
          type: 'runtime.failed',
          reason: 'storage-unavailable',
        });
        await expect(state.host.resumeSuspended()).rejects.toMatchObject({
          view: { code: 'EXECUTION_UNAVAILABLE', retryable: false },
        });
        await expect(state.host.observeSession(state.sessionId, () => {})).rejects.toMatchObject({
          view: { code: 'EXECUTION_UNAVAILABLE', retryable: false },
        });
        expect(state.host.isAccepting()).toBe(false);
        await settle();
        expect(state.host['approvalWaits'].size).toBe(0);
        expect(initialize).toHaveBeenCalledTimes(path === 'runtime closure' ? 1 : 2);
        expect(state.conversations.submit).not.toHaveBeenCalled();
        expect(reportedFailures).toHaveLength(1);
        expect(reportedFailures[0]).toEqual({
          error: memoryError,
          context: { module: 'DurableAgentHost', operation: 'ai.storage_oom' },
        });
      } finally {
        uninstallReporter();
        observation.unsubscribe();
        await state.host.close();
      }
    },
  );

  test('keeps non-foreground failures retryable after an earlier foreground reopen', async () => {
    let foreground = true;
    const state = fixture({ shouldRecoverStorage: () => foreground });
    await state.reserve('running');
    await state.host.initialize();
    const events: AgentEvent[] = [];
    let finishRecovery!: () => void;
    const recovered = new Promise<void>((resolve) => {
      finishRecovery = resolve;
    });
    const observation = await state.host.observeSession(state.sessionId, (event) => {
      events.push(event);
      if (event.type === 'runtime.recovered') finishRecovery();
    });
    const failure = {
      code: 'runtime_storage_failed',
      message: 'Storage unavailable',
      retryable: true,
    };

    try {
      state.execution()!.onFailure!(failure);
      await recovered;

      foreground = false;
      state.execution()!.onFailure!(failure);

      expect(events.filter((event) => event.type === 'runtime.failed')).toEqual([
        { type: 'runtime.failed' },
      ]);
    } finally {
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('resets automatic storage recovery after an explicit resume succeeds', async () => {
    const state = fixture({ shouldRecoverStorage: () => true });
    await state.reserve('running');
    await state.host.initialize();
    jest
      .spyOn(state.conversations, 'initialize')
      .mockRejectedValueOnce(new Error('Storage unavailable'));
    const events: AgentEvent[] = [];
    let reportFailure!: (event: AgentEvent) => void;
    const failed = new Promise<AgentEvent>((resolve) => {
      reportFailure = resolve;
    });
    let finishRecovery!: () => void;
    const recovered = new Promise<void>((resolve) => {
      finishRecovery = resolve;
    });
    const observation = await state.host.observeSession(state.sessionId, (event) => {
      events.push(event);
      if (event.type === 'runtime.failed') reportFailure(event);
      if (event.type === 'runtime.recovered') finishRecovery();
    });
    const failure = {
      code: 'runtime_storage_failed',
      message: 'Storage unavailable',
      retryable: true,
    };

    try {
      state.execution()!.onFailure!(failure);
      await expect(failed).resolves.toEqual({ type: 'runtime.failed' });

      await state.host.resumeSuspended();
      expect(state.host.isReady).toBe(true);

      state.execution()!.onFailure!(failure);
      await recovered;
      expect(events).toContainEqual({ type: 'runtime.recovered' });
    } finally {
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('records a failed recovery even when the durable database cannot open', async () => {
    const { traces, records } = createTraceRecorder();
    const state = fixture({
      traces,
      durableStorage: {
        open: async () => {
          throw Object.assign(new Error('private database path'), { code: 'SQLITE_CANTOPEN' });
        },
        size: () => 0,
        discard: () => {},
        notifyTranscript: () => {},
      },
    });
    await expect(state.host.initialize()).rejects.toThrow('private database path');
    expect(records.findLast((record) => record.name === 'ai.recovery')).toMatchObject({
      name: 'ai.recovery',
      status: 'error',
      attributes: { 'error.code': 'SQLITE_CANTOPEN' },
    });
    expect(JSON.stringify(records)).not.toContain('private');
  });

  test('retains preparation failures before any model request or durable admission', async () => {
    const { traces, records } = createTraceRecorder();
    const state = fixture({ traces });
    await state.host.initialize();
    jest
      .spyOn(state.conversations, 'ensureConversation')
      .mockRejectedValueOnce(
        Object.assign(new Error('private configuration'), { code: 'SQLITE_FULL' }),
      );
    try {
      await expect(
        state.host.startSession({
          sessionId: state.sessionId,
          agentId: state.agentId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'private question' }],
        }),
      ).rejects.toThrow('private configuration');
      expect(records.findLast((record) => record.name === 'ai.admission')).toMatchObject({
        status: 'error',
        context: { sessionId: state.sessionId },
        attributes: { 'error.code': 'SQLITE_FULL' },
      });
      expect(await state.store.listUnsettledAssistantMessages()).toHaveLength(0);
      expect(JSON.stringify(records)).not.toContain('private');
    } finally {
      await state.host.close();
    }
  });
  test('interrupts a reservation when observation fails before native admission', async () => {
    const state = fixture();
    await state.host.initialize();
    jest.spyOn(state.conversations, 'observe').mockRejectedValueOnce(new Error('watch failed'));
    try {
      await expect(
        state.host.startSession({
          sessionId: state.sessionId,
          agentId: state.agentId,

          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Hello' }],
        }),
      ).rejects.toThrow('watch failed');
      expect(state.conversations.submit).not.toHaveBeenCalled();
      expect((await state.store.listMessages(state.sessionId)).at(-1)?.status).toBe('interrupted');
    } finally {
      await state.host.close();
    }
  });

  test('working storage size reports synchronous read failures as promise rejections', async () => {
    const failure = new Error('stat failed');
    const state = fixture({
      durableStorage: {
        open: async () => ({}) as never,
        size: () => {
          throw failure;
        },
        discard: () => {},
        notifyTranscript: () => {},
      },
    });

    await expect(state.host.getWorkingStorageSize()).rejects.toBe(failure);
  });

  test('clearing working storage deletes the closed file before reopening it', async () => {
    const discard = jest.fn(() => {
      state.steps.push('discard');
    });
    const state = fixture({
      durableStorage: {
        open: async () => ({}) as never,
        size: () => 0,
        discard,
        notifyTranscript: () => {},
      },
    });
    await state.host.initialize();
    try {
      state.steps.length = 0;
      await state.host.clearWorkingStorage();
      const fileSteps = () => state.steps.filter((step) => step !== 'usage');
      expect(fileSteps()).toEqual(['close', 'discard', 'open', 'resume']);
      expect(state.host.isReady).toBe(true);

      state.steps.length = 0;
      discard.mockImplementationOnce(() => {
        throw new Error('locked');
      });
      await expect(state.host.clearWorkingStorage()).rejects.toThrow('locked');
      expect(fileSteps()).toEqual(['close', 'open', 'resume']);
      expect(state.host.isReady).toBe(true);
    } finally {
      await state.host.close();
    }
  });

  test('clearing working storage leaves the file open while native work runs', async () => {
    const discard = jest.fn();
    const state = fixture({
      durableStorage: {
        open: async () => ({}) as never,
        size: () => 0,
        discard,
        notifyTranscript: () => {},
      },
    });
    jest.spyOn(state.conversations, 'hasUnfinishedWork').mockResolvedValue(true);
    await state.host.initialize();
    try {
      await expect(state.host.clearWorkingStorage()).rejects.toMatchObject({ code: 'busy' });
      expect(discard).not.toHaveBeenCalled();
      expect(state.conversations.close).not.toHaveBeenCalled();
    } finally {
      await state.host.close();
    }
  });

  test('quiescence reconciles stranded native writes before testing global idleness', async () => {
    const state = fixture();
    await state.host.initialize();
    try {
      state.unboundWork.add('stranded');
      expect(await state.conversations.unfinishedLanes()).toEqual([]);
      expect(await state.conversations.hasUnfinishedWork()).toBe(true);
      state.steps.length = 0;
      await state.host.quiesce();
      expect(state.conversations.reconcileStrandedWork).toHaveBeenCalledTimes(1);
      expect(await state.conversations.hasUnfinishedWork()).toBe(false);
      expect(state.steps).toContain('usage');
    } finally {
      await state.host.close();
    }
  });

  test('unbound work blocks backup and exports only recovery counts and reason codes', async () => {
    const { traces, records } = createTraceRecorder();
    const state = fixture({ traces });
    state.unboundWork.add('blocked');
    state.conversations.describeUnfinishedWork = async () => ({
      boundLanes: 0,
      unboundConversations: 2,
      tasks: {
        total: 3,
        blocked: 2,
        sleeping: 1,
        blockedReasons: ['migration_failed', 'missing_task', 'private message', 'sk-private'],
        args: 'private arguments',
      },
      submissions: {
        queuedInputs: 4,
        queuedWrites: 5,
        placedInputs: 6,
        summary: 'private summary',
      },
      message: 'private message',
    });
    const writer = jest.fn(projectDiagnosticLog);
    const detach = installLogWriter(writer);
    try {
      await state.host.initialize();
      const recovery = records.findLast((record) => record.name === 'ai.recovery');
      expect(projectDiagnosticTrace(recovery)).toMatchObject({
        status: 'ok',
        attributes: {
          'agent.recovery.unfinished_count': 0,
          'agent.recovery.unbound_conversation_count': 2,
          'agent.recovery.task_count': 3,
          'agent.recovery.blocked_task_count': 2,
          'agent.recovery.sleeping_task_count': 1,
          'agent.recovery.blocked_reasons': 'migration_failed|missing_task',
          'agent.recovery.queued_input_count': 4,
          'agent.recovery.queued_write_count': 5,
          'agent.recovery.placed_input_count': 6,
        },
      });
      state.unboundWork.add('stranded');
      state.steps.length = 0;
      const quiescence = state.host.quiesce();
      await expect(quiescence).rejects.toBeInstanceOf(BackupError);
      await expect(quiescence).rejects.toMatchObject({ code: 'busy' });
      expect([...state.unboundWork]).toEqual(['blocked']);
      expect(state.steps).not.toContain('usage');
      expect(writer).toHaveReturnedWith(
        expect.objectContaining({
          module: 'DurableAgentHost',
          message: 'Agent storage busy',
          facts: expect.objectContaining({
            operation: 'ai.quiesce',
            reasonCode: 'busy',
            accepting: true,
            recoveryFailures: 0,
            admissions: 0,
            pendingWrites: 0,
            activeLive: 0,
            boundLanes: 0,
            unboundConversations: 2,
            unfinishedTasks: 3,
            blockedTasks: 2,
            sleepingTasks: 1,
            blockedReasons: 'migration_failed|missing_task',
            queuedInputs: 4,
            queuedWrites: 5,
            placedInputs: 6,
          }),
        }),
      );
      expect(JSON.stringify([records, writer.mock.calls])).not.toContain('private');
    } finally {
      detach();
      await state.host.close();
    }
  });

  test('a diagnostic failure cannot hide an active answer or change the busy error', async () => {
    const { traces } = createTraceRecorder();
    const state = fixture({ traces });
    await state.reserve('running');
    state.conversations.describeUnfinishedWork = async () => {
      throw new Error('private storage path');
    };
    const writer = jest.fn(projectDiagnosticLog);
    const detach = installLogWriter(writer);
    try {
      await state.host.initialize();
      await expect(state.host.quiesce()).rejects.toMatchObject({ code: 'busy' });
      expect(state.conversations.reconcileStrandedWork).not.toHaveBeenCalled();
      expect(writer).toHaveReturnedWith(
        expect.objectContaining({
          facts: expect.objectContaining({ operation: 'ai.quiesce', activeLive: 1 }),
        }),
      );
      expect(JSON.stringify(writer.mock.calls)).not.toContain('private');
    } finally {
      detach();
      await state.host.close();
    }
  });

  test('clearing working storage freezes new admissions across drain, discard, and reopen', async () => {
    const drainStarted = Promise.withResolvers<void>();
    const releaseDrain = Promise.withResolvers<void>();
    const discard = jest.fn(() => {
      state.steps.push('discard');
    });
    const state = fixture({
      durableStorage: {
        open: async () => ({}) as never,
        size: () => 0,
        discard,
        notifyTranscript: () => {},
      },
    });
    await state.host.initialize();
    const drainUsage = jest
      .spyOn(state.conversations, 'drainUsage')
      .mockImplementationOnce(async () => {
        drainStarted.resolve();
        await releaseDrain.promise;
      });
    const resumeSpy = jest.spyOn(state.host, 'resumeSuspended');
    try {
      const clearing = state.host.clearWorkingStorage();
      await drainStarted.promise;
      expect(storageMutationGate.isFrozen).toBe(true);
      expect(() =>
        state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Raced during clear' }],
        }),
      ).toThrow('busy');
      await expect(state.host.clearWorkingStorage()).rejects.toMatchObject({ code: 'busy' });
      expect(state.conversations.submit).not.toHaveBeenCalled();

      releaseDrain.resolve();
      await clearing;
      // Once in quiesce() before discard, and once in initialize() on reopen.
      expect(drainUsage).toHaveBeenCalledTimes(2);
      expect(discard).toHaveBeenCalledTimes(1);
      expect(resumeSpy).toHaveBeenCalledTimes(1);
      expect(storageMutationGate.isFrozen).toBe(false);
      expect(state.host.isReady).toBe(true);
    } finally {
      releaseDrain.resolve();
      await state.host.close();
    }
  });

  test('clearing working storage preserves the file when undelivered usage remains after drain', async () => {
    const discard = jest.fn();
    const state = fixture({
      durableStorage: {
        open: async () => ({}) as never,
        size: () => 0,
        discard,
        notifyTranscript: () => {},
      },
    });
    state.conversations.hasPendingUsage = jest.fn(async () => true);
    await state.host.initialize();
    try {
      await expect(state.host.clearWorkingStorage()).rejects.toMatchObject({ code: 'busy' });
      expect(discard).not.toHaveBeenCalled();
      expect(state.conversations.close).not.toHaveBeenCalled();
      expect(storageMutationGate.isFrozen).toBe(false);
    } finally {
      await state.host.close();
    }
  });

  test('admit while suspended and frozen fails fast without reopening storage', async () => {
    const state = fixture();
    await state.host.initialize();
    await state.host.suspend();
    const resumeSpy = jest.spyOn(state.host, 'resumeSuspended');
    const thaw = storageMutationGate.freeze();
    try {
      expect(() =>
        state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Blocked while suspended and frozen' }],
        }),
      ).toThrow('busy');
      expect(resumeSpy).not.toHaveBeenCalled();
    } finally {
      thaw();
      await state.host.close();
    }
  });

  test('quiesce rejects when unfinished native work appears during drain', async () => {
    const state = fixture();
    await state.host.initialize();
    let unfinished = false;
    jest.spyOn(state.conversations, 'hasUnfinishedWork').mockImplementation(async () => unfinished);
    jest.spyOn(state.conversations, 'drainUsage').mockImplementationOnce(async () => {
      unfinished = true;
    });
    try {
      await expect(state.host.quiesce()).rejects.toMatchObject({ code: 'busy' });
    } finally {
      await state.host.close();
    }
  });

  test('starts the background preview immediately and defers subsequent streaming frames', async () => {
    const state = fixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    try {
      await settle();
      expect(state.reply.update).toHaveBeenCalledWith(
        expect.objectContaining({ id: turn.assistantMessageId }),
      );
      state.reply.update.mockClear();
      state.emit({ ...turn, updatedAt: turn.updatedAt + 1 });
      expect(state.reply.update).toHaveBeenCalledWith(
        expect.objectContaining({ id: turn.assistantMessageId }),
        { deferPreview: true },
      );
    } finally {
      await state.host.close();
    }
  });

  test('shares a pending session read across frames starting the background reply', async () => {
    const state = fixture();
    const queued = await state.reserve('queued');
    await state.host.initialize();
    const observation = await state.host.observeSession(state.sessionId, () => {});
    const session = await state.store.getSession(state.sessionId);
    const read = Promise.withResolvers<typeof session>();
    const getSession = jest.spyOn(state.store, 'getSession').mockReturnValue(read.promise);
    try {
      const running = { ...queued, status: 'running' as const, parts: [] };
      state.emit(running);
      state.emit({ ...running, updatedAt: running.updatedAt + 1 });
      state.emit({ ...running, updatedAt: running.updatedAt + 2 });
      expect(getSession).toHaveBeenCalledTimes(1);
      expect(state.background.startTurn).not.toHaveBeenCalled();

      read.resolve(session);
      await settle();
      expect(state.background.startTurn).toHaveBeenCalledTimes(1);
    } finally {
      read.resolve(session);
      getSession.mockRestore();
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('publishes trusted streaming deltas without reparsing or exposing the active message', async () => {
    const state = fixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const deltas: Extract<AgentEvent, { type: 'message.delta' }>['delta'][] = [];
    const observation = await state.host.observeSession(state.sessionId, (event) => {
      if (event.type !== 'message.delta') return;
      deltas.push(structuredClone(event.delta));
      if (event.delta.op === 'text.append') event.delta.text = 'listener mutation';
      else if (
        event.delta.op !== 'tool.input.preview' &&
        event.delta.part.type === 'dynamic-tool'
      ) {
        const input = event.delta.part.input as { items: string[] };
        input.items.push('listener mutation');
      }
    });
    const parse = jest.spyOn(AgentEventSchema, 'parse');
    try {
      const reasoning = turn.parts[0]!;
      const text = { id: 'answer', type: 'text', text: 'Answer plus', state: 'done' } as const;
      const tool = {
        id: 'tool',
        type: 'tool',
        toolCallId: 'tool-1',
        toolRef: { source: 'builtin', capabilityId: 'test' },
        providerName: 'test',
        displayName: 'Test',
        state: 'input-available',
        input: { items: ['first'], count: 1 },
      } satisfies RuntimeDurableTurn['parts'][number];
      state.emit({ ...turn, parts: [reasoning, text, tool] });
      // Property insertion order in projected JSON does not constitute a replacement.
      state.emit({
        ...turn,
        parts: [reasoning, text, { ...tool, input: { count: 1, items: ['first'] } }],
      });
      state.emit({
        ...turn,
        parts: [reasoning, text, { ...tool, input: { items: ['second'], count: 1 } }],
      });
      state.emit({
        ...turn,
        parts: [reasoning, text, { ...tool, input: { items: ['second'], count: 1 } }],
      });
      expect(deltas).toEqual([
        { op: 'text.append', partId: 'answer', text: ' plus' },
        expect.objectContaining({ op: 'part.add', index: 2 }),
        expect.objectContaining({
          op: 'part.replace',
          part: expect.objectContaining({ input: { items: ['second'], count: 1 } }),
        }),
      ]);
      expect(
        parse.mock.calls.filter(([event]) => (event as AgentEvent).type === 'message.delta'),
      ).toEqual([]);

      const untrusted: AgentEvent = {
        type: 'message.delta',
        messageId: turn.assistantMessageId,
        delta: { op: 'text.append', partId: '', text: 'invalid' },
      };
      expect(() => state.host['publish'](state.sessionId, untrusted)).toThrow();
      expect(parse).toHaveBeenLastCalledWith(untrusted);
    } finally {
      parse.mockRestore();
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('publishes preview-only tool updates and exposes the latest preview to new observers', async () => {
    const state = fixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const deltas: Extract<AgentEvent, { type: 'message.delta' }>['delta'][] = [];
    const observation = await state.host.observeSession(state.sessionId, (event) => {
      if (event.type !== 'message.delta') return;
      deltas.push(structuredClone(event.delta));
      if (event.delta.op === 'tool.input.preview') event.delta.preview.text = 'listener mutation';
    });
    const tool = {
      id: 'tool-preview',
      type: 'tool',
      toolCallId: 'call-preview',
      toolRef: { source: 'builtin', capabilityId: 'write_file' },
      providerName: 'write_file',
      displayName: 'Write file',
      state: 'input-streaming',
    } satisfies RuntimeDurableTurn['parts'][number];
    const emitTool = (part: RuntimeDurableTurn['parts'][number]) =>
      state.emit({ ...turn, parts: [...turn.parts, part] });
    try {
      const named = { text: '', truncated: false, name: 'notes.md' };
      const latest = { ...named, text: '# Notes' };
      emitTool({ ...tool, inputPreview: { text: '', truncated: false } });
      emitTool({ ...tool, inputPreview: named });
      emitTool({ ...tool, inputPreview: latest });
      emitTool({ ...tool, inputPreview: { ...latest } });
      expect(deltas).toEqual([
        expect.objectContaining({ op: 'part.add', index: turn.parts.length }),
        { op: 'tool.input.preview', partId: tool.id, preview: named },
        { op: 'tool.input.preview', partId: tool.id, preview: latest },
      ]);

      const attached = await state.host.observeSession(state.sessionId, () => {});
      try {
        expect(attached.snapshot.streamingMessage?.parts.at(-1)).toMatchObject({
          id: tool.id,
          inputPreview: latest,
        });
      } finally {
        attached.unsubscribe();
      }

      deltas.length = 0;
      const empty = { text: '', truncated: false };
      emitTool({ ...tool, inputPreview: empty });
      emitTool(tool);
      emitTool({ ...tool, inputPreview: latest, input: { path: 'notes.md' } });
      emitTool({ ...tool, inputPreview: latest, state: 'input-available' });
      expect(deltas).toEqual([
        { op: 'part.replace', part: expect.objectContaining({ inputPreview: empty }) },
        {
          op: 'part.replace',
          part: expect.not.objectContaining({ inputPreview: expect.anything() }),
        },
        { op: 'part.replace', part: expect.objectContaining({ input: { path: 'notes.md' } }) },
        { op: 'part.replace', part: expect.objectContaining({ state: 'input-available' }) },
      ]);
    } finally {
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('settles a live local reply after a transient transcript write failure', async () => {
    const state = fixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const finalize = jest.spyOn(state.store, 'finalizeAssistantMessage');
    finalize.mockRejectedValueOnce(new Error('Write interrupted'));
    const events: AgentEvent[] = [];
    const onEvent = (event: AgentEvent) => events.push(event);
    const observed = await state.host.observeSession(state.sessionId, onEvent);
    const parse = jest.spyOn(AgentEventSchema, 'parse');
    try {
      expect(observed.snapshot.activeTurn?.status).toBe('running');
      state.emit({ ...turn, status: 'completed' });
      await settle();
      const persisted = await state.store.getMessage(state.sessionId, turn.assistantMessageId);
      expect(persisted?.status).toBe('success');
      expect(events.map((event) => event.type)).toEqual(
        expect.arrayContaining(['message.finalized', 'turn.updated']),
      );
      expect(events.findLast((event) => event.type === 'turn.updated')).toMatchObject({
        turn: { status: 'completed' },
      });
      expect(state.steps.filter((step) => step === 'persisted')).toHaveLength(1);
      expect(
        parse.mock.calls.some(([event]) => (event as AgentEvent).type === 'message.finalized'),
      ).toBe(false);
      expect(() =>
        state.host['publish'](state.sessionId, {
          type: 'message.finalized',
          message: { ...persisted!, id: '' },
        }),
      ).toThrow();
    } finally {
      parse.mockRestore();
      observed.unsubscribe();
      await state.host.close();
    }
  });

  test('saves only changed completed snapshots and drains them in order before settlement', async () => {
    const state = fixture();
    const running = await state.reserve('running');
    const { assistantMessageId: messageId } = running;
    const reasoning = {
      id: 'reasoning-0',
      type: 'reasoning',
      text: 'Thinking',
      state: 'streaming',
    } as const;
    const text = { id: 'text-1', type: 'text', text: 'Answer', state: 'streaming' } as const;
    const tool = {
      id: 'tool-1',
      type: 'tool',
      toolCallId: 'call-1',
      providerName: 'run_js',
      displayName: 'Run JS',
      toolRef: { source: 'builtin', capabilityId: 'run_js' },
      state: 'running',
    } as const;
    const saveCompleted = state.store.saveCompletedMessageParts.bind(state.store);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const rows = state.raw.prepare(
      'SELECT id, seq, created_at, updated_at FROM agent_session_message_part WHERE message_id = ? ORDER BY seq',
    );
    const finalize = state.store.finalizeAssistantMessage.bind(state.store);
    const settleMessage = jest
      .spyOn(state.store, 'finalizeAssistantMessage')
      .mockImplementationOnce(async (input) => {
        const before = rows.all(messageId);
        expect(before).toMatchObject([
          { seq: 0, created_at: 31, updated_at: 31 },
          { seq: 1, created_at: 33, updated_at: 33 },
          { seq: 2, created_at: 32, updated_at: 32 },
        ]);
        const result = await finalize(input);
        expect(rows.all(messageId)).toEqual(before);
        return result;
      });
    const save = jest
      .spyOn(state.store, 'saveCompletedMessageParts')
      .mockImplementationOnce(async (input) => {
        entered.resolve();
        await release.promise;
        await saveCompleted(input);
      });
    state.emit({ ...running, parts: [reasoning, text, tool] });
    await state.host.initialize();
    try {
      state.emit({ ...running, parts: [{ ...reasoning, text: 'Thinking more' }, text, tool] });
      state.emit({ ...running, parts: [reasoning, { ...text, text: 'Answer so' }, tool] });
      await settle();
      expect(save).not.toHaveBeenCalled();

      const doneReasoning = { ...reasoning, state: 'done' } as const;
      state.emit({ ...running, updatedAt: 31, parts: [doneReasoning, text, tool] });
      await entered.promise;
      state.emit({
        ...running,
        updatedAt: 31,
        parts: [doneReasoning, { ...text, text: 'Answer so far' }, tool],
      });
      const doneTool = {
        ...tool,
        state: 'output-available',
        output: { value: 'Result', artifacts: [] },
      } satisfies RuntimeDurableTurn['parts'][number];
      state.emit({ ...running, updatedAt: 32, parts: [doneReasoning, text, doneTool] });
      const doneText = { ...text, state: 'done' } as const;
      const completed = { ...running, updatedAt: 33, parts: [doneReasoning, doneText, doneTool] };
      state.emit(completed);
      state.emit(completed);
      state.emit({ ...completed, status: 'completed' });
      await settle();
      expect(save).toHaveBeenCalledTimes(1);
      expect(settleMessage).not.toHaveBeenCalled();
      expect(state.steps).not.toContain('persisted');
      expect(state.host.hasPendingStorageWork()).toBe(true);

      release.resolve();
      await state.host.quiesce();
      expect(save.mock.calls.map(([input]) => input.entries.map(({ seq }) => seq))).toEqual([
        [0],
        [2],
        [1],
      ]);
      expect(settleMessage).toHaveBeenCalledTimes(1);
      expect(
        state.raw
          .prepare('SELECT status, searchable_text FROM agent_session_message WHERE id = ?')
          .get(messageId),
      ).toEqual({ status: 'success', searchable_text: 'Answer' });
    } finally {
      release.resolve();
      await state.host.close();
    }
  });

  test('clears cached completed parts on session isolation and drains an in-flight write', async () => {
    const state = fixture();
    const running = await state.reserve('running');
    const tool = {
      id: 'tool-1',
      type: 'tool',
      toolCallId: 'call-1',
      providerName: 'run_js',
      displayName: 'Run JS',
      toolRef: { source: 'builtin', capabilityId: 'run_js' },
      state: 'output-available',
      output: { value: 'Result', artifacts: [] },
    } satisfies RuntimeDurableTurn['parts'][number];
    const parts = [...running.parts, tool];
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const completedPartWrites = state.host['completedPartWrites'];
    const pendingWrites = state.host['pendingWrites'];
    state.emit({ ...running, parts });
    try {
      await state.host.initialize();
      const [key, saved] = completedPartWrites.entries().next().value!;
      await saved.writeChain;
      expect(
        (await state.store.getMessage(state.sessionId, running.assistantMessageId))?.parts,
      ).toContainEqual(expect.objectContaining({ id: tool.id, state: 'output-available' }));

      const saveCompleted = state.store.saveCompletedMessageParts.bind(state.store);
      jest.spyOn(state.store, 'saveCompletedMessageParts').mockImplementationOnce(async (input) => {
        entered.resolve();
        await release.promise;
        await saveCompleted(input);
      });
      const text = { id: 'followup', type: 'text', text: 'After the tool', state: 'done' } as const;
      state.emit({ ...running, updatedAt: running.updatedAt + 1, parts: [...parts, text] });
      await entered.promise;
      const entry = completedPartWrites.get(key)!;
      const { committedParts, writeChain } = entry;
      expect(committedParts.has(tool.id)).toBe(true);
      expect(pendingWrites.has(writeChain)).toBe(true);

      state.listeners.get(state.sessionId)!({
        type: 'projection.failed',
        error: new Error('SQLITE_NOMEM'),
      });
      expect(completedPartWrites.get(key)).toBe(entry);
      expect(committedParts.size).toBe(0);
      expect(entry.writeChain).toBe(writeChain);
      expect(pendingWrites.has(writeChain)).toBe(true);

      release.resolve();
      await expect(writeChain).resolves.toBeUndefined();
      expect(pendingWrites.has(writeChain)).toBe(false);
      expect(committedParts.size).toBe(0);
      expect(
        (await state.store.getMessage(state.sessionId, running.assistantMessageId))?.parts,
      ).toContainEqual(text);
    } finally {
      release.resolve();
      await state.host.close();
    }
  });

  test('saves completed parts in the unselected sibling reply with a separate storage identity', async () => {
    const state = fixture();
    const firstId = uuid();
    const secondId = uuid();
    await state.host.initialize();
    try {
      await state.host.startSession({
        sessionId: state.sessionId,
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: firstId,
        modelId: inferenceSnapshot.model.uniqueModelId,
        additionalReplies: [
          {
            modelId: createUniqueModelId('provider', 'second-model'),
            assistantMessageId: secondId,
          },
        ],
        parts: [{ type: 'text', text: 'Compare' }],
      });
      expect((await state.store.getSession(state.sessionId))?.activeNodeId).toBe(firstId);
      const [first, second] = [...state.copies.values()].map((copy) => copy.turns.at(-1)!);
      const part = { id: 'text-0', type: 'text', text: 'Complete', state: 'done' } as const;
      state.emit({ ...first!, parts: [part] });
      state.emit({ ...second!, parts: [part] });
      await settle();
      const stored = state.raw
        .prepare(
          'SELECT id, message_id, payload FROM agent_session_message_part WHERE message_id IN (?, ?)',
        )
        .all(firstId, secondId) as { id: string; message_id: string; payload: string }[];
      expect(new Set(stored.map(({ id }) => id)).size).toBe(2);
      expect(new Set(stored.map(({ message_id }) => message_id))).toEqual(
        new Set([firstId, secondId]),
      );
      expect(stored.map(({ payload }) => JSON.parse(payload))).toEqual([part, part]);
    } finally {
      await state.host.close();
    }
  });

  test('retries a failed completed-part write on a later running snapshot', async () => {
    const state = fixture();
    const running = await state.reserve('running');
    state.emit({ ...running, parts: [] });
    const save = jest
      .spyOn(state.store, 'saveCompletedMessageParts')
      .mockRejectedValueOnce(new Error('Transient write failure'));
    await state.host.initialize();
    try {
      state.emit(running);
      await settle();
      expect(save).toHaveBeenCalledTimes(1);
      expect(
        (await state.store.getMessage(state.sessionId, running.assistantMessageId))?.parts,
      ).toEqual([]);
      state.emit(running);
      await settle();
      expect(save).toHaveBeenCalledTimes(2);
      expect(
        (await state.store.getMessage(state.sessionId, running.assistantMessageId))?.parts,
      ).toEqual(running.parts);
    } finally {
      await state.host.close();
    }
  });

  test('retries only unconfirmed completed parts after a failed move and change', async () => {
    const state = fixture();
    const running = await state.reserve('running');
    const completed = (id: string, text: string) =>
      ({ id, type: 'text', text, state: 'done' }) as const;
    const first = completed('first', 'Original');
    const second = completed('second', 'Move me');
    const third = completed('third', 'Keep me');
    state.emit({ ...running, updatedAt: 31, parts: [first, second, third] });
    const save = jest.spyOn(state.store, 'saveCompletedMessageParts');
    await state.host.initialize();
    try {
      await settle();
      const write = [...state.host['completedPartWrites'].values()][0]!;
      const updated = { ...first, text: 'Updated' };
      const next = { ...running, updatedAt: 32, parts: [second, updated, third] };
      save.mockRejectedValueOnce(new Error('Transient write failure'));
      state.emit(next);
      await settle();
      expect(write.committedParts.get(first.id)).toEqual({ seq: 0, part: first });
      expect(write.committedParts.get(second.id)).toEqual({ seq: 1, part: second });

      state.emit(next);
      await settle();
      const sparse = [
        { seq: 0, part: second },
        { seq: 1, part: updated },
      ];
      expect(save.mock.calls.map(([input]) => input.entries)).toEqual([
        [
          { seq: 0, part: first },
          { seq: 1, part: second },
          { seq: 2, part: third },
        ],
        sparse,
        sparse,
      ]);
      expect(write.committedParts.get(first.id)).toEqual(sparse[1]);
      expect(
        (await state.store.getMessage(state.sessionId, running.assistantMessageId))?.parts,
      ).toEqual(next.parts);
    } finally {
      await state.host.close();
    }
  });

  test('skips serialization for unchanged completed parts and saves later updates', async () => {
    const state = fixture();
    const running = await state.reserve('running');
    const messageId = running.assistantMessageId;
    const reasoning = {
      id: 'reasoning',
      type: 'reasoning',
      text: 'Thinking',
      state: 'done',
    } as const;
    const text = { id: 'answer', type: 'text', text: 'Answer', state: 'done' } as const;
    const trailing = {
      id: 'trailing',
      type: 'reasoning' as const,
      text: 'Still thinking',
      state: 'streaming' as const,
    };
    const tool = {
      id: 'tool',
      type: 'tool',
      toolCallId: 'call-1',
      providerName: 'run_js',
      displayName: 'Run JS',
      toolRef: { source: 'builtin', capabilityId: 'run_js' },
      state: 'running',
    } as const;
    const rows = state.raw.prepare(
      'SELECT seq, payload FROM agent_session_message_part WHERE message_id = ? ORDER BY seq',
    );
    const storedParts = () =>
      (rows.all(messageId) as { seq: number; payload: string }[]).map(({ seq, payload }) => ({
        seq,
        part: JSON.parse(payload) as AgentMessagePart,
      }));
    const save = jest.spyOn(state.store, 'saveCompletedMessageParts');
    try {
      state.emit({ ...running, parts: [reasoning, text, trailing] });
      await state.host.initialize();
      await settle();
      expect(save).toHaveBeenCalledTimes(1);
      expect(storedParts()).toEqual([
        { seq: 0, part: reasoning },
        { seq: 1, part: text },
      ]);

      // Live display exposes reasoning status, so growing its text does not publish a delta.
      const stringify = jest.spyOn(JSON, 'stringify');
      try {
        for (const chunk of [' about', ' the', ' answer']) {
          trailing.text += chunk;
          state.emit({ ...running, parts: [reasoning, text, trailing] });
        }
        expect(stringify).not.toHaveBeenCalled();
      } finally {
        stringify.mockRestore();
      }
      await settle();
      expect(save).toHaveBeenCalledTimes(1);

      state.emit({ ...running, updatedAt: 31, parts: [reasoning, text, tool, trailing] });
      const doneTool = {
        ...tool,
        state: 'output-available',
        output: { value: { result: 'Original result' }, artifacts: [] },
      } satisfies RuntimeDurableTurn['parts'][number];
      const withTool = { ...running, updatedAt: 32, parts: [reasoning, text, doneTool, trailing] };
      state.emit(withTool);
      await settle();
      expect(save).toHaveBeenCalledTimes(2);
      const persistedTool = { id: tool.id, type: 'dynamic-tool', state: 'output-available' };
      expect(storedParts()[2]).toMatchObject({
        seq: 2,
        part: { ...persistedTool, output: { value: { result: 'Original result' } } },
      });

      state.emit(withTool);
      state.emit(withTool);
      await settle();
      expect(save).toHaveBeenCalledTimes(2);

      doneTool.output.value.result = 'Updated result';
      state.emit({ ...withTool, updatedAt: 33 });
      await settle();
      expect(save).toHaveBeenCalledTimes(3);
      const updatedTool = { ...persistedTool, output: { value: { result: 'Updated result' } } };
      expect(storedParts()[2]).toMatchObject({ seq: 2, part: updatedTool });

      const updatedText = { ...text, text: 'Revised answer' };
      state.emit({
        ...withTool,
        updatedAt: 34,
        parts: [reasoning, updatedText, doneTool, trailing],
      });
      await settle();
      expect(save).toHaveBeenCalledTimes(4);
      expect(storedParts()[1]).toEqual({ seq: 1, part: updatedText });

      state.emit({
        ...withTool,
        updatedAt: 35,
        parts: [reasoning, updatedText, trailing, doneTool],
      });
      await settle();
      expect(save).toHaveBeenCalledTimes(5);
      expect(storedParts()).toMatchObject([
        { seq: 0, part: reasoning },
        { seq: 1, part: updatedText },
        { seq: 3, part: updatedTool },
      ]);
    } finally {
      save.mockRestore();
      await state.host.close();
    }
  });

  test('close() drains already-enqueued incremental part writes before stopping', async () => {
    const state = fixture();
    const running = await state.reserve('running');
    state.emit({ ...running, parts: [] });
    await state.host.initialize();
    await settle();

    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const saveCompleted = state.store.saveCompletedMessageParts.bind(state.store);
    const save = jest
      .spyOn(state.store, 'saveCompletedMessageParts')
      .mockImplementationOnce(async (input) => {
        entered.resolve();
        await release.promise;
        await saveCompleted(input);
      });
    const first = { id: 'first', type: 'text', text: 'First', state: 'done' } as const;
    const second = { id: 'second', type: 'text', text: 'Second', state: 'done' } as const;

    state.emit({ ...running, updatedAt: 31, parts: [first] });
    await entered.promise;
    state.emit({ ...running, updatedAt: 32, parts: [first, second] });

    const closing = state.host.close();
    release.resolve();
    await closing;

    expect(save).toHaveBeenCalledTimes(2);
    expect(
      (await state.store.getMessage(state.sessionId, running.assistantMessageId))?.parts,
    ).toEqual([first, second]);
  });

  test('skips ephemeral pi:live part IDs until committed entry IDs arrive', async () => {
    const state = fixture();
    const running = await state.reserve('running');
    state.emit({ ...running, parts: [] });
    await state.host.initialize();
    await settle();
    const save = jest.spyOn(state.store, 'saveCompletedMessageParts');
    try {
      const liveReasoning = {
        id: 'pi:live:entry-1:0:block:0',
        type: 'reasoning',
        text: 'Thinking',
        state: 'done',
      } as const;
      const runningTool = {
        id: 'pi:live:entry-1:0:block:1',
        type: 'tool',
        toolCallId: 'call-1',
        providerName: 'run_js',
        displayName: 'Run JS',
        toolRef: { source: 'builtin', capabilityId: 'run_js' },
        state: 'running',
      } as const;
      state.emit({ ...running, updatedAt: 31, parts: [liveReasoning, runningTool] });
      await settle();
      expect(save).not.toHaveBeenCalled();

      const committedReasoning = { ...liveReasoning, id: 'pi:12:block:0' };
      const doneTool = {
        ...runningTool,
        id: 'pi:12:block:1',
        state: 'output-available' as const,
        output: { value: 'ok', artifacts: [] },
      };
      state.emit({ ...running, updatedAt: 32, parts: [committedReasoning, doneTool] });
      await settle();
      expect(save).toHaveBeenCalledTimes(1);
      expect(
        (await state.store.getMessage(state.sessionId, running.assistantMessageId))?.parts,
      ).toMatchObject([
        { id: 'pi:12:block:0', type: 'reasoning', text: 'Thinking', state: 'done' },
        { id: 'pi:12:block:1', type: 'dynamic-tool', state: 'output-available' },
      ]);
    } finally {
      save.mockRestore();
      await state.host.close();
    }
  });

  test('hydrates redacted active reasoning parts before incremental persistence', async () => {
    const state = fixture();
    const running = await state.reserve('running');
    state.emit({ ...running, parts: [] });
    await state.host.initialize();
    await settle();

    const fullTurn: RuntimeDurableTurn = {
      ...running,
      updatedAt: 31,
      parts: [{ id: 'reasoning-2', type: 'reasoning', text: 'Full reasoning text', state: 'done' }],
    };
    const messageSpy = jest.spyOn(state.conversations, 'message');
    const save = jest.spyOn(state.store, 'saveCompletedMessageParts');
    try {
      const redacted: RuntimeDurableTurn = {
        ...running,
        updatedAt: 31,
        parts: [{ id: 'reasoning-2', type: 'reasoning', text: '', hasText: true, state: 'done' }],
      };
      state.emit(redacted);
      await settle();
      expect(save).not.toHaveBeenCalled();
      state.emit(redacted);
      state.copies.get(laneKey(runtimeLane(state.sessionId)))!.turns = [fullTurn];
      await settle();
      expect(messageSpy).toHaveBeenCalledWith(running.identity, running.assistantMessageId, {
        fullReasoning: true,
      });
      expect(
        (await state.store.getMessage(state.sessionId, running.assistantMessageId))?.parts,
      ).toEqual([
        { id: 'reasoning-2', type: 'reasoning', text: 'Full reasoning text', state: 'done' },
      ]);
      state.emit(redacted);
      await settle();
      expect(save).toHaveBeenCalledTimes(1);
      expect(messageSpy).toHaveBeenCalledTimes(2);
    } finally {
      await state.host.close();
    }
  });

  test('deleteSession() drains and releases completedPartWrites without settlement', async () => {
    const state = fixture();
    const running = await state.reserve('running');
    await state.host.initialize();
    try {
      state.emit({
        ...running,
        updatedAt: 31,
        parts: [{ id: 'text-0', type: 'text', text: 'Partial output', state: 'done' }],
      });
      await settle();
      expect(state.host['completedPartWrites'].size).toBe(1);

      await state.host.deleteSession({ sessionId: state.sessionId });
      expect(state.host['completedPartWrites'].size).toBe(0);
    } finally {
      await state.host.close();
    }
  });

  test('finishes observing when a local turn settles while its snapshot reads stored context', async () => {
    const state = fixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const read = state.store.getMessage.bind(state.store);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    jest.spyOn(state.store, 'getMessage').mockImplementationOnce(async (...args) => {
      entered.resolve();
      await release.promise;
      return read(...args);
    });
    const events: AgentEvent[] = [];
    const opening = state.host.observeSession(state.sessionId, (event) => events.push(event));
    try {
      await entered.promise;
      state.emit({ ...turn, status: 'completed' });
      await settle();
      release.resolve();
      const observed = await opening;
      observed.unsubscribe();
      expect(observed.snapshot.activeTurn?.id).toBe(turn.identity.turnId);
      expect(events.findLast((event) => event.type === 'turn.updated')).toMatchObject({
        turn: { status: 'completed' },
      });
    } finally {
      release.resolve();
      await state.host.close();
    }
  });

  test.each([
    ['completed', 'ok'],
    ['failed', 'error'],
    ['cancelled', 'cancelled'],
    ['interrupted', 'interrupted'],
  ] as const)(
    'records a delayed %s outcome without replacing the next running input',
    async (status, outcome) => {
      const { traces, records } = createTraceRecorder();
      const state = fixture({ traces });
      const first = await state.reserve('running');
      await state.host.initialize();
      let release!: () => void;
      let started!: () => void;
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      const entered = new Promise<void>((resolve) => {
        started = resolve;
      });
      const finalize = state.store.finalizeAssistantMessage.bind(state.store);
      jest.spyOn(state.store, 'finalizeAssistantMessage').mockImplementationOnce(async (input) => {
        started();
        await blocked;
        return finalize(input);
      });
      const events: AgentEvent[] = [];
      await state.host.observeSession(state.sessionId, (event) => events.push(event));
      state.emit({
        ...first,
        status,
        error:
          status === 'failed'
            ? {
                code: 'provider_error',
                message: 'Maximum context length exceeded: private provider response',
                retryable: true,
                origin: 'provider',
                context: { statusCode: 400 },
              }
            : null,
      });
      await entered;
      const reserved = await state.store.reserveSubmission({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        userParts: [{ id: 'next', type: 'text', text: 'Next question', state: 'done' }],
        modelId: inferenceSnapshot.model.uniqueModelId,
        inferenceSnapshot,
      });
      state.emit({
        ...first,
        identity: {
          sessionId: state.sessionId,
          slot: 0,
          turnId: reserved.turnId,
          requestId: reserved.turnId,
        },
        userMessageId: reserved.userMessage.id,
        assistantMessageId: reserved.assistantMessage.id,
        status: 'running',
        parts: [],
      });
      release();
      await state.host.close();
      expect(state.host.getSessionStatus(state.sessionId)).toEqual({
        turnId: reserved.turnId,
        status: 'running',
      });
      expect(events.filter((event) => event.type === 'message.finalized')).toHaveLength(1);
      expect(events.findLast((event) => event.type === 'turn.updated')).toMatchObject({
        turn: { id: reserved.turnId, status: 'running' },
      });
      const terminal = records.filter(
        (record) =>
          record.name === 'ai.turn_state' &&
          record.revision === 2 &&
          record.context.turnId === first.identity.turnId &&
          record.attributes['agent.turn.status'] === status,
      );
      expect(terminal).toEqual([
        expect.objectContaining({
          status: outcome,
          context: {
            sessionId: first.identity.sessionId,
            turnId: first.identity.turnId,
            requestId: first.identity.requestId,
            messageId: first.assistantMessageId,
          },
          attributes: expect.objectContaining({
            'agent.turn.status': status,
            ...(status === 'failed'
              ? {
                  'error.code': 'EXECUTION_FAILED',
                  'error.source.code': 'provider_error',
                  'error.product_reason': 'context_length',
                  'error.retryable': true,
                  'error.retry_scope': 'user',
                  'http.status_code': 400,
                }
              : {}),
          }),
        }),
      ]);
      expect(JSON.stringify(terminal)).not.toContain('private');
    },
  );

  test('omits error.retry_scope on ai.turn_state for non-retryable content_filter failures', async () => {
    const { traces, records } = createTraceRecorder();
    const state = fixture({ traces });
    const first = await state.reserve('running');
    await state.host.initialize();
    try {
      state.emit({
        ...first,
        status: 'failed',
        error: {
          code: 'provider_error',
          message: 'Provider stopped with: SAFETY',
          retryable: false,
          origin: 'provider',
          context: { finishReason: 'SAFETY' },
        },
      });
      await state.host.close();
      const terminal = records.filter(
        (record) =>
          record.name === 'ai.turn_state' &&
          record.revision === 2 &&
          record.context.turnId === first.identity.turnId &&
          record.attributes['agent.turn.status'] === 'failed',
      );
      expect(terminal).toHaveLength(1);
      expect(terminal[0]?.attributes).toMatchObject({
        'agent.turn.status': 'failed',
        'error.code': 'EXECUTION_FAILED',
        'error.source.code': 'provider_error',
        'error.product_reason': 'content_filter',
        'error.retryable': false,
      });
      expect(terminal[0]?.attributes).not.toHaveProperty('error.retry_scope');
    } finally {
      await state.host.close();
    }
  });

  test('reserves the full input and assistant identity before native execution starts', async () => {
    const state = fixture();
    await state.host.initialize();
    try {
      await state.host.startSession({
        sessionId: state.sessionId,
        agentId: state.agentId,

        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Hello' }],
      });
      expect(state.conversations.submit).toHaveBeenCalledTimes(1);
      expect(await state.store.listUnsettledAssistantMessages()).toHaveLength(1);
    } finally {
      await state.host.close();
    }
  });

  test.each(['preferred', 'fallback', 'disabled'] as const)(
    'hands the frozen web policy to the Runtime with the conversation configuration (%s)',
    async (modelTools) => {
      const webTools = {
        modelTools,
        clientSearchAvailable: true,
        clientFetchAvailable: true,
      };
      const state = fixture({ webTools: async () => webTools });
      const ensureConversation = jest.spyOn(state.conversations, 'ensureConversation');
      await state.host.initialize();
      try {
        await state.host.startSession({
          sessionId: state.sessionId,
          agentId: state.agentId,

          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Hello' }],
        });
        expect(ensureConversation.mock.calls[0]![0].configuration.webTools).toEqual(webTools);
      } finally {
        await state.host.close();
      }
    },
  );

  test('retries a failed answer from stored parts using the aligned input contract', async () => {
    const state = fixture();
    const sshReferences = [{ type: 'ssh' as const, label: 'SSH · guoxu', offset: 0 }];
    const failed = await state.reserve('failed', [
      { id: 'question', type: 'text', text: 'SSH · guoxu Question', state: 'done', sshReferences },
    ]);
    await state.host.initialize();
    try {
      await state.host.retryMessage({
        sessionId: state.sessionId,
        messageId: failed.assistantMessageId,
      });
      const messages = await state.store.listMessages(state.sessionId);
      expect(messages.map(({ id }) => id)).toEqual([
        failed.userMessageId,
        failed.assistantMessageId,
      ]);
      expect(messages[0].parts).toEqual([
        { id: 'input-0', type: 'text', text: 'SSH · guoxu Question', state: 'done', sshReferences },
      ]);
      expect(messages[1]).toMatchObject({ status: 'pending' });
      expect(messages[1].turnId).not.toBe(failed.identity.turnId);
    } finally {
      await state.host.close();
    }
  });

  test.each(
    ['startup', 'live'].flatMap((delivery) =>
      ['empty', 'whitespace', 'rate-limit'].map((kind) => ({ delivery, kind })),
    ),
  )(
    'persists textless $kind failures and retries the same leaf ($delivery)',
    async ({ delivery, kind }) => {
      const state = fixture();
      const original = await state.reserve('running');
      const terminal: RuntimeDurableTurn = {
        ...original,
        status: 'failed',
        parts:
          kind === 'whitespace'
            ? [{ id: 'blank', type: 'text', text: ' \n\t', state: 'done' }]
            : [],
        error: {
          code: kind === 'rate-limit' ? 'provider_error' : 'invalid_response',
          message:
            kind === 'rate-limit'
              ? 'Too many requests'
              : 'The model returned an invalid response with no content.',
          retryable: true,
          origin: 'provider',
        },
      };
      if (delivery === 'live') await state.host.initialize();
      state.emit(terminal);
      if (delivery === 'startup') await state.host.initialize();
      try {
        await settle();
        const saved = await state.store.getMessage(state.sessionId, original.assistantMessageId);
        expect(saved).toMatchObject({
          status: 'error',
          parts: expect.arrayContaining([
            expect.objectContaining({
              type: 'data-error',
              data: expect.objectContaining({
                code: 'EXECUTION_FAILED',
                retryable: true,
                failure: expect.objectContaining({
                  reasonCode: kind === 'rate-limit' ? 'rate_limit' : 'parse',
                  source: expect.objectContaining({
                    code: kind === 'rate-limit' ? 'provider_error' : 'invalid_response',
                  }),
                }),
              }),
            }),
          ]),
        });
        await state.host.retryMessage({
          sessionId: state.sessionId,
          messageId: original.assistantMessageId,
        });
        const messages = await state.store.listMessages(state.sessionId);
        expect(messages.map(({ id }) => id)).toEqual([
          original.userMessageId,
          original.assistantMessageId,
        ]);
        expect(messages[1]).toMatchObject({ status: 'pending', parts: [] });
        expect(messages[1].turnId).not.toBe(original.identity.turnId);
      } finally {
        await state.host.close();
      }
    },
  );

  test('marks resumed retry submissions with hasRetainedOutput when retaining prior tool output', async () => {
    const state = fixture();
    const original = await state.reserve('failed');
    await state.store.finalizeAssistantMessage({
      assistantMessageId: original.assistantMessageId,
      status: 'error',
      parts: [
        {
          id: 'tool-1',
          type: 'dynamic-tool',
          toolCallId: 'call-1',
          toolRef: { source: 'builtin', capabilityId: 'load_workflow' },
          toolName: 'load_workflow',
          title: 'Load workflow',
          state: 'output-available',
          input: { workflow_id: 'plugin:feishu-1' },
          output: { value: { status: 'ok', workflow_id: 'plugin:feishu-1' }, artifacts: [] },
        },
      ],
      usage: null,
      error: { code: 'INTERRUPTED', message: 'The app stopped.', retryable: true },
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
    });
    const submit = jest.spyOn(state.conversations, 'submit');
    await state.host.initialize();
    try {
      await state.host.retryMessage({
        sessionId: state.sessionId,
        messageId: original.assistantMessageId,
      });
      expect(submit).toHaveBeenCalledWith(
        { sessionId: state.sessionId, slot: 0 },
        expect.objectContaining({
          assistantMessageId: original.assistantMessageId,
          hasRetainedOutput: true,
        }),
      );
    } finally {
      await state.host.close();
    }
  });

  test.each([
    { parentStatus: 'interrupted', explicitParent: true },
    { parentStatus: 'completed', explicitParent: true },
    { parentStatus: 'completed', explicitParent: false },
  ])(
    'retries a failed answer with a $parentStatus run_js (explicit receipt parent: $explicitParent)',
    async ({ parentStatus, explicitParent }) => {
      const state = fixture();
      const original = await state.reserve('failed');
      const parent =
        parentStatus === 'completed'
          ? runJs
          : {
              ...runJs,
              state: 'interrupted' as const,
              input: undefined,
              output: {
                value: { status: 'interrupted', reason: 'The app stopped.' },
                artifacts: [],
              },
            };
      const nested = explicitParent
        ? { ...nestedSearch, parentToolCallId: runJs.toolCallId }
        : nestedSearch;
      state.emit({
        ...original,
        parts: [
          parent,
          { id: 'partial-answer', type: 'text', text: 'Unfinished answer', state: 'done' },
          nested,
        ],
        error: { code: 'interrupted', message: 'The app stopped.', retryable: true },
      });
      const submit = jest.spyOn(state.conversations, 'submit');
      await state.host.initialize();
      try {
        const saved = await state.store.getMessage(state.sessionId, original.assistantMessageId);
        expect(saved?.parts).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: nested.id, type: 'dynamic-tool' }),
          ]),
        );

        await state.host.retryMessage({
          sessionId: state.sessionId,
          messageId: original.assistantMessageId,
        });

        const request = submit.mock.lastCall![1];
        const retried = await state.store.getMessage(state.sessionId, original.assistantMessageId);
        if (parentStatus === 'completed') {
          expect(retried?.parts).toMatchObject([
            { toolCallId: parent.toolCallId, type: 'dynamic-tool' },
            {
              toolCallId: nested.toolCallId,
              type: 'dynamic-tool',
              ...(explicitParent ? { parentToolCallId: parent.toolCallId } : {}),
            },
          ]);
          expect(request.retryInstructions).toContain('Reuse successful results');
          expect(request.metadata.retainedParts).toEqual(retried?.parts);
          expect(request.resume).toMatchObject([
            { type: 'tool-call', toolCallId: parent.toolCallId, providerName: 'run_js' },
            { type: 'tool-result', toolCallId: parent.toolCallId },
          ]);
        } else {
          expect(retried?.parts).toEqual([]);
          expect(request.retryInstructions).toContain('inspect the current state');
          expect(request.metadata.retainedParts).toBeUndefined();
          expect(request.resume).toBeUndefined();
        }
      } finally {
        await state.host.close();
      }
    },
  );

  test('retry keeps late file parts for retained tools and nested receipts', async () => {
    const state = fixture();
    const original = await state.reserve('failed');
    const written: RuntimeArtifact = {
      ref: { kind: 'managed-file', fileEntryId: uuid() },
      mediaType: 'text/plain',
      name: 'notes.txt',
      kind: 'created',
    };
    const nestedArtifact: RuntimeArtifact = {
      ...written,
      ref: { kind: 'managed-file', fileEntryId: uuid() },
      name: 'receipt.txt',
    };
    const writtenFile = {
      id: 'written-file',
      type: 'file',
      purpose: 'artifact',
      name: written.name,
      mediaType: written.mediaType,
      ref: written.ref,
    } as const;
    const nestedFile = {
      ...writtenFile,
      id: 'nested-file',
      name: nestedArtifact.name,
      ref: nestedArtifact.ref,
    };
    state.emit({
      ...original,
      parts: [
        {
          ...runJs,
          id: 'write-part',
          toolCallId: 'write-call',
          toolRef: { source: 'builtin', capabilityId: 'write_file' },
          providerName: 'write_file',
          displayName: 'Write file',
          input: { filename: written.name, content: 'Notes' },
          output: { value: 'Saved notes', artifacts: [written] },
        },
        runJs,
        {
          ...nestedSearch,
          parentToolCallId: runJs.toolCallId,
          output: { ...nestedSearch.output, artifacts: [nestedArtifact] },
        },
        writtenFile,
        nestedFile,
        {
          ...writtenFile,
          id: 'unrelated-file',
          ref: { kind: 'managed-file', fileEntryId: uuid() },
        },
      ],
      error: { code: 'interrupted', message: 'The app stopped.', retryable: true },
    });
    const submit = jest.spyOn(state.conversations, 'submit');
    await state.host.initialize();
    try {
      await state.host.retryMessage({
        sessionId: state.sessionId,
        messageId: original.assistantMessageId,
      });

      const retried = await state.store.getMessage(state.sessionId, original.assistantMessageId);
      expect(retried?.parts).toMatchObject([
        { type: 'dynamic-tool', toolCallId: 'write-call' },
        { type: 'dynamic-tool', toolCallId: runJs.toolCallId },
        { type: 'dynamic-tool', toolCallId: nestedSearch.toolCallId },
        { type: 'file', fileEntryId: written.ref.fileEntryId },
        { type: 'file', fileEntryId: nestedArtifact.ref.fileEntryId },
      ]);
      const request = submit.mock.lastCall![1];
      expect(request.metadata.retainedParts).toEqual(retried?.parts);
      expect(request.resume).toMatchObject([
        { type: 'tool-call', toolCallId: 'write-call' },
        { type: 'tool-result', toolCallId: 'write-call' },
        { type: 'tool-call', toolCallId: runJs.toolCallId },
        { type: 'tool-result', toolCallId: runJs.toolCallId },
      ]);
    } finally {
      await state.host.close();
    }
  });

  test('regenerating a completed answer adds a selected sibling in the same Session', async () => {
    const state = fixture();
    const original = await state.reserve('completed');
    await state.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await state.host.observeSession(state.sessionId, (event) =>
      events.push(event),
    );
    try {
      await state.store.finalizeAssistantMessage({
        assistantMessageId: original.assistantMessageId,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      expect(
        await state.host.retryMessage({
          sessionId: state.sessionId,
          messageId: original.assistantMessageId,
        }),
      ).toBeUndefined();
      const [question, answer] = await state.store.listMessages(state.sessionId);
      expect(question?.id).toBe(original.userMessageId);
      expect(answer).toMatchObject({ parentId: original.userMessageId, status: 'pending' });
      expect(answer?.id).not.toBe(original.assistantMessageId);
      expect(events).toContainEqual({
        type: 'message.created',
        message: expect.objectContaining({
          id: original.assistantMessageId,
          parentId: original.userMessageId,
          status: 'success',
        }),
      });
      expect(
        await state.store.getMessage(state.sessionId, original.assistantMessageId),
      ).toMatchObject({ status: 'success' });
      // The sibling runs on its own working copy; the original copy keeps its history.
      const [lane, submission] = (state.conversations.submit as jest.Mock).mock.calls.at(-1)!;
      expect(submission.retryInstructions).toContain('inspect the current state');
      expect(lane).toEqual(runtimeLane(state.sessionId, 1));
      expect(state.copies.get(state.sessionId)?.turns).toHaveLength(1);
    } finally {
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('answering with another model adds a sibling even below a failed answer', async () => {
    const state = fixture();
    const original = await state.reserve('failed');
    await state.host.initialize();
    try {
      await state.store.finalizeAssistantMessage({
        assistantMessageId: original.assistantMessageId,
        status: 'error',
        parts: [],
        usage: null,
        error: { code: 'INTERRUPTED', message: 'The app stopped.', retryable: true },
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      const second = createUniqueModelId('provider', 'second-model');
      await state.host.retryMessage({
        sessionId: state.sessionId,
        messageId: original.assistantMessageId,
        modelId: second,
      });

      // The failed answer is kept rather than repaired in place.
      expect(
        await state.store.getMessage(state.sessionId, original.assistantMessageId),
      ).toMatchObject({ status: 'error' });
      const [answer] = await state.store.listUnsettledAssistantMessages();
      expect(
        await state.store.getMessage(state.sessionId, answer!.assistantMessageId),
      ).toMatchObject({ modelId: second, parentId: original.userMessageId, siblingsGroupId: 0 });
      expect((await state.store.getSession(state.sessionId))?.activeNodeId).toBe(
        answer!.assistantMessageId,
      );
    } finally {
      await state.host.close();
    }
  });

  test('editing a settled question branches a new question and selects its own answer', async () => {
    const state = fixture();
    const original = await state.reserve('completed');
    const second = createUniqueModelId('provider', 'second-model');
    const secondSnapshot: AgentInferenceSnapshotV1 = {
      ...inferenceSnapshot,
      model: { ...inferenceSnapshot.model, uniqueModelId: second, modelId: 'second-model' },
    };
    await state.host.initialize();
    try {
      await state.store.finalizeAssistantMessage({
        assistantMessageId: original.assistantMessageId,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      // A historical answer uses a different model from the current Agent default.
      const newest = await state.store.reserveAnswer({
        sessionId: state.sessionId,
        userMessageId: original.userMessageId,
        assistantMessageId: uuid(),
        modelId: second,
        inferenceSnapshot: secondSnapshot,
      });
      await state.store.finalizeAssistantMessage({
        assistantMessageId: newest.assistantMessage.id,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      await state.host.editUserMessage({
        sessionId: state.sessionId,
        messageId: original.userMessageId,
        text: 'Edited question',
      });
      // The edit is a sibling question: the original exchange stays as an unselected branch.
      const [question, answer] = await state.store.listMessages(state.sessionId);
      expect(question?.id).not.toBe(original.userMessageId);
      expect(question).toMatchObject({ parentId: null, status: 'success' });
      expect(question?.turnId).not.toBe(original.identity.turnId);
      expect(question?.parts).toEqual([
        { id: 'input-0', type: 'text', text: 'Edited question', state: 'done' },
      ]);
      // Its answer uses current Agent defaults, not the historical answer.
      expect(answer).toMatchObject({
        parentId: question?.id,
        turnId: question?.turnId,
        status: 'pending',
        modelId: inferenceSnapshot.model.uniqueModelId,
      });
      expect(answer?.id).not.toBe(original.assistantMessageId);
      expect((await state.store.getSession(state.sessionId))?.activeNodeId).toBe(answer?.id);
      for (const id of [
        original.userMessageId,
        original.assistantMessageId,
        newest.assistantMessage.id,
      ])
        expect(await state.store.getMessage(state.sessionId, id)).toMatchObject({
          status: 'success',
        });
      // The sibling runs on its own working copy.
      const [lane] = (state.conversations.submit as jest.Mock).mock.calls.at(-1)!;
      expect(lane).toEqual(runtimeLane(state.sessionId, 1));
    } finally {
      await state.host.close();
    }
  });

  test('editing a question remaps surviving quotes and drops removed ones', async () => {
    const state = fixture();
    const quotedAnswerId = uuid();
    const keptLabel = '\u201cThe complete selected\u2026\u201d';
    const removedLabel = '\u201cA dropped passage\u2026\u201d';
    const quoteFields = {
      quotes: [
        {
          id: 'quote-kept',
          sourceMessageId: quotedAnswerId,
          text: 'The complete selected passage that outlives its label',
          reference: { label: keptLabel, offset: 8 },
        },
        {
          id: 'quote-removed',
          sourceMessageId: quotedAnswerId,
          text: 'A passage the edit drops entirely',
          reference: { label: removedLabel, offset: 16 + keptLabel.length },
        },
      ],
      quoteAuthor: { role: 'assistant' as const },
    };
    const originalText = `Explain ${keptLabel} versus ${removedLabel} now`;
    const original = await state.reserve('completed', [
      { id: 'question', type: 'text', state: 'done', text: originalText, ...quoteFields },
    ]);
    await state.host.initialize();
    try {
      // The quoted answer: another successful answer to the same question.
      await state.store.reserveAnswer({
        sessionId: state.sessionId,
        userMessageId: original.userMessageId,
        assistantMessageId: quotedAnswerId,
        modelId: inferenceSnapshot.model.uniqueModelId,
        inferenceSnapshot,
      });
      for (const assistantMessageId of [original.assistantMessageId, quotedAnswerId])
        await state.store.finalizeAssistantMessage({
          assistantMessageId,
          status: 'success',
          parts: [],
          usage: null,
          error: null,
          contextCheckpoint: null,
          runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
        });

      await state.host.editUserMessage({
        sessionId: state.sessionId,
        messageId: original.userMessageId,
        text: `Explain ${keptLabel} briefly`,
      });

      const question = (await state.store.listMessages(state.sessionId)).find(
        (message) => message.role === 'user' && message.id !== original.userMessageId,
      );
      // The surviving quote keeps its full snapshot and attribution, remapped
      // onto its label in the edited text; the removed mention is dropped.
      expect(question?.parts).toEqual([
        {
          id: 'input-0',
          type: 'text',
          state: 'done',
          text: `Explain ${keptLabel} briefly`,
          quotes: [quoteFields.quotes[0]],
          quoteAuthor: { role: 'assistant' },
        },
      ]);
      // The runtime request expands the remapped label back into the full quote.
      const request = jest.mocked(state.conversations.submit).mock.calls.at(-1)![1];
      expect(request.input).toEqual([
        {
          type: 'text',
          text: expect.stringContaining('> The complete selected passage that outlives its label'),
        },
      ]);
      expect(JSON.stringify(request.input)).not.toContain('A passage the edit drops entirely');
      // The original question keeps both quotes on its own branch.
      expect(
        (await state.store.getMessage(state.sessionId, original.userMessageId))?.parts,
      ).toEqual([expect.objectContaining({ quotes: quoteFields.quotes })]);
    } finally {
      await state.host.close();
    }
  });

  test('editing uses current explicit multi-model selections', async () => {
    const state = fixture();
    const original = await state.reserve('completed');
    const second = createUniqueModelId('provider', 'second-model');
    const secondSnapshot: AgentInferenceSnapshotV1 = {
      ...inferenceSnapshot,
      model: { ...inferenceSnapshot.model, uniqueModelId: second, modelId: 'second-model' },
    };
    await state.host.initialize();
    try {
      await state.store.finalizeAssistantMessage({
        assistantMessageId: original.assistantMessageId,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      // A historical answer uses a different model from the current Agent default.
      const newest = await state.store.reserveAnswer({
        sessionId: state.sessionId,
        userMessageId: original.userMessageId,
        assistantMessageId: uuid(),
        modelId: second,
        inferenceSnapshot: secondSnapshot,
      });
      await state.store.finalizeAssistantMessage({
        assistantMessageId: newest.assistantMessage.id,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      await state.host.editUserMessage({
        sessionId: state.sessionId,
        messageId: original.userMessageId,
        text: 'Edited question',
        modelId: second,
        additionalReplies: [
          { modelId: inferenceSnapshot.model.uniqueModelId, assistantMessageId: uuid() },
        ],
      });
      // The edit is a sibling question: the original exchange stays as an unselected branch.
      const [question, answer] = await state.store.listMessages(state.sessionId);
      expect(question?.id).not.toBe(original.userMessageId);
      expect(question).toMatchObject({ parentId: null, status: 'success' });
      expect(question?.turnId).not.toBe(original.identity.turnId);
      expect(question?.parts).toEqual([
        { id: 'input-0', type: 'text', text: 'Edited question', state: 'done' },
      ]);
      // Its answer uses current Agent defaults, not the historical answer.
      expect(answer).toMatchObject({
        parentId: question?.id,
        turnId: question?.turnId,
        status: 'pending',
        modelId: second,
      });
      const turns = await state.store.listTurnMessages(state.sessionId, question!.turnId!);
      // Turn reads sort by creation time and ID, not by the selected model's priority.
      expect(
        turns
          .filter((row) => row.role === 'assistant')
          .map((row) => row.modelId)
          .sort(),
      ).toEqual([second, inferenceSnapshot.model.uniqueModelId].sort());
      expect(answer?.id).not.toBe(original.assistantMessageId);
      expect((await state.store.getSession(state.sessionId))?.activeNodeId).toBe(answer?.id);
      for (const id of [
        original.userMessageId,
        original.assistantMessageId,
        newest.assistantMessage.id,
      ])
        expect(await state.store.getMessage(state.sessionId, id)).toMatchObject({
          status: 'success',
        });
    } finally {
      await state.host.close();
    }
  });

  test('live rows of a new branch carry their alternatives while the turn runs', async () => {
    const state = fixture();
    const original = await state.reserve('completed');
    await state.host.initialize();
    try {
      await state.store.finalizeAssistantMessage({
        assistantMessageId: original.assistantMessageId,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      const events: AgentEvent[] = [];
      const observation = await state.host.observeSession(state.sessionId, (event) =>
        events.push(event),
      );
      try {
        await state.host.editUserMessage({
          sessionId: state.sessionId,
          messageId: original.userMessageId,
          text: 'Edited question',
        });
      } finally {
        observation.unsubscribe();
      }
      const [question] = await state.store.listMessages(state.sessionId);
      // The new question's live row already names both alternatives, matching the
      // settled read: the branch switcher works while the answer still runs.
      const created = events.find(
        (event) => event.type === 'message.created' && event.message.id === question?.id,
      );
      expect(created).toMatchObject({
        message: {
          siblings: [
            { id: original.userMessageId, status: 'success' },
            { id: question?.id, status: 'success' },
          ],
        },
      });
    } finally {
      await state.host.close();
    }
  });

  test('a retry answer carries its sibling answers while it runs', async () => {
    const state = fixture();
    const original = await state.reserve('completed');
    const second = createUniqueModelId('provider', 'second-model');
    await state.host.initialize();
    try {
      await state.store.finalizeAssistantMessage({
        assistantMessageId: original.assistantMessageId,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      const events: AgentEvent[] = [];
      const observation = await state.host.observeSession(state.sessionId, (event) =>
        events.push(event),
      );
      try {
        await state.host.retryMessage({
          sessionId: state.sessionId,
          messageId: original.assistantMessageId,
          modelId: second,
        });
      } finally {
        observation.unsubscribe();
      }
      const [retry] = await state.store.listUnsettledAssistantMessages();
      const created = events.find(
        (event) =>
          event.type === 'message.created' && event.message.id === retry?.assistantMessageId,
      );
      expect(created).toMatchObject({
        message: {
          siblings: [
            { id: original.assistantMessageId, status: 'success' },
            { id: retry?.assistantMessageId, status: 'pending' },
          ],
        },
      });
    } finally {
      await state.host.close();
    }
  });

  test('editing keeps only the references the replacement text still mentions', async () => {
    const selection = {
      file_entry_id: uuid(),
      anchor: { format: 'docx' as const },
      excerpt: 'Budget table',
    };
    const skillId = uuidv4();
    const state = fixture();
    const original = await state.reserve('completed', [
      {
        id: 'question',
        type: 'text',
        text: 'Look at 飞书 @skill and @selection SSH · guoxu',
        state: 'done',
        pluginReferences: [{ type: 'plugin', pluginId: 'feishu', label: '飞书', offset: 8 }],
        skillReferences: [{ type: 'skill', skillId, label: '@skill', offset: 11 }],
        selectionReferences: [{ type: 'selection', selection, label: '@selection', offset: 22 }],
        sshReferences: [{ type: 'ssh', label: 'SSH · guoxu', offset: 33 }],
      },
    ]);
    await state.host.initialize();
    try {
      await state.store.finalizeAssistantMessage({
        assistantMessageId: original.assistantMessageId,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      await state.host.editUserMessage({
        sessionId: state.sessionId,
        messageId: original.userMessageId,
        text: 'Please check 飞书 and @selection now',
      });
      const [question] = await state.store.listMessages(state.sessionId);
      // The text collapses into one part; surviving mentions move to their new offsets and
      // the removed Skill and SSH mentions are dropped.
      expect(question?.parts).toEqual([
        {
          id: 'input-0',
          type: 'text',
          text: 'Please check 飞书 and @selection now',
          state: 'done',
          pluginReferences: [{ type: 'plugin', pluginId: 'feishu', label: '飞书', offset: 13 }],
          selectionReferences: [{ type: 'selection', selection, label: '@selection', offset: 20 }],
        },
      ]);
    } finally {
      await state.host.close();
    }
  });

  test('editing retains references reordered across kinds', async () => {
    const selection = {
      file_entry_id: uuid(),
      anchor: { format: 'docx' as const },
      excerpt: 'Budget table',
    };
    const skillId = uuidv4();
    const state = fixture();
    const original = await state.reserve('completed', [
      {
        id: 'question',
        type: 'text',
        text: 'Look at 飞书 @skill and @selection SSH · guoxu',
        state: 'done',
        pluginReferences: [{ type: 'plugin', pluginId: 'feishu', label: '飞书', offset: 8 }],
        skillReferences: [{ type: 'skill', skillId, label: '@skill', offset: 11 }],
        selectionReferences: [{ type: 'selection', selection, label: '@selection', offset: 22 }],
        sshReferences: [{ type: 'ssh', label: 'SSH · guoxu', offset: 33 }],
      },
    ]);
    await state.host.initialize();
    try {
      await state.store.finalizeAssistantMessage({
        assistantMessageId: original.assistantMessageId,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      await state.host.editUserMessage({
        sessionId: state.sessionId,
        messageId: original.userMessageId,
        text: 'SSH · guoxu @selection then 飞书',
      });
      const [question] = await state.store.listMessages(state.sessionId);
      // The text collapses into one part; surviving mentions move to their new offsets and
      // the removed Skill mention is dropped.
      expect(question?.parts).toEqual([
        {
          id: 'input-0',
          type: 'text',
          text: 'SSH · guoxu @selection then 飞书',
          state: 'done',
          pluginReferences: [{ type: 'plugin', pluginId: 'feishu', label: '飞书', offset: 28 }],
          selectionReferences: [{ type: 'selection', selection, label: '@selection', offset: 12 }],
          sshReferences: [{ type: 'ssh', label: 'SSH · guoxu', offset: 0 }],
        },
      ]);
    } finally {
      await state.host.close();
    }
  });

  test('editing retains stored attachments without an edit-specific library lookup', async () => {
    const fileEntryId = uuid();
    const file = { fileEntryId, mediaType: 'text/plain', name: 'notes.txt', size: 5 };
    const resolveAvailable = jest.fn(async () => new Map([[fileEntryId, file]]));
    const state = fixture({
      files: {
        resolveAvailable,
        readAsBytes: async () => new TextEncoder().encode('notes'),
        readDocumentText: async () => undefined,
        readImageText: async () => undefined,
        readAsDataUrl: async () => 'data:text/plain;base64,bm90ZXM=',
      },
    });
    const original = await state.reserve('completed', [
      { id: 'question', type: 'text', text: 'Question', state: 'done' },
      {
        id: 'file',
        type: 'file',
        fileEntryId,
        mediaType: 'text/plain',
        filename: 'notes.txt',
        purpose: 'input-attachment',
      },
    ]);
    await state.host.initialize();
    try {
      await state.store.finalizeAssistantMessage({
        assistantMessageId: original.assistantMessageId,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      await state.host.editUserMessage({
        sessionId: state.sessionId,
        messageId: original.userMessageId,
        text: 'Edited question',
      });
      const [question] = await state.store.listMessages(state.sessionId);
      expect(resolveAvailable).toHaveBeenCalledTimes(1);
      expect(question?.parts).toEqual([
        { id: 'input-0', type: 'text', text: 'Edited question', state: 'done' },
        expect.objectContaining({
          type: 'file',
          fileEntryId,
          mediaType: 'text/plain',
          filename: 'notes.txt',
        }),
      ]);
      expect(
        (await state.store.getMessage(state.sessionId, original.userMessageId))?.parts,
      ).toContainEqual(expect.objectContaining({ type: 'file', fileEntryId }));
    } finally {
      await state.host.close();
    }
  });

  test('a missing retained attachment fails normal admission without changing the original', async () => {
    const fileEntryId = uuid();
    const state = fixture();
    const original = await state.reserve('completed', [
      { id: 'question', type: 'text', text: 'Question', state: 'done' },
      {
        id: 'file',
        type: 'file',
        fileEntryId,
        mediaType: 'text/plain',
        filename: 'notes.txt',
        purpose: 'input-attachment',
      },
    ]);
    await state.host.initialize();
    try {
      await state.store.finalizeAssistantMessage({
        assistantMessageId: original.assistantMessageId,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      await expect(
        state.host.editUserMessage({
          sessionId: state.sessionId,
          messageId: original.userMessageId,
          text: 'Edited question',
        }),
      ).rejects.toMatchObject({ view: { code: 'ATTACHMENT_UNAVAILABLE' } });
      expect((await state.store.listMessages(state.sessionId)).map(({ id }) => id)).toEqual([
        original.userMessageId,
        original.assistantMessageId,
      ]);
      expect(
        (await state.store.getMessage(state.sessionId, original.userMessageId))?.parts,
      ).toContainEqual(expect.objectContaining({ type: 'file', fileEntryId }));
    } finally {
      await state.host.close();
    }
  });

  test('editing a legacy question without a turn ID creates a new exchange', async () => {
    const state = fixture();
    const original = await state.reserve('completed');
    await state.host.initialize();
    try {
      await state.store.finalizeAssistantMessage({
        assistantMessageId: original.assistantMessageId,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      state.raw
        .prepare('UPDATE agent_session_message SET turn_id = NULL WHERE id = ?')
        .run(original.userMessageId);

      await state.host.editUserMessage({
        sessionId: state.sessionId,
        messageId: original.userMessageId,
        text: 'Edited legacy question',
      });

      const [question, answer] = await state.store.listMessages(state.sessionId);
      expect(question).toMatchObject({
        parentId: null,
        parts: [expect.objectContaining({ type: 'text', text: 'Edited legacy question' })],
      });
      expect(answer).toMatchObject({ parentId: question.id, turnId: expect.any(String) });
      expect(answer.turnId).toBe(question.turnId);
      expect(await state.store.getMessage(state.sessionId, original.userMessageId)).toMatchObject({
        turnId: null,
        parts: [expect.objectContaining({ type: 'text', text: 'Question' })],
      });
    } finally {
      await state.host.close();
    }
  });

  test('refuses to edit a question whose answer has not settled', async () => {
    const state = fixture();
    const original = await state.reserve('running');
    await state.host.initialize();
    try {
      await expect(
        state.host.editUserMessage({
          sessionId: state.sessionId,
          messageId: original.userMessageId,
          text: 'Edited question',
        }),
      ).rejects.toMatchObject({ view: { code: 'SESSION_BUSY' } });
      expect(state.conversations.submit).not.toHaveBeenCalled();
      expect((await state.store.listMessages(state.sessionId)).map(({ id }) => id)).toEqual([
        original.userMessageId,
        original.assistantMessageId,
      ]);
    } finally {
      await state.host.close();
    }
  });

  test('refuses to edit a message that is not a settled question', async () => {
    const state = fixture();
    const original = await state.reserve('completed');
    await state.host.initialize();
    try {
      await state.store.finalizeAssistantMessage({
        assistantMessageId: original.assistantMessageId,
        status: 'success',
        parts: [],
        usage: null,
        error: null,
        contextCheckpoint: null,
        runtimeStats: { runtimeTiming: { startedAt: 1, completedAt: 2, spans: [] } },
      });
      for (const messageId of [original.assistantMessageId, uuid()])
        await expect(
          state.host.editUserMessage({
            sessionId: state.sessionId,
            messageId,
            text: 'Edited question',
          }),
        ).rejects.toMatchObject({ view: { code: 'MESSAGE_NOT_FOUND' } });
      expect((await state.store.listMessages(state.sessionId)).map(({ id }) => id)).toEqual([
        original.userMessageId,
        original.assistantMessageId,
      ]);
      expect(state.conversations.submit).not.toHaveBeenCalled();
    } finally {
      await state.host.close();
    }
  });

  test('parallel answers share one question and each run on its own lane', async () => {
    const state = fixture();
    await state.host.initialize();
    try {
      const second = createUniqueModelId('provider', 'second-model');
      const result = await state.host.startSession({
        sessionId: state.sessionId,
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        modelId: inferenceSnapshot.model.uniqueModelId,
        additionalReplies: [{ modelId: second, assistantMessageId: uuid() }],
        parts: [{ type: 'text', text: 'Compare' }],
      });
      expect(result.activeNodeId).toBeTruthy();
      const calls = (state.conversations.submit as jest.Mock).mock.calls;
      expect(calls).toHaveLength(2);
      expect(new Set(calls.map(([lane]) => lane)).size).toBe(2);
      expect(calls.map(([, input]) => input.metadata.readOnlyTools)).toEqual([true, true]);
      expect(new Set(calls.map(([, input]) => input.turnId)).size).toBe(1);
      const unsettled = await state.store.listUnsettledAssistantMessages();
      expect(unsettled).toHaveLength(2);
      const answers = await Promise.all(
        unsettled.map((row) => state.store.getMessage(state.sessionId, row.assistantMessageId)),
      );
      expect(answers.map((answer) => answer?.siblingsGroupId)).toEqual([1, 1]);
      expect(answers.map((answer) => answer?.modelId)).toEqual([
        inferenceSnapshot.model.uniqueModelId,
        second,
      ]);
    } finally {
      await state.host.close();
    }
  });

  test('branches reuse a bounded set of working copies, replacing the least recently used', async () => {
    const state = fixture();
    const original = await state.reserve('completed');
    await state.host.initialize();
    const checkpoint = { version: 1 as const, anchorTurnId: original.identity.turnId, payload: {} };
    const discard = jest.mocked(state.conversations.discardConversation);
    const discardCopy = discard.getMockImplementation()!;
    try {
      for (let index = 0; index < LANES_PER_SESSION + 1; index++) {
        if (index === LANES_PER_SESSION - 1) {
          jest
            .spyOn(state.conversations, 'exportTurn')
            .mockImplementation(async (lane, requestId, options) => ({
              contextCheckpoint:
                lane.slot === 0 &&
                requestId === original.identity.requestId &&
                options?.currentContext
                  ? checkpoint
                  : null,
            }));
          discard.mockImplementationOnce(async (lane) => {
            await expect(
              state.store.getLatestContextCheckpoint(
                state.sessionId,
                undefined,
                original.assistantMessageId,
              ),
            ).resolves.toEqual({ assistantMessageId: original.assistantMessageId, checkpoint });
            await discardCopy(lane);
          });
        }
        await state.host.retryMessage({
          sessionId: state.sessionId,
          messageId: original.assistantMessageId,
        });
        const [lane] = (state.conversations.submit as jest.Mock).mock.calls.at(-1)!;
        const turn = state.copies.get(laneKey(lane))!.turns.at(-1)!;
        state.emit({
          ...turn,
          status: 'completed',
          answerBoundary: 'pi:2',
          updatedAt: 100 + index,
        });
        await state.host.quiesce();
      }
      expect(state.copies.size).toBe(LANES_PER_SESSION);
      // Every slot was taken, so the next copies replaced the oldest idle ones in order.
      expect(
        (state.conversations.discardConversation as jest.Mock).mock.calls.map(([lane]) => lane),
      ).toEqual([runtimeLane(state.sessionId, 0), runtimeLane(state.sessionId, 1)]);
    } finally {
      await state.host.close();
    }
  });

  test('syncing an obsolete working copy retires it without saving its checkpoint', async () => {
    const state = fixture();
    const turn = await state.reserve();
    const { sessionId } = state;
    const { assistantMessageId } = turn;
    await state.host.initialize();
    try {
      await state.store.editMessage({
        sessionId,
        messageId: assistantMessageId,
        expectedRevision: 0,
        parts: [{ id: 'answer', expectedText: 'Answer', text: 'Corrected' }],
        contextCheckpoints: [],
      });
      const exportTurn = jest.spyOn(state.conversations, 'exportTurn').mockResolvedValue({
        contextCheckpoint: { version: 1, anchorTurnId: turn.identity.turnId, payload: {} },
      });
      await state.host.submitMessage({
        sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Follow up' }],
      });
      expect(state.conversations.discardConversation).toHaveBeenCalledWith(runtimeLane(sessionId));
      expect(exportTurn).not.toHaveBeenCalled();
      await expect(
        state.store.getLatestContextCheckpoint(sessionId, undefined, assistantMessageId),
      ).resolves.toBeNull();
    } finally {
      await state.host.close();
    }
  });

  test('deletes successive turns before retiring both obsolete copies on the next submission', async () => {
    const state = fixture();
    const { sessionId } = state;
    const first = await state.reserve();
    await state.host.initialize();
    const releaseDiscard = Promise.withResolvers<void>();
    const releaseRetryDiscard = Promise.withResolvers<void>();
    const discard = jest.mocked(state.conversations.discardConversation);
    const discardCopy = discard.getMockImplementation()!;
    discard.mockImplementationOnce(async (lane) => {
      await releaseDiscard.promise;
      await discardCopy(lane);
    });
    discard.mockImplementationOnce(async (lane) => {
      await releaseRetryDiscard.promise;
      await discardCopy(lane);
    });
    let operation: Promise<unknown> | undefined;
    try {
      const events: AgentEvent[] = [];
      await state.host.observeSession(sessionId, (event) => events.push(event));
      const turns = [first];
      for (const text of ['Second question', 'Kept question']) {
        await state.host.submitMessage({
          sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text }],
        });
        const turn = state.copies.get(sessionId)!.turns.at(-1)!;
        turns.push(turn);
        state.emit({
          ...turn,
          status: 'completed',
          answerBoundary: 'pi:3',
          parts: [{ id: 'answer', type: 'text', text: `Answer to ${text}`, state: 'done' }],
        });
        await state.host.quiesce();
      }
      const kept = turns[2]!;
      await state.host.retryMessage({ sessionId, messageId: kept.assistantMessageId });
      const retryLane = runtimeLane(sessionId, 1);
      const retryKey = laneKey(retryLane);
      const retry = state.copies.get(retryKey)!.turns.at(-1)!;
      const retryParts = [
        { id: 'retry', type: 'text', text: 'Regenerated answer', state: 'done' },
      ] as const;
      state.emit({ ...retry, status: 'completed', answerBoundary: 'pi:2', parts: [...retryParts] });
      await state.host.quiesce();
      await expect(
        state.store.getMessage(sessionId, retry.assistantMessageId),
      ).resolves.toMatchObject({
        status: 'success',
        parts: retryParts,
      });
      const lateListener = state.listeners.get(sessionId)!;
      const lateRetryListener = state.listeners.get(retryKey)!;
      for (const turn of turns.slice(0, 2)) {
        let completed = false;
        operation = state.host
          .deleteTurn({
            sessionId,
            turnId: turn.identity.turnId,
            messageId: turn.assistantMessageId,
          })
          .then(() => {
            completed = true;
          });
        await settle();
        expect(discard).not.toHaveBeenCalled();
        expect(completed).toBe(true);
        await operation;
        expect(state.listeners.size).toBe(0);
        expect(events.findLast((event) => event.type === 'turn.deleted')).toEqual({
          type: 'turn.deleted',
          turnId: turn.identity.turnId,
          messageIds: [turn.userMessageId, turn.assistantMessageId],
        });
      }
      expect(events.filter((event) => event.type === 'turn.deleted')).toHaveLength(2);
      expect(state.copies.has(sessionId)).toBe(true);
      expect(state.copies.has(retryKey)).toBe(true);

      const status = state.host.getSessionStatus(sessionId);
      events.length = 0;
      const finalize = jest.spyOn(state.store, 'finalizeAssistantMessage');
      lateListener({ type: 'turn.updated', turn: { ...first, status: 'running' } });
      lateListener({ type: 'context.updated', status: 'compacting' });
      lateListener({
        type: 'context.usage.updated',
        usage: { messageId: first.assistantMessageId, tokens: 987 },
      });
      lateRetryListener({ type: 'context.updated', status: 'compacting' });
      lateRetryListener({
        type: 'turn.updated',
        turn: {
          ...retry,
          status: 'completed',
          answerBoundary: 'pi:2',
          parts: [{ ...retryParts[0], text: 'Late replacement' }],
        },
      });
      expect(events).toEqual([]);
      expect(state.host.getSessionStatus(sessionId)).toEqual(status);
      await expect(state.store.getMessage(sessionId, first.assistantMessageId)).resolves.toBeNull();

      const exportTurn = jest.spyOn(state.conversations, 'exportTurn').mockResolvedValue({
        contextCheckpoint: { version: 1, anchorTurnId: kept.identity.turnId, payload: {} },
      });
      await state.host.quiesce();
      expect(events).toEqual([]);
      expect(finalize).not.toHaveBeenCalled();
      await expect(
        state.store.getMessage(sessionId, retry.assistantMessageId),
      ).resolves.toMatchObject({
        status: 'success',
        parts: retryParts,
      });
      expect(exportTurn).not.toHaveBeenCalled();
      await expect(
        state.store.getLatestContextCheckpoint(sessionId, undefined, kept.assistantMessageId),
      ).resolves.toBeNull();

      const ensure = jest.spyOn(state.conversations, 'ensureConversation');
      operation = state.host.submitMessage({
        sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Follow up after deletion' }],
      });
      await settle();
      expect(discard).toHaveBeenCalledTimes(1);
      expect(discard).toHaveBeenCalledWith(runtimeLane(sessionId));
      expect(state.copies.has(sessionId)).toBe(true);
      expect(state.copies.has(retryKey)).toBe(true);
      expect(ensure).not.toHaveBeenCalled();

      releaseDiscard.resolve();
      await settle();
      expect(discard.mock.calls).toEqual([[runtimeLane(sessionId)], [retryLane]]);
      expect(state.copies.has(sessionId)).toBe(false);
      expect(state.copies.has(retryKey)).toBe(true);
      expect(ensure).not.toHaveBeenCalled();

      releaseRetryDiscard.resolve();
      await operation;
      expect(state.copies.has(retryKey)).toBe(false);
      expect(ensure.mock.lastCall?.[0].history?.history.map(({ turnId }) => turnId)).toEqual([
        kept.identity.turnId,
      ]);
    } finally {
      releaseDiscard.resolve();
      releaseRetryDiscard.resolve();
      await operation?.catch(() => {});
      await state.host.close();
    }
  });

  test('does not attach a working copy after turn deletion overtakes its revision check', async () => {
    const state = fixture();
    const { sessionId } = state;
    const turn = await state.reserve();
    await state.host.initialize();
    const revisionStarted = Promise.withResolvers<void>();
    const releaseRevision = Promise.withResolvers<void>();
    const readRevision = state.conversations.revision;
    jest.spyOn(state.conversations, 'revision').mockImplementationOnce(async (lane) => {
      const revision = await readRevision(lane);
      revisionStarted.resolve();
      await releaseRevision.promise;
      return revision;
    });
    const observe = jest.spyOn(state.conversations, 'observe');
    const observation = state.host.observeSession(sessionId, jest.fn());
    try {
      await revisionStarted.promise;
      await state.host.deleteTurn({ sessionId, turnId: turn.identity.turnId });
      await expect(state.store.getMessage(sessionId, turn.assistantMessageId)).resolves.toBeNull();
      expect(state.copies.has(sessionId)).toBe(true);

      releaseRevision.resolve();
      const { unsubscribe } = await observation;
      unsubscribe();
      expect(observe).not.toHaveBeenCalled();
      expect(state.listeners.has(sessionId)).toBe(false);
    } finally {
      releaseRevision.resolve();
      await Promise.allSettled([observation]);
      await state.host.close();
    }
  });

  test('turn deletion waits for pending observation and unsubscribe before session deletion retires the copy', async () => {
    const state = fixture();
    const { sessionId } = state;
    const turn = await state.reserve();
    await state.host.initialize();
    const attachStarted = Promise.withResolvers<void>();
    const releaseAttach = Promise.withResolvers<void>();
    const releaseUnsubscribe = Promise.withResolvers<void>();
    const observe = state.conversations.observe.bind(state.conversations);
    const unsubscribe = jest.fn(async () => releaseUnsubscribe.promise);
    jest.spyOn(state.conversations, 'observe').mockImplementationOnce(async (lane, listener) => {
      attachStarted.resolve();
      await releaseAttach.promise;
      const observation = await observe(lane, listener);
      return {
        ...observation,
        unsubscribe: async () => {
          await unsubscribe();
          await observation.unsubscribe();
        },
      };
    });
    const listener = jest.fn();
    const observation = state.host.observeSession(sessionId, listener);
    let deletion: Promise<void> | undefined;
    try {
      await attachStarted.promise;
      let completed = false;
      deletion = state.host
        .deleteTurn({ sessionId, turnId: turn.identity.turnId, messageId: turn.assistantMessageId })
        .then(() => {
          completed = true;
        });
      await settle();
      await expect(state.store.getMessage(sessionId, turn.assistantMessageId)).resolves.toBeNull();
      expect(completed).toBe(false);
      expect(unsubscribe).not.toHaveBeenCalled();

      releaseAttach.resolve();
      await observation;
      await settle();
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      expect(completed).toBe(false);
      expect(state.listeners.has(sessionId)).toBe(true);
      listener.mockClear();
      state.emitContextUsage(987, turn.assistantMessageId);
      expect(listener).not.toHaveBeenCalled();
      const lateListener = state.listeners.get(sessionId)!;

      releaseUnsubscribe.resolve();
      await deletion;
      expect(state.listeners.has(sessionId)).toBe(false);
      expect(state.conversations.discardConversation).not.toHaveBeenCalled();
      expect(state.copies.has(sessionId)).toBe(true);
      listener.mockClear();
      lateListener({ type: 'context.updated', status: 'compacting' });
      expect(listener).not.toHaveBeenCalled();

      await state.host.deleteSession({ sessionId });
      expect(state.conversations.discardConversation).toHaveBeenCalledWith(runtimeLane(sessionId));
      expect(state.copies.has(sessionId)).toBe(false);
    } finally {
      releaseAttach.resolve();
      releaseUnsubscribe.resolve();
      await Promise.allSettled([observation, deletion]);
      await state.host.close();
    }
  });

  test('sending and stopping read only the Session own working copies', async () => {
    const state = fixture();
    await state.reserve('completed');
    await state.host.initialize();
    try {
      const sessions = jest.spyOn(state.conversations, 'sessions');
      const unfinished = jest.spyOn(state.conversations, 'unfinishedLanes');
      const observation = await state.host.observeSession(state.sessionId, () => {});
      const submitted = await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Follow up' }],
      });
      await state.host.cancelTurn({ sessionId: state.sessionId, turnId: submitted.turnId });
      observation.unsubscribe();
      expect(sessions).not.toHaveBeenCalled();
      expect(unfinished).not.toHaveBeenCalled();
    } finally {
      await state.host.close();
    }
  });

  test('rebuilds the selected branch from Cherry history once the engine copies are gone', async () => {
    const state = fixture();
    const original = await state.reserve('completed');
    await state.host.initialize();
    try {
      await state.host.retryMessage({
        sessionId: state.sessionId,
        messageId: original.assistantMessageId,
      });
      const [lane] = (state.conversations.submit as jest.Mock).mock.calls.at(-1)!;
      const sibling = state.copies.get(laneKey(lane))!.turns.at(-1)!;
      state.emit({
        ...sibling,
        status: 'completed',
        answerBoundary: 'pi:2',
        parts: [{ id: 'sibling', type: 'text', text: 'Sibling', state: 'done' }],
      });
      await state.host.quiesce();
      // The engine database is disposable: Cherry history is the only source left.
      state.copies.clear();
      const ensure = jest.spyOn(state.conversations, 'ensureConversation');
      await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Follow up' }],
      });
      const [seed] = ensure.mock.calls.at(-1)!;
      expect(seed.lane).toEqual(runtimeLane(state.sessionId));
      const history = JSON.stringify(seed.history?.history);
      expect(history).toContain('Sibling');
      expect(history).not.toContain('"Answer"');
    } finally {
      await state.host.close();
    }
  });

  test('rebuilds after deleting a turn without replaying saved Code Mode receipts', async () => {
    const state = fixture();
    const codeMode = await state.reserve('completed');
    state.emit({ ...codeMode, parts: [runJs, nestedSearch] });
    const ensure = jest.spyOn(state.conversations, 'ensureConversation');
    await state.host.initialize();
    try {
      const next = await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Delete this question' }],
      });
      const nextTurn = state.copies.get(state.sessionId)!.turns.at(-1)!;
      state.emit({ ...nextTurn, status: 'completed', answerBoundary: 'pi:3' });
      await state.host.quiesce();

      await state.host.deleteTurn({ sessionId: state.sessionId, turnId: next.turnId });
      await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Continue using the saved result' }],
      });

      const saved = await state.store.getMessage(state.sessionId, codeMode.assistantMessageId);
      expect(saved?.parts).toMatchObject([
        { id: runJs.id, type: 'dynamic-tool', state: 'output-available' },
        { id: nestedSearch.id, type: 'dynamic-tool', state: 'output-available' },
      ]);
      expect(await state.store.getMessage(state.sessionId, nextTurn.assistantMessageId)).toBeNull();
      const seed = ensure.mock.lastCall![0];
      expect(seed.history?.history).toMatchObject([
        {
          turnId: codeMode.identity.turnId,
          messages: [
            { role: 'user', parts: [{ type: 'text', text: 'Question' }] },
            {
              role: 'assistant',
              parts: [
                { type: 'tool-call', toolCallId: runJs.toolCallId, providerName: 'run_js' },
                { type: 'tool-result', toolCallId: runJs.toolCallId },
              ],
            },
          ],
        },
      ]);
    } finally {
      await state.host.close();
    }
  });

  test('rejects parallel answers that repeat a model', async () => {
    const state = fixture();
    await state.host.initialize();
    try {
      await expect(
        state.host.startSession({
          sessionId: state.sessionId,
          agentId: state.agentId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          modelId: inferenceSnapshot.model.uniqueModelId,
          additionalReplies: [
            { modelId: inferenceSnapshot.model.uniqueModelId, assistantMessageId: uuid() },
          ],
          parts: [{ type: 'text', text: 'Compare' }],
        }),
      ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });
      expect(state.conversations.submit).not.toHaveBeenCalled();
    } finally {
      await state.host.close();
    }
  });

  /** Two answers below the reserved question's answer, one continuing lane 0 and one forked. */
  const askTwoModels = (
    state: ReturnType<typeof fixture>,
    parts = [{ type: 'text' as const, text: 'Compare' }],
  ) =>
    state.host.submitMessage({
      sessionId: state.sessionId,
      userMessageId: uuid(),
      assistantMessageId: uuid(),
      modelId: inferenceSnapshot.model.uniqueModelId,
      additionalReplies: [
        { modelId: createUniqueModelId('provider', 'second-model'), assistantMessageId: uuid() },
      ],
      parts,
    });
  const runningTurns = (state: ReturnType<typeof fixture>) =>
    [...state.copies.values()].flatMap((copy) =>
      copy.turns.filter((turn) => turn.status === 'running'),
    );

  function recordApprovalWait(state: ReturnType<typeof fixture>, turn: RuntimeDurableTurn) {
    const { slot, requestId, turnId } = turn.identity;
    const notify = state.listeners.get(laneKey(turn.identity))!;
    const startedAt = turn.createdAt + 100;
    const completedAt = startedAt + 300 + slot;
    const approvalId = `approval-${slot}`;
    const toolCallId = `read-${slot}`;
    notify({
      type: 'approvals.updated',
      approvals: [
        {
          id: approvalId,
          turnId,
          requestId,
          toolCallId,
          toolRef: { source: 'mcp', serverId: 'server', rawToolName: 'read' },
          providerName: 'read',
          displayName: 'Read',
          input: {},
          requestedAt: startedAt,
        },
      ],
    });
    const now = jest.spyOn(Date, 'now').mockReturnValue(completedAt);
    try {
      notify({ type: 'approvals.updated', approvals: [] });
    } finally {
      now.mockRestore();
    }
    return {
      id: `approval:${approvalId}`,
      kind: 'approval-wait',
      approvalId,
      toolCallId,
      toolName: 'Read',
      startedAt,
      completedAt,
    };
  }

  function completeAfterApproval(state: ReturnType<typeof fixture>, turn: RuntimeDurableTurn) {
    const wait = recordApprovalWait(state, turn);
    state.emit({
      ...turn,
      status: 'completed',
      updatedAt: wait.completedAt + 100,
      timing: { startedAt: turn.createdAt, tools: [] },
    });
    return wait;
  }

  function failBothSettlementWrites(state: ReturnType<typeof fixture>) {
    return jest
      .spyOn(state.store, 'finalizeAssistantMessage')
      .mockRejectedValueOnce(new Error('Write failed'))
      .mockRejectedValueOnce(new Error('Retry failed'));
  }

  test.each([false, true])(
    'observation restores settled siblings and keeps events during its read (settle during read: %s)',
    async (settleDuringRead) => {
      const state = fixture();
      await state.reserve('completed');
      await state.host.initialize();
      try {
        await askTwoModels(state);
        const [first, second] = runningTurns(state);
        state.emit({
          ...first!,
          status: 'completed',
          parts: [{ id: 'answer', type: 'text', text: 'First answer', state: 'done' }],
        });
        await settle();
        if (settleDuringRead) {
          const read = state.store.listTurnMessages.bind(state.store);
          jest.spyOn(state.store, 'listTurnMessages').mockImplementationOnce(async (...args) => {
            state.emit({ ...second!, status: 'completed' });
            await settle();
            return read(...args);
          });
        }
        const events: AgentEvent[] = [];
        const observation = await state.host.observeSession(state.sessionId, (event) =>
          events.push(event),
        );
        try {
          expect(observation.snapshot.session.activeNodeId).toBe(first!.assistantMessageId);
          expect(observation.snapshot.streamingMessage?.id).toBe(second!.assistantMessageId);
          expect(observation.snapshot.additionalMessages).toEqual([
            expect.objectContaining({
              id: first!.assistantMessageId,
              status: 'success',
              parts: [expect.objectContaining({ text: 'First answer' })],
            }),
          ]);
          if (settleDuringRead)
            expect(events).toContainEqual(
              expect.objectContaining({
                type: 'message.finalized',
                message: expect.objectContaining({
                  id: second!.assistantMessageId,
                  status: 'success',
                }),
              }),
            );
        } finally {
          observation.unsubscribe();
        }
      } finally {
        await state.host.close();
      }
    },
  );

  test('rejects an implicit parallel image model before reserving messages or executing it', async () => {
    const execute = jest.fn(async () => []);
    const state = fixture({
      imageGeneration: {
        prepare: async ({ model }) =>
          model.modelId === 'second-model'
            ? { settings: { mode: 'generate', paramValues: {} }, execute }
            : null,
      },
    });
    await state.reserve('completed');
    await state.host.initialize();
    try {
      const before = await state.store.listMessages(state.sessionId);
      await expect(askTwoModels(state)).rejects.toMatchObject({
        view: { code: 'CAPABILITY_UNSUPPORTED' },
      });
      expect(await state.store.listMessages(state.sessionId)).toEqual(before);
      expect(state.conversations.submit).not.toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
    } finally {
      await state.host.close();
    }
  });

  test.each([
    { statusCode: 403, retryable: false, cancelled: false },
    { statusCode: 503, retryable: true, cancelled: false },
    { statusCode: 503, retryable: true, cancelled: true },
  ])(
    'preserves image provider failures and safe trace facts: %j',
    async ({ statusCode, retryable, cancelled }) => {
      const failure: RuntimeError = {
        code: 'image_provider_error',
        name: 'APIError',
        message: 'Private provider failure detail',
        retryable,
        origin: 'provider',
        context: {
          statusCode,
          providerId: 'provider',
          modelId: 'image-model',
          responseBody: 'Private provider response',
        },
      };
      const error = new AiRequestError(createAiFailure(failure));
      const controller = new AbortController();
      const { traces, records } = createTraceRecorder();
      const state = fixture({
        traces,
        imageGeneration: {
          prepare: async () => ({
            settings: { mode: 'generate', paramValues: {} },
            execute: async () => {
              if (cancelled) controller.abort();
              throw error;
            },
          }),
        },
      });
      const turn = await state.reserve('running');
      await state.host.initialize();
      try {
        const tool = await state
          .execution()!
          .resolveTool(
            turn.identity,
            { source: 'builtin', capabilityId: 'image_generation' },
            controller.signal,
          );
        const result = tool.execute({
          input: {},
          signal: controller.signal,
          toolCallId: 'image-call',
          turnId: turn.identity.turnId,
        });
        if (cancelled) await expect(result).rejects.toBe(error);
        else {
          await expect(result).resolves.toMatchObject({
            value: { status: 'error' },
            artifacts: [],
            failure: { scope: 'call', error: failure },
          });
          expect(records.at(-1)?.attributes).toMatchObject({
            'tool.name': 'cherry_generate_image',
            'tool.result.status': 'error',
            'error.type': 'APIError',
            'error.code': failure.code,
            'error.origin': 'provider',
            'error.retryable': retryable,
            'http.status_code': statusCode,
          });
        }
        expect(records.at(-1)?.status).toBe(cancelled ? 'cancelled' : 'error');
        expect(JSON.stringify(records)).not.toMatch(/Private|responseBody/);
      } finally {
        await state.host.close();
      }
    },
  );

  test('regenerating an earlier answer prepares and seeds only the fork prefix file grants', async () => {
    const earlierFile = uuid();
    const laterFile = uuid();
    const scopes: string[][] = [];
    const state = fixture({
      tools: {
        getTools: async ({ resources }) => {
          scopes.push([...resources.fileEntryIds]);
          return [];
        },
      },
    });
    await state.reserve('completed', [
      {
        id: 'file',
        type: 'file',
        fileEntryId: earlierFile,
        mediaType: 'text/plain',
        purpose: 'input-attachment',
      },
    ]);
    await state.host.initialize();
    try {
      const answers: RuntimeDurableTurn[] = [];
      for (const text of ['Q2', 'Q3']) {
        await state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text }],
        });
        const [turn] = runningTurns(state);
        state.emit({ ...turn!, status: 'completed', answerBoundary: `pi:${answers.length + 3}` });
        answers.push(turn!);
        await state.host.quiesce();
      }
      // The source execution has since gained another file, beyond the requested prefix.
      jest
        .spyOn(state.conversations, 'resourceFileEntryIds')
        .mockResolvedValue([earlierFile, laterFile]);
      const fork = jest.spyOn(state.conversations, 'forkConversation');
      scopes.length = 0;
      await state.host.retryMessage({
        sessionId: state.sessionId,
        messageId: answers[0]!.assistantMessageId,
      });
      expect(scopes).toEqual([[earlierFile]]);
      expect(fork.mock.calls[0]?.[0].referencedFileEntryIds).toEqual([earlierFile]);
      expect(fork.mock.calls[0]?.[0].from.boundary).toBe('pi:2');
    } finally {
      await state.host.close();
    }
  });

  test('parallel answers publish an unchanged running turn and their shared question once', async () => {
    const state = fixture();
    await state.reserve('completed');
    await state.host.initialize();
    try {
      const events: AgentEvent[] = [];
      const observation = await state.host.observeSession(state.sessionId, (event) =>
        events.push(event),
      );
      const submitted = await askTwoModels(state);
      const running = runningTurns(state);
      expect(running).toHaveLength(2);
      // The answers stream in turns; their turn views do not change.
      for (let index = 0; index < 3; index++)
        for (const turn of running)
          state.emit({
            ...turn,
            parts: [{ id: 'text', type: 'text', text: `Part ${index}`, state: 'streaming' }],
          });
      const turns = events.filter((event) => event.type === 'turn.updated');
      expect(turns).toHaveLength(2);
      expect(
        events.filter(
          (event) =>
            event.type === 'message.created' && event.message.id === submitted.userMessageId,
        ),
      ).toHaveLength(1);
      // A changed view is still published.
      const retryAt = Date.parse('2026-12-11T12:00:00.000Z');
      state.emit({ ...running[1]!, isRetrying: true, retryAt });
      expect(events.filter((event) => event.type === 'turn.updated')).toHaveLength(3);
      expect(events.at(-1)).toMatchObject({
        type: 'turn.updated',
        turn: {
          assistantMessageId: running[1]!.assistantMessageId,
          isRetrying: true,
          retryAt: '2026-12-11T12:00:00.000Z',
        },
      });
      state.emit({ ...running[1]!, isRetrying: true });
      expect(events.filter((event) => event.type === 'turn.updated')).toHaveLength(4);
      expect(events.at(-1)).toMatchObject({
        type: 'turn.updated',
        turn: {
          assistantMessageId: running[1]!.assistantMessageId,
          isRetrying: true,
          retryAt: null,
        },
      });
      observation.unsubscribe();
    } finally {
      await state.host.close();
    }
  });

  test('forking a settled turn does not prepare a reply or acquire its execution lease', async () => {
    const protection = executionProtection();
    const state = fixture({ executionLease: protection.acquire });
    const turn = await state.reserve('completed');
    await state.host.initialize();
    const prepare = jest.spyOn(state.background, 'prepareSession');
    try {
      const fork = await state.host.forkSession({
        sessionId: state.sessionId,
        fromMessageId: turn.assistantMessageId,
        name: 'Fork',
      });
      expect(fork.id).not.toBe(state.sessionId);
      expect(protection.acquire).not.toHaveBeenCalled();
      expect(prepare).not.toHaveBeenCalled();
    } finally {
      await state.host.close();
    }
  });

  test.each(['success', 'failure'] as const)(
    'protects manual compaction without preparing a background reply and releases on %s',
    async (outcome) => {
      const protection = executionProtection();
      const state = fixture({ executionLease: protection.acquire });
      const turn = await state.reserve('completed');
      await state.host.initialize();
      const observation = await state.host.observeSession(state.sessionId, () => {});
      const prepare = jest.spyOn(state.background, 'prepareSession');
      jest.spyOn(state.conversations, 'configuration').mockResolvedValue({
        ...configuration,
        kind: 'language',
      });
      const started = Promise.withResolvers<void>();
      const result = Promise.withResolvers<'compacted'>();
      const compact = jest.mocked(state.conversations.compactContext);
      compact.mockImplementationOnce((lane) => {
        state.listeners.get(laneKey(lane))!({ type: 'context.updated', status: 'compacting' });
        started.resolve();
        return result.promise;
      });
      try {
        const compaction = state.host.compactContext({
          sessionId: state.sessionId,
          messageId: turn.assistantMessageId,
        });
        await Promise.race([started.promise, compaction]);
        expect(compact).toHaveBeenCalledTimes(1);
        expect(protection.acquire).toHaveBeenCalledTimes(1);
        expect(protection.acquire).toHaveBeenCalledWith(expect.any(Function), state.sessionId);
        expect(protection.lease.release).not.toHaveBeenCalled();
        expect(prepare).not.toHaveBeenCalled();

        if (outcome === 'success') {
          result.resolve('compacted');
          await expect(compaction).resolves.toBe('compacted');
        } else {
          const error = new Error('Compaction failed');
          result.reject(error);
          await expect(compaction).rejects.toBe(error);
        }
        expect(protection.lease.release).toHaveBeenCalledTimes(1);
        expect(prepare).not.toHaveBeenCalled();
      } finally {
        result.resolve('compacted');
        observation.unsubscribe();
        await state.host.close();
      }
    },
  );

  test('releases execution after both writes fail and recovers approval timing on the next send', async () => {
    const protection = executionProtection();
    const state = fixture({ executionLease: protection.acquire });
    await state.reserve('completed');
    await state.host.initialize();
    const cancelPreparation = jest.fn(() => {
      throw new Error('Preparation cleanup failed');
    });
    jest.spyOn(state.background, 'prepareSession').mockReturnValue(cancelPreparation);
    const finalize = failBothSettlementWrites(state);
    try {
      await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Start' }],
      });
      await settle();
      const [turn] = runningTurns(state);
      expect(state.background.startTurn).toHaveBeenCalledTimes(1);
      const streaming: RuntimeDurableTurn = {
        ...turn!,
        parts: [{ id: 'answer', type: 'text', text: 'Answer', state: 'done' }],
      };
      state.emit(streaming);
      expect(state.host['completedPartWrites'].size).toBe(1);
      const wait = completeAfterApproval(state, streaming);
      await settle();
      expect(finalize).toHaveBeenCalledTimes(2);
      expect(state.reply.retire).toHaveBeenCalledTimes(1);
      expect(cancelPreparation).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).not.toHaveBeenCalledWith('completed');
      expect(
        await state.store.getMessage(state.sessionId, streaming.assistantMessageId),
      ).toMatchObject({
        status: 'pending',
        parts: streaming.parts,
      });
      expect(state.host['prepared'].size).toBe(0);
      expect(state.host['completedPartWrites'].size).toBe(0);
      const receipts = jest.spyOn(state.store, 'listUnsettledAssistantMessages');
      for (let i = 0; i < 2; i++)
        (await state.host.observeSession(state.sessionId, () => {})).unsubscribe();
      expect(receipts).not.toHaveBeenCalled();
      expect(finalize).toHaveBeenCalledTimes(2);

      await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Continue' }],
      });
      expect(finalize).toHaveBeenCalledTimes(3);
      expect(await state.store.getMessage(state.sessionId, turn!.assistantMessageId)).toMatchObject(
        {
          status: 'success',
          stats: { runtimeTiming: { spans: [wait] } },
        },
      );
      expect(state.host['approvalWaits'].size).toBe(0);
    } finally {
      await state.host.close();
    }
  });

  test('backup recovers only the failed sibling and preserves its wait through another write failure', async () => {
    const state = fixture();
    await state.reserve('completed');
    await state.host.initialize();
    try {
      await askTwoModels(state);
      const [first, second] = runningTurns(state);
      const finalize = failBothSettlementWrites(state);
      const firstWait = completeAfterApproval(state, first!);
      const secondWait = completeAfterApproval(state, second!);
      await settle();
      expect(finalize).toHaveBeenCalledTimes(3);
      expect(
        await state.store.getMessage(state.sessionId, second!.assistantMessageId),
      ).toMatchObject({
        status: 'success',
        stats: { runtimeTiming: { spans: [secondWait] } },
      });
      expect(state.host['approvalWaits'].size).toBe(1);

      finalize.mockRejectedValueOnce(new Error('Still busy'));
      await expect(state.host.quiesce()).rejects.toThrow('Still busy');
      expect(finalize).toHaveBeenCalledTimes(4);
      expect(state.host['approvalWaits'].size).toBe(1);
      await Promise.all([state.host.quiesce(), state.host.quiesce()]);
      expect(finalize).toHaveBeenCalledTimes(5);
      expect(
        await state.store.getMessage(state.sessionId, first!.assistantMessageId),
      ).toMatchObject({
        status: 'success',
        stats: { runtimeTiming: { spans: [firstWait] } },
      });
      expect(state.host['approvalWaits'].size).toBe(0);
    } finally {
      await state.host.close();
    }
  });

  test('a transcript notification failure cannot retry a committed answer', async () => {
    const state = fixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await state.host.observeSession(state.sessionId, (event) =>
      events.push(event),
    );
    try {
      const finalize = jest.spyOn(state.store, 'finalizeAssistantMessage');
      jest.spyOn(state.ports.durableStorage!, 'notifyTranscript').mockImplementationOnce(() => {
        throw new Error('Notification failed');
      });
      const wait = completeAfterApproval(state, turn);
      await state.host.quiesce();
      expect(finalize).toHaveBeenCalledTimes(1);
      // A late native terminal frame must not overwrite the committed timing either.
      state.emit(state.copies.get(state.sessionId)!.turns[0]!);
      await state.host.quiesce();
      expect(finalize).toHaveBeenCalledTimes(1);
      expect(events.filter((event) => event.type === 'message.finalized')).toHaveLength(1);
      expect(await state.store.getMessage(state.sessionId, turn.assistantMessageId)).toMatchObject({
        status: 'success',
        stats: { runtimeTiming: { spans: [wait] } },
      });
      expect(state.host['approvalWaits'].size).toBe(0);
    } finally {
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test.each(['missing receipt', 'missing Pi result'] as const)(
    'drops retained approval timing after recovery confirms a %s',
    async (missing) => {
      const state = fixture();
      const turn = await state.reserve('running');
      await state.host.initialize();
      const finalize = failBothSettlementWrites(state);
      try {
        completeAfterApproval(state, turn);
        await settle();
        expect(state.host['approvalWaits'].size).toBe(1);
        if (missing === 'missing receipt') {
          await state.store.finalizeAssistantMessage(finalize.mock.calls[0]![0]);
        } else {
          state.copies.clear();
        }
        await Promise.all([state.host.quiesce(), state.host.quiesce()]);
        expect(state.host['approvalWaits'].size).toBe(0);
        expect(finalize).toHaveBeenCalledTimes(3);
        expect(
          (await state.store.getMessage(state.sessionId, turn.assistantMessageId))?.status,
        ).toBe(missing === 'missing receipt' ? 'success' : 'interrupted');
      } finally {
        await state.host.close();
      }
    },
  );

  test('releases the execution lease even when final delivery and retirement both fail', async () => {
    const protection = executionProtection();
    const state = fixture({ executionLease: protection.acquire });
    await state.reserve('completed');
    await state.host.initialize();
    state.reply.finish.mockRejectedValueOnce(new Error('Delivery failed'));
    state.reply.retire.mockImplementationOnce(() => {
      throw new Error('Retirement failed');
    });
    try {
      await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Start' }],
      });
      await settle();
      const [turn] = runningTurns(state);
      state.emit({ ...turn!, status: 'completed' });
      await settle();

      expect(state.reply.finish).toHaveBeenCalledTimes(1);
      expect(state.reply.retire).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).toHaveBeenCalledWith('completed');
      expect(
        (await state.store.getMessage(state.sessionId, turn!.assistantMessageId))?.status,
      ).toBe('success');
    } finally {
      await state.host.close();
    }
  });

  test.each(['settled', 'suspended'] as const)(
    'a pending presentation cannot start after its work is %s',
    async (outcome) => {
      const state = fixture();
      const turn = await state.reserve('running');
      const entered = Promise.withResolvers<void>();
      const lookup = Promise.withResolvers<void>();
      const getSession = state.store.getSession.bind(state.store);
      jest.spyOn(state.store, 'getSession').mockImplementationOnce(async (sessionId) => {
        const session = await getSession(sessionId);
        entered.resolve();
        await lookup.promise;
        return session;
      });
      try {
        await state.host.initialize();
        await entered.promise;
        if (outcome === 'settled') {
          state.emit({ ...turn, status: 'completed' });
          lookup.resolve();
          await settle();
        } else {
          const suspended = state.host.suspend();
          lookup.resolve();
          await suspended;
        }
        expect(state.background.startTurn).not.toHaveBeenCalled();
      } finally {
        lookup.resolve();
        await state.host.close();
      }
    },
  );

  test('waits for terminal background delivery when an in-flight settlement persists during suspension', async () => {
    const state = fixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    await settle();
    const entered = Promise.withResolvers<void>();
    const write = Promise.withResolvers<void>();
    const delivery = Promise.withResolvers<void>();
    state.reply.finish.mockReturnValueOnce(delivery.promise);
    const finalize = state.store.finalizeAssistantMessage.bind(state.store);
    jest.spyOn(state.store, 'finalizeAssistantMessage').mockImplementationOnce(async (input) => {
      entered.resolve();
      await write.promise;
      return finalize(input);
    });
    try {
      expect(state.background.startTurn).toHaveBeenCalledTimes(1);
      state.emit({ ...turn, status: 'completed' });
      await entered.promise;
      const suspended = state.host.suspend();
      await settle();
      expect(state.listeners.size).toBe(0);
      expect(state.conversations.close).not.toHaveBeenCalled();
      write.resolve();
      await settle();
      expect((await state.store.getMessage(state.sessionId, turn.assistantMessageId))?.status).toBe(
        'success',
      );
      expect(state.reply.finish).toHaveBeenCalledTimes(1);
      expect(state.reply.finish).toHaveBeenCalledWith('completed');
      expect(state.conversations.close).not.toHaveBeenCalled();
      delivery.resolve();
      await suspended;
      expect(state.reply.retire).not.toHaveBeenCalled();
      expect(state.conversations.close).toHaveBeenCalledTimes(1);
    } finally {
      write.resolve();
      delivery.resolve();
      await state.host.close();
    }
  });

  test('execution protection survives successful admission before asynchronous reply presentation', async () => {
    const protection = executionProtection();
    const state = fixture({ executionLease: protection.acquire });
    await state.reserve('completed');
    await state.host.initialize();
    const observe = state.conversations.observe.bind(state.conversations);
    const pending: (() => void)[] = [];
    let finishDelivery!: () => void;
    state.reply.finish.mockReturnValue(
      new Promise<void>((resolve) => {
        finishDelivery = resolve;
      }),
    );
    let deferEvents = true;
    jest.spyOn(state.conversations, 'observe').mockImplementation((lane, listener) =>
      observe(lane, (event) => {
        if (deferEvents) pending.push(() => listener(event));
        else listener(event);
      }),
    );
    try {
      await askTwoModels(state);
      expect(state.background.startTurn).not.toHaveBeenCalled();
      expect(protection.acquire).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).not.toHaveBeenCalled();
      deferEvents = false;
      pending.splice(0).forEach((deliver) => deliver());
      await settle();
      const running = runningTurns(state);
      expect(state.background.startTurn).toHaveBeenCalledTimes(1);
      for (const turn of running)
        state.emit({ ...turn, status: 'completed', answerBoundary: 'pi:3' });
      await settle();
      expect(state.reply.finish).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).not.toHaveBeenCalled();
      finishDelivery();
      await settle();
      expect(protection.lease.release).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).toHaveBeenCalledWith('completed');
    } finally {
      finishDelivery();
      await state.host.close();
    }
  });

  test('failed native admission releases its preparation protection after reservation reconciliation', async () => {
    const protection = executionProtection();
    const state = fixture({ executionLease: protection.acquire });
    await state.reserve('completed');
    await state.host.initialize();
    jest.spyOn(state.conversations, 'submit').mockRejectedValueOnce(new Error('Admission failed'));
    try {
      await expect(
        state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Start' }],
        }),
      ).rejects.toThrow('Admission failed');
      expect(protection.lease.release).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).not.toHaveBeenCalledWith('completed');
    } finally {
      await state.host.close();
    }
  });

  test('parallel replies retain one execution lease while all answers await approvals and when one resumes', async () => {
    const protection = executionProtection();
    const state = fixture({ executionLease: protection.acquire });
    const controllers = [new AbortController(), new AbortController()];
    const decisions: Promise<unknown>[] = [];
    await state.reserve('completed');
    await state.host.initialize();
    try {
      await askTwoModels(state);
      await settle();
      const running = runningTurns(state);
      const approvalIds = running.map(() => uuid());
      for (const [index, turn] of running.entries()) {
        decisions.push(
          state
            .execution()!
            .requestApproval(
              turn.identity,
              {
                id: approvalIds[index]!,
                turnId: turn.identity.turnId,
                toolCallId: `read-${index}`,
                toolRef: { source: 'mcp', serverId: 'server', rawToolName: 'read' },
                displayName: 'Read',
                input: {},
                status: 'pending',
              },
              controllers[index]!.signal,
            )
            .catch((error: unknown) => error),
        );
        await settle();
        expect(protection.acquire).toHaveBeenCalledTimes(1);
        expect(protection.lease.release).not.toHaveBeenCalled();
      }
      await state.host.respondApproval({
        sessionId: state.sessionId,
        turnId: running[0]!.identity.turnId,
        approvalId: approvalIds[0]!,
        decision: 'approve',
      });
      await decisions[0];
      expect(protection.acquire).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).not.toHaveBeenCalled();
    } finally {
      controllers.forEach((controller) => controller.abort());
      await Promise.all(decisions);
      await state.host.close();
    }
  });

  test('a question retains protection after a parallel tool finishes and answering reuses it despite a stale tool message', async () => {
    const protection = executionProtection();
    let finishRead!: () => void;
    const readGate = new Promise<void>((resolve) => {
      finishRead = resolve;
    });
    const read: RuntimeTool = {
      ref: { source: 'builtin', capabilityId: 'read_file' },
      providerName: 'read_file',
      displayName: 'Read',
      description: '',
      inputSchema: { type: 'object' },
      approval: 'auto',
      execute: async () => {
        await readGate;
        return { value: null, artifacts: [] };
      },
    };
    const state = fixture({
      executionLease: protection.acquire,
      tools: { getTools: async ({ askUser }) => [createAskUserQuestionTool(askUser), read] },
    });
    const controller = new AbortController();
    let question: Promise<unknown> | undefined;
    let reading: Promise<unknown> | undefined;
    await state.reserve('completed');
    await state.host.initialize();
    try {
      await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Ask me' }],
      });
      await settle();
      const turn = runningTurns(state)[0]!;
      const readTool = await state
        .execution()!
        .resolveTool(turn.identity, read.ref, controller.signal);
      reading = readTool.execute({
        input: {},
        turnId: turn.identity.turnId,
        toolCallId: 'read-call',
        signal: controller.signal,
      });
      const toolRef = { source: 'builtin', capabilityId: 'ask_user_question' } as const;
      const tool = await state.execution()!.resolveTool(turn.identity, toolRef, controller.signal);
      question = tool.execute({
        turnId: turn.identity.turnId,
        toolCallId: 'question-call',
        signal: controller.signal,
        input: {
          questions: [
            {
              id: 'choice',
              question: 'Choose',
              selection: 'single',
              options: [
                { id: 'yes', label: 'Yes' },
                { id: 'no', label: 'No' },
              ],
            },
          ],
        },
      });
      await settle();
      state.emit({
        ...turn,
        parts: [
          {
            id: 'question',
            type: 'tool',
            toolCallId: 'question-call',
            toolRef,
            providerName: 'ask_user_question',
            displayName: 'Ask user',
            state: 'running',
            input: {},
          },
        ],
      });
      expect(protection.lease.release).not.toHaveBeenCalled();
      finishRead();
      await reading;
      expect(protection.lease.release).not.toHaveBeenCalled();
      await state.host.respondQuestion({
        sessionId: state.sessionId,
        turnId: turn.identity.turnId,
        toolCallId: 'question-call',
        answer: {
          answers: [{ questionId: 'choice', selectedOptionIds: ['yes'], text: '', skipped: false }],
        },
      });
      await question;
      expect(protection.acquire).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).not.toHaveBeenCalled();
      state.emit({ ...turn, status: 'completed', answerBoundary: 'pi:3' });
      await settle();
      expect(protection.lease.release).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).toHaveBeenCalledWith('completed');
    } finally {
      finishRead();
      controller.abort();
      await reading;
      await question?.catch(() => {});
      await state.host.close();
    }
  });

  test('continued processing expiry suspends parallel replies and foreground recovery completes them', async () => {
    const protection = executionProtection();
    const state = fixture({ executionLease: protection.acquire });
    await state.reserve('completed');
    await state.host.initialize();
    try {
      await askTwoModels(state);
      await settle();
      const running = runningTurns(state);
      await protection.acquire.mock.calls[0]![0](
        new KeepAliveInterruptionError('continued-processing-expired'),
      );
      await settle();
      expect(state.conversations.abort).not.toHaveBeenCalled();
      expect(state.conversations.close).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).toHaveBeenCalledWith();
      expect(runningTurns(state)).toEqual(running);
      expect(await state.conversations.unfinishedLanes()).toHaveLength(running.length);
      for (const turn of running)
        expect(
          (await state.store.getMessage(state.sessionId, turn.assistantMessageId))?.status,
        ).toBe('pending');

      await state.host.resumeSuspended();
      expect(state.steps.filter((step) => ['close', 'open', 'resume'].includes(step))).toEqual([
        'open',
        'resume',
        'close',
        'open',
        'resume',
      ]);
      const observation = await state.host.observeSession(state.sessionId, () => {});
      expect(observation.snapshot.activeTurn).toMatchObject({
        id: running[0]!.identity.turnId,
        status: 'running',
      });
      observation.unsubscribe();
      for (const turn of running)
        state.emit({ ...turn, status: 'completed', answerBoundary: 'pi:3' });
      await settle();
      expect(state.conversations.abort).not.toHaveBeenCalled();
      expect(await state.conversations.unfinishedLanes()).toEqual([]);
      for (const turn of running)
        expect(
          (await state.store.getMessage(state.sessionId, turn.assistantMessageId))?.status,
        ).toBe('success');
    } finally {
      await state.host.close();
    }
  });

  test('reopens after foreground continued processing expiry so cancel and completion work cleanly', async () => {
    const protection = executionProtection();
    const state = fixture({ executionLease: protection.acquire, isForeground: () => true });
    const events: AgentEvent[] = [];
    await state.reserve('completed');
    await state.host.initialize();
    const observation = await state.host.observeSession(state.sessionId, (event) =>
      events.push(event),
    );
    try {
      await askTwoModels(state);
      await settle();
      const running = runningTurns(state);
      await protection.acquire.mock.calls[0]![0](
        new KeepAliveInterruptionError('continued-processing-expired'),
      );
      await settle();
      expect(events).toContainEqual({ type: 'runtime.recovered' });
      expect(state.steps.filter((step) => ['close', 'open', 'resume'].includes(step))).toEqual([
        'open',
        'resume',
        'close',
        'open',
        'resume',
      ]);
      await state.host.cancelTurn({
        sessionId: state.sessionId,
        turnId: running[0]!.identity.turnId,
      });
      expect(state.conversations.stop).toHaveBeenCalledTimes(running.length);
      for (const turn of running)
        state.emit({ ...turn, status: 'cancelled', answerBoundary: null });
      await settle();
      expect(await state.conversations.unfinishedLanes()).toEqual([]);
      for (const turn of running)
        expect(
          (await state.store.getMessage(state.sessionId, turn.assistantMessageId))?.status,
        ).toBe('cancelled');
    } finally {
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('publishes runtime.failed when foreground lease expiration cannot reopen the runtime', async () => {
    const protection = executionProtection();
    const state = fixture({ executionLease: protection.acquire, isForeground: () => true });
    const events: AgentEvent[] = [];
    await state.reserve('completed');
    await state.host.initialize();
    const observation = await state.host.observeSession(state.sessionId, (event) =>
      events.push(event),
    );
    jest
      .spyOn(state.conversations, 'initialize')
      .mockRejectedValueOnce(new Error('Storage unavailable'));
    try {
      await askTwoModels(state);
      await settle();
      await protection.acquire.mock.calls[0]![0](
        new KeepAliveInterruptionError('continued-processing-expired'),
      );
      await settle();
      expect(events).toContainEqual({ type: 'runtime.failed' });
    } finally {
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('successful independent lease recovery resets a previously used storage retry', async () => {
    const protection = executionProtection();
    const state = fixture({
      executionLease: protection.acquire,
      isForeground: () => true,
      shouldRecoverStorage: () => true,
    });
    jest
      .spyOn(state.conversations, 'watchWork')
      .mockResolvedValue({ active: true, unsubscribe: async () => {} });
    await state.reserve('running');
    await state.host.initialize();
    const runtimeEvents: string[] = [];
    const observation = await state.host.observeSession(state.sessionId, (event) => {
      if (event.type === 'runtime.recovered' || event.type === 'runtime.failed') {
        runtimeEvents.push(event.type);
      }
    });
    const failure = {
      code: 'runtime_storage_failed',
      message: 'Storage unavailable',
      retryable: true,
    };
    try {
      state.execution()!.onFailure!(failure);
      await settle();
      await protection.acquire.mock.calls[1]![0](
        new KeepAliveInterruptionError('continued-processing-expired'),
      );
      state.execution()!.onFailure!(failure);
      await settle();

      expect(state.conversations.initialize).toHaveBeenCalledTimes(4);
      expect(runtimeEvents).toEqual([
        'runtime.recovered',
        'runtime.recovered',
        'runtime.recovered',
      ]);
      expect(state.host.isReady).toBe(true);
    } finally {
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('losing session execution time suspends parallel replies without cancelling them', async () => {
    const protection = executionProtection();
    const state = fixture({ executionLease: protection.acquire });
    await state.reserve('completed');
    await state.host.initialize();
    try {
      await askTwoModels(state);
      await settle();
      await protection.acquire.mock.calls[0]![0](new Error('Background execution expired'));
      expect(state.conversations.abort).not.toHaveBeenCalled();
      expect(state.conversations.close).toHaveBeenCalled();
      expect(protection.lease.release).toHaveBeenCalledTimes(1);
    } finally {
      await state.host.close();
    }
  });

  test.each(['storage-first', 'lease-first'] as const)(
    'serializes overlapping storage recovery and foreground lease expiry (%s)',
    async (order) => {
      const protection = executionProtection();
      const state = fixture({
        executionLease: protection.acquire,
        isForeground: () => true,
        shouldRecoverStorage: () => true,
      });
      await state.reserve('completed');
      await state.host.initialize();
      const runtimeEvents: AgentEvent[] = [];
      const observation = await state.host.observeSession(state.sessionId, (event) => {
        if (event.type === 'runtime.recovered' || event.type === 'runtime.failed') {
          runtimeEvents.push(event);
        }
      });
      let releaseClose!: () => void;
      jest.spyOn(state.conversations, 'close').mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseClose = resolve;
          }),
      );
      const failure = {
        code: 'runtime_storage_failed',
        message: 'Storage unavailable',
        retryable: true,
      };
      try {
        await askTwoModels(state);
        await settle();

        let leasePromise!: Promise<void>;
        if (order === 'storage-first') {
          state.execution()!.onFailure!(failure);
          await settle();
          leasePromise = protection.acquire.mock.calls[0]![0](
            new KeepAliveInterruptionError('continued-processing-expired'),
          ) as Promise<void>;
        } else {
          leasePromise = protection.acquire.mock.calls[0]![0](
            new KeepAliveInterruptionError('continued-processing-expired'),
          ) as Promise<void>;
          await settle();
          state.execution()!.onFailure!(failure);
        }

        await settle();
        releaseClose();
        await leasePromise;
        await settle();

        expect(state.conversations.initialize).toHaveBeenCalledTimes(2);
        expect(runtimeEvents).toEqual([{ type: 'runtime.recovered' }]);

        state.execution()!.onFailure!(failure);
        expect(runtimeEvents).toEqual([{ type: 'runtime.recovered' }, { type: 'runtime.failed' }]);
        expect(state.conversations.initialize).toHaveBeenCalledTimes(2);
      } finally {
        observation.unsubscribe();
        await state.host.close();
      }
    },
  );

  test.each(['storage-first', 'lease-first'] as const)(
    'keeps the automatic storage retry budget exhausted when foreground lease expiry overlaps (%s)',
    async (order) => {
      const protection = executionProtection();
      const state = fixture({
        executionLease: protection.acquire,
        isForeground: () => true,
        shouldRecoverStorage: () => true,
      });
      await state.reserve('completed');
      await state.host.initialize();
      const runtimeEvents: AgentEvent[] = [];
      const observation = await state.host.observeSession(state.sessionId, (event) => {
        if (event.type === 'runtime.recovered' || event.type === 'runtime.failed') {
          runtimeEvents.push(event);
        }
      });
      const failure = {
        code: 'runtime_storage_failed',
        message: 'Storage unavailable',
        retryable: true,
      };
      try {
        await askTwoModels(state);
        await settle();

        // Exhaust the single automatic storage recovery first while work is in flight.
        state.execution()!.onFailure!(failure);
        await settle();
        expect(runtimeEvents).toEqual([{ type: 'runtime.recovered' }]);
        expect(state.conversations.initialize).toHaveBeenCalledTimes(2);

        runtimeEvents.length = 0;

        let releaseClose!: () => void;
        jest.spyOn(state.conversations, 'close').mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              releaseClose = resolve;
            }),
        );

        let leasePromise!: Promise<void>;
        const onInterrupt = protection.acquire.mock.calls.at(-1)![0];
        if (order === 'storage-first') {
          state.execution()!.onFailure!(failure);
          await settle();
          leasePromise = onInterrupt(
            new KeepAliveInterruptionError('continued-processing-expired'),
          ) as Promise<void>;
        } else {
          leasePromise = onInterrupt(
            new KeepAliveInterruptionError('continued-processing-expired'),
          ) as Promise<void>;
          await settle();
          state.execution()!.onFailure!(failure);
        }

        await settle();
        releaseClose();
        await leasePromise;
        await settle();

        expect(state.conversations.initialize).toHaveBeenCalledTimes(2);
        expect(state.host.isReady).toBe(false);
        expect(runtimeEvents).toEqual([{ type: 'runtime.failed' }]);
      } finally {
        observation.unsubscribe();
        await state.host.close();
      }
    },
  );

  test('does not emit runtime.recovered when storage fails again during storage recovery reopen', async () => {
    const state = fixture({ shouldRecoverStorage: () => true });
    await state.reserve('completed');
    await state.host.initialize();
    const runtimeEvents: AgentEvent[] = [];
    const observation = await state.host.observeSession(state.sessionId, (event) => {
      if (event.type === 'runtime.recovered' || event.type === 'runtime.failed') {
        runtimeEvents.push(event);
      }
    });
    const failure = {
      code: 'runtime_storage_failed',
      message: 'Storage unavailable',
      retryable: true,
    };
    jest.spyOn(state.conversations, 'resume').mockImplementationOnce(() => {
      state.steps.push('resume');
      state.execution()!.onFailure!(failure);
    });
    try {
      await askTwoModels(state);
      await settle();

      state.execution()!.onFailure!(failure);
      await settle();

      expect(state.conversations.initialize).toHaveBeenCalledTimes(2);
      expect(state.host.isReady).toBe(false);
      expect(runtimeEvents).toEqual([{ type: 'runtime.failed' }]);
    } finally {
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test.each(['lease', 'storage'] as const)(
    're-evaluates foreground lease expiry arriving during %s reopen',
    async (mode) => {
      const protection = executionProtection();
      const state = fixture({
        executionLease: protection.acquire,
        isForeground: () => true,
        shouldRecoverStorage: () => true,
      });
      await state.reserve('completed');
      await state.host.initialize();
      const runtimeEvents: AgentEvent[] = [];
      const observation = await state.host.observeSession(state.sessionId, (event) => {
        if (event.type === 'runtime.recovered' || event.type === 'runtime.failed') {
          runtimeEvents.push(event);
        }
      });
      const failure = {
        code: 'runtime_storage_failed',
        message: 'Storage unavailable',
        retryable: true,
      };
      const baseInitialize = jest.mocked(state.conversations.initialize).getMockImplementation()!;
      let reopenStarted!: () => void;
      const reopenInFlight = new Promise<void>((resolve) => {
        reopenStarted = resolve;
      });
      let releaseReopenInit!: () => void;
      jest
        .spyOn(state.conversations, 'initialize')
        .mockImplementationOnce(async (database, ports, signal) => {
          await baseInitialize(database, ports, signal);
          reopenStarted();
          await new Promise<void>((resolve) => {
            releaseReopenInit = resolve;
          });
        });
      try {
        await askTwoModels(state);
        await settle();

        let firstOp: Promise<void> | undefined;
        if (mode === 'lease') {
          firstOp = protection.acquire.mock.calls.at(-1)![0](
            new KeepAliveInterruptionError('continued-processing-expired'),
          ) as Promise<void>;
        } else {
          state.execution()!.onFailure!(failure);
        }

        await reopenInFlight;
        const secondLease = protection.acquire.mock.calls.at(-1)![0](
          new KeepAliveInterruptionError('continued-processing-expired'),
        ) as Promise<void>;
        await settle();
        releaseReopenInit();
        await Promise.all([firstOp, secondLease]);
        await settle();

        expect(state.host.isReady).toBe(true);
        expect(state.conversations.initialize).toHaveBeenCalledTimes(3);
        expect(runtimeEvents.length).toBeGreaterThanOrEqual(1);
        expect(runtimeEvents.every((event) => event.type === 'runtime.recovered')).toBe(true);

        if (mode === 'storage') {
          state.execution()!.onFailure!(failure);
          await settle();
          expect(runtimeEvents.at(-1)).toEqual({ type: 'runtime.failed' });
          expect(state.conversations.initialize).toHaveBeenCalledTimes(3);
        }
      } finally {
        observation.unsubscribe();
        await state.host.close();
      }
    },
  );

  test('the background reply passes to a running answer and ends with the last one', async () => {
    const state = fixture();
    await state.reserve('completed');
    await state.host.initialize();
    try {
      await askTwoModels(state);
      await settle();
      expect(state.background.startTurn).toHaveBeenCalledTimes(1);
      const running = runningTurns(state);
      const holder = running.find(
        (turn) => state.reply.update.mock.calls[0]?.[0]?.id === turn.assistantMessageId,
      )!;
      const other = running.find((turn) => turn !== holder)!;
      state.emit({ ...holder, status: 'completed', answerBoundary: 'pi:3' });
      await settle();
      // Neither restarted nor finished while the other answer runs.
      expect(state.reply.finish).not.toHaveBeenCalled();
      expect(state.reply.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: other.assistantMessageId }),
      );
      state.emit({
        ...other,
        status: 'failed',
        error: { code: 'TIMEOUT', message: 'Timeout', retryable: true },
      });
      await settle();
      expect(state.background.startTurn).toHaveBeenCalledTimes(1);
      expect(state.reply.finish).toHaveBeenCalledTimes(1);
      expect(state.reply.finish).toHaveBeenCalledWith('completed');
    } finally {
      await state.host.close();
    }
  });

  test('an answer without the background reply still surfaces its approval there', async () => {
    const state = fixture();
    const controller = new AbortController();
    let decision: Promise<unknown> | undefined;
    await state.reserve('completed');
    await state.host.initialize();
    try {
      await askTwoModels(state);
      await settle();
      const other = runningTurns(state).find(
        (turn) => state.reply.update.mock.calls[0]?.[0]?.id !== turn.assistantMessageId,
      )!;
      const approvalId = uuid();
      decision = state
        .execution()!
        .requestApproval(
          other.identity,
          {
            id: approvalId,
            turnId: other.identity.turnId,
            toolCallId: 'pending-tool',
            toolRef: { source: 'mcp', serverId: 'server-1', rawToolName: 'search' },
            displayName: 'Search',
            input: {},
            status: 'pending',
          },
          controller.signal,
        )
        .catch((error: unknown) => error);
      await settle();
      const interaction = state.reply.setInteraction.mock.calls.at(-1)?.[0];
      expect(interaction).toMatchObject({ kind: 'approval', id: approvalId });
      await interaction.respond('approve');
      await expect(decision).resolves.toBe('approve');
      expect(state.reply.setInteraction).toHaveBeenLastCalledWith(undefined);
    } finally {
      controller.abort();
      await decision;
      await state.host.close();
    }
  });

  test('cancelling one parallel answer withdraws its approval while its sibling still waits', async () => {
    const state = fixture();
    const controllers = [new AbortController(), new AbortController()];
    const decisions: Promise<unknown>[] = [];
    await state.reserve('completed');
    await state.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await state.host.observeSession(state.sessionId, (event) =>
      events.push(event),
    );
    try {
      await askTwoModels(state);
      const running = runningTurns(state);
      const approvalIds = running.map(() => uuid());
      for (const [index, turn] of running.entries())
        decisions.push(
          state
            .execution()!
            .requestApproval(
              turn.identity,
              {
                id: approvalIds[index]!,
                turnId: turn.identity.turnId,
                toolCallId: `search-${index}`,
                toolRef: { source: 'mcp', serverId: 'server-1', rawToolName: 'search' },
                displayName: 'Search',
                input: {},
                status: 'pending',
              },
              controllers[index]!.signal,
            )
            .catch((error: unknown) => error),
        );
      await settle();
      const cancelled = running[0]!;
      await state.host.cancelTurn({
        sessionId: state.sessionId,
        turnId: cancelled.identity.turnId,
        messageId: cancelled.assistantMessageId,
      });
      // The fixture's engine emits the terminal turn; its task signal is controlled here.
      const reason = new Error('The answer was cancelled.');
      controllers[0]!.abort(reason);
      await expect(decisions[0]).resolves.toBe(reason);
      await settle();

      expect(events).toContainEqual({
        type: 'approval.resolved',
        approval: expect.objectContaining({ id: approvalIds[0], status: 'cancelled' }),
      });
      expect(events.findLast((event) => event.type === 'turn.updated')).toMatchObject({
        type: 'turn.updated',
        turn: { status: 'awaiting-approval', assistantMessageId: running[1]!.assistantMessageId },
      });
      await state.host.respondApproval({
        sessionId: state.sessionId,
        turnId: running[1]!.identity.turnId,
        approvalId: approvalIds[1]!,
        decision: 'approve',
      });
      await expect(decisions[1]).resolves.toBe('approve');
    } finally {
      for (const controller of controllers) controller.abort();
      await Promise.all(decisions);
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('background handoff binds the remaining answer approval to its system card', async () => {
    const state = fixture();
    const controller = new AbortController();
    let decision: Promise<unknown> | undefined;
    await state.reserve('completed');
    await state.host.initialize();
    try {
      await askTwoModels(state);
      await settle();
      const running = runningTurns(state);
      const holder = running.find(
        (turn) => state.reply.update.mock.calls[0]?.[0]?.id === turn.assistantMessageId,
      )!;
      const other = running.find((turn) => turn !== holder)!;
      const approvalId = uuid();
      decision = state
        .execution()!
        .requestApproval(
          other.identity,
          {
            id: approvalId,
            turnId: other.identity.turnId,
            toolCallId: 'pending-tool',
            toolRef: { source: 'builtin', capabilityId: 'read_file' },
            displayName: 'Read file',
            input: {},
            status: 'pending',
          },
          controller.signal,
        )
        .catch((error: unknown) => error);
      await settle();
      state.emit({ ...holder, status: 'completed', answerBoundary: 'pi:3' });
      await settle();
      const interaction = state.reply.setInteraction.mock.calls.at(-1)?.[0];
      expect(interaction).toMatchObject({ kind: 'approval', id: approvalId });
      await interaction.respond('deny');
      await expect(decision).resolves.toBe('deny');
      expect(state.reply.setInteraction).toHaveBeenLastCalledWith(undefined);
      expect(state.background.startTurn).toHaveBeenCalledTimes(1);
    } finally {
      controller.abort();
      await decision;
      await state.host.close();
    }
  });

  test('prepares parallel answers together and reads a shared image once', async () => {
    const image = { fileEntryId: uuid(), mediaType: 'image/png', name: 'photo.png', size: 3 };
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const resolveTools = jest.fn(async () => {
      await gate;
      return { tools: [], pluginGuides: [] };
    });
    const readAsDataUrl = jest.fn(async () => 'data:image/png;base64,AAAA');
    const state = fixture({
      runtimeTools: { resolve: resolveTools },
      files: {
        resolveAvailable: async (ids) =>
          new Map(ids.includes(image.fileEntryId) ? [[image.fileEntryId, image]] : []),
        readAsBytes: async () => undefined,
        readDocumentText: async () => undefined,
        readImageText: async () => undefined,
        readAsDataUrl,
      },
    });
    const preflight = await state.conversations.preflightModel(configuration.model);
    state.conversations.preflightModel = async () => ({
      ...preflight,
      inputModalities: ['text', 'image'],
    });
    await state.reserve('completed');
    await state.host.initialize();
    try {
      const submitted = askTwoModels(state, [
        { type: 'text', text: 'Compare' },
        {
          type: 'file',
          fileEntryId: image.fileEntryId,
          mediaType: 'image/png',
          filename: 'photo.png',
        } as never,
      ]);
      await settle();
      // The second answer did not wait for the first one's tool discovery.
      expect(resolveTools).toHaveBeenCalledTimes(2);
      release();
      await submitted;
      expect(readAsDataUrl).toHaveBeenCalledTimes(1);
      expect(state.conversations.submit).toHaveBeenCalledTimes(2);
    } finally {
      await state.host.close();
    }
  });

  test('answers without a working copy rebuild the history once and fork the rest', async () => {
    const state = fixture();
    await state.reserve('completed');
    await state.host.initialize();
    try {
      // The runtime cache was cleared: Cherry history is the only source left.
      state.copies.clear();
      const ensure = jest.spyOn(state.conversations, 'ensureConversation');
      const fork = jest.spyOn(state.conversations, 'forkConversation');
      await askTwoModels(state);
      expect(ensure).toHaveBeenCalledTimes(1);
      const [rebuilt] = ensure.mock.calls[0]!;
      expect(rebuilt.history?.history).not.toHaveLength(0);
      expect(fork).toHaveBeenCalledTimes(1);
      expect(fork.mock.calls[0]![0]).toMatchObject({
        from: { lane: rebuilt.lane, boundary: 'pi:imported' },
      });
      expect(state.conversations.submit).toHaveBeenCalledTimes(2);
    } finally {
      await state.host.close();
    }
  });

  test('a follow-up reads the tail of only the copy that ran the selected answer', async () => {
    const state = fixture();
    const original = await state.reserve('completed');
    await state.host.initialize();
    try {
      await state.host.retryMessage({
        sessionId: state.sessionId,
        messageId: original.assistantMessageId,
      });
      const [lane] = (state.conversations.submit as jest.Mock).mock.calls.at(-1)!;
      expect(lane).toEqual(runtimeLane(state.sessionId, 1));
      const sibling = state.copies.get(laneKey(lane))!.turns.at(-1)!;
      state.emit({ ...sibling, status: 'completed', answerBoundary: 'pi:2' });
      await state.host.quiesce();
      const history = jest.spyOn(state.conversations, 'history');
      await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Follow up' }],
      });
      expect((state.conversations.submit as jest.Mock).mock.calls.at(-1)![0]).toEqual(lane);
      expect(history.mock.calls.map(([read]) => read)).toEqual([lane]);
    } finally {
      await state.host.close();
    }
  });

  test('selecting a message publishes the Session with its new selected leaf', async () => {
    const state = fixture();
    const first = await state.reserve('completed');
    await state.host.initialize();
    try {
      const events: AgentEvent[] = [];
      const observation = await state.host.observeSession(state.sessionId, (event) =>
        events.push(event),
      );
      const session = await state.host.selectMessage({
        sessionId: state.sessionId,
        messageId: first.userMessageId,
      });
      expect(session.activeNodeId).toBe(first.assistantMessageId);
      expect(events).toContainEqual({ type: 'session.updated', session });
      observation.unsubscribe();
      await expect(
        state.host.selectMessage({ sessionId: state.sessionId, messageId: uuid() }),
      ).rejects.toMatchObject({ view: { code: 'MESSAGE_NOT_FOUND' } });
    } finally {
      await state.host.close();
    }
  });

  test('carries selected Skill instructions in the system prompt, including on retry', async () => {
    const skillId = '00000000-0000-4000-8000-000000000123';
    const scope: SkillTurnScope = {
      entries: [
        {
          id: skillId,
          name: 'outline',
          description: 'Outline a document',
          invocation: { modelInvocable: true, userInvocable: true },
          contentHash: 'directory-sha256:abc',
          folderName: 'outline',
          files: ['SKILL.md'],
          limitations: { scripts: [], unavailableTools: [] },
        },
      ],
      readInstructions: async () => 'Use a concise outline.',
      readFile: async () => null,
    };
    const selection = {
      skillId,
      name: 'outline',
      contentHash: 'directory-sha256:abc',
      origin: 'explicit' as const,
    };
    const state = fixture({ skills: { resolve: async () => scope } });
    const ensure = jest.spyOn(state.conversations, 'ensureConversation');
    const failed = await state.reserve('failed', [
      {
        id: 'question',
        type: 'text',
        text: 'Question outline',
        state: 'done',
        skillSelections: [selection],
        skillReferences: [{ type: 'skill', skillId, label: 'outline', offset: 9 }],
      },
    ]);
    await state.host.initialize();
    try {
      await state.host.retryMessage({
        sessionId: state.sessionId,
        messageId: failed.assistantMessageId,
      });
      // Retry rebuilds the working copy; the original selection must configure it again.
      expect(ensure.mock.lastCall?.[0].configuration.initialInstructions).toEqual([
        { key: `skill:${skillId}`, text: expect.stringContaining('Use a concise outline.') },
      ]);
      const [user] = await state.store.listMessages(state.sessionId);
      expect(user.parts[0]).toMatchObject({
        skillSelections: [selection],
        skillReferences: [{ type: 'skill', skillId, label: 'outline', offset: 9 }],
      });
    } finally {
      await state.host.close();
    }
  });

  test('keeps a plugin guide loaded in an earlier turn in the next turn system context', async () => {
    const pluginTool: RuntimeTool = {
      ref: { source: 'mcp', serverId: 'feishu-1', rawToolName: 'fetch-doc' },
      providerName: 'mcp_feishu_fetch_doc',
      displayName: 'Fetch document',
      description: '',
      inputSchema: { type: 'object' },
      approval: 'auto',
      execute: async () => ({ value: null, artifacts: [] }),
    };
    const guide = { pluginId: 'feishu', serverId: 'feishu-1', revision: 5, content: 'Read first.' };
    const state = fixture({
      runtimeTools: { resolve: async () => ({ tools: [pluginTool], pluginGuides: [guide] }) },
    });
    const configure = jest.spyOn(state.conversations, 'configure');
    const turn = await state.reserve();
    turn.parts.push({
      id: 'load',
      type: 'tool',
      toolCallId: 'load',
      toolRef: { source: 'builtin', capabilityId: 'load_workflow' },
      providerName: 'load_workflow',
      displayName: 'load_workflow',
      state: 'output-available',
      input: { workflow_id: 'plugin:feishu-1' },
      output: { value: { status: 'ok', workflow_id: 'plugin:feishu-1' }, artifacts: [] },
    });
    await state.host.initialize();
    try {
      await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Update the same document.' }],
      });
      expect(configure.mock.lastCall?.[1].initialInstructions).toEqual([
        { key: 'workflow:plugin:feishu-1', text: expect.stringContaining('Read first.') },
      ]);
    } finally {
      await state.host.close();
    }
  });

  test('settles completed native results at startup and keeps the idle working copy', async () => {
    const { traces, records } = createTraceRecorder();
    const state = fixture({ traces });
    const turn = await state.reserve();
    await state.store.renameSession(state.sessionId, 'My title');
    await state.host.initialize();
    try {
      expect((await state.store.listMessages(state.sessionId)).at(-1)).toMatchObject({
        status: 'success',
        parts: turn.parts,
      });
      expect(state.steps).toContain('persisted');
      expect(state.conversations.discardConversation).not.toHaveBeenCalled();
      expect(state.copies.has(state.sessionId)).toBe(true);
      expect(await state.store.getSession(state.sessionId)).toMatchObject({ name: 'My title' });
      expect(state.host.getSessionStatus(state.sessionId)).toBeNull();
      expect(
        records.filter((record) => record.name === 'ai.turn_state' && record.revision === 2),
      ).toEqual([
        expect.objectContaining({
          status: 'ok',
          context: {
            sessionId: turn.identity.sessionId,
            turnId: turn.identity.turnId,
            requestId: turn.identity.requestId,
            messageId: turn.assistantMessageId,
          },
          attributes: { 'agent.turn.status': 'completed' },
        }),
      ]);
    } finally {
      await state.host.close();
    }
  });

  test('settles results emitted during stale-copy retirement before accepting new input', async () => {
    const state = fixture();
    const running = await state.reserve('running');
    state.copies.set('deleted-owner', { revision: 0, turns: [] });
    jest.spyOn(state.conversations, 'discardConversation').mockImplementation(async (lane) => {
      state.copies.delete(laneKey(lane));
      state.emit({ ...running, status: 'completed' });
    });
    await state.host.initialize();
    try {
      expect(state.conversations.discardConversation).toHaveBeenCalledWith(
        runtimeLane('deleted-owner'),
      );
      expect((await state.store.listMessages(state.sessionId)).at(-1)?.status).toBe('success');
      const submitted = await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Continue after rebuilding' }],
      });
      expect(state.host.getSessionStatus(state.sessionId)).toEqual({
        turnId: submitted.turnId,
        status: 'running',
      });
    } finally {
      await state.host.close();
    }
  });

  test('retains unfinished work across ordinary close without marking it interrupted or aborting', async () => {
    const state = fixture();
    await state.reserve('running');
    await state.host.initialize();
    expect(await state.store.listUnsettledAssistantMessages()).toHaveLength(1);
    await Promise.all([state.host.close(), state.host.close()]);
    expect(state.conversations.close).toHaveBeenCalledTimes(1);
    expect(state.conversations.abort).not.toHaveBeenCalled();
  });

  test('recovers completed parts and a deferred tool result when the native turn is lost', async () => {
    const state = fixture();
    const running = await state.reserve('running');
    const { assistantMessageId: messageId } = running;
    const { sessionId } = state;
    const output = { value: 'result'.repeat(6_000), artifacts: [] };
    const toolCallId = 'call-1';
    const text = 'Recoverable answer';
    const storedParts = state.raw.prepare(
      'SELECT id, seq, type, payload FROM agent_session_message_part WHERE message_id = ? ORDER BY seq',
    );
    const search = state.raw.prepare(
      `SELECT message.id, message.searchable_text FROM agent_session_message AS message
       JOIN agent_session_message_fts ON message.fts_rowid = agent_session_message_fts.rowid
       WHERE agent_session_message_fts.searchable_text LIKE ?`,
    );
    const activity = state.raw.prepare('SELECT last_activity_at FROM agent_session WHERE id = ?');
    const reservedActivity = activity.get(sessionId);

    state.emit({ ...running, parts: [] });
    await state.host.initialize();
    try {
      state.emit({
        ...running,
        parts: [
          { id: 'reasoning-0', type: 'reasoning', text: 'Completed reasoning', state: 'done' },
          { id: 'text-1', type: 'text', text, state: 'done' },
          {
            id: 'tool-1',
            type: 'tool',
            toolCallId,
            providerName: 'run_js',
            displayName: 'Run JS',
            toolRef: { source: 'builtin', capabilityId: 'run_js' },
            state: 'output-available',
            output,
          },
          { id: 'text-2', type: 'text', text: 'Draft token', state: 'streaming' },
        ],
      });
      await settle();
      expect(search.all('%recoverable%')).toEqual([]);
      expect(state.steps).not.toContain('persisted');
    } finally {
      await state.host.close();
    }

    const saved = storedParts.all(messageId) as { id: string; payload: string }[];
    state.copies.clear();
    const restarted = new DurableAgentHost(
      state.store,
      state.ports,
      state.background,
      state.conversations,
    );
    try {
      await restarted.initialize();
      expect(await state.store.getMessage(sessionId, messageId)).toMatchObject({
        status: 'interrupted',
        parts: [
          { id: 'reasoning-0', type: 'reasoning', text: 'Completed reasoning', state: 'done' },
          { id: 'text-1', type: 'text', text, state: 'done' },
          { id: 'tool-1', type: 'dynamic-tool', state: 'output-available' },
          { type: 'data-error', data: { code: 'INTERRUPTED' } },
        ],
      });
      expect(saved).toHaveLength(3);
      const storedTool = saved[2]!;
      expect(JSON.parse(storedTool.payload)).toMatchObject({
        id: 'tool-1',
        output: {
          $deferredToolResult: { sessionId, messageId, toolCallId, partId: storedTool.id },
        },
      });
      expect(storedParts.all(messageId).slice(0, saved.length)).toEqual(saved);
      await expect(
        restarted.readToolOutput({ sessionId, messageId, toolCallId, partId: storedTool.id }),
      ).resolves.toEqual({ output });
      expect(search.all('%recoverable%')).toEqual([{ id: messageId, searchable_text: text }]);
      expect(activity.get(sessionId)).toEqual(reservedActivity);
      expect(state.steps.filter((step) => step === 'persisted')).toHaveLength(1);
    } finally {
      await restarted.close();
    }
  });

  test('an unadmitted reservation becomes interrupted and a missing Cherry owner never reappears', async () => {
    const state = fixture();
    const { assistantMessageId } = await state.reserve();
    const reservedAt = Date.parse(
      (await state.store.getMessage(state.sessionId, assistantMessageId))!.createdAt,
    );
    const finalize = jest.spyOn(state.store, 'finalizeAssistantMessage');
    state.copies.clear();
    state.copies.set('deleted-owner', { revision: 0, turns: [] });
    const now = jest.spyOn(Date, 'now').mockReturnValue(reservedAt + 60_000);
    await state.host.initialize();
    now.mockRestore();
    try {
      expect((await state.store.listMessages(state.sessionId)).at(-1)?.status).toBe('interrupted');
      // Administrative recovery keeps the reservation's activity time.
      expect(finalize).toHaveBeenCalledWith(
        expect.objectContaining({
          runtimeStats: {
            runtimeTiming: { startedAt: reservedAt, completedAt: reservedAt, spans: [] },
          },
        }),
      );
      expect(await state.store.getSession('deleted-owner')).toBeNull();
      expect(state.conversations.discardConversation).toHaveBeenCalledWith(
        runtimeLane('deleted-owner'),
      );
    } finally {
      await state.host.close();
    }
  });

  test('publishes a terminal event only after the complete assistant row commits', async () => {
    const { traces, records } = createTraceRecorder();
    const state = fixture({ traces });
    const running = await state.reserve('running');
    await state.host.initialize();
    const statuses: Promise<string | undefined>[] = [];
    const events: AgentEvent[] = [];
    await state.host.observeSession(state.sessionId, (event) => {
      events.push(event);
      if (event.type === 'message.finalized')
        statuses.push(
          state.store.listMessages(state.sessionId).then((messages) => messages.at(-1)?.status),
        );
    });
    state.emit({ ...running, status: 'completed' });
    await state.host.quiesce();
    expect(await Promise.all(statuses)).toEqual(['success']);
    expect(
      (await state.store.getMessage(state.sessionId, running.assistantMessageId))?.parts,
    ).toEqual(running.parts);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'message.finalized',
        message: expect.objectContaining({
          parts: [
            { id: 'reasoning', type: 'reasoning', text: '', hasText: true, state: 'done' },
            { id: 'answer', type: 'text', text: 'Answer', state: 'done' },
          ],
        }),
      }),
    );
    expect(
      records.filter(
        (record) =>
          record.name === 'ai.turn_state' &&
          record.revision === 2 &&
          record.attributes['agent.turn.status'] === 'completed',
      ),
    ).toHaveLength(1);
    await state.host.close();
  });

  test('a settlement OOM clears the prepared request and releases its execution lease', async () => {
    const protection = executionProtection();
    const state = fixture({ executionLease: protection.acquire });
    await state.reserve('completed');
    await state.host.initialize();
    try {
      const assistantMessageId = uuid();
      await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId,
        parts: [{ type: 'text', text: 'Continue' }],
      });
      const turn = state.copies.get(state.sessionId)!.turns.at(-1)!;
      const prepared = state.host['prepared'];
      expect([...prepared.values()].map(({ sessionId }) => sessionId)).toContain(state.sessionId);
      expect(protection.lease.release).not.toHaveBeenCalled();

      const finalize = jest
        .spyOn(state.store, 'finalizeAssistantMessage')
        .mockRejectedValueOnce(new Error('SQLITE_NOMEM'));
      completeAfterApproval(state, { ...turn, answerBoundary: 'pi:3' });
      await settle();

      expect(finalize).toHaveBeenCalledTimes(1);
      expect(state.host['approvalWaits'].size).toBe(0);
      await expect(state.host.observeSession(state.sessionId, () => {})).rejects.toMatchObject({
        view: { code: 'SESSION_RECOVERY_FAILED', retryable: false },
      });
      expect([...prepared.values()].map(({ sessionId }) => sessionId)).not.toContain(
        state.sessionId,
      );
      expect(protection.lease.release).toHaveBeenCalledTimes(1);
      expect(protection.lease.release).toHaveBeenCalledWith();
      expect((await state.store.getMessage(state.sessionId, assistantMessageId))?.status).toBe(
        'pending',
      );
    } finally {
      await state.host.close();
    }
  });

  test('a failing post-commit observer cannot undo a recovered text reply', async () => {
    const state = fixture();
    const turn = await state.reserve('completed');
    const observer = jest.fn(() => {
      throw new Error('Observer unavailable');
    });
    const unsubscribe = subscribeDataApiChanges(observer);
    try {
      await state.host.initialize();
      expect(observer).toHaveBeenCalledWith(expect.arrayContaining(['/agent-sessions']));
      expect((await state.store.getMessage(state.sessionId, turn.assistantMessageId))?.status).toBe(
        'success',
      );
    } finally {
      unsubscribe();
      await state.host.close();
    }
  });

  test('a failed terminal write leaves a recoverable pending row and blocks premature completion', async () => {
    const { traces, records } = createTraceRecorder();
    const state = fixture({ traces });
    const running = await state.reserve('running');
    await state.host.initialize();
    const events: AgentEvent[] = [];
    await state.host.observeSession(state.sessionId, (event) => events.push(event));
    jest
      .spyOn(state.store, 'finalizeAssistantMessage')
      .mockRejectedValueOnce(Object.assign(new Error('disk full'), { code: 'SQLITE_FULL' }));
    state.emit({ ...running, status: 'completed' });
    await state.host.quiesce();
    expect(events.filter((event) => event.type === 'message.finalized')).toHaveLength(1);
    expect((await state.store.listMessages(state.sessionId)).at(-1)?.status).toBe('success');
    expect(state.copies.has(state.sessionId)).toBe(true);
    const writes = records.filter(
      (record) => record.name === 'ai.settlement' && record.revision === 2,
    );
    expect(writes.map((record) => record.status)).toEqual(['error', 'ok']);
    expect(writes[0]).toMatchObject({
      context: {
        sessionId: running.identity.sessionId,
        turnId: running.identity.turnId,
        requestId: running.identity.requestId,
        messageId: running.assistantMessageId,
      },
      attributes: { 'error.code': 'SQLITE_FULL' },
    });
    expect(JSON.stringify(writes)).not.toContain('disk full');
    expect(
      records.filter(
        (record) =>
          record.name === 'ai.turn_state' &&
          record.revision === 2 &&
          record.attributes['agent.turn.status'] === 'completed',
      ),
    ).toHaveLength(1);
    await state.host.close();
  });

  test('a new fork names itself from its first accepted input and leading answer only once', async () => {
    const naming = {
      drain: async () => {},
      maybeRenameFromFirstUserMessage: jest.fn(async () => null),
      maybeRenameFromConversationSummary: jest.fn(async () => null),
    };
    const state = fixture({ naming: () => naming });
    const source = await state.reserve();
    await state.host.initialize();
    try {
      const fork = await state.host.forkSession({
        sessionId: state.sessionId,
        fromMessageId: source.assistantMessageId,
        name: 'Branch - Original',
      });
      const send = (text: string) =>
        state.host.submitMessage({
          sessionId: fork.id,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text }],
        });
      const finish = async (assistantMessageId: string) => {
        const turn = [...state.copies.values()]
          .flatMap(({ turns }) => turns)
          .find((candidate) => candidate.assistantMessageId === assistantMessageId)!;
        state.emit({
          ...turn,
          status: 'completed',
          answerBoundary: 'pi:done',
          updatedAt: turn.updatedAt + 1,
          parts: [{ id: 'answer', type: 'text', text: 'Branch answer', state: 'done' }],
        });
        await settle();
      };
      jest
        .spyOn(state.store, 'reserveSubmission')
        .mockRejectedValueOnce(new Error('write rejected'));
      await expect(send('Rejected input')).rejects.toBeDefined();
      expect(naming.maybeRenameFromFirstUserMessage).not.toHaveBeenCalled();
      const first = await send('First branch question');
      expect(naming.maybeRenameFromFirstUserMessage).toHaveBeenCalledWith(
        fork.id,
        expect.arrayContaining([expect.objectContaining({ text: 'First branch question' })]),
        true,
      );
      await finish(first.assistantMessageId);
      expect(naming.maybeRenameFromConversationSummary).toHaveBeenCalledTimes(1);
      expect(naming.maybeRenameFromConversationSummary).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: fork.id,
          userParts: expect.arrayContaining([
            expect.objectContaining({ text: 'First branch question' }),
          ]),
        }),
      );
      const next = await send('Follow-up');
      await finish(next.assistantMessageId);
      expect(naming.maybeRenameFromFirstUserMessage).toHaveBeenCalledTimes(1);
      expect(naming.maybeRenameFromConversationSummary).toHaveBeenCalledTimes(1);
    } finally {
      await state.host.close();
    }
  });

  test('preserves first-turn conversation summary auto-naming after respondApproval refreshes prepared plan', async () => {
    const naming = {
      drain: async () => {},
      maybeRenameFromFirstUserMessage: jest.fn(async () => null),
      maybeRenameFromConversationSummary: jest.fn(async () => null),
    };
    const state = fixture({
      naming: () => naming,
      tools: {
        getTools: async () => [
          {
            ref: { source: 'builtin', capabilityId: 'echo_tool' },
            providerName: 'echo_tool',
            displayName: 'Echo',
            description: 'Echo.',
            inputSchema: { type: 'object' },
            approval: 'ask',
            execute: async () => ({ value: null, artifacts: [] }),
          },
        ],
      },
    });
    state.conversations.respondApproval = jest.fn(async () => true);
    await state.host.initialize();
    let observation: Awaited<ReturnType<typeof state.host.observeSession>> | undefined;
    try {
      await state.host.startSession({
        sessionId: state.sessionId,
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'First question in session' }],
      });
      observation = await state.host.observeSession(state.sessionId, () => undefined);
      const turn = state.copies.get(state.sessionId)!.turns.at(-1)!;
      const approval: RuntimePendingApproval = {
        id: 'pi:10:echo',
        turnId: turn.identity.turnId,
        requestId: turn.identity.requestId,
        toolCallId: 'echo-call',
        toolRef: { source: 'builtin', capabilityId: 'echo_tool' },
        providerName: 'echo_tool',
        displayName: 'Echo',
        input: {},
        requestedAt: 123,
      };
      state.listeners.get(state.sessionId)?.({ type: 'approvals.updated', approvals: [approval] });
      await state.host.respondApproval({
        sessionId: state.sessionId,
        turnId: turn.identity.turnId,
        approvalId: approval.id,
        decision: 'approve',
      });
      await state
        .execution()!
        .resolveTool(
          turn.identity,
          { source: 'builtin', capabilityId: 'echo_tool' },
          new AbortController().signal,
        );
      state.emit({
        ...turn,
        status: 'completed',
        answerBoundary: 'pi:done',
        updatedAt: turn.updatedAt + 1,
        parts: [{ id: 'answer', type: 'text', text: 'First answer', state: 'done' }],
      });
      await settle();
      expect(naming.maybeRenameFromConversationSummary).toHaveBeenCalledTimes(1);
    } finally {
      await observation?.unsubscribe();
      await state.host.close();
    }
  });

  test('manually renaming a new fork cancels its first-input naming trigger', async () => {
    const naming = {
      drain: async () => {},
      maybeRenameFromFirstUserMessage: jest.fn(async () => null),
      maybeRenameFromConversationSummary: jest.fn(async () => null),
    };
    const state = fixture({ naming: () => naming });
    const source = await state.reserve();
    await state.host.initialize();
    try {
      const fork = await state.host.forkSession({
        sessionId: state.sessionId,
        fromMessageId: source.assistantMessageId,
      });
      await state.host.renameSession({ sessionId: fork.id, name: 'My branch' });
      await state.host.submitMessage({
        sessionId: fork.id,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'New question' }],
      });
      expect((await state.store.getSession(fork.id))?.name).toBe('My branch');
      expect(naming.maybeRenameFromFirstUserMessage).not.toHaveBeenCalled();
    } finally {
      await state.host.close();
    }
  });

  test('application trash refuses an active session without aborting its work', async () => {
    const state = fixture();
    await state.reserve('running');
    await state.host.initialize();
    try {
      const session = await state.store.getSession(state.sessionId);
      await expect(
        state.host.trashSessionForTool(
          state.sessionId,
          { updatedAt: Date.parse(session!.updatedAt), hasForks: false },
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ view: { code: 'SESSION_BUSY' } });
      expect(state.conversations.abort).not.toHaveBeenCalled();
      expect(await state.store.getSession(state.sessionId)).not.toBeNull();
    } finally {
      await state.host.close();
    }
  });

  test('application trash retires an idle session after checking its saved version', async () => {
    const onSessionDeleted = jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined);
    const state = fixture({ onSessionDeleted });
    await state.reserve();
    await state.host.initialize();
    try {
      const session = await state.store.getSession(state.sessionId);
      const updatedAt = Date.parse(session!.updatedAt);
      const signal = new AbortController().signal;
      await expect(
        state.host.trashSessionForTool(
          state.sessionId,
          { updatedAt: updatedAt - 1, hasForks: false },
          signal,
        ),
      ).rejects.toMatchObject({ view: { code: 'MESSAGE_CONFLICT' } });
      await state.host.trashSessionForTool(state.sessionId, { updatedAt, hasForks: false }, signal);
      expect(await state.store.getSession(state.sessionId)).toBeNull();
      expect(onSessionDeleted).toHaveBeenCalledWith(state.sessionId);
    } finally {
      await state.host.close();
    }
  });

  test('deleting a source moves it to trash while an independent fork remains readable', async () => {
    const state = fixture();
    const turn = await state.reserve();
    await state.host.initialize();
    try {
      const fork = await state.host.forkSession({
        sessionId: state.sessionId,
        fromMessageId: turn.assistantMessageId,
      });
      await state.host.deleteSession({ sessionId: state.sessionId });
      expect(await state.store.getSession(state.sessionId)).toBeNull();
      expect(await state.store.listMessages(state.sessionId)).toEqual([]);
      expect(
        state.raw.prepare('SELECT deleted_at FROM agent_session WHERE id = ?').get(state.sessionId),
      ).toEqual({ deleted_at: expect.any(Number) });
      expect((await state.store.listMessages(fork.id)).at(-1)?.parts).toEqual(
        turn.parts.map((part) => ({ ...part, id: expect.any(String) })),
      );
    } finally {
      await state.host.close();
    }
  });

  test('withQuiescedAgent aborts live sessions for the Agent and notifies onSessionDeleted for trashed sessions', async () => {
    const onSessionDeleted = jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined);
    const state = fixture({ onSessionDeleted });
    await state.reserve('running');
    await state.host.initialize();
    try {
      const result = await state.host.withQuiescedAgent(state.agentId, async () => {
        const now = Date.now();
        state.raw.prepare('UPDATE agent SET deleted_at = ? WHERE id = ?').run(now, state.agentId);
        state.raw
          .prepare('UPDATE agent_session SET deleted_at = ?, trashed_with = ? WHERE id = ?')
          .run(now, state.agentId, state.sessionId);
        return { result: { deleted: true as const }, trashedSessionIds: [state.sessionId] };
      });
      expect(result).toEqual({ deleted: true });
      expect(state.conversations.abort).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: state.sessionId }),
      );
      expect(state.conversations.discardConversation).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: state.sessionId }),
      );
      expect(onSessionDeleted).toHaveBeenCalledTimes(1);
      expect(onSessionDeleted).toHaveBeenCalledWith(state.sessionId);
      expect(state.host.getSessionStatus(state.sessionId)).toBeNull();
    } finally {
      await state.host.close();
    }
  });

  test('deleteSession reconciles a completed Pi turn whose earlier settlement failed before trashing', async () => {
    const state = fixture();
    const turn = await state.reserve('running');
    await state.host.initialize();
    const finalize = failBothSettlementWrites(state);
    try {
      const wait = completeAfterApproval(state, {
        ...turn,
        parts: [{ id: 'done-1', type: 'text', text: 'Complete recovered answer', state: 'done' }],
      });
      await settle();
      expect(finalize).toHaveBeenCalledTimes(2);
      expect((await state.store.getMessage(state.sessionId, turn.assistantMessageId))?.status).toBe(
        'pending',
      );
      expect(state.host.getSessionStatus(state.sessionId)).toBeNull();

      await state.host.deleteSession({ sessionId: state.sessionId });
      expect(state.host['approvalWaits'].size).toBe(0);
      expect(finalize).toHaveBeenCalledTimes(3);
      expect(finalize.mock.calls[2]![0].runtimeStats.runtimeTiming.spans).toEqual([wait]);
      expect(
        state.raw
          .prepare('SELECT status FROM agent_session_message WHERE id = ?')
          .get(turn.assistantMessageId),
      ).toEqual({ status: 'success' });
    } finally {
      finalize.mockRestore();
      await state.host.close();
    }
  });

  test('withQuiescedAgent removes torn-down live observers so a failed delete can re-subscribe', async () => {
    const state = fixture();
    await state.reserve('completed');
    await state.host.initialize();
    const observation = await state.host.observeSession(state.sessionId, () => {});
    try {
      await expect(
        state.host.withQuiescedAgent(state.agentId, async () => {
          throw new Error('simulated db rollback');
        }),
      ).rejects.toThrow('simulated db rollback');

      const internals = state.host as unknown as { live: Map<string, unknown> };
      expect(internals.live.size).toBe(0);

      const submitted = await state.host.submitMessage({
        sessionId: state.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Continue after rollback' }],
      });
      expect(submitted.turnId).toBeTruthy();
      expect(internals.live.size).toBe(1);
    } finally {
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('withQuiescedAgent checks all session locks before tearing down any session', async () => {
    const state = fixture();
    await state.reserve('completed');
    const secondSessionId = uuid();
    state.raw
      .prepare(
        'INSERT INTO agent_session (id, agent_id, name, is_name_manually_edited, last_activity_at, created_at, updated_at) VALUES (?, ?, ?, 0, 1, 1, 1)',
      )
      .run(secondSessionId, state.agentId, 'Second');
    await state.host.initialize();
    const observation = await state.host.observeSession(state.sessionId, () => {});
    const internals = state.host as unknown as {
      deleting: Set<string>;
      live: Map<string, unknown>;
    };
    internals.deleting.add(secondSessionId);
    try {
      await expect(
        state.host.withQuiescedAgent(state.agentId, async () => ({
          result: undefined,
          trashedSessionIds: [],
        })),
      ).rejects.toMatchObject({ view: { code: 'SESSION_BUSY' } });
      expect(internals.live.size).toBe(1);
      expect(state.conversations.abort).not.toHaveBeenCalled();
    } finally {
      internals.deleting.delete(secondSessionId);
      observation.unsubscribe();
      await state.host.close();
    }
  });

  test('withQuiescedAgent rejects while the host is not accepting and does not run the operation', async () => {
    const state = fixture();
    await state.reserve('completed');
    const operation = jest.fn(async () => ({ result: { deleted: true }, trashedSessionIds: [] }));
    await expect(state.host.withQuiescedAgent(state.agentId, operation)).rejects.toMatchObject({
      view: { code: 'EXECUTION_UNAVAILABLE' },
    });
    expect(operation).not.toHaveBeenCalled();
  });

  test('deleteSession clears old listeners before async detach so a restored observer survives', async () => {
    const state = fixture();
    await state.reserve('completed');
    await state.host.initialize();
    const oldListener = jest.fn();
    const oldObservation = await state.host.observeSession(state.sessionId, oldListener);
    let releaseDetach!: () => void;
    const detachBlocked = new Promise<void>((resolve) => {
      releaseDetach = resolve;
    });
    const discard = state.conversations.discardConversation as jest.Mock;
    discard.mockImplementationOnce(async () => {
      await detachBlocked;
    });
    try {
      const deleting = state.host.deleteSession({ sessionId: state.sessionId });
      await settle();

      // Simulate restoring the trashed session and re-observing while detach is still in flight.
      state.raw
        .prepare('UPDATE agent_session SET deleted_at = NULL WHERE id = ?')
        .run(state.sessionId);
      const newListener = jest.fn();
      const newObservation = await state.host.observeSession(state.sessionId, newListener);

      releaseDetach();
      await deleting;

      const internals = state.host as unknown as {
        listeners: Map<string, Set<unknown>>;
      };
      expect(internals.listeners.get(state.sessionId)?.has(newListener)).toBe(true);
      expect(internals.listeners.get(state.sessionId)?.has(oldListener)).toBe(false);
      newObservation.unsubscribe();
    } finally {
      oldObservation.unsubscribe();
      await state.host.close();
    }
  });

  test('startSession cleans up startingAgentSessions when admit throws synchronously', async () => {
    const state = fixture();
    await state.host.initialize();
    const thaw = storageMutationGate.freeze();
    try {
      expect(() =>
        state.host.startSession({
          agentId: state.agentId,
          sessionId: uuid(),
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Blocked during backup' }],
        }),
      ).toThrow();
      const internals = state.host as unknown as {
        startingAgentSessions: Map<string, Set<string>>;
      };
      expect(internals.startingAgentSessions.size).toBe(0);
    } finally {
      thaw();
      await state.host.close();
    }
  });

  test('deleteSession notifies onSessionDeleted best-effort only after deleting an existing session', async () => {
    const onSessionDeleted = jest
      .fn<Promise<void>, [string]>()
      .mockRejectedValueOnce(new Error('cleanup failed'))
      .mockResolvedValueOnce(undefined);
    const state = fixture({ onSessionDeleted });
    await state.reserve();
    await state.host.initialize();
    try {
      await expect(
        state.host.deleteSession({ sessionId: state.sessionId }),
      ).resolves.toBeUndefined();
      expect(onSessionDeleted).toHaveBeenCalledTimes(1);
      expect(onSessionDeleted).toHaveBeenCalledWith(state.sessionId);

      await expect(state.host.deleteSession({ sessionId: state.sessionId })).rejects.toMatchObject({
        view: { code: 'SESSION_NOT_FOUND' },
      });
      expect(onSessionDeleted).toHaveBeenCalledTimes(1);
    } finally {
      await state.host.close();
    }
  });

  test('a transcript deletion invalidates a leftover working copy even if cleanup never ran', async () => {
    const state = fixture();
    const turn = await state.reserve();
    await state.store.finalizeAssistantMessage({
      assistantMessageId: turn.assistantMessageId,
      status: 'success',
      parts: [],
      usage: null,
      error: null,
      contextCheckpoint: null,
      runtimeStats: { runtimeTiming: { startedAt: 20, completedAt: 30, spans: [] } },
    });
    await state.store.deleteTurn({ sessionId: state.sessionId, turnId: turn.identity.turnId });
    await state.host.initialize();
    try {
      expect(state.conversations.discardConversation).toHaveBeenCalledWith(
        runtimeLane(state.sessionId),
      );
      expect(await state.store.listMessages(state.sessionId)).toEqual([]);
    } finally {
      await state.host.close();
    }
  });
});

describe('quoted requests through durable execution', () => {
  const fields = {
    quotes: [
      {
        id: 'quote',
        sourceMessageId: '00000000-0000-7000-8000-000000000001',
        text: 'Immutable source snapshot',
      },
    ] as [{ id: string; sourceMessageId: string; text: string }],
    quoteAuthor: { role: 'assistant' as const, name: 'Original author' },
  };
  test('recovered image tool preparation keeps the stored snapshot without a source lookup', async () => {
    const prepare = jest.fn(async () => ({
      settings: { mode: 'generate' as const, paramValues: {} },
      execute: async () => [],
    }));
    const fileId = uuid();
    const state = fixture({
      imageGeneration: { prepare },
      files: {
        resolveAvailable: async () =>
          new Map([
            [
              fileId,
              {
                fileEntryId: fileId,
                name: 'image.png',
                mediaType: 'image/png',
                size: 10,
                revision: 1,
              },
            ],
          ]),
        readAsBytes: async () => undefined,
        readAsDataUrl: async () => undefined,
        readDocumentText: async () => undefined,
        readImageText: async () => undefined,
      },
    });
    const turn = await state.reserve('running', [
      { id: 'p', type: 'text', state: 'done', text: '', ...fields },
      {
        id: 'f',
        type: 'file',
        purpose: 'input-attachment',
        fileEntryId: fileId,
        filename: 'image.png',
        mediaType: 'image/png',
      },
    ]);
    await state.host.initialize();
    try {
      await state
        .execution()!
        .resolveTool(
          turn.identity,
          { source: 'builtin', capabilityId: 'image_generation' },
          new AbortController().signal,
        );
      expect(prepare).toHaveBeenCalledWith(
        expect.objectContaining({
          parts: [
            expect.objectContaining({ ...fields, text: '' }),
            expect.objectContaining({ type: 'file', fileEntryId: fileId }),
          ],
        }),
      );
    } finally {
      await state.host.close();
    }
  });

  test.each(['failed', 'completed'] as const)(
    'retry/answer-with from a %s question keeps a snapshot whose source is gone',
    async (status) => {
      const state = fixture();
      const previous = await state.reserve(status, [
        { id: 'p', type: 'text', state: 'done', text: 'Explain', ...fields },
      ]);
      await state.host.initialize();
      try {
        await state.host.retryMessage({
          sessionId: state.sessionId,
          messageId: previous.assistantMessageId,
          modelId: createUniqueModelId('provider', 'second-model'),
        });
        const request = jest.mocked(state.conversations.submit).mock.calls.at(-1)![1];
        expect(request.input).toEqual([
          {
            type: 'text',
            text: expect.stringContaining('> Immutable source snapshot\n\nExplain'),
          },
        ]);
        expect(JSON.stringify(request.input).match(/> Immutable source snapshot/g)).toHaveLength(1);
        expect(request.metadata.userParts).toEqual([expect.objectContaining(fields)]);
      } finally {
        await state.host.close();
      }
    },
  );
  test('new and queued admission preserve original metadata and reject foreign sources before reservation', async () => {
    const state = fixture();
    const source = await state.reserve('completed');
    const configure = jest.spyOn(state.conversations, 'configure');
    jest
      .spyOn(state.conversations, 'configuration')
      .mockImplementation(async () => configure.mock.calls.at(-1)?.[1] ?? configuration);
    await state.host.initialize();
    try {
      const quoted = {
        ...fields,
        quotes: [
          { ...fields.quotes[0], sourceMessageId: source.assistantMessageId },
        ] as typeof fields.quotes,
      };
      for (let index = 0; index < 2; index++) {
        await state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: `Follow-up ${index}`, ...quoted }],
        });
      }
      const requests = jest.mocked(state.conversations.submit).mock.calls.map((call) => call[1]);
      expect(requests).toHaveLength(2);
      for (const request of requests) {
        expect(request.metadata.userParts).toEqual([expect.objectContaining(quoted)]);
        expect(JSON.stringify(request.input).match(/> Immutable source snapshot/g)).toHaveLength(1);
      }
      await expect(
        state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'foreign', ...fields }],
        }),
      ).rejects.toThrow();
      expect(jest.mocked(state.conversations.submit)).toHaveBeenCalledTimes(2);
      await expect(
        state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [
            {
              type: 'text',
              text: 'A valid first source must not hide a foreign second source',
              ...quoted,
              quotes: [...quoted.quotes, { ...fields.quotes[0], id: 'foreign-second' }],
            },
          ],
        }),
      ).rejects.toThrow();
      expect(jest.mocked(state.conversations.submit)).toHaveBeenCalledTimes(2);
      expect(() =>
        state.host.startSession({
          agentId: state.agentId,
          sessionId: uuid(),
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'foreign', ...fields }],
        }),
      ).toThrow();
    } finally {
      await state.host.close();
    }
  });

  test('observes and resumes execution via getAgentOwner when neither Agent nor Session has a configured model', async () => {
    let expectedAgentId: string | undefined;
    const state = fixture({
      agents: {
        getAgent: async () => {
          throw new AgentProtocolError({
            code: 'AGENT_MODEL_NOT_CONFIGURED',
            message: 'No model configured',
            retryable: false,
          });
        },
        getAgentOwner: async (id) => (id === expectedAgentId ? { id, name: 'Agent' } : null),
      },
    });
    expectedAgentId = state.agentId;
    const running = await state.reserve('running');
    await state.host.initialize();
    try {
      const observation = await state.host.observeSession(state.sessionId, () => {});
      expect(observation.snapshot.agent).toEqual({ id: state.agentId, name: 'Agent' });
      await expect(
        state.execution()!.assertExecutionAllowed(running.identity, new AbortController().signal),
      ).resolves.toBeUndefined();
    } finally {
      await state.host.close();
    }
  });

  test('submitMessage on a native conversation rejects unavailable or unreadable selected Skills before submitting', async () => {
    const skillS = '00000000-0000-4000-8000-000000000144';
    const skillMissing = '00000000-0000-4000-8000-000000000145';
    const scope: SkillTurnScope = {
      entries: [
        {
          id: skillS,
          name: 'skill-s',
          description: 'Skill S',
          invocation: { modelInvocable: true, userInvocable: true },
          contentHash: 'hash-s-v1',
          folderName: 'skill-s',
          files: ['SKILL.md'],
          limitations: { scripts: [], unavailableTools: [] },
        },
      ],
      readInstructions: async () => null,
      readFile: async () => null,
    };
    const state = fixture({ skills: { resolve: jest.fn(async () => scope) } });
    await state.reserve('completed');
    const loadRuntimeTurnContext = jest.spyOn(state.store, 'loadRuntimeTurnContext');
    await state.host.initialize();
    try {
      await expect(
        state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          skillIds: [skillS],
          parts: [
            {
              type: 'text',
              text: 'skill-s run',
              skillReferences: [{ type: 'skill', skillId: skillS, label: 'skill-s', offset: 0 }],
            },
          ],
        }),
      ).rejects.toMatchObject({ view: { code: 'EXECUTION_UNAVAILABLE' } });
      await expect(
        state.host.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          skillIds: [skillMissing],
          parts: [
            {
              type: 'text',
              text: 'missing-skill run',
              skillReferences: [
                { type: 'skill', skillId: skillMissing, label: 'missing-skill', offset: 0 },
              ],
            },
          ],
        }),
      ).rejects.toMatchObject({ view: { code: 'CAPABILITY_UNSUPPORTED' } });
      expect(loadRuntimeTurnContext).not.toHaveBeenCalled();
      expect(state.conversations.submit).not.toHaveBeenCalled();
    } finally {
      await state.host.close();
    }
  });

  test('treats transient runtimeTools.resolve errors as RuntimeToolDiscoveryError during recovery while still failing new submissions', async () => {
    const mcpRef = { source: 'mcp' as const, serverId: 'srv-db', rawToolName: 'query' };
    const mcpTool: RuntimeTool = {
      ref: mcpRef,
      providerName: 'mcp_srv_query',
      displayName: 'Query',
      description: 'Query external records.',
      inputSchema: { type: 'object' },
      approval: 'ask',
      execute: async () => ({ value: 'ok', artifacts: [] }),
    };
    const echoTool: RuntimeTool = {
      ref: { source: 'builtin', capabilityId: 'echo_tool' },
      providerName: 'echo_tool',
      displayName: 'Echo',
      description: 'Echo.',
      inputSchema: { type: 'object' },
      approval: 'auto',
      execute: async () => ({ value: 'echo', artifacts: [] }),
    };
    let failRuntimeTools = false;
    const state = fixture({
      tools: { getTools: async () => [echoTool] },
      runtimeTools: {
        resolve: async () => {
          if (failRuntimeTools) throw new Error('SQLite busy reading mcp_servers');
          return { tools: [mcpTool], pluginGuides: [], unavailableServerIds: [] };
        },
      },
    });
    await state.host.initialize();
    const signal = new AbortController().signal;
    try {
      await state.host.startSession({
        sessionId: state.sessionId,
        agentId: state.agentId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Run MCP call' }],
      });
    } finally {
      await state.host.close();
    }

    failRuntimeTools = true;
    let restartedExecution: RuntimeExecutionPorts | undefined;
    const baseInit = state.conversations.initialize;
    state.conversations.initialize = jest.fn(async (database, ports) => {
      restartedExecution = ports;
      return baseInit(database, ports);
    });
    const restartedHost = new DurableAgentHost(
      state.store,
      state.ports,
      state.background,
      state.conversations,
    );
    await restartedHost.initialize();
    let restartedObs: Awaited<ReturnType<typeof restartedHost.observeSession>> | undefined;
    try {
      restartedObs = await restartedHost.observeSession(state.sessionId, () => undefined);
      const turn = state.copies.get(state.sessionId)!.turns.at(-1)!;

      // Built-in tools remain resolvable during transient configured-tool DB outage on reopen.
      await expect(
        restartedExecution!.resolveTool(turn.identity, echoTool.ref, signal),
      ).resolves.toMatchObject({ providerName: 'echo_tool' });

      // Parked MCP tools & load_workflow surface RuntimeToolDiscoveryError so parked approvals stay alive.
      const mcpError = await restartedExecution!
        .resolveTool(turn.identity, mcpRef, signal)
        .catch((caught: unknown) => caught);
      expect(mcpError).toBeInstanceOf(RuntimeToolDiscoveryError);

      // Once runtimeTools recovers, the next resolveTool immediately rebuilds and returns the MCP tool.
      failRuntimeTools = false;
      await expect(
        restartedExecution!.resolveTool(turn.identity, mcpRef, signal),
      ).resolves.toMatchObject({ providerName: 'mcp_srv_query' });

      // Strict new submissions (!recovering) still reject upfront when runtimeTools fails.
      state.emit({
        ...turn,
        status: 'completed',
        parts: [{ id: 'done-1', type: 'text', text: 'Done.', state: 'done' }],
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      failRuntimeTools = true;
      await expect(
        restartedHost.submitMessage({
          sessionId: state.sessionId,
          userMessageId: uuid(),
          assistantMessageId: uuid(),
          parts: [{ type: 'text', text: 'Next message' }],
        }),
      ).rejects.toMatchObject({ view: { code: 'EXECUTION_UNAVAILABLE' } });
    } finally {
      await restartedObs?.unsubscribe();
      await restartedHost.close();
    }
  });

  test('deduplicates steered queued assistant message.created across repeated queued frames and emits once promoted', async () => {
    const f = fixture();
    const running = await f.reserve('running');
    const reserved = await f.store.reserveSubmission({
      sessionId: f.sessionId,
      userMessageId: uuid(),
      assistantMessageId: uuid(),
      userParts: [{ id: 'guided', type: 'text', text: 'Guided', state: 'done' }],
      modelId: inferenceSnapshot.model.uniqueModelId,
      inferenceSnapshot,
    });
    const guided: RuntimeDurableTurn = {
      ...running,
      identity: {
        ...running.identity,
        turnId: reserved.turnId,
        requestId: `${reserved.turnId}:steer`,
      },
      userMessageId: reserved.userMessage.id,
      assistantMessageId: reserved.assistantMessage.id,
      inputBoundary: null,
      answerBoundary: null,
      status: 'queued',
      parts: [],
      metadata: {
        ...running.metadata,
        steer: true,
        userParts: reserved.userMessage.parts as never,
        parentMessageId: running.assistantMessageId,
      },
    };
    f.copies.get(f.sessionId)!.turns = [running, guided];
    await f.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    try {
      f.emit(guided);
      f.emit(guided);
      f.emit(guided);
      const queuedCreates = events.filter(
        (event) =>
          event.type === 'message.created' && event.message.id === guided.assistantMessageId,
      );
      expect(queuedCreates).toHaveLength(1);
      expect(queuedCreates[0]).toMatchObject({
        type: 'message.created',
        message: { id: guided.assistantMessageId, status: 'pending' },
      });

      f.emit({ ...guided, status: 'running', inputBoundary: 'pi:3' });
      const promotedCreates = events.filter(
        (event) =>
          event.type === 'message.created' && event.message.id === guided.assistantMessageId,
      );
      expect(promotedCreates).toHaveLength(2);
      expect(promotedCreates[1]).toMatchObject({
        type: 'message.created',
        message: { id: guided.assistantMessageId, status: 'streaming' },
      });
    } finally {
      observation.unsubscribe();
      await f.host.close();
    }
  });

  test('normal busy follow-up submission emits a single session.updated without no-op parent sync churn', async () => {
    const f = fixture();
    const running = await f.reserve('running');
    jest.spyOn(f.conversations, 'configuration').mockResolvedValue({
      ...configuration,
      instructions: buildAgentSystemPrompt({
        agentInstructions: '',
        appLanguage: 'zh-CN',
        tools: [],
      }),
    });
    await f.host.initialize();
    const events: AgentEvent[] = [];
    const observation = await f.host.observeSession(f.sessionId, (event) => events.push(event));
    try {
      const followUp = await f.host.submitMessage({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Queued follow-up' }],
      });
      const queuedTurn: RuntimeDurableTurn = {
        ...running,
        identity: {
          ...running.identity,
          turnId: followUp.turnId,
          requestId: followUp.assistantMessageId,
        },
        userMessageId: followUp.userMessageId,
        assistantMessageId: followUp.assistantMessageId,
        inputBoundary: null,
        answerBoundary: null,
        status: 'queued',
        parts: [],
        metadata: {
          ...running.metadata,
          parentMessageId: running.assistantMessageId,
        },
      };
      f.copies.get(f.sessionId)!.turns = [running, queuedTurn];
      f.listeners.get(f.sessionId)!({ type: 'queue.updated', queue: [queuedTurn] });
      await settle();

      const sessionUpdates = events.filter((event) => event.type === 'session.updated');
      expect(sessionUpdates).toHaveLength(1);
      expect(sessionUpdates[0]).toMatchObject({
        type: 'session.updated',
        session: { activeNodeId: followUp.assistantMessageId },
      });
    } finally {
      observation.unsubscribe();
      await f.host.close();
    }
  });

  test('manual send from a paused inbox holds session execution protection through settlement', async () => {
    const protection = executionProtection();
    const f = fixture({ executionLease: protection.acquire });
    const queued = await f.reserve('queued');
    const requestId = `${queued.identity.requestId}:steer`;
    jest
      .spyOn(f.conversations, 'steer')
      .mockImplementation(async (_lane, _requestId, onStarting) => {
        onStarting?.(requestId);
        return { status: 'accepted' };
      });
    await f.host.initialize();
    try {
      expect(protection.acquire.mock.calls.some(([, sessionId]) => sessionId === f.sessionId)).toBe(
        false,
      );
      await expect(
        f.host.steerQueuedInput({ sessionId: f.sessionId, turnId: queued.identity.turnId }),
      ).resolves.toBe('accepted');
      expect(protection.acquire).toHaveBeenCalledWith(expect.any(Function), f.sessionId);
      expect(protection.lease.release).not.toHaveBeenCalled();

      const running = {
        ...queued,
        status: 'running' as const,
        identity: { ...queued.identity, requestId },
      };
      f.emit(running);
      expect(protection.lease.release).not.toHaveBeenCalled();
      f.emit({ ...running, status: 'completed' });
      await settle();
      expect(protection.lease.release.mock.calls).toEqual([['completed']]);
    } finally {
      await f.host.close();
    }
  });

  test('close clears per-generation status, listener, and tracking containers', async () => {
    const f = fixture();
    const running = await f.reserve('running');
    await f.host.initialize();
    const onAccepting = jest.fn();
    const onStatus = jest.fn();
    const onAllStatuses = jest.fn();
    f.host.subscribeAccepting(onAccepting);
    f.host.subscribeSessionStatus(f.sessionId, onStatus);
    f.host.subscribeSessionStatuses(onAllStatuses);
    const observation = await f.host.observeSession(f.sessionId, () => {});
    f.listeners.get(f.sessionId)?.({
      type: 'approvals.updated',
      approvals: [
        {
          id: 'approval-close-cleanup',
          turnId: running.identity.turnId,
          requestId: running.identity.requestId,
          toolCallId: 'tool-close-cleanup',
          toolRef: { source: 'mcp', serverId: 's', rawToolName: 'read' },
          providerName: 'read',
          displayName: 'Read',
          input: {},
          requestedAt: Date.now(),
        },
      ],
    });
    await settle();
    expect(f.host.getSessionStatus(f.sessionId)).not.toBeNull();
    expect(f.host.getSessionStatusIds()).toContain(f.sessionId);

    observation.unsubscribe();
    await f.host.close();

    // Last observed session status remains readable, while leaked per-generation containers clear.
    expect(f.host.getSessionStatus(f.sessionId)).not.toBeNull();
    const internals = f.host as unknown as {
      acceptingListeners: Set<unknown>;
      allStatusListeners: Set<unknown>;
      approvalWaits: Map<string, unknown>;
      branchSiblings: Map<string, unknown>;
      forksToName: Map<string, unknown>;
      screenSuppressedRequests: Set<string>;
      statusListeners: Map<string, unknown>;
    };
    expect(internals.acceptingListeners.size).toBe(0);
    expect(internals.allStatusListeners.size).toBe(0);
    expect(internals.approvalWaits.size).toBe(0);
    expect(internals.branchSiblings.size).toBe(0);
    expect(internals.forksToName.size).toBe(0);
    expect(internals.screenSuppressedRequests.size).toBe(0);
    expect(internals.statusListeners.size).toBe(0);
  });

  test('rebuilds an idle working copy when crossing pure mode or changing pure instructions without duplicating preparation', async () => {
    let agentMode: 'standard' | 'pure' = 'standard';
    let agentInstructions = '  Stay brief.  ';
    const ensured: RuntimeConversationConfiguration[] = [];
    const resolveTools = jest.fn(async () => ({ tools: [], pluginGuides: [] }));
    const f = fixture({
      runtimeTools: { resolve: resolveTools },
      agents: {
        getAgent: async (id) =>
          id === f.agentId
            ? {
                id,
                name: 'Agent',
                instructions: agentInstructions,
                mode: agentMode,
                model: configuration.model,
                options: {},
                toolApprovalMode: 'default',
              }
            : null,
      },
    });
    const originalEnsure = f.conversations.ensureConversation;
    const ensureSpy = jest.fn(
      async (seed: Parameters<typeof originalEnsure>[0], signal?: AbortSignal) => {
        ensured.push(seed.configuration);
        return originalEnsure(seed, signal);
      },
    );
    f.conversations.ensureConversation = ensureSpy;
    f.conversations.configuration = async () => ensured.at(-1) ?? configuration;
    const configureSpy = jest.fn(async () => {});
    f.conversations.configure = configureSpy;
    try {
      await f.host.initialize();
      const firstAnswerId = uuid();
      await f.host.startSession({
        sessionId: f.sessionId,
        agentId: f.agentId,
        userMessageId: uuid(),
        assistantMessageId: firstAnswerId,
        parts: [{ type: 'text', text: 'First question' }],
      });
      const firstTurn = (await f.conversations.message(runtimeLane(f.sessionId), firstAnswerId))!
        .turn;
      f.emit({
        ...firstTurn,
        status: 'completed',
        parts: [{ id: 't1', type: 'text', text: 'First answer', state: 'done' }],
      });
      await settle();

      agentMode = 'pure';
      const secondAnswerId = uuid();
      await f.host.submitMessage({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: secondAnswerId,
        parts: [{ type: 'text', text: 'Second question' }],
      });

      expect(f.conversations.discardConversation).toHaveBeenCalledTimes(1);
      expect(configureSpy).not.toHaveBeenCalled();
      expect(ensureSpy).toHaveBeenCalledTimes(2);
      expect(ensured[0]?.promptMode).toBeUndefined();
      expect(ensured[1]).toMatchObject({
        promptMode: 'raw',
        instructions: 'Stay brief.',
        initialInstructions: [],
        tools: [],
      });

      const secondTurn = (await f.conversations.message(runtimeLane(f.sessionId), secondAnswerId))!
        .turn;
      f.emit({
        ...secondTurn,
        status: 'completed',
        parts: [{ id: 't2', type: 'text', text: 'Second answer', state: 'done' }],
      });
      await settle();

      // Same mode and same instructions stay native without rebuilding.
      const thirdAnswerId = uuid();
      await f.host.submitMessage({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: thirdAnswerId,
        parts: [{ type: 'text', text: 'Third question' }],
      });
      expect(f.conversations.discardConversation).toHaveBeenCalledTimes(1);
      expect(ensureSpy).toHaveBeenCalledTimes(2);
      expect(configureSpy).toHaveBeenCalledTimes(1);

      const thirdTurn = (await f.conversations.message(runtimeLane(f.sessionId), thirdAnswerId))!
        .turn;
      f.emit({
        ...thirdTurn,
        status: 'completed',
        parts: [{ id: 't3', type: 'text', text: 'Third answer', state: 'done' }],
      });
      await settle();

      // Clearing instructions in pure mode rebuilds cleanly instead of emitting a section-removal patch.
      agentInstructions = '   ';
      const fourthAnswerId = uuid();
      await f.host.submitMessage({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: fourthAnswerId,
        parts: [{ type: 'text', text: 'Fourth question' }],
      });
      expect(f.conversations.discardConversation).toHaveBeenCalledTimes(2);
      expect(ensureSpy).toHaveBeenCalledTimes(3);
      expect(configureSpy).toHaveBeenCalledTimes(1);
      expect(ensured[2]).toMatchObject({
        promptMode: 'raw',
        instructions: '',
      });

      const fourthTurn = (await f.conversations.message(runtimeLane(f.sessionId), fourthAnswerId))!
        .turn;
      f.emit({
        ...fourthTurn,
        status: 'completed',
        parts: [{ id: 't4', type: 'text', text: 'Fourth answer', state: 'done' }],
      });
      await settle();

      // Switching pure -> standard discovers configured tools once (no double prepareDurableTurn + prepareTurn).
      resolveTools.mockClear();
      agentMode = 'standard';
      await f.host.submitMessage({
        sessionId: f.sessionId,
        userMessageId: uuid(),
        assistantMessageId: uuid(),
        parts: [{ type: 'text', text: 'Fifth question' }],
      });
      expect(resolveTools).toHaveBeenCalledTimes(1);
      expect(ensureSpy).toHaveBeenCalledTimes(4);
      expect(ensured[3]?.promptMode).toBeUndefined();
    } finally {
      await f.host.close();
    }
  });
});
