import type { Api, AssistantMessage, Model, TranscriptContext } from '@earendil-works/pi-ai';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { MemoryStorage } from '@earendil-works/pi-durable';

import { AgentUserAnswersSchema, validateUserAnswers } from '@/shared/contracts/agent';

import {
  runtimeLane,
  type RuntimeDurableSubmission,
  type RuntimeExecutionPorts,
  type RuntimeSqlDatabase,
} from '../../durableTypes';
import {
  estimateJsonUtf8Bytes,
  exceedsPiRequestPayloadBudget,
  summarizePiCompaction,
} from '../piCompaction';
import { PiDurableAgentRuntime } from '../PiDurableAgentRuntime';
import type { PiRuntimeDependencies, PiStreamFn } from '../piModelTypes';
import { emptyAssistantMessage, providerErrorEvent } from '../piStreamEvents';

class ReopenableMemoryStorage extends MemoryStorage {
  override async close(): Promise<void> {}
}

const reference = { providerId: 'provider', modelId: 'million-token-model' };
const millionTokenWire: Model<Api> = {
  api: 'openai-responses',
  provider: 'provider',
  id: 'million-token-model',
  name: 'Million Token Model',
  baseUrl: 'https://example.invalid',
  contextWindow: 1_000_000,
  maxTokens: 64_000,
  input: ['text', 'image'],
  reasoning: false,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const lane = runtimeLane('session-2135');
const seed = {
  lane,
  revision: 0,
  configuration: { model: reference, instructions: 'Help.', options: {}, tools: [] },
};

function submission(id: string, text: string): RuntimeDurableSubmission {
  return {
    requestId: id,
    turnId: `turn-${id}`,
    userMessageId: `user-${id}`,
    assistantMessageId: `answer-${id}`,
    createdAt: 1,
    input: [{ type: 'text', text }],
    metadata: { originalText: text },
  };
}

async function submitAndWait(runtime: PiDurableAgentRuntime, input: RuntimeDurableSubmission) {
  let resolve!: () => void;
  const settled = new Promise<void>((done) => {
    resolve = done;
  });
  const handle = await runtime.observe(lane, (event) => {
    if (
      event.type === 'turn.updated' &&
      event.turn.identity.requestId === input.requestId &&
      event.turn.status !== 'running' &&
      event.turn.status !== 'queued'
    ) {
      resolve();
    }
  });
  try {
    await runtime.submit(lane, input);
    await settled;
    const result = await runtime.message(lane, input.assistantMessageId);
    return result!.turn;
  } finally {
    await handle.unsubscribe();
  }
}

function createFixture(
  options: {
    maxRequestPayloadBytes?: number;
    streamFn?: PiStreamFn;
  } = {},
) {
  const storage = new ReopenableMemoryStorage();
  const requests: TranscriptContext[] = [];
  let responseCount = 0;

  const defaultStreamFn: PiStreamFn = async (model, context, streamOptions) => {
    requests.push(context);
    if (streamOptions?.onPayload) {
      await streamOptions.onPayload({ model: model.id, messages: context.messages }, model);
    }
    const stream = new AssistantMessageEventStream();
    const reply: AssistantMessage = {
      ...emptyAssistantMessage(model),
      content: [{ type: 'text', text: `Reply ${++responseCount}` }],
      stopReason: 'stop',
      usage: {
        input: 100,
        output: 20,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 120,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: emptyAssistantMessage(model) });
      stream.push({ type: 'done', reason: 'stop', message: reply });
      stream.end(reply);
    });
    return stream;
  };

  const ports: RuntimeExecutionPorts = {
    assertExecutionAllowed: jest.fn(async () => undefined),
    resolveTool: jest.fn(async () => {
      throw new Error('No tools.');
    }),
    requestApproval: jest.fn(async () => 'deny' as const),
    validateQuestionAnswer: (question, answer) => {
      const parsed = AgentUserAnswersSchema.parse(answer);
      validateUserAnswers(question, parsed);
    },
    admitArtifacts: jest.fn(async () => undefined),
    recordUsage: jest.fn(async () => undefined),
  };

  const dependencies: PiRuntimeDependencies = {
    preflightModel: async () => ({
      contextWindow: 1_000_000,
      maxInputTokens: 1_000_000,
      maxOutputTokens: 64_000,
      inputModalities: ['text', 'image'],
      supportsTools: true,
    }),
    resolveModel: async () => ({
      model: millionTokenWire,
      defaultThinkingLevel: 'off',
      redactionValues: [],
      supportsTools: true,
      usageContext: {
        providerId: 'provider',
        providerName: null,
        modelId: 'million-token-model',
        modelName: 'Million Token Model',
        pricingSnapshot: null,
        trustProviderReportedCost: false,
        reportedCostCurrency: null,
        credentialReceipt: { attribution: 'unknown' },
      },
      streamFn: options.streamFn ?? defaultStreamFn,
    }),
  };

  const database = {
    exec: async () => undefined,
    get: async () => ({ schema_version: 1 }),
    all: async () => [],
    run: async () => ({ changes: 0, lastInsertRowId: 0 }),
    withTransaction: async <T>(work: () => Promise<T>) => work(),
  } as unknown as RuntimeSqlDatabase;

  const runtime = new PiDurableAgentRuntime(
    dependencies,
    async () => storage,
    options.maxRequestPayloadBytes !== undefined
      ? { maxRequestPayloadBytes: options.maxRequestPayloadBytes }
      : undefined,
  );

  return { database, ports, requests, runtime };
}

