import {
  CloudAccountSchema,
  CloudPlansSchema,
  CloudPublicPlansSchema,
  cloudModelUnavailable,
  getActiveCloudEntitlements,
  getAvailableCloudSubscriptionModelIds,
  CloudModelCatalogSchema,
  resolveCloudDefaultModelId,
  type CloudState,
  isCloudModelDefinitelyUnavailable,
  supportsCloudModelUse,
} from '@/shared/contracts/cloud';
import {
  DEFAULT_MODEL_CONTEXT_WINDOW,
  DEFAULT_MODEL_MAX_OUTPUT_TOKENS,
} from '@/shared/utils/modelTokenLimits';

import { cloudSnapshot } from './_cloudFixtures';

const now = Date.parse('2026-10-31T00:00:00Z');

test('effective free and paid plans grant access to the models in their rules', () => {
  const state = cloudSnapshot();
  state.models[0].available_features = ['chat'];
  const entitlement = state.account!.entitlements[0];
  entitlement.is_free = true;
  expect(cloudModelUnavailable(state, 'cloud-model', 'agent', now)).toBeUndefined();
  expect(getActiveCloudEntitlements(state, now)).toEqual([]);
  entitlement.model_ids = ['another-model'];
  expect(cloudModelUnavailable(state, 'cloud-model', 'agent', now)).toBe('subscription_required');
  const paid = { ...entitlement, is_free: false, model_ids: ['another-model'] };
  state.account!.entitlements.push(paid);
  expect(cloudModelUnavailable(state, 'cloud-model', 'agent', now)).toBe('subscription_required');
  paid.model_ids.push('cloud-model');
  expect(cloudModelUnavailable(state, 'cloud-model', 'agent', now)).toBeUndefined();
});

test.each([
  { features: ['agent'], agent: true, general: false },
  { features: ['chat'], agent: true, general: false },
  { features: ['agent', 'translate'], agent: true, general: false },
  { features: ['chat', 'translate'], agent: true, general: true },
  { features: ['translate'], agent: false, general: false },
  { features: [], agent: false, general: false },
])('checks Agent and general support for $features', ({ features, agent, general }) => {
  const model = { ...cloudSnapshot().models[0], available_features: features };
  expect(supportsCloudModelUse(model, 'agent')).toBe(agent);
  expect(supportsCloudModelUse(model, 'general')).toBe(general);
});

test('expired and not-yet-active entitlements cannot grant a model', () => {
  const state = cloudSnapshot();
  state.account!.entitlements[0].expires_at = '2026-10-30T00:00:00Z';
  expect(cloudModelUnavailable(state, 'cloud-model', 'agent', now)).toBe('subscription_required');
  state.account!.entitlements[0].expires_at = '2099-01-01T00:00:00Z';
  state.account!.entitlements[0].starts_at = '2026-11-01T00:00:00Z';
  expect(cloudModelUnavailable(state, 'cloud-model', 'agent', now)).toBe('subscription_required');
});

test('stale or signed-out state never grants access even if it carries previous data', () => {
  const state = cloudSnapshot();
  expect(cloudModelUnavailable({ ...state, phase: 'error' }, 'cloud-model', 'agent', now)).toBe(
    'unavailable',
  );
  expect(
    cloudModelUnavailable({ ...state, phase: 'signed_out' }, 'cloud-model', 'agent', now),
  ).toBe('signed_out');
});

test.each([
  { phase: 'loading' },
  { phase: 'error' },
  { phase: 'signed_out' },
  { phase: 'signed_out', guestCatalog: 'loading' },
  { phase: 'signed_out', guestCatalog: 'error' },
] as const)('defers a decision about a stored model during %o', (snapshot) => {
  const state: CloudState = { ...cloudSnapshot(), account: null, models: [], ...snapshot };
  expect(isCloudModelDefinitelyUnavailable(state, 'cloud-model', 'general')).toBe(false);
  expect(cloudModelUnavailable(state, 'cloud-model', 'general', now)).toBe('unavailable');
});

