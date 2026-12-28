import {
  type CloudEnabledAutoModelPolicy,
  type CloudState,
  parseCloudAutoModelPolicy,
} from '@/shared/contracts/cloud';

import {
  buildAutoModelTurnPlan,
  cloudModelUseForAutoAction,
  computeNextAutoModelChoice,
  estimateAutoTextTokens,
  getExhaustedQuotaPoolModelIds,
  mapReasoningEffortToAutoPreference,
  profileForAutoAction,
} from '..';
import {
  callableCloudModels,
  cloudSnapshot,
} from '../../../../services/cloud/__tests__/_cloudFixtures';

function makePolicy(overrides: Record<string, unknown> = {}): CloudEnabledAutoModelPolicy {
  const parsed = parseCloudAutoModelPolicy({
    schema_version: 1,
    enabled: true,
    scope: 'plan',
    plan_id: 'plan-1',
    revision: 4,
    policy_hash: '36e4fbf5f848abe2',
    generated_at: '2026-12-15T12:00:00Z',
    refresh_interval_seconds: 300,
    router_mode: 'policy',
    auto_model: {
      id: 'auto',
      display_name: '默认',
      description: 'Auto model',
      is_default: true,
      is_free: false,
      capabilities: ['function-call', 'reasoning', 'file-input', 'image-recognition'],
      available_features: ['agent', 'chat', 'translate'],
      context_window: 128000,
      max_output_tokens: 8192,
    },
    default_profile: 'chat',
    session_stickiness: { mode: 'upgrade_only', reset_on_policy_revision_change: false },
    fallback: {
      max_attempts: 3,
      retry_on_errors: ['timeout', 'upstream_unavailable'],
      only_before_first_token: true,
    },
    profiles: {
      chat: {
        candidates: [
          {
            model_id: 'flash-chat',
            display_name: 'Flash Chat',
            endpoint_type: 'openai-chat-completions',
            health: 'healthy',
            is_free: false,
            capabilities: ['function-call'],
            context_window: 64000,
            max_output_tokens: 4096,
            min_context_tokens: 0,
            max_context_tokens: 16000,
          },
          {
            model_id: 'reason-chat',
            display_name: 'Reason Chat',
            endpoint_type: 'anthropic-messages',
            health: 'healthy',
            is_free: false,
            capabilities: ['function-call', 'reasoning', 'file-input', 'image-recognition'],
            context_window: 128000,
            max_output_tokens: 8192,
            when_reasoning: 'required',
          },
        ],
        fallback_model_ids: ['cloud-model'],
      },
    },
    ...overrides,
  });
  if (!parsed.enabled) throw new Error('Expected enabled test policy');
  return parsed;
}

function routingState(): CloudState {
  const state = cloudSnapshot();
  return {
    ...state,
    models: [
      ...state.models,
      ...callableCloudModels(
        'flash-chat',
        'reason-chat',
        'long-chat',
        'unsupported-proto',
        'translator-fast',
        'small-64k',
        'window-sized-64k',
        'large-128k',
      ),
    ],
  };
}

