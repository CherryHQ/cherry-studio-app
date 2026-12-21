import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  Model,
  TranscriptContext,
} from '@earendil-works/pi-ai';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';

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

import { generatePiText } from '../generatePiText';
import { createAutoModelFallbackStream } from '../piAutoModelFallback';
import { protectPiDurableStream } from '../piDurableStream';
import type { PiModelResolution, PiRuntimeDependencies } from '../piModelTypes';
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
    const webStream = createAutoModelFallbackStream({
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

  test('skips shared exhausted quota pool siblings and triggers policy refresh on MODEL_UNAVAILABLE', async () => {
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
              used_units: 100,
              limit_units: 100,
              active_reserved_units: 0,
              remaining_units: 0,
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
    const onModelUnavailable = jest.fn();

    const stream = createAutoModelFallbackStream({
      plan,
      placeholderModel: makeModel(CLOUD_AUTO_MODEL_ID),
      account,
      callbacks: { onModelUnavailable },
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
        const done = assistantResult(model, [{ type: 'text', text: 'Pool B' }]);
        return {
          resolution: makeResolution(attempt.modelId),
          stream: emitStream([{ type: 'done', reason: 'stop', message: done }]),
        };
      },
    });

    const events = await drain(stream);
    expect(tried).toEqual(['a-1', 'b-1']);
    expect(events.at(-1)?.type).toBe('done');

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
  test('routes translation via auto policy, falls back before first token, and emits usage', async () => {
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
      models: [],
      autoPolicy: policy,
    };
    const dependencies: PiRuntimeDependencies = {
      preflightModel: jest.fn(),
      resolveModel: jest.fn((model) => {
        const res = makeResolution(model.modelId);
        res.streamFn = () => {
          const target = makeModel(model.modelId);
          if (model.modelId === 'trans-1') {
            return emitStream([
              { type: 'error', reason: 'error', error: assistantFailure(target, { status: 503 }) },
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
    expect(result).toEqual({ finishReason: 'stop', text: '你好' });
    expect(onUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({ modelName: 'trans-2' }),
        usage: expect.objectContaining({ totalTokens: 18 }),
      }),
    );
  });

  test('passes agent cloudUse for quick_action and general for translation in generatePiText', async () => {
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
      models: [],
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
    expect(resolveModel.mock.calls[0]?.[5]).toBe('general');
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