test.each(['reauth_required', 'account_disabled'] as const)(
  'blocks a stored model on %s even when its catalog entry is missing',
  (accountIssue) => {
    const state: CloudState = { ...cloudSnapshot(), phase: 'error', accountIssue, models: [] };
    expect(isCloudModelDefinitelyUnavailable(state, 'cloud-model', 'general')).toBe(true);
  },
);

test('keeps confirmed catalog, login, plan and use restrictions for stored models', () => {
  const state = cloudSnapshot();
  const modelId = state.models[0].id;
  expect(isCloudModelDefinitelyUnavailable(state, modelId, 'general')).toBe(false);
  expect(isCloudModelDefinitelyUnavailable(state, 'removed', 'general')).toBe(true);
  const signedOut: CloudState = { ...state, account: null, phase: 'signed_out' };
  expect(isCloudModelDefinitelyUnavailable(signedOut, modelId, 'general')).toBe(true);
  expect(
    isCloudModelDefinitelyUnavailable(
      { ...signedOut, guestCatalog: 'ready' },
      'removed',
      'general',
    ),
  ).toBe(true);
  state.account!.entitlements[0].model_ids = [];
  expect(isCloudModelDefinitelyUnavailable(state, modelId, 'general')).toBe(true);
  state.account!.entitlements[0].model_ids = [modelId];
  state.models[0].available_features = ['chat'];
  expect(isCloudModelDefinitelyUnavailable(state, modelId, 'general')).toBe(true);
  expect(isCloudModelDefinitelyUnavailable(state, modelId, 'agent')).toBe(false);
});

test('missing quota data does not hide an entitled model', () => {
  const state = cloudSnapshot();
  state.account!.quota_pools = [];
  expect(cloudModelUnavailable(state, 'cloud-model', 'agent', now)).toBeUndefined();
});

test('the wire contract retains reserved money units and subscription-month dates', () => {
  const state = cloudSnapshot();
  expect(CloudAccountSchema.parse(state.account).quota_pools[0].windows[0]).toMatchObject({
    remaining_units: 7_000_000,
    active_reserved_units: 1_000_000,
    window_type: 'subscription_month',
    period_end: '2099-01-01T00:00:00Z',
  });
  expect(CloudPlansSchema.parse(state.plans).entitlements).toEqual([]);
  delete state.account!.quota_pools[0].currency;
  expect(CloudAccountSchema.safeParse(state.account).success).toBe(false);
});

test('the plans contract keeps available paid plans when there is no current subscription', () => {
  const plan = {
    id: 'available-paid-plan',
    display_name: 'Paid plan',
    is_free: false,
    subscription_price: {
      product_name: 'Monthly plan',
      currency: 'USD',
      interval: 'month',
      unit_amount: 1000,
    },
  };
  const plans = CloudPlansSchema.parse({
    measured_at: '2026-10-31T00:00:00Z',
    available_plans: [plan],
    entitlements: [],
  });
  expect(plans.available_plans).toEqual([plan]);
});

