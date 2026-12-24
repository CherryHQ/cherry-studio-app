import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  Model,
  TranscriptContext,
} from '@earendil-works/pi-ai';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry';

import { callableCloudModels } from '@/backend/services/cloud/__tests__/_cloudFixtures';
import type { AutoModelAttempt, AutoModelTurnPlan } from '@/backend/services/cloud/autoModelRouter';
import { CloudGatewayRequestError } from '@/backend/services/cloud/cloudGatewayError';
import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_PROVIDER_ID,
  CloudAccessError,
  type CloudAccount,
  type CloudState,
  parseCloudAutoModelPolicy,
} from '@/shared/contracts/cloud';

import { createTraceRecorder } from '../../../../observability/__tests__/_traceRecorder';
import { generatePiText } from '../generatePiText';
import { createAutoModelFallbackStream } from '../piAutoModelFallback';
import { createPiDurableModels } from '../piDurableModels';
import { protectPiDurableStream } from '../piDurableStream';
import type { PiModelResolution, PiRuntimeDependencies } from '../piModelTypes';
import { providerErrorEvent } from '../piStreamEvents';
import { withPiStreamIdleTimeout } from '../piStreamIdleTimeout';

function makeModel(id: string, api: Api = 'openai-completions'): Model<Api> {
  return {
    api,
    provider: CLOUD_PROVIDER_ID,
    id,
    name: id,
    baseUrl: 'https://cloud.cherry-ai.com',
    reasoning: false,
    input: ['text'],
    contextWindow: 128_000,
    maxTokens: 8_192,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
}

function makeResolution(id: string, api: Api = 'openai-completions'): PiModelResolution {
  const model = makeModel(id, api);
  return {
    defaultThinkingLevel: 'off',
    model,
    redactionValues: [],
    streamFn: () => {
      throw new Error('streamFn should not be invoked directly in fallback unit test');
    },
    supportsTools: true,
    usageContext: {
      providerId: CLOUD_PROVIDER_ID,
      providerName: 'CherryAI',
      modelId: id,
      modelName: id,
      pricingSnapshot: null,
      trustProviderReportedCost: false,
      reportedCostCurrency: 'USD',
      credentialReceipt: { attribution: 'unknown' },
    },
  };
}

function makeAttempt(
  modelId: string,
  endpointType: AutoModelAttempt['endpointType'] = 'openai-chat-completions',
  displayName = modelId,
): AutoModelAttempt {
  return {
    modelId,
    displayName,
    endpointType,
    capabilities: ['function-call'],
    contextWindow: 128_000,
    maxOutputTokens: 8_192,
    isFree: false,
    health: 'healthy',
    source: 'strict',
  };
}

function makePlan(
  attempts: readonly AutoModelAttempt[],
  fallbackOverrides: Partial<AutoModelTurnPlan['fallback']> = {},
): AutoModelTurnPlan {
  return {
    attempts,
    version: 'plan/plan-1/1',
    policyHash: 'hash-1',
    fallback: {
      max_attempts: 3,
      retry_on_errors: [
        'upstream_unavailable',
        'timeout',
        'rate_limited',
        'quota_exhausted',
        'model_unavailable',
      ],
      only_before_first_token: true,
      ...fallbackOverrides,
    },
    stickiness: { mode: 'upgrade_only', reset_on_policy_revision_change: false },
    autoDisplayName: '默认',
  };
}

function assistantResult(
  model: Model<Api>,
  content: AssistantMessage['content'] = [{ type: 'text', text: 'ok' }],
  usageTotal = 15,
): AssistantMessage {
  return {
    role: 'assistant',
    api: model.api,
    provider: model.provider,
    model: model.id,
    timestamp: 1,
    content,
    stopReason: 'stop',
    usage: {
      input: 10,
      output: usageTotal - 10,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: usageTotal,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

function assistantFailure(
  model: Model<Api>,
  details: Record<string, unknown>,
  code?: string,
  partialContent: AssistantMessage['content'] = [],
): AssistantMessage {
  return {
    role: 'assistant',
    api: model.api,
    provider: model.provider,
    model: model.id,
    timestamp: 1,
    content: partialContent,
    stopReason: 'error',
    errorMessage: typeof details.message === 'string' ? details.message : 'Request failed',
    diagnostics: [
      {
        type: 'provider_response_failure',
        timestamp: 1,
        error: { message: 'Request failed', ...(code ? { code } : {}) },
        details: details as NonNullable<AssistantMessage['diagnostics']>[number]['details'],
      },
    ],
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

function emitStream(events: AssistantMessageEvent[]): AssistantMessageEventStream {
  const stream = new AssistantMessageEventStream();
  for (const event of events) stream.push(event);
  stream.end();
  return stream;
}

async function drain(
  stream: AsyncIterable<AssistantMessageEvent>,
): Promise<AssistantMessageEvent[]> {
  const events: AssistantMessageEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe('Auto model bridge', () => {
  const reference = { providerId: CLOUD_PROVIDER_ID, modelId: CLOUD_AUTO_MODEL_ID };
  const preflight: PiRuntimeDependencies['preflightModel'] = async () => ({
    contextWindow: 64000,
    maxInputTokens: 60000,
    maxOutputTokens: 4096,
    inputModalities: ['text', 'image'],
    supportsTools: true,
  });
  test.each([false, true])(
    'prevents outer retry on the locked model, including setup failures (throws: %s)',
    async (throws) => {
      const bridge = createPiDurableModels(
        {
          preflightModel: preflight,
          resolveModel: async () => {
            if (throws) throw Object.assign(new Error('timeout'), { retryable: true });
            const resolved = makeResolution('locked');
            resolved.streamFn = () => {
              const error = assistantFailure(resolved.model, { message: 'timeout' });
              delete error.diagnostics;
              return emitStream([{ type: 'error', reason: 'error', error }]);
            };
            return resolved;
          },
        },
        async () => ({}),
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        async () => ({ lockedModelId: 'locked' }),
      );
      await bridge.registerModel(reference);
      const error = await bridge.models.completeSimple(bridge.getModel(reference)!, {
        messages: [],
      });
      expect(error.stopReason).toBe('error');
      expect(error.diagnostics?.at(-1)).toMatchObject({
        type: 'provider_response_failure',
        details: { retryable: false },
      });
      expect(isRetryableAssistantError(error)).toBe(false);
    },
  );

  test('uses normalized images, tools and options, preserves caller lookups and measures from stream start', async () => {
    const { signal } = new AbortController();
    const budget = { targetPayloadBytes: 1024 };
    const payloadBudget = jest.fn((owner) => (owner === signal ? budget : undefined));
    const webRoutes = jest.fn((owner) =>
      owner === signal ? { search: 'none' as const, fetch: 'none' as const } : undefined,
    );
    const { traces, records } = createTraceRecorder();
    const onUsage = jest.fn(async (_report: { requestId: string }) => {});
    const route = jest.fn(async () => ({ plan: makePlan([makeAttempt('a')]) }));
    let time = 100;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => time);
    let attemptSignal: AbortSignal | undefined;
    let receivedBudget: unknown;
    try {
      const bridge = createPiDurableModels(
        {
          preflightModel: preflight,
          resolveModel: async () => {
            time += 300;
            const resolved = makeResolution('a');
            resolved.streamFn = (model, _context, options) => {
              attemptSignal = options?.signal;
              receivedBudget = options?.payloadBudget;
              options?.trace?.setAttributes({
                'cherry.gateway.request_id': '0123456789abcdef0123456789abcdef',
              });
              const source = new AssistantMessageEventStream();
              source[Symbol.asyncIterator] = async function* () {
                const empty = assistantResult(model, [], 0);
                time += 10;
                yield { type: 'text_delta', contentIndex: 0, delta: '', partial: empty };
                time += 15;
                yield { type: 'thinking_delta', contentIndex: 0, delta: '', partial: empty };
                const done = assistantResult(model);
                time += 25;
                yield { type: 'text_delta', contentIndex: 0, delta: 'ok', partial: done };
                time += 20;
                yield { type: 'done', reason: 'stop', message: done };
              };
              return source;
            };
            return resolved;
          },
        },
        async () => ({ reasoningEffort: 'high', maxOutputTokens: 2048 }),
        async () => onUsage,
        async () => traces.startTrace('pi.generate_content'),
        webRoutes,
        undefined,
        payloadBudget,
        route,
      );
      await bridge.registerModel(reference);
      const result = await bridge.models.completeSimple(
        bridge.getModel(reference)!,
        {
          messages: [
            {
              role: 'system',
              timestamp: 1,
              content: 'Help',
              toolsAdded: [{ name: 'tool', description: 'test', parameters: {} }],
            },
            {
              role: 'user',
              timestamp: 2,
              content: [{ type: 'image', data: 'AA==', mimeType: 'image/png' }],
            },
          ],
        },
        { signal, maxTokens: 1024 },
      );
      expect(result.stopReason).toBe('stop');
      expect(route).toHaveBeenCalledWith(
        undefined,
        signal,
        expect.objectContaining({
          sendsImages: true,
          hasTools: true,
          maxOutputTokens: 1024,
          reasoningPreference: 'required',
        }),
      );
      expect(webRoutes.mock.calls[0]?.[0]).toBe(signal);
      expect(receivedBudget).toBe(budget);
      expect(attemptSignal).toBeDefined();
      expect(attemptSignal).not.toBe(signal);
      expect(records.at(-1)?.attributes).toMatchObject({
        'cherry.gateway.request_id': '0123456789abcdef0123456789abcdef',
        'cherry.usage.request_id': onUsage.mock.calls[0]![0].requestId,
        'gen_ai.provider.api': 'openai-completions',
      });
      expect(onUsage).toHaveBeenCalledWith(
        expect.objectContaining({ metrics: { timeFirstTokenMs: 50, timeCompletionMs: 70 } }),
      );
    } finally {
      clock.mockRestore();
    }
  });
});

describe('createAutoModelFallbackStream', () => {
  test('switches across protocol endpoints before first token and attributes usage to winner', async () => {
    const attemptA = makeAttempt('claude-sonnet', 'anthropic-messages', 'Claude Sonnet');
    const attemptB = makeAttempt('gpt-5-mini', 'openai-chat-completions', 'GPT-5 Mini');
    const plan = makePlan([attemptA, attemptB]);
    const switching: string[] = [];
    const locked: string[] = [];
    const usages: string[] = [];

    const stream = createAutoModelFallbackStream({
      plan,
      placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
      startAttempt: async (attempt) => {
        if (attempt.modelId === attemptA.modelId) {
          const model = makeModel(attemptA.modelId, 'anthropic-messages');
          const resolution = makeResolution(attemptA.modelId, 'anthropic-messages');
          const err = assistantFailure(model, { status: 503 });
          return {
            resolution,
            stream: emitStream([
              { type: 'start', partial: assistantResult(model, [], 0) },
              { type: 'error', reason: 'error', error: err },
            ]),
          };
        }
        const model = makeModel(attemptB.modelId, 'openai-chat-completions');
        const resolution = makeResolution(attemptB.modelId, 'openai-chat-completions');
        const partial = assistantResult(model, [{ type: 'text', text: 'Hello' }], 25);
        return {
          resolution,
          stream: emitStream([
            { type: 'start', partial: assistantResult(model, [], 0) },
            { type: 'text_delta', contentIndex: 0, delta: 'Hello', partial },
            { type: 'done', reason: 'stop', message: partial },
          ]),
        };
      },
      callbacks: {
        onSwitching: (displayName) => switching.push(displayName),
        onLocked: (attempt) => locked.push(attempt.modelId),
        onUsage: async (attempt, _resolution, usage) => {
          usages.push(`${attempt.modelId}:${usage.totalTokens}`);
        },
      },
    });

    const events = await drain(stream);
    expect(switching).toEqual(['GPT-5 Mini']);
    expect(locked).toEqual(['gpt-5-mini']);
    expect(usages).toEqual(['gpt-5-mini:25']);
    expect(events.some((event) => event.type === 'text_delta' && event.delta === 'Hello')).toBe(
      true,
    );
    expect(events.at(-1)?.type).toBe('done');
  });

  test.each([{ max_attempts: 1 }, { retry_on_errors: [] }])(
    'prevents outer retries after timeout with %j',
    async (fallback) => {
      const tried: string[] = [];
      const stream = createAutoModelFallbackStream({
        plan: makePlan([makeAttempt('a'), makeAttempt('b')], fallback),
        placeholderModel: makeModel('auto'),
        startAttempt: async ({ modelId }) => {
          tried.push(modelId);
          throw Object.assign(new Error('timeout'), { retryable: true });
        },
      });
      const failure = await stream.result();
      expect(tried).toEqual(['a']);
      expect(failure.errorMessage).toBe('timeout');
      expect(isRetryableAssistantError(failure)).toBe(false);
    },
  );

  test.each([
    'unavailable',
    'not_entitled',
    'subscription_required',
    'activation_required',
    'signed_out',
  ] as const)('handles late admission failure %s from a stream', async (reason) => {
    const onModelUnavailable = jest.fn();
    const stream = createAutoModelFallbackStream({
      plan: makePlan([makeAttempt('a'), makeAttempt('b')]),
      placeholderModel: makeModel('auto'),
      callbacks: { onModelUnavailable },
      startAttempt: async ({ modelId }, signal) => {
        const model = makeModel(modelId);
        const wrapped = await withPiStreamIdleTimeout((_model, _ctx, opts) => {
          if (modelId === 'b')
            return emitStream([{ type: 'done', reason: 'stop', message: assistantResult(model) }]);
          opts?.reportFetchFailure?.(new CloudAccessError(reason));
          return emitStream([
            { type: 'error', reason: 'error', error: assistantFailure(model, {}) },
          ]);
        })(model, { messages: [] } as unknown as TranscriptContext, { signal });
        return {
          resolution: makeResolution(modelId),
          stream: protectPiDurableStream(wrapped, model, [], signal),
        };
      },
    });
    expect((await stream.result()).model).toBe(reason === 'signed_out' ? 'a' : 'b');
    expect(onModelUnavailable).toHaveBeenCalledTimes(reason === 'unavailable' ? 1 : 0);
  });

  test('enforces strict pre-first-token lock even when policy sets only_before_first_token false', async () => {
    const attemptA = makeAttempt('model-a');
    const attemptB = makeAttempt('model-b');
    const plan = makePlan([attemptA, attemptB], { only_before_first_token: false });
    const tried: string[] = [];

    const stream = createAutoModelFallbackStream({
      plan,
      placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
      startAttempt: async (attempt) => {
        tried.push(attempt.modelId);
        const model = makeModel(attempt.modelId);
        const resolution = makeResolution(attempt.modelId);
        const partial = assistantResult(model, [{ type: 'text', text: 'First' }], 12);
        const midError = assistantFailure(model, { status: 503 }, undefined, partial.content);
        return {
          resolution,
          stream: emitStream([
            { type: 'start', partial: assistantResult(model, [], 0) },
            { type: 'text_delta', contentIndex: 0, delta: 'First', partial },
            { type: 'error', reason: 'error', error: midError },
          ]),
        };
      },
    });

    const events = await drain(stream);
    expect(tried).toEqual(['model-a']);
    expect(events.at(-1)?.type).toBe('error');
    const failure = await stream.result();
    expect(failure.content).toEqual([{ type: 'text', text: 'First' }]);
    expect(isRetryableAssistantError(failure)).toBe(false);
  });

  test('ignores empty deltas before failure and locks on native web activity', async () => {
    const attemptA = makeAttempt('model-a');
    const attemptB = makeAttempt('model-b');
    const plan = makePlan([attemptA, attemptB]);
    const triedEmpty: string[] = [];

    const emptyDeltaStream = createAutoModelFallbackStream({
      plan,
      placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
      startAttempt: async (attempt) => {
        triedEmpty.push(attempt.modelId);
        const model = makeModel(attempt.modelId);
        const resolution = makeResolution(attempt.modelId);
        if (attempt.modelId === 'model-a') {
          const empty = assistantResult(model, [], 0);
          return {
            resolution,
            stream: emitStream([
              { type: 'start', partial: empty },
              { type: 'text_start', contentIndex: 0, partial: empty },
              { type: 'text_delta', contentIndex: 0, delta: '', partial: empty },
              { type: 'thinking_delta', contentIndex: 0, delta: '', partial: empty },
              { type: 'error', reason: 'error', error: assistantFailure(model, { status: 502 }) },
            ]),
          };
        }
        const done = assistantResult(model, [{ type: 'text', text: 'Done' }]);
        return {
          resolution,
          stream: emitStream([
            { type: 'start', partial: done },
            { type: 'done', reason: 'stop', message: done },
          ]),
        };
      },
    });

    const emptyEvents = await drain(emptyDeltaStream);
    expect(triedEmpty).toEqual(['model-a', 'model-b']);
    expect(emptyEvents.at(-1)?.type).toBe('done');

    const triedWeb: string[] = [];
    const onLocked = jest.fn();
    const webStream = createAutoModelFallbackStream({
      callbacks: { onLocked },
      plan,
      placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
      startAttempt: async (attempt, _signal, onNativeWebActivity) => {
        triedWeb.push(attempt.modelId);
        const model = makeModel(attempt.modelId);
        const resolution = makeResolution(attempt.modelId);
        onNativeWebActivity();
        return {
          resolution,
          stream: emitStream([
            { type: 'start', partial: assistantResult(model, [], 0) },
            { type: 'error', reason: 'error', error: assistantFailure(model, { status: 503 }) },
          ]),
        };
      },
    });
    await drain(webStream);
    expect(triedWeb).toEqual(['model-a']);
    expect(onLocked).toHaveBeenCalledTimes(1);
  });

  test('does not switch on 400, 401, 403, 409, 426, CloudAccessError, or global rate limits', async () => {
    const plan = makePlan([makeAttempt('model-a'), makeAttempt('model-b')]);

    for (const status of [400, 401, 403, 409, 426]) {
      const tried: string[] = [];
      const stream = createAutoModelFallbackStream({
        plan,
        placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
        startAttempt: async (attempt) => {
          tried.push(attempt.modelId);
          const model = makeModel(attempt.modelId);
          return {
            resolution: makeResolution(attempt.modelId),
            stream: emitStream([
              { type: 'error', reason: 'error', error: assistantFailure(model, { status }) },
            ]),
          };
        },
      });
      await drain(stream);
      expect(tried).toEqual(['model-a']);
    }

    const accessTried: string[] = [];
    await drain(
      createAutoModelFallbackStream({
        plan,
        placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
        startAttempt: async (attempt) => {
          accessTried.push(attempt.modelId);
          throw new CloudAccessError('subscription_required');
        },
      }),
    );
    expect(accessTried).toEqual(['model-a', 'model-b']);

    const globalRateTried: string[] = [];
    await drain(
      createAutoModelFallbackStream({
        plan,
        placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
        startAttempt: async (attempt) => {
          globalRateTried.push(attempt.modelId);
          const model = makeModel(attempt.modelId);
          return {
            resolution: makeResolution(attempt.modelId),
            stream: emitStream([
              {
                type: 'error',
                reason: 'error',
                error: assistantFailure(model, { status: 429, body: { code: 'RATE_LIMITED' } }),
              },
            ]),
          };
        },
      }),
    );
    expect(globalRateTried).toEqual(['model-a']);
  });

  test.each([
    { used: 99, next: 'a-2' },
    { used: 100, next: 'b-1' },
  ])(
    'tries $next after QUOTA_EXHAUSTED with $used/100 shared units spent',
    async ({ used, next }) => {
      const account: CloudAccount = {
        measured_at: '2026-12-16T00:00:00Z',
        account: { id: 'u1', status: 'active' },
        device: { id: 'd1' },
        entitlements: [],
        quota_pools: [
          {
            allocation_id: 'pool-a',
            display_name: 'Pool A',
            measurement_kind: 'requests',
            model_ids: ['a-1', 'a-2'],
            windows: [
              {
                window_type: 'rolling',
                duration_seconds: 3600,
                used_units: used,
                limit_units: 100,
                active_reserved_units: 0,
                remaining_units: 100 - used,
              },
            ],
          },
          {
            allocation_id: 'pool-b',
            display_name: 'Pool B',
            measurement_kind: 'requests',
            model_ids: ['b-1'],
            windows: [
              {
                window_type: 'rolling',
                duration_seconds: 3600,
                used_units: 0,
                limit_units: 100,
                active_reserved_units: 0,
                remaining_units: 100,
              },
            ],
          },
        ],
      };
      const plan = makePlan([makeAttempt('a-1'), makeAttempt('a-2'), makeAttempt('b-1')]);
      const tried: string[] = [];

      const stream = createAutoModelFallbackStream({
        plan,
        placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
        account,
        startAttempt: async (attempt) => {
          tried.push(attempt.modelId);
          const model = makeModel(attempt.modelId);
          if (attempt.modelId === 'a-1') {
            return {
              resolution: makeResolution(attempt.modelId),
              stream: emitStream([
                {
                  type: 'error',
                  reason: 'error',
                  error: assistantFailure(model, {
                    status: 429,
                    body: { code: 'QUOTA_EXHAUSTED' },
                  }),
                },
              ]),
            };
          }
          const done = assistantResult(model);
          return {
            resolution: makeResolution(attempt.modelId),
            stream: emitStream([{ type: 'done', reason: 'stop', message: done }]),
          };
        },
      });

      const events = await drain(stream);
      expect(tried).toEqual(['a-1', next]);
      expect(events.at(-1)?.type).toBe('done');
    },
  );

  test('triggers policy refresh on MODEL_UNAVAILABLE', async () => {
    const onModelUnavailable = jest.fn();
    const unavailTried: string[] = [];
    const unavailEvents = await drain(
      createAutoModelFallbackStream({
        plan: makePlan([makeAttempt('a-1'), makeAttempt('b-1')]),
        placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
        callbacks: { onModelUnavailable },
        startAttempt: async (attempt) => {
          unavailTried.push(attempt.modelId);
          const model = makeModel(attempt.modelId);
          return {
            resolution: makeResolution(attempt.modelId),
            stream: emitStream([
              {
                type: 'error',
                reason: 'error',
                error: assistantFailure(model, {
                  status: 404,
                  body: { code: 'MODEL_UNAVAILABLE' },
                }),
              },
            ]),
          };
        },
      }),
    );
    expect(unavailTried).toEqual(['a-1', 'b-1']);
    expect(onModelUnavailable).toHaveBeenCalledTimes(2);
    expect(unavailEvents.at(-1)?.type).toBe('error');
  });
});

describe('generatePiText with Auto model', () => {
  test.each(['upstream', 'unavailable'])(
    'routes translation via auto policy and records the winner after %s failure',
    async (reason) => {
      const policy = parseCloudAutoModelPolicy({
        schema_version: 1,
        enabled: true,
        router_mode: 'policy',
        scope: 'plan',
        plan_id: 'plan-1',
        revision: 1,
        auto_model: {
          id: CLOUD_AUTO_MODEL_ID,
          display_name: '默认',
          description: '',
          is_default: true,
          is_free: false,
          capabilities: [],
          available_features: ['agent', 'translate'],
          context_window: 128_000,
          max_output_tokens: 4_096,
        },
        default_profile: 'agent',
        session_stickiness: { mode: 'none', reset_on_policy_revision_change: false },
        fallback: {
          max_attempts: 2,
          retry_on_errors: ['upstream_unavailable'],
          only_before_first_token: true,
        },
        profiles: {
          translate: {
            candidates: [
              {
                model_id: 'trans-1',
                display_name: 'Trans 1',
                endpoint_type: 'openai-chat-completions',
                health: 'healthy',
                is_free: true,
                capabilities: [],
                context_window: 64_000,
                max_output_tokens: 4_096,
              },
              {
                model_id: 'trans-2',
                display_name: 'Trans 2',
                endpoint_type: 'openai-chat-completions',
                health: 'healthy',
                is_free: true,
                capabilities: [],
                context_window: 64_000,
                max_output_tokens: 4_096,
              },
            ],
            fallback_model_ids: [],
          },
        },
      });
      const cloudState: CloudState = {
        phase: 'signed_out',
        guestCatalog: 'ready',
        account: null,
        plans: null,
        isRefreshing: false,
        models: callableCloudModels('trans-1', 'trans-2', 'chat-candidate').map((model) =>
          model.id.startsWith('trans-') ? { ...model, available_features: ['translate'] } : model,
        ),
        autoPolicy: policy,
      };
      const dependencies: PiRuntimeDependencies = {
        preflightModel: jest.fn(),
        resolveModel: jest.fn((model) => {
          const res = makeResolution(model.modelId);
          res.streamFn = () => {
            const target = makeModel(model.modelId);
            if (model.modelId === 'trans-1') {
              if (reason === 'unavailable')
                return emitStream([
                  providerErrorEvent(
                    assistantResult(target, [], 0),
                    new CloudAccessError('unavailable'),
                  ),
                ]);
              return emitStream([
                {
                  type: 'error',
                  reason: 'error',
                  error: assistantFailure(target, { status: 503 }),
                },
              ]);
            }
            const done = assistantResult(target, [{ type: 'text', text: '你好' }], 18);
            return emitStream([
              { type: 'text_delta', contentIndex: 0, delta: '你好', partial: done },
              { type: 'done', reason: 'stop', message: done },
            ]);
          };
          return res;
        }),
      };
      const onUsage = jest.fn(async () => {});
      const refreshAutoPolicy = jest.fn(async () => {});

      const result = await generatePiText(
        dependencies,
        {
          model: { providerId: CLOUD_PROVIDER_ID, modelId: CLOUD_AUTO_MODEL_ID },
          instructions: 'Translate to Chinese.',
          text: 'Hello',
          options: { reasoningEffort: 'none' },
          autoModelAction: 'translation',
        },
        { onUsage },
        { getState: () => cloudState, refreshAutoPolicy, getAutoIdentityKey: () => 'guest' },
      );

      expect(refreshAutoPolicy).toHaveBeenCalledWith('if-stale');
      if (reason === 'unavailable') expect(refreshAutoPolicy).toHaveBeenCalledWith('manual');
      expect(result).toEqual({ finishReason: 'stop', text: '你好' });
      expect(onUsage).toHaveBeenCalledWith(
        expect.objectContaining({
          context: expect.objectContaining({ modelName: 'trans-2' }),
          usage: expect.objectContaining({ totalTokens: 18 }),
        }),
      );
    },
  );

  test('passes agent cloudUse for quick_action and translate for translation in generatePiText', async () => {
    const policy = parseCloudAutoModelPolicy({
      schema_version: 1,
      enabled: true,
      scope: 'global',
      revision: 1,
      generated_at: '2026-12-15T12:00:00Z',
      refresh_interval_seconds: 300,
      router_mode: 'policy',
      auto_model: {
        id: CLOUD_AUTO_MODEL_ID,
        display_name: '默认',
        is_default: true,
        is_free: true,
        capabilities: [],
        available_features: ['chat', 'agent', 'translate'],
        context_window: 64_000,
        max_output_tokens: 4_096,
      },
      default_profile: 'chat',
      session_stickiness: { mode: 'none', reset_on_policy_revision_change: false },
      fallback: {
        max_attempts: 2,
        retry_on_errors: ['upstream_unavailable'],
        only_before_first_token: true,
      },
      profiles: {
        chat: {
          candidates: [
            {
              model_id: 'chat-candidate',
              display_name: 'Chat Candidate',
              endpoint_type: 'openai-chat-completions',
              health: 'healthy',
              is_free: true,
              capabilities: [],
              context_window: 64_000,
              max_output_tokens: 4_096,
            },
          ],
          fallback_model_ids: [],
        },
      },
    });
    const cloudState: CloudState = {
      phase: 'signed_out',
      guestCatalog: 'ready',
      account: null,
      plans: null,
      isRefreshing: false,
      models: callableCloudModels('trans-1', 'trans-2', 'chat-candidate').map((model) =>
        model.id.startsWith('trans-') ? { ...model, available_features: ['translate'] } : model,
      ),
      autoPolicy: policy,
    };
    const resolveModel = jest.fn<
      ReturnType<PiRuntimeDependencies['resolveModel']>,
      Parameters<PiRuntimeDependencies['resolveModel']>
    >((model) => {
      const res = makeResolution(model.modelId);
      res.streamFn = () => {
        const target = makeModel(model.modelId);
        const done = assistantResult(target, [{ type: 'text', text: 'Title' }], 10);
        return emitStream([
          { type: 'text_delta', contentIndex: 0, delta: 'Title', partial: done },
          { type: 'done', reason: 'stop', message: done },
        ]);
      };
      return res;
    });

    await generatePiText(
      { preflightModel: jest.fn(), resolveModel },
      {
        model: { providerId: CLOUD_PROVIDER_ID, modelId: CLOUD_AUTO_MODEL_ID },
        instructions: 'Name this chat.',
        text: 'Hello',
        options: {},
        autoModelAction: 'quick_action',
      },
      undefined,
      { getState: () => cloudState, getAutoIdentityKey: () => 'guest' },
    );
    expect(resolveModel.mock.calls[0]?.[5]).toBe('agent');

    resolveModel.mockClear();
    await generatePiText(
      { preflightModel: jest.fn(), resolveModel },
      {
        model: { providerId: CLOUD_PROVIDER_ID, modelId: CLOUD_AUTO_MODEL_ID },
        instructions: 'Translate.',
        text: 'Hello',
        options: {},
        autoModelAction: 'translation',
      },
      undefined,
      { getState: () => cloudState, getAutoIdentityKey: () => 'guest' },
    );
    expect(resolveModel.mock.calls[0]?.[5]).toBe('translate');
  });

  test('skips per-candidate CloudAccessError but halts on account-level CloudAccessError', async () => {
    const plan = makePlan([makeAttempt('missing-model'), makeAttempt('ok-model')], {
      retry_on_errors: ['upstream_unavailable'],
    });
    const onModelUnavailable = jest.fn();
    const stream = createAutoModelFallbackStream({
      plan,
      placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
      callbacks: { onModelUnavailable },
      startAttempt: async (attempt) => {
        if (attempt.modelId === 'missing-model') {
          throw new CloudAccessError('unavailable');
        }
        const target = makeModel(attempt.modelId);
        const done = assistantResult(target, [{ type: 'text', text: 'recovered' }], 12);
        return {
          resolution: makeResolution(attempt.modelId),
          stream: emitStream([
            { type: 'text_delta', contentIndex: 0, delta: 'recovered', partial: done },
            { type: 'done', reason: 'stop', message: done },
          ]),
        };
      },
    });
    const events = await drain(stream);
    expect(onModelUnavailable).toHaveBeenCalledTimes(1);
    expect(events.at(-1)?.type).toBe('done');

    const tried: string[] = [];
    const halted = createAutoModelFallbackStream({
      plan,
      placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
      startAttempt: async (attempt) => {
        tried.push(attempt.modelId);
        throw new CloudAccessError('reauth_required');
      },
    });
    const haltedEvents = await drain(halted);
    expect(tried).toEqual(['missing-model']);
    expect(haltedEvents.at(-1)?.type).toBe('error');
  });

  test('propagates real CloudGatewayRequestError and header timeout through withPiStreamIdleTimeout and protectPiDurableStream', async () => {
    const plan = makePlan([makeAttempt('m1'), makeAttempt('m2')], {
      retry_on_errors: ['upstream_unavailable', 'rate_limited', 'model_unavailable', 'timeout'],
    });

    for (const err of [
      new CloudGatewayRequestError(502, 'UPSTREAM_UNAVAILABLE'),
      new CloudGatewayRequestError(429, 'RATE_LIMITED', undefined, undefined, true),
      new CloudGatewayRequestError(404, 'MODEL_UNAVAILABLE'),
      Object.assign(new Error('Cloud response headers timed out after 60 seconds.'), {
        name: 'TimeoutError',
        code: 'cloud_response_headers_timeout',
        retryable: true,
      }),
    ]) {
      const onModelUnavailable = jest.fn();
      const stream = createAutoModelFallbackStream({
        plan,
        placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
        callbacks: { onModelUnavailable },
        startAttempt: async (attempt, signal) => {
          const target = makeModel(attempt.modelId);
          const wrapped = await withPiStreamIdleTimeout((model, _ctx, opts) => {
            if (attempt.modelId === 'm1') {
              opts?.reportFetchFailure?.(err);
              return emitStream([
                {
                  type: 'error',
                  reason: 'error',
                  error: assistantFailure(model, { errorMessage: 'Connection error.' }),
                },
              ]);
            }
            const done = assistantResult(model, [{ type: 'text', text: 'ok' }], 9);
            return emitStream([
              { type: 'text_delta', contentIndex: 0, delta: 'ok', partial: done },
              { type: 'done', reason: 'stop', message: done },
            ]);
          })(target, { messages: [] } as unknown as TranscriptContext, { signal });
          return {
            resolution: makeResolution(attempt.modelId),
            stream: protectPiDurableStream(wrapped, target, [], signal),
          };
        },
      });
      const events = await drain(stream);
      expect(events.at(-1)?.type).toBe('done');
      if (err instanceof CloudGatewayRequestError && err.code === 'MODEL_UNAVAILABLE') {
        expect(onModelUnavailable).toHaveBeenCalledTimes(1);
      }
    }

    // Gateway global RATE_LIMITED (isUpstreamRateLimit=false) stops fallback immediately.
    const tried: string[] = [];
    const gatewayStream = createAutoModelFallbackStream({
      plan,
      placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
      startAttempt: async (attempt, signal) => {
        tried.push(attempt.modelId);
        const target = makeModel(attempt.modelId);
        const err = new CloudGatewayRequestError(429, 'RATE_LIMITED');
        const wrapped = await withPiStreamIdleTimeout((model, _ctx, opts) => {
          opts?.reportFetchFailure?.(err);
          return emitStream([
            {
              type: 'error',
              reason: 'error',
              error: assistantFailure(model, { errorMessage: 'Rate limited.' }),
            },
          ]);
        })(target, { messages: [] } as unknown as TranscriptContext, { signal });
        return {
          resolution: makeResolution(attempt.modelId),
          stream: protectPiDurableStream(wrapped, target, [], signal),
        };
      },
    });
    const gatewayEvents = await drain(gatewayStream);
    expect(tried).toEqual(['m1']);
    expect(gatewayEvents.at(-1)?.type).toBe('error');
  });
});