describe('autoModelRouter', () => {
  test('does not grant access to missing candidates from the policy alone', () => {
    const plan = buildAutoModelTurnPlan({
      policy: makePolicy(),
      cloudState: cloudSnapshot(),
      identityKey: 'id-a',
      requirements: {
        actionKind: 'agent',
        estimatedInputTokens: 100,
        sendsImages: false,
        sendsFiles: false,
        hasTools: false,
        reasoningPreference: '',
      },
    });
    expect(plan.attempts.map((item) => item.modelId)).toEqual(['cloud-model']);
  });
  test('maps actions and reasoning efforts to protocol profiles and preferences', () => {
    expect(profileForAutoAction('agent')).toBe('agent');
    expect(profileForAutoAction('translation')).toBe('translate');
    expect(profileForAutoAction('quick_action')).toBe('quick');

    expect(mapReasoningEffortToAutoPreference(undefined)).toBe('');
    expect(mapReasoningEffortToAutoPreference('none')).toBe('avoid');
    expect(mapReasoningEffortToAutoPreference('off')).toBe('avoid');
    expect(mapReasoningEffortToAutoPreference('auto')).toBe('preferred');
    expect(mapReasoningEffortToAutoPreference('default')).toBe('preferred');
    expect(mapReasoningEffortToAutoPreference('low')).toBe('required');
    expect(mapReasoningEffortToAutoPreference('high')).toBe('required');
  });

  test('falls back from missing agent/translate/quick profiles to chat or default_profile', () => {
    const state = routingState();
    const policy = makePolicy();
    const agentPlan = buildAutoModelTurnPlan({
      policy,
      cloudState: state,
      requirements: {
        actionKind: 'agent',
        estimatedInputTokens: 1000,
        maxOutputTokens: 2048,
        sendsImages: false,
        sendsFiles: false,
        hasTools: true,
        reasoningPreference: '',
      },
      identityKey: 'id-a',
    });
    expect(agentPlan.attempts.map((a) => a.modelId)).toEqual([
      'flash-chat',
      'reason-chat',
      'cloud-model',
    ]);

    const quickWithTranslateDefault = makePolicy({
      default_profile: 'translate',
      profiles: {
        translate: {
          candidates: [
            {
              model_id: 'translator-fast',
              display_name: 'Translator Fast',
              endpoint_type: 'openai-chat-completions',
              health: 'healthy',
              is_free: false,
              capabilities: [],
              context_window: 32000,
              max_output_tokens: 4096,
            },
          ],
          fallback_model_ids: [],
        },
      },
    });
    const quickPlan = buildAutoModelTurnPlan({
      policy: quickWithTranslateDefault,
      cloudState: state,
      requirements: {
        actionKind: 'quick_action',
        estimatedInputTokens: 500,
        maxOutputTokens: 512,
        sendsImages: false,
        sendsFiles: false,
        hasTools: false,
        reasoningPreference: 'avoid',
      },
      identityKey: 'id-a',
    });
    expect(quickPlan.attempts.map((a) => a.modelId)).toEqual(['translator-fast']);
  });

  test('orders strict matches ahead of relaxed hard-matches and entitled fallback_model_ids', () => {
    const state = routingState();
    const policy = makePolicy({
      profiles: {
        agent: {
          candidates: [
            {
              model_id: 'flash-chat',
              display_name: 'Flash Chat',
              endpoint_type: 'openai-chat-completions',
              health: 'healthy',
              is_free: false,
              capabilities: ['function-call'],
              context_window: 64000,
              max_output_tokens: 4096,
              min_context_tokens: 0,
              max_context_tokens: 2000,
            },
            {
              model_id: 'long-chat',
              display_name: 'Long Chat',
              endpoint_type: 'anthropic-messages',
              health: 'healthy',
              is_free: false,
              capabilities: ['function-call'],
              context_window: 128000,
              max_output_tokens: 8192,
              min_context_tokens: 2001,
              max_context_tokens: 60000,
            },
            {
              model_id: 'unsupported-proto',
              display_name: 'Unsupported Proto',
              endpoint_type: 'google-generative-ai',
              health: 'healthy',
              is_free: false,
              capabilities: ['function-call'],
              context_window: 128000,
              max_output_tokens: 8192,
            },
          ],
          fallback_model_ids: ['cloud-model', 'unowned-model'],
        },
      },
    });

    const plan = buildAutoModelTurnPlan({
      policy,
      cloudState: state,
      requirements: {
        actionKind: 'agent',
        estimatedInputTokens: 5000,
        maxOutputTokens: 2000,
        sendsImages: false,
        sendsFiles: false,
        hasTools: true,
        reasoningPreference: '',
      },
      identityKey: 'id-a',
    });

    expect(plan.attempts.map((a) => [a.modelId, a.source])).toEqual([
      ['long-chat', 'strict'],
      ['flash-chat', 'relaxed'],
      ['cloud-model', 'fallback'],
    ]);
  });

  test('enforces file-input, image-recognition, reasoning, and window hard constraints', () => {
    const state = routingState();
    const policy = makePolicy();
    const plan = buildAutoModelTurnPlan({
      policy,
      cloudState: state,
      requirements: {
        actionKind: 'agent',
        estimatedInputTokens: 65000,
        maxOutputTokens: 4096,
        sendsImages: true,
        sendsFiles: true,
        hasTools: true,
        reasoningPreference: 'required',
      },
      identityKey: 'id-a',
    });
    expect(plan.attempts.map((a) => a.modelId)).toEqual(['reason-chat']);
  });

  test('handles upgrade_only, conversation, none stickiness and identity/revision resets', () => {
    const state = routingState();
    const policy = makePolicy();
    const requirements = {
      actionKind: 'agent' as const,
      estimatedInputTokens: 1000,
      maxOutputTokens: 1024,
      sendsImages: false,
      sendsFiles: false,
      hasTools: true,
      reasoningPreference: '' as const,
    };

    const plan = buildAutoModelTurnPlan({
      policy,
      cloudState: state,
      requirements,
      stickyChoice: { identityKey: 'id-a', modelId: 'reason-chat', version: 'plan/plan-1/4' },
      identityKey: 'id-a',
    });
    expect(plan.sticky?.modelId).toBe('reason-chat');
    expect(plan.attempts[0]?.modelId).toBe('reason-chat');

    // Under upgrade_only, falling back temporarily to flash-chat keeps reason-chat sticky.
    expect(computeNextAutoModelChoice(plan, 'flash-chat', 'id-a')).toEqual({
      identityKey: 'id-a',
      modelId: 'reason-chat',
      version: 'plan/plan-1/4',
    });

    // Under conversation mode, falling back commits the new actual model.
    const convoPlan = buildAutoModelTurnPlan({
      policy: makePolicy({
        session_stickiness: { mode: 'conversation', reset_on_policy_revision_change: true },
      }),
      cloudState: state,
      requirements,
      stickyChoice: { identityKey: 'id-a', modelId: 'reason-chat', version: 'plan/plan-1/4' },
      identityKey: 'id-a',
    });
    expect(computeNextAutoModelChoice(convoPlan, 'flash-chat', 'id-a')).toEqual({
      identityKey: 'id-a',
      modelId: 'flash-chat',
      version: 'plan/plan-1/4',
    });

    const noStickiness = buildAutoModelTurnPlan({
      policy: makePolicy({
        session_stickiness: { mode: 'none', reset_on_policy_revision_change: false },
      }),
      cloudState: state,
      requirements,
      stickyChoice: { identityKey: 'id-a', modelId: 'reason-chat', version: 'plan/plan-1/4' },
      identityKey: 'id-a',
    });
    expect(noStickiness.sticky).toBeUndefined();
    expect(noStickiness.attempts[0]?.modelId).toBe('flash-chat');
    expect(computeNextAutoModelChoice(noStickiness, 'flash-chat', 'id-a')).toBeNull();

    // Different identity or changed revision when reset=true clears sticky priority.
    const mismatchIdentity = buildAutoModelTurnPlan({
      policy,
      cloudState: state,
      requirements,
      stickyChoice: { identityKey: 'id-b', modelId: 'reason-chat', version: 'plan/plan-1/4' },
      identityKey: 'id-a',
    });
    expect(mismatchIdentity.sticky).toBeUndefined();
    expect(mismatchIdentity.attempts[0]?.modelId).toBe('flash-chat');

    const resetRevision = buildAutoModelTurnPlan({
      policy: makePolicy({
        session_stickiness: { mode: 'upgrade_only', reset_on_policy_revision_change: true },
      }),
      cloudState: state,
      requirements,
      stickyChoice: { identityKey: 'id-a', modelId: 'reason-chat', version: 'plan/plan-1/3' },
      identityKey: 'id-a',
    });
    expect(resetRevision.sticky).toBeUndefined();
  });

  test('identifies sibling models sharing only exhausted quota pools', () => {
    const state = routingState();
    const basePool = state.account!.quota_pools[0]!;
    state.account!.quota_pools = [
      {
        ...basePool,
        allocation_id: 'pool-shared',
        model_ids: ['model-a', 'model-b', 'model-c'],
        windows: [
          { ...basePool.windows[0]!, limit_units: 100, used_units: 100, remaining_units: 0 },
        ],
      },
      {
        ...basePool,
        allocation_id: 'pool-backup',
        model_ids: ['model-c', 'model-d'],
        windows: [
          { ...basePool.windows[0]!, limit_units: 100, used_units: 10, remaining_units: 90 },
        ],
      },
    ];

    const skipped = getExhaustedQuotaPoolModelIds(state.account, 'model-a');
    expect(skipped.has('model-a')).toBe(true);
    expect(skipped.has('model-b')).toBe(true);
    expect(skipped.has('model-c')).toBe(false);
    expect(skipped.has('model-d')).toBe(false);
  });

  test('reserves realistic default output headroom when maxOutputTokens is omitted without rejecting window-sized models', () => {
    const state = routingState();
    const policy = makePolicy({
      profiles: {
        agent: {
          candidates: [
            {
              model_id: 'small-64k',
              display_name: 'Small 64k',
              endpoint_type: 'anthropic-messages',
              health: 'healthy',
              is_free: false,
              capabilities: ['function-call'],
              context_window: 64_000,
              max_output_tokens: 8_192,
            },
            {
              model_id: 'window-sized-64k',
              display_name: 'Window Sized 64k',
              endpoint_type: 'openai-chat-completions',
              health: 'healthy',
              is_free: false,
              capabilities: ['function-call'],
              context_window: 64_000,
              max_output_tokens: 64_000,
            },
            {
              model_id: 'large-128k',
              display_name: 'Large 128k',
              endpoint_type: 'openai-chat-completions',
              health: 'healthy',
              is_free: false,
              capabilities: ['function-call'],
              context_window: 128_000,
              max_output_tokens: 8_192,
            },
          ],
          fallback_model_ids: [],
        },
      },
    });

    // Omitted maxOutputTokens: 60,000 input leaves too little room for default headroom on 64k candidates.
    const omittedPlan = buildAutoModelTurnPlan({
      policy,
      cloudState: state,
      requirements: {
        actionKind: 'agent',
        estimatedInputTokens: 60_000,
        sendsImages: false,
        sendsFiles: false,
        hasTools: true,
        reasoningPreference: '',
      },
      identityKey: 'id-a',
    });
    expect(omittedPlan.attempts.map((a) => a.modelId)).toEqual(['large-128k']);

    // Explicit maxOutputTokens: 2000 fits inside 64,000 context window.
    const explicitPlan = buildAutoModelTurnPlan({
      policy,
      cloudState: state,
      requirements: {
        actionKind: 'agent',
        estimatedInputTokens: 60_000,
        maxOutputTokens: 2_000,
        sendsImages: false,
        sendsFiles: false,
        hasTools: true,
        reasoningPreference: '',
      },
      identityKey: 'id-a',
    });
    expect(explicitPlan.attempts.map((a) => a.modelId)).toEqual([
      'small-64k',
      'window-sized-64k',
      'large-128k',
    ]);

    // Window-sized candidate still matches a small 1,000-token input when maxOutputTokens is omitted.
    const smallInputPlan = buildAutoModelTurnPlan({
      policy,
      cloudState: state,
      requirements: {
        actionKind: 'agent',
        estimatedInputTokens: 1_000,
        sendsImages: false,
        sendsFiles: false,
        hasTools: true,
        reasoningPreference: '',
      },
      identityKey: 'id-a',
    });
    expect(smallInputPlan.attempts.map((a) => a.modelId)).toEqual([
      'small-64k',
      'window-sized-64k',
      'large-128k',
    ]);
  });

  test('unifies actionKind to CloudModelUse, filters unavailable catalog candidates, and estimates CJK conservatively', () => {
    expect(cloudModelUseForAutoAction('agent')).toBe('agent');
    expect(cloudModelUseForAutoAction('quick_action')).toBe('agent');
    expect(cloudModelUseForAutoAction('translation')).toBe('translate');

    const chinese = '你好世界这是一个中文测试提示词';
    expect(estimateAutoTextTokens(chinese)).toBeGreaterThan(chinese.length);
    expect(estimateAutoTextTokens('hello world!')).toBe(3);

    const baseState = cloudSnapshot();
    const state: CloudState = {
      ...baseState,
      models: [
        {
          ...baseState.models[0]!,
          id: 'chat-only',
          available_features: ['chat'],
        },
        {
          ...baseState.models[0]!,
          id: 'trans-ok',
          available_features: ['translate'],
        },
      ],
      account: {
        ...baseState.account!,
        entitlements: [
          {
            ...baseState.account!.entitlements[0]!,
            model_ids: ['chat-only', 'trans-ok'],
          },
        ],
      },
    };
    const policy = makePolicy({
      profiles: {
        translate: {
          candidates: [
            {
              model_id: 'chat-only',
              display_name: 'Chat Only',
              endpoint_type: 'anthropic-messages',
              health: 'healthy',
              is_free: false,
              capabilities: [],
              context_window: 128_000,
              max_output_tokens: 8_192,
            },
            {
              model_id: 'trans-ok',
              display_name: 'Trans OK',
              endpoint_type: 'anthropic-messages',
              health: 'healthy',
              is_free: false,
              capabilities: [],
              context_window: 128_000,
              max_output_tokens: 8_192,
            },
          ],
          fallback_model_ids: [],
        },
      },
    });
    const transPlan = buildAutoModelTurnPlan({
      policy,
      cloudState: state,
      requirements: {
        actionKind: 'translation',
        estimatedInputTokens: 100,
        sendsImages: false,
        sendsFiles: false,
        hasTools: false,
        reasoningPreference: '',
      },
      identityKey: 'id-a',
    });
    expect(transPlan.attempts.map((a) => a.modelId)).toEqual(['trans-ok']);
  });
});