test('parses plan display metadata leniently while keeping billing fields strict', () => {
  const basePlan = {
    id: 'plus',
    display_name: 'Cherry Plus',
    is_free: false,
    subscription_price: {
      product_name: 'Cherry Plus',
      currency: 'CNY',
      interval: 'month',
      unit_amount: 1990,
    },
  };
  const parsed = CloudPlansSchema.parse({
    measured_at: '2026-12-08T06:00:00Z',
    entitlements: [],
    available_plans: [
      {
        ...basePlan,
        display: {
          subtitle: '  适合日常使用  ',
          badge: '推荐',
          highlights: ['1', '2', '3', '4', '5', '6', '7'],
          sort_order: 10,
          unknown_flag: true,
          localizations: {
            en: { subtitle: 'For everyday use', badge: 'Recommended', highlights: [] },
            'zh-CN': { highlights: ['多端共用套餐', '   ', 'bad\u0000text', '按月提供额度'] },
            fr: { badge: 'Populaire' },
          },
        },
      },
      { ...basePlan, id: 'null-display', display: null },
      {
        ...basePlan,
        id: 'bad-display',
        display: {
          subtitle: 123,
          badge: 'x'.repeat(33),
          highlights: [null, 'x'.repeat(121), ''],
          sort_order: -5,
          localizations: 'invalid',
        },
      },
    ],
  });

  expect(parsed.available_plans[0].display).toEqual({
    subtitle: '适合日常使用',
    badge: '推荐',
    highlights: ['1', '2', '3', '4', '5', '6'],
    sort_order: 10,
    localizations: {
      en: { subtitle: 'For everyday use', badge: 'Recommended', highlights: undefined },
      'zh-CN': {
        subtitle: undefined,
        badge: undefined,
        highlights: ['多端共用套餐', '按月提供额度'],
      },
    },
  });
  expect(parsed.available_plans[1].display).toBeUndefined();
  expect(parsed.available_plans[2].display).toEqual({
    subtitle: undefined,
    badge: undefined,
    highlights: undefined,
    sort_order: undefined,
    localizations: undefined,
  });

  expect(() =>
    CloudPlansSchema.parse({
      measured_at: '2026-12-08T06:00:00Z',
      entitlements: [],
      available_plans: [
        {
          ...basePlan,
          subscription_price: { ...basePlan.subscription_price, unit_amount: -1 },
        },
      ],
    }),
  ).toThrow();
});

test('preserves advertised rules for paid, free-plan, AMD and standalone models', () => {
  const base = cloudSnapshot().models[0];
  const data = [
    base,
    { ...base, id: 'free-plan', is_free: true },
    {
      ...base,
      id: 'amd/chat',
      provider: 'amd',
      requires_plan: false,
      is_free: true,
      endpoint_type: 'openai-chat-completions',
      activation_required: true,
      activation_endpoint: '/api/v1/amd/desktop/entry',
    },
    { ...base, id: 'standalone', requires_plan: false, standalone: true, is_free: true },
  ];
  expect(CloudModelCatalogSchema.parse({ data })).toEqual({ data });
  expect(CloudModelCatalogSchema.parse({ data: [] }).data).toEqual([]);
});

test('reads usable rows and fields independently, applying defaults to missing or invalid metadata', () => {
  const routing = { id: 'cloud-model', endpoint_type: 'anthropic-messages' };
  const { data } = CloudModelCatalogSchema.parse({
    data: [
      null,
      { endpoint_type: routing.endpoint_type },
      { ...routing, id: ' ' },
      {
        ...routing,
        display_name: null,
        context_window: -1,
        capabilities: ['function-call', {}],
        available_features: ['chat', 3, 'translate'],
        requires_login: 'false',
        extra_field: true,
      },
    ],
  });
  expect(data).toEqual([
    {
      ...routing,
      display_name: routing.id,
      context_window: DEFAULT_MODEL_CONTEXT_WINDOW,
      max_output_tokens: DEFAULT_MODEL_MAX_OUTPUT_TOKENS,
      capabilities: ['function-call'],
      available_features: ['chat', 'translate'],
      requires_login: true,
      requires_plan: true,
      is_free: false,
      is_default: false,
      standalone: false,
      provider: null,
      activation_required: false,
      activation_endpoint: null,
    },
  ]);
  expect(CloudModelCatalogSchema.parse({}).data).toEqual([]);
  expect(CloudModelCatalogSchema.parse({ data: null }).data).toEqual([]);
});

test('defaults each field independently for models with only an ID or additional provider metadata', () => {
  const { data } = CloudModelCatalogSchema.parse({
    data: [
      { id: 'bare-model' },
      {
        id: 'partner-model',
        endpoint_type: 'future-protocol',
        provider: 'partner',
        requires_plan: false,
        activation_endpoint: '/activate',
      },
    ],
  });
  expect(data).toMatchObject([
    {
      id: 'bare-model',
      display_name: 'bare-model',
      endpoint_type: 'anthropic-messages',
      requires_plan: true,
      activation_required: false,
    },
    {
      id: 'partner-model',
      endpoint_type: 'anthropic-messages',
      requires_plan: false,
      activation_required: false,
    },
  ]);
});