describe('Bug #2135 payload-size auto-compaction and 400/413 overflow recovery', () => {
  test('estimates UTF-8 JSON payload bytes accurately across ASCII, CJK, and escaped strings', () => {
    const payload = {
      model: 'gpt-4.1',
      messages: [
        { role: 'user', content: '你好世界\n"quoted"\\slash' },
        { role: 'assistant', content: [{ type: 'text', text: 'a'.repeat(500) }] },
      ],
    };
    const exactBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
    expect(estimateJsonUtf8Bytes(payload)).toBe(exactBytes);
    expect(exceedsPiRequestPayloadBudget(payload, exactBytes - 1)).toBe(true);
    expect(exceedsPiRequestPayloadBudget(payload, exactBytes)).toBe(false);
  });

  test('triggers auto-compaction when serialized payload bytes exceed budget even far below 1M token threshold', async () => {
    // 4 KB byte budget on a 1M-token model (token threshold is ~744k tokens, while this
    // multi-turn history has < 2k tokens yet > 4 KB of serialized JSON payload).
    const state = createFixture({ maxRequestPayloadBytes: 4_096 });
    await state.runtime.initialize(state.database, state.ports);
    try {
      await state.runtime.ensureConversation(seed);
      // Accumulate 4 turns (~1.2 KB each -> ~4.8 KB total, still < 2k tokens << 744k).
      for (let index = 1; index <= 4; index++) {
        const turn = await submitAndWait(
          state.runtime,
          submission(`turn-${index}`, `Turn ${index}: ${'long-history-segment '.repeat(45)}`),
        );
        expect(turn.status).toBe('completed');
      }
      // Next turn exceeds the 4 KB payload budget -> should auto-compact before sending the huge body!
      const finalTurn = await submitAndWait(
        state.runtime,
        submission('turn-5', 'Final short question'),
      );
      expect(finalTurn.status).toBe('completed');

      // A compaction summary call happened (system prompt starts with "Write a conversation summary"),
      // and the final conversation request includes the compacted summary instead of Turn 1 verbatim.
      const summaryRequest = state.requests.find(
        (req) =>
          req.messages[0]?.role === 'system' &&
          typeof req.messages[0].content === 'string' &&
          req.messages[0].content.includes('Write a conversation summary'),
      );
      expect(summaryRequest).toBeDefined();

      const finalProviderRequest = state.requests.at(-1)!;
      const serializedFinal = JSON.stringify(finalProviderRequest.messages);
      expect(serializedFinal).toContain('Final short question');
      expect(serializedFinal).toContain('<summary>');
      expect(serializedFinal).not.toContain('Turn 1:');
    } finally {
      await state.runtime.close();
    }
  });

  test('does not block a single oversized turn when there is no older history to compact', async () => {
    const state = createFixture({ maxRequestPayloadBytes: 512 });
    await state.runtime.initialize(state.database, state.ports);
    try {
      await state.runtime.ensureConversation(seed);
      const turn = await submitAndWait(
        state.runtime,
        submission('only-turn', 'Single large message '.repeat(60)),
      );
      expect(turn.status).toBe('completed');
      expect(state.requests).toHaveLength(1);
    } finally {
      await state.runtime.close();
    }
  });

  test('auto-compacts and retries when upstream returns HTTP 400/413 payload_too_large without a 413 errorMessage prefix', async () => {
    let callCount = 0;
    const requests: TranscriptContext[] = [];
    const streamFn: PiStreamFn = async (model, context) => {
      callCount++;
      requests.push(context);
      const stream = new AssistantMessageEventStream();
      const isSummary =
        context.messages[0]?.role === 'system' &&
        typeof context.messages[0].content === 'string' &&
        context.messages[0].content.includes('Write a conversation summary');

      // Turn 3's first attempt hits an upstream HTTP 400 payload_too_large rejection (without "413" prefix).
      if (!isSummary && callCount === 3) {
        const errorEvent = providerErrorEvent(emptyAssistantMessage(model), {
          code: 'payload_too_large',
          statusCode: 400,
          message: 'Payload too large for gateway',
          body: '{"error":{"code":"payload_too_large","message":"Payload too large for gateway"}}',
        });
        queueMicrotask(() => {
          stream.push(errorEvent);
          stream.end(errorEvent.error);
        });
        return stream;
      }

      const reply: AssistantMessage = {
        ...emptyAssistantMessage(model),
        content: [
          {
            type: 'text',
            text: isSummary ? '<summary>compacted history</summary>' : `Answer ${callCount}`,
          },
        ],
        stopReason: 'stop',
      };
      queueMicrotask(() => {
        stream.push({ type: 'start', partial: emptyAssistantMessage(model) });
        stream.push({ type: 'done', reason: 'stop', message: reply });
        stream.end(reply);
      });
      return stream;
    };

    const state = createFixture({ streamFn });
    await state.runtime.initialize(state.database, state.ports);
    try {
      await state.runtime.ensureConversation(seed);
      await submitAndWait(state.runtime, submission('t1', 'First turn '.repeat(30)));
      await submitAndWait(state.runtime, submission('t2', 'Second turn '.repeat(30)));
      const recovered = await submitAndWait(state.runtime, submission('t3', 'Third turn question'));

      expect(recovered.status).toBe('completed');
      const finalRequest = requests.at(-1)!;
      expect(JSON.stringify(finalRequest.messages)).toContain('compacted history');
      expect(JSON.stringify(finalRequest.messages)).toContain('Third turn question');
    } finally {
      await state.runtime.close();
    }
  });

  test('bounds summarization chunk size to maxPayloadBytes on million-token models', async () => {
    const completeSimple = jest.fn(async (_model: Model<Api>, context: TranscriptContext) => ({
      ...emptyAssistantMessage(millionTokenWire),
      stopReason: 'stop' as const,
      content: [
        {
          type: 'text' as const,
          text: `<summary>chunk:${String(context.messages[1]!.content).length}</summary>`,
        },
      ],
    }));

    const history = Array.from({ length: 24 }, (_, index) => ({
      role: 'user' as const,
      content: `msg-${index} ${'payload-data '.repeat(140)}`,
      timestamp: index,
    }));

    const summary = await summarizePiCompaction(history, { completeSimple }, millionTokenWire, {
      limits: { contextWindow: 1_000_000, maxInputTokens: 1_000_000, maxOutputTokens: 64_000 },
      sessionId: 'session-2135',
      signal: new AbortController().signal,
      maxPayloadBytes: 24_000,
    });

    expect(summary).toMatch(/^chunk:/);
    // Without byte-budget chunking, 24 messages (~44 KB) on a 1M-token model would be sent in 1 call.
    // With maxPayloadBytes: 24_000, it must split into multiple bounded summary calls.
    expect(completeSimple.mock.calls.length).toBeGreaterThan(1);
  });

  test('exports a compacted checkpoint before a failed turn without duplicating the failed user message', async () => {
    let callCount = 0;
    const streamFn: PiStreamFn = async (model, context) => {
      callCount++;
      const stream = new AssistantMessageEventStream();
      const isSummary =
        context.messages[0]?.role === 'system' &&
        typeof context.messages[0].content === 'string' &&
        context.messages[0].content.includes('Write a conversation summary');
      if (!isSummary && callCount === 3) {
        // Turn 3 fails while auto-compaction is disabled on this conversation.
        const errorEvent = providerErrorEvent(emptyAssistantMessage(model), {
          code: 'payload_too_large',
          statusCode: 413,
          message: 'Payload too large',
        });
        queueMicrotask(() => {
          stream.push(errorEvent);
          stream.end(errorEvent.error);
        });
        return stream;
      }
      const reply: AssistantMessage = {
        ...emptyAssistantMessage(model),
        content: [
          {
            type: 'text',
            text: isSummary ? '<summary>manual-summary</summary>' : `Answer ${callCount}`,
          },
        ],
        stopReason: 'stop',
      };
      queueMicrotask(() => {
        stream.push({ type: 'start', partial: emptyAssistantMessage(model) });
        stream.push({ type: 'done', reason: 'stop', message: reply });
        stream.end(reply);
      });
      return stream;
    };

    const state = createFixture({ maxRequestPayloadBytes: 2_048, streamFn });
    await state.runtime.initialize(state.database, state.ports);
    try {
      await state.runtime.ensureConversation({
        ...seed,
        configuration: { ...seed.configuration, compaction: { enabled: false } },
      });
      await submitAndWait(state.runtime, submission('t1', 'First long turn '.repeat(80)));
      await submitAndWait(state.runtime, submission('t2', 'Second long turn '.repeat(80)));
      const failed = await submitAndWait(state.runtime, submission('t3', 'Failed third turn'));
      expect(failed.status).toBe('failed');

      // Manual compaction runs on the failed latest turn and exports a checkpoint anchored to turn-t2.
      expect(await state.runtime.compactContext(lane, new AbortController().signal)).toBe(
        'compacted',
      );
      const { contextCheckpoint } = await state.runtime.exportTurn(lane, 't3', {
        beforeRequest: { turnId: 'turn-t2' },
      });
      expect(contextCheckpoint).not.toBeNull();
      const serialized = JSON.stringify(contextCheckpoint!.payload);
      expect(serialized).toContain('manual-summary');
      expect(serialized).not.toContain('Failed third turn');
    } finally {
      await state.runtime.close();
    }
  });
});
