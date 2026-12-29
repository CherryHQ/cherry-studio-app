import type { Api, AssistantMessage, Model, TranscriptContext } from '@earendil-works/pi-ai';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { getCurrentSystemPrompt } from '@earendil-works/pi-ai/utils/transcript';
import { MemoryStorage } from '@earendil-works/pi-durable';

import { createUniqueModelId } from '@/shared/data/types/model';

import {
  runtimeLane,
  type RuntimeDurableSubmission,
  type RuntimeExecutionPorts,
  type RuntimeSqlDatabase,
} from '../../durableTypes';
import { PiDurableAgentRuntime } from '../PiDurableAgentRuntime';
import type { PiRuntimeDependencies } from '../piModelTypes';
import { emptyAssistantMessage } from '../piStreamEvents';

class ReopenableMemoryStorage extends MemoryStorage {
  override async close(): Promise<void> {}
}

const reference = { providerId: 'provider', modelId: 'model' };
const wire: Model<Api> = {
  api: 'openai-responses',
  provider: 'provider',
  id: 'wire-model',
  name: 'Model',
  baseUrl: '',
  contextWindow: 32768,
  maxTokens: 4096,
  input: ['text'],
  reasoning: false,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

function submission(id: string): RuntimeDurableSubmission {
  return {
    requestId: id,
    turnId: `turn-${id}`,
    userMessageId: `user-${id}`,
    assistantMessageId: `answer-${id}`,
    createdAt: 1,
    input: [{ type: 'text', text: `Question ${id}` }],
    metadata: { originalText: `Question ${id}` },
  };
}

function createFixture(
  resolveDynamicPromptSections: RuntimeExecutionPorts['resolveDynamicPromptSections'],
) {
  const storage = new ReopenableMemoryStorage();
  const requests: TranscriptContext[] = [];
  const ports: RuntimeExecutionPorts = {
    assertExecutionAllowed: jest.fn(async () => undefined),
    resolveDynamicPromptSections,
    resolveTool: jest.fn(async () => {
      throw new Error('No tools.');
    }),
    requestApproval: jest.fn(async () => 'deny' as const),
    admitArtifacts: jest.fn(async () => undefined),
    recordUsage: jest.fn(async () => undefined),
  };
  const dependencies: PiRuntimeDependencies = {
    preflightModel: async () => ({
      contextWindow: 32768,
      maxInputTokens: 28672,
      maxOutputTokens: 4096,
      inputModalities: ['text'],
      supportsTools: true,
    }),
    resolveModel: async () => ({
      model: wire,
      defaultThinkingLevel: 'off',
      redactionValues: [],
      supportsTools: true,
      usageContext: {
        providerId: 'provider',
        providerName: null,
        modelId: createUniqueModelId(reference.providerId, reference.modelId),
        modelName: null,
        pricingSnapshot: null,
        trustProviderReportedCost: false,
        reportedCostCurrency: null,
        credentialReceipt: { attribution: 'unknown' },
      },
      streamFn: (_model, context) => {
        requests.push(context);
        const message: AssistantMessage = {
          ...emptyAssistantMessage(wire),
          content: [{ type: 'text', text: `Reply ${requests.length}` }],
          usage: {
            input: 3,
            output: 2,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 5,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        };
        const stream = new AssistantMessageEventStream();
        stream.push({ type: 'done', reason: 'stop', message });
        return stream;
      },
    }),
  };
  const unavailable = async () => {
    throw new Error('Unexpected SQL in memory fixture.');
  };
  const database: RuntimeSqlDatabase = {
    exec: unavailable,
    run: unavailable,
    runCounted: unavailable,
    get: unavailable,
    all: unavailable,
    transaction: unavailable,
    close: unavailable,
  };
  const runtime = new PiDurableAgentRuntime(dependencies, async () => storage);
  return { runtime, requests, ports, database };
}

async function waitForCompleted(
  runtime: PiDurableAgentRuntime,
  lane: ReturnType<typeof runtimeLane>,
  requestId: string,
) {
  let done!: () => void;
  const settled = new Promise<void>((resolve) => {
    done = resolve;
  });
  const obs = await runtime.observe(lane, (event) => {
    if (
      (event.type === 'turn.updated' &&
        event.turn.identity.requestId === requestId &&
        event.turn.status === 'completed') ||
      (event.type === 'snapshot' &&
        event.snapshot.activeTurn === null &&
        event.snapshot.queue.length === 0)
    ) {
      done();
    }
  });
  if (obs.snapshot.activeTurn === null && obs.snapshot.queue.length === 0) done();
  await settled;
  await obs.unsubscribe();
}

describe('PiDurableAgentRuntime dynamic agent memory section', () => {
  it('injects fresh dynamic sections in managed mode and withdraws them when cleared', async () => {
    let memoryText: string | undefined =
      '## Agent Memory\n\n- [2026-12-29 | session: Kickoff] Prefer Rust.';
    const resolver = jest.fn(async () =>
      memoryText ? [{ key: 'agent-memory', text: memoryText }] : [],
    );
    const { runtime, requests, ports, database } = createFixture(resolver);
    const lane = runtimeLane('managed-session');

    await runtime.initialize(database, ports);
    runtime.resume();
    await runtime.ensureConversation({
      lane,
      revision: 0,
      configuration: {
        model: reference,
        instructions: 'Base instructions.',
        options: {},
        tools: [],
      },
    });

    await runtime.submit(lane, submission('req-1'));
    await waitForCompleted(runtime, lane, 'req-1');
    expect(resolver).toHaveBeenCalled();
    expect(getCurrentSystemPrompt(requests[0]!.messages)).toContain('Prefer Rust.');

    // Turning memory off withdraws it on the very next request of the existing session.
    memoryText = undefined;
    await runtime.submit(lane, submission('req-2'));
    await waitForCompleted(runtime, lane, 'req-2');
    expect(getCurrentSystemPrompt(requests[1]!.messages)).not.toContain('Prefer Rust.');

    await runtime.close();
  });

  it('never invokes resolveDynamicPromptSections in raw (pure) mode', async () => {
    const resolver = jest.fn(async () => [
      { key: 'agent-memory', text: '## Agent Memory\n\n- Secret.' },
    ]);
    const { runtime, requests, ports, database } = createFixture(resolver);
    const lane = runtimeLane('pure-session');

    await runtime.initialize(database, ports);
    runtime.resume();
    await runtime.ensureConversation({
      lane,
      revision: 0,
      configuration: {
        promptMode: 'raw',
        model: reference,
        instructions: 'Raw prompt only.',
        options: {},
        tools: [],
      },
    });

    await runtime.submit(lane, submission('req-raw'));
    await waitForCompleted(runtime, lane, 'req-raw');
    expect(resolver).not.toHaveBeenCalled();
    expect(getCurrentSystemPrompt(requests[0]!.messages)).toBe('Raw prompt only.');

    await runtime.close();
  });
});