describe('catalog default model resolution', () => {
  test('parses is_default with a false fallback for missing or invalid values', () => {
    const { data } = CloudModelCatalogSchema.parse({
      data: [
        { id: 'default-model', is_default: true },
        { id: 'non-default', is_default: false },
        { id: 'invalid-default', is_default: 'yes' },
        { id: 'omitted-default' },
      ],
    });
    expect(data.map((model) => ({ id: model.id, is_default: model.is_default }))).toEqual([
      { id: 'default-model', is_default: true },
      { id: 'non-default', is_default: false },
      { id: 'invalid-default', is_default: false },
      { id: 'omitted-default', is_default: false },
    ]);
  });

  test('resolves an entitled free is_default model with agent support and remaining quota', () => {
    const state = cloudSnapshot();
    const base = state.models[0]!;
    state.account!.entitlements[0]!.is_free = true;
    state.account!.entitlements[0]!.model_ids = ['deepseek-free'];
    state.account!.quota_pools[0]!.model_ids = ['deepseek-free'];

    expect(
      resolveCloudDefaultModelId(
        { ...state, models: [{ ...base, id: 'deepseek-free', is_free: true, is_default: true }] },
        now,
      ),
    ).toBe('deepseek-free');
  });

  test('also resolves when no quota pool lists the default free model', () => {
    const state = cloudSnapshot();
    const base = state.models[0]!;
    state.account!.entitlements[0]!.is_free = true;
    state.account!.entitlements[0]!.model_ids = ['deepseek-free'];
    state.account!.quota_pools = [];

    expect(
      resolveCloudDefaultModelId(
        { ...state, models: [{ ...base, id: 'deepseek-free', is_free: true, is_default: true }] },
        now,
      ),
    ).toBe('deepseek-free');
  });

  test('allows a multi-pool model when at least one pool still has remaining settled quota', () => {
    const state = cloudSnapshot();
    const base = state.models[0]!;
    const pool = state.account!.quota_pools[0]!;
    state.account!.entitlements[0]!.is_free = true;
    state.account!.entitlements[0]!.model_ids = ['deepseek-free'];
    state.account!.quota_pools = [
      {
        ...pool,
        allocation_id: 'exhausted-pool',
        model_ids: ['deepseek-free'],
        windows: [{ ...pool.windows[0]!, limit_units: 100, used_units: 100, remaining_units: 0 }],
      },
      {
        ...pool,
        allocation_id: 'available-pool',
        model_ids: ['deepseek-free'],
        windows: [
          {
            ...pool.windows[0]!,
            limit_units: 100,
            used_units: 50,
            active_reserved_units: 50,
            remaining_units: 0,
          },
        ],
      },
    ];

    expect(
      resolveCloudDefaultModelId(
        { ...state, models: [{ ...base, id: 'deepseek-free', is_free: true, is_default: true }] },
        now,
      ),
    ).toBe('deepseek-free');
  });

  test('returns null for unentitled, locked AMD, non-agent, exhausted, or guest default models', () => {
    const state = cloudSnapshot();
    const base = state.models[0]!;
    state.account!.entitlements[0]!.is_free = true;
    state.account!.entitlements[0]!.model_ids = ['translate-only', 'exhausted'];
    const models = [
      { ...base, id: 'paid-default', is_free: false, is_default: true },
      {
        ...base,
        id: 'translate-only',
        is_free: true,
        is_default: true,
        available_features: ['translate'],
      },
      {
        ...base,
        id: 'amd/locked',
        provider: 'amd',
        endpoint_type: 'openai-chat-completions' as const,
        requires_plan: false,
        is_free: true,
        is_default: true,
        activation_required: true,
        activation_endpoint: '/api/v1/amd/desktop/entry',
      },
      { ...base, id: 'exhausted', is_free: true, is_default: true },
    ];
    state.account!.quota_pools[0]!.model_ids = ['exhausted'];
    state.account!.quota_pools[0]!.windows[0]!.used_units =
      state.account!.quota_pools[0]!.windows[0]!.limit_units;

    expect(resolveCloudDefaultModelId({ ...state, models }, now)).toBeNull();
    expect(
      resolveCloudDefaultModelId(
        {
          ...state,
          phase: 'signed_out',
          account: null,
          guestCatalog: 'ready',
          models: [
            {
              ...base,
              id: 'guest-default',
              is_free: true,
              is_default: true,
              requires_login: false,
              requires_plan: false,
              standalone: true,
            },
          ],
        },
        now,
      ),
    ).toBeNull();
  });

  test('resolves a standalone chat-only default model and rejects pools with zero-limit or partially exhausted windows', () => {
    const state = cloudSnapshot();
    const base = state.models[0]!;
    const pool = state.account!.quota_pools[0]!;
    const win = pool.windows[0]!;
    state.account!.entitlements = [];
    state.account!.quota_pools = [
      {
        ...pool,
        allocation_id: 'mixed-windows',
        model_ids: ['standalone-default'],
        windows: [
          { ...win, window_type: 'rolling', limit_units: 100, used_units: 20, remaining_units: 80 },
          {
            ...win,
            window_type: 'calendar_day',
            limit_units: 100,
            used_units: 100,
            remaining_units: 0,
          },
        ],
      },
      {
        ...pool,
        allocation_id: 'zero-limit',
        model_ids: ['standalone-default'],
        windows: [{ ...win, limit_units: 0, used_units: 0, remaining_units: 0 }],
      },
    ];

    const standaloneChatDefault = {
      ...base,
      id: 'standalone-default',
      requires_plan: false,
      is_free: true,
      is_default: true,
      standalone: true,
      available_features: ['chat'],
    };

    expect(
      resolveCloudDefaultModelId({ ...state, models: [standaloneChatDefault] }, now),
    ).toBeNull();

    state.account!.quota_pools.push({
      ...pool,
      allocation_id: 'available-pool',
      model_ids: ['standalone-default'],
      windows: [{ ...win, limit_units: 100, used_units: 10, remaining_units: 90 }],
    });

    expect(resolveCloudDefaultModelId({ ...state, models: [standaloneChatDefault] }, now)).toBe(
      'standalone-default',
    );
  });

  test('prefers the first usable paid default and falls back to free when paid quota is exhausted', () => {
    const state = cloudSnapshot();
    const paid = { ...state.models[0]!, is_default: true };
    const free = { ...paid, id: 'free', is_free: true, requires_plan: false };
    const catalog = { ...state, models: [free, paid] };
    expect(resolveCloudDefaultModelId(catalog, now)).toBe(paid.id);
    const window = state.account!.quota_pools[0]!.windows[0]!;
    window.used_units = window.limit_units;
    expect(resolveCloudDefaultModelId(catalog, now)).toBe(free.id);
  });

  test('skips ineligible default models and picks the first usable free default', () => {
    const state = cloudSnapshot();
    const base = state.models[0]!;
    state.account!.entitlements = [];
    const pool = state.account!.quota_pools[0]!;
    state.account!.quota_pools = [
      {
        ...pool,
        allocation_id: 'exhausted-pool',
        model_ids: ['exhausted-default'],
        windows: [{ ...pool.windows[0]!, limit_units: 100, used_units: 100, remaining_units: 0 }],
      },
    ];

    const models = [
      {
        ...base,
        id: 'paid-default',
        is_free: false,
        is_default: true,
        requires_plan: true,
        standalone: true,
      },
      {
        ...base,
        id: 'exhausted-default',
        is_free: true,
        is_default: true,
        requires_plan: false,
        standalone: true,
      },
      {
        ...base,
        id: 'usable-free-default',
        is_free: true,
        is_default: true,
        requires_plan: false,
        standalone: true,
      },
    ];

    expect(resolveCloudDefaultModelId({ ...state, models }, now)).toBe('usable-free-default');
  });
});

test('parses plan model allowances without requiring the new fields on older payloads', () => {
  const allowance = {
    allocation_id: 'monthly',
    measurement_kind: 'money',
    currency: 'CNY',
    limit_units: 90_000_000,
    display_limit_units: 60_000_000,
    window_type: 'rolling',
    duration_seconds: 604_800,
  };
  const { available_plans: plans } = CloudPlansSchema.parse({
    measured_at: '2026-10-31T00:00:00Z',
    entitlements: [],
    available_plans: [
      {
        id: 'plus',
        display_name: 'Plus',
        is_free: false,
        official_relay_included: true,
        models: [
          { id: 'display', display_name: '  Plan model  ', monthly_allowance: allowance },
          { id: 'legacy' },
          { id: 'invalid', display_name: 12, monthly_allowance: { ...allowance, limit_units: -1 } },
        ],
      },
      { id: 'old', display_name: 'Old', is_free: false, official_relay_included: 'true' },
    ],
  });
  expect(plans[0]).toMatchObject({
    official_relay_included: true,
    models: [
      { id: 'display', display_name: 'Plan model', monthly_allowance: allowance },
      { id: 'legacy' },
      { id: 'invalid', display_name: undefined, monthly_allowance: undefined },
    ],
  });
  expect(plans[1]?.official_relay_included).toBeUndefined();
  expect(plans[1]?.models).toBeUndefined();
});

test('CloudPublicPlansSchema maps public plans and money allowances for guest previews', () => {
  const parsed = CloudPublicPlansSchema.parse({
    measured_at: '2026-10-31T00:00:00Z',
    plans: [
      {
        id: 'plus',
        display_name: 'Cherry Plus',
        is_free: false,
        subscription_price: {
          product_name: 'Cherry Plus',
          currency: 'CNY',
          interval: 'month',
          unit_amount: 1990,
        },
        models: [
          {
            id: 'deepseek-v4.1-flash',
            display_name: 'DeepSeek V4.1 Flash 1017',
            monthly_allowance: {
              allocation_id: 'pool-1',
              measurement_kind: 'money',
              currency: 'CNY',
              limit_units: 60_000_000,
            },
          },
          {
            id: 'requests-model',
            monthly_allowance: {
              allocation_id: 'pool-2',
              measurement_kind: 'requests',
              limit_units: 300,
            },
          },
        ],
      },
    ],
  });

  expect(parsed.entitlements).toEqual([]);
  expect(parsed.available_plans[0]?.models?.[0]?.monthly_allowance).toMatchObject({
    currency: 'CNY',
    limit_units: 60_000_000,
    display_limit_units: 60_000_000,
  });
  expect(parsed.available_plans[0]?.models?.[1]?.monthly_allowance).toMatchObject({
    measurement_kind: 'requests',
    limit_units: 300,
  });
});

test('subscription picker requires current paid coverage without hiding on stale local quota', () => {
  const state = cloudSnapshot();
  const model = state.models[0]!;
  const { quota_pools, entitlements } = state.account!;
  expect(getAvailableCloudSubscriptionModelIds(state, 'agent', now)).toEqual(new Set([model.id]));
  expect(
    getAvailableCloudSubscriptionModelIds({ ...state, phase: 'error' }, 'agent', now).size,
  ).toBe(0);
  expect(
    getAvailableCloudSubscriptionModelIds(state, 'agent', Date.parse(entitlements[0]!.expires_at!))
      .size,
  ).toBe(0);

  // Quota enforcement happens at the gateway; stale client quota snapshots must not hide recovery models.
  const window = quota_pools[0]!.windows[0]!;
  window.used_units = window.limit_units;
  expect(getAvailableCloudSubscriptionModelIds(state, 'agent', now)).toEqual(new Set([model.id]));
});
