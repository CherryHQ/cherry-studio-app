import {
  CLOUD_AUTO_MODEL_ID,
  cloudModelUnavailable,
  CloudPlansSchema,
  CloudPlanPendingPurchaseSchema,
  CloudPublicPlansSchema,
  type CloudState,
  CloudWechatAppEntrustSchema,
  CloudWechatPurchaseSchema,
  CloudWechatQuoteSchema,
  getActiveCloudEntitlements,
  parseCloudAutoModelPolicy,
  resolveCloudDefaultModelId,
  resolveOriginBoundHttpsUrl,
} from '../cloud';

const now = Date.parse('2026-11-12T00:00:00Z');
const active: CloudState = {
  phase: 'ready',
  isRefreshing: false,
  account: {
    measured_at: '2026-11-12T00:00:00Z',
    account: { id: 'account-1', status: 'active' },
    device: { id: 'device-1' },
    entitlements: [
      {
        plan_id: 'paid',
        is_free: false,
        status: 'active',
        model_ids: ['chat'],
        starts_at: '2026-11-01T00:00:00Z',
        expires_at: '2026-12-01T00:00:00Z',
      },
    ],
    quota_pools: [],
  },
  plans: null,
  models: [],
};

describe('active cloud subscriptions', () => {
  test('recognizes a paid subscription even when quota and model projection are not available', () => {
    expect(getActiveCloudEntitlements(active, now)).toEqual(active.account!.entitlements);
  });

  test.each([
    { is_free: true },
    { status: 'inactive' as const },
    { status: 'expired' as const },
    { starts_at: '2026-12-01T00:00:00Z' },
    { expires_at: '2026-11-12T00:00:00Z' },
  ])('rejects an entitlement that is not a current paid subscription: %p', (change) => {
    const account = active.account!;
    expect(
      getActiveCloudEntitlements(
        {
          ...active,
          account: { ...account, entitlements: [{ ...account.entitlements[0]!, ...change }] },
        },
        now,
      ),
    ).toEqual([]);
  });

  test.each(['loading', 'signed_out'] as const)(
    'does not trust an old snapshot while %s',
    (phase) => {
      expect(getActiveCloudEntitlements({ ...active, phase }, now)).toEqual([]);
    },
  );

  test('a failed refresh keeps the last confirmed subscription visible until it expires', () => {
    const stale = { ...active, phase: 'error' } as const;
    expect(getActiveCloudEntitlements(stale, now)).toEqual(active.account!.entitlements);
    expect(getActiveCloudEntitlements(stale, Date.parse('2026-12-01T00:00:00Z'))).toEqual([]);
  });

  test('rejects a disabled cloud account', () => {
    expect(
      getActiveCloudEntitlements(
        {
          ...active,
          account: { ...active.account!, account: { id: 'account-1', status: 'disabled' } },
        },
        now,
      ),
    ).toEqual([]);
  });

  test('normalizes app_store_product_ids on public plans and ignores malformed values', () => {
    const parsed = CloudPublicPlansSchema.parse({
      measured_at: '2026-12-12T00:00:00Z',
      plans: [
        {
          id: 'plus',
          display_name: 'Cherry Plus',
          is_free: false,
          app_store_product_ids: [' plus.month ', '', 'plus.month', '  plus.monthly  '],
        },
        {
          id: 'empty',
          display_name: 'Empty',
          is_free: false,
          app_store_product_ids: ['  ', ''],
        },
        {
          id: 'null-ids',
          display_name: 'Null',
          is_free: false,
          app_store_product_ids: null,
        },
        {
          id: 'bad-ids',
          display_name: 'Malformed',
          is_free: false,
          app_store_product_ids: 'plus.month',
        },
      ],
    });
    expect(parsed.available_plans.map((plan) => plan.app_store_product_ids)).toEqual([
      ['plus.month', 'plus.monthly'],
      undefined,
      undefined,
      undefined,
    ]);
  });

  test('parses valid intro_offer and pending_purchase_id on account plans and degrades invalid values', () => {
    const validUuid = '11111111-2222-4333-8444-555555555555';
    const parsed = CloudPlansSchema.parse({
      measured_at: '2026-12-16T00:00:00Z',
      entitlements: [],
      available_plans: [
        {
          id: 'plus-intro',
          display_name: 'Cherry Plus',
          is_free: false,
          purchase_available: true,
          intro_offer: {
            currency: 'CNY',
            first_cycle_amount_fen: 990,
            recurring_amount_fen: 1990,
            discounted_cycles: 1,
            offer_version: '2026-12-cn-v1',
          },
          pending_purchase_id: `  ${validUuid}  `,
        },
        {
          id: 'plus-malformed',
          display_name: 'Malformed',
          is_free: false,
          intro_offer: {
            currency: 'CNY',
            first_cycle_amount_fen: 2990,
            recurring_amount_fen: 1990,
            discounted_cycles: 1,
            offer_version: 'invalid-higher-first-cycle',
          },
          pending_purchase_id: 'not-a-uuid',
        },
        {
          id: 'plus-null',
          display_name: 'Null',
          is_free: false,
          intro_offer: null,
          pending_purchase_id: null,
        },
      ],
    });

    expect(parsed.available_plans[0]).toMatchObject({
      intro_offer: {
        currency: 'CNY',
        first_cycle_amount_fen: 990,
        recurring_amount_fen: 1990,
        discounted_cycles: 1,
        offer_version: '2026-12-cn-v1',
      },
      pending_purchase_id: validUuid,
    });
    expect(parsed.available_plans[1]?.intro_offer).toBeUndefined();
    expect(parsed.available_plans[1]?.pending_purchase_id).toBeUndefined();
    expect(parsed.available_plans[2]?.intro_offer).toBeUndefined();
    expect(parsed.available_plans[2]?.pending_purchase_id).toBeUndefined();
  });

  test('strips intro_offer and pending_purchase_id from public plans', () => {
    const parsed = CloudPublicPlansSchema.parse({
      measured_at: '2026-12-16T00:00:00Z',
      plans: [
        {
          id: 'plus',
          display_name: 'Cherry Plus',
          is_free: false,
          intro_offer: {
            currency: 'CNY',
            first_cycle_amount_fen: 990,
            recurring_amount_fen: 1990,
            discounted_cycles: 1,
            offer_version: '2026-12-cn-v1',
          },
          pending_purchase_id: '11111111-2222-4333-8444-555555555555',
        },
      ],
    });

    expect(parsed.available_plans[0]).not.toHaveProperty('intro_offer');
    expect(parsed.available_plans[0]).not.toHaveProperty('pending_purchase_id');
  });

  test('ignores server subscription_page_url in account and public plan payloads', () => {
    const valid = CloudPlansSchema.parse({
      measured_at: '2026-12-21T00:00:00Z',
      available_plans: [],
      entitlements: [],
      subscription_page_url: 'https://cloud.example/app/subscription',
    });
    expect(valid).not.toHaveProperty('subscription_page_url');

    const validPublic = CloudPublicPlansSchema.parse({
      measured_at: '2026-12-21T00:00:00Z',
      plans: [],
      subscription_page_url: 'https://cloud.example/app/subscription',
    });
    expect(validPublic).not.toHaveProperty('subscription_page_url');
  });

  test('resolveOriginBoundHttpsUrl allows only same-origin HTTPS URLs without credentials', () => {
    expect(
      resolveOriginBoundHttpsUrl('https://cloud.example/app/subscription', 'https://cloud.example'),
    ).toBe('https://cloud.example/app/subscription');
    expect(
      resolveOriginBoundHttpsUrl('https://other.example/app/subscription', 'https://cloud.example'),
    ).toBeUndefined();
    expect(
      resolveOriginBoundHttpsUrl('http://cloud.example/app/subscription', 'https://cloud.example'),
    ).toBeUndefined();
    expect(
      resolveOriginBoundHttpsUrl(
        'https://user:pass@cloud.example/app/subscription',
        'https://cloud.example',
      ),
    ).toBeUndefined();
    expect(
      resolveOriginBoundHttpsUrl('https://cloud.example/app/subscription', undefined),
    ).toBeUndefined();
  });
});

describe('auto model policy contracts', () => {
  const validPolicyPayload = {
    schema_version: 1,
    enabled: true,
    scope: 'plan',
    plan_id: '11111111-1111-4111-8111-111111111111',
    revision: 4,
    policy_hash: '36e4fbf5f848abe2',
    generated_at: '2026-12-15T12:00:00Z',
    refresh_interval_seconds: 300,
    router_mode: 'policy',
    future_top_level_field: 'ignored',
    auto_model: {
      id: 'auto',
      display_name: '默认',
      description: '按当前任务自动选择模型',
      is_default: true,
      is_free: false,
      context_window: 128000,
      max_output_tokens: 8192,
      capabilities: ['function-call', 'reasoning', 'file-input', 'unknown-cap'],
      available_features: ['chat', 'agent'],
    },
    default_profile: 'chat',
    session_stickiness: { mode: 'upgrade_only', reset_on_policy_revision_change: false },
    fallback: {
      max_attempts: 3,
      retry_on_errors: ['timeout', 'upstream_unavailable', 'future_error'],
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
            capabilities: ['function-call', 'file-input'],
            context_window: 64000,
            max_output_tokens: 4096,
            extra_candidate_field: 42,
          },
        ],
        fallback_model_ids: ['flash-chat'],
      },
    },
  };

  test('parses valid schema_version 1 policy and preserves file-input and unknown fields cleanly', () => {
    const parsed = parseCloudAutoModelPolicy(validPolicyPayload);
    expect(parsed.enabled).toBe(true);
    if (!parsed.enabled) throw new Error('Expected enabled policy');
    expect(parsed.auto_model.display_name).toBe('默认');
    expect(parsed.auto_model.capabilities).toContain('file-input');
    expect(parsed.profiles.chat?.candidates[0]?.capabilities).toContain('file-input');
  });

  test.each([
    { ...validPolicyPayload, enabled: false },
    { ...validPolicyPayload, schema_version: undefined },
    { ...validPolicyPayload, schema_version: 2 },
    { ...validPolicyPayload, router_mode: 'hybrid_classifier' },
    { ...validPolicyPayload, profiles: { chat: { candidates: [], fallback_model_ids: [] } } },
  ])(
    'normalizes disabled, missing/unsupported version/router_mode, or empty profiles to disabled: %p',
    (payload) => {
      expect(parseCloudAutoModelPolicy(payload).enabled).toBe(false);
    },
  );

  test('filters out malformed candidates per-item without dropping valid siblings', () => {
    const parsed = parseCloudAutoModelPolicy({
      ...validPolicyPayload,
      profiles: {
        chat: {
          candidates: [{ model_id: '' }, validPolicyPayload.profiles.chat.candidates[0]],
          fallback_model_ids: [],
        },
      },
    });
    expect(parsed.enabled).toBe(true);
    if (!parsed.enabled) throw new Error('Expected enabled policy');
    expect(parsed.profiles.chat?.candidates.map((c) => c.model_id)).toEqual(['flash-chat']);
  });

  test('evaluates cloudModelUnavailable and resolveCloudDefaultModelId for virtual auto model', () => {
    const policy = parseCloudAutoModelPolicy(validPolicyPayload);
    expect(
      cloudModelUnavailable({ ...active, autoPolicy: policy }, CLOUD_AUTO_MODEL_ID, 'agent', now),
    ).toBeUndefined();
    expect(
      cloudModelUnavailable({ ...active, autoPolicy: policy }, CLOUD_AUTO_MODEL_ID, 'general', now),
    ).toBe('not_entitled');
    expect(resolveCloudDefaultModelId({ ...active, autoPolicy: policy }, now)).toBe(
      CLOUD_AUTO_MODEL_ID,
    );

    const guestPolicy = parseCloudAutoModelPolicy({
      ...validPolicyPayload,
      scope: 'global',
      auto_model: { ...validPolicyPayload.auto_model, is_free: true, is_default: true },
    });
    expect(
      cloudModelUnavailable(
        {
          phase: 'signed_out',
          isRefreshing: false,
          account: null,
          plans: null,
          models: [],
          guestCatalog: 'ready',
          autoPolicy: guestPolicy,
        },
        CLOUD_AUTO_MODEL_ID,
        'agent',
        now,
      ),
    ).toBeUndefined();
    expect(
      resolveCloudDefaultModelId(
        {
          phase: 'signed_out',
          isRefreshing: false,
          account: null,
          plans: null,
          models: [],
          guestCatalog: 'ready',
          autoPolicy: guestPolicy,
        },
        now,
      ),
    ).toBeNull();
  });
});

describe('WeChat Pay schemas', () => {
  test('parses valid WeChat quote and top-level purchase payloads with numeric timestamps and default package', () => {
    const quote = CloudWechatQuoteSchema.parse({
      revision: 3,
      plan_id: 'plus',
      plan_name: 'Cherry Plus',
      amount_fen: 4990,
      first_cycle_amount_fen: 4990,
      recurring_amount_fen: 7900,
      quote_version: 'v1',
      offer_type: 'introductory',
      agreement_url: 'https://example.test/legal/wechat-auto-renew',
    });
    expect(quote.revision).toBe(3);
    expect(quote.amount_fen).toBe(4990);
    expect(quote.agreement_url).toBe('https://example.test/legal/wechat-auto-renew');

    const purchase = CloudWechatPurchaseSchema.parse({
      id: 'wx-order-1',
      plan_id: 'plus',
      plan_name: 'Cherry Plus',
      status: 'pending',
      trade_type: 'APP',
      amount_fen: 7900,
      offer_type: 'regular',
      first_cycle_amount_fen: 7900,
      recurring_amount_fen: 7900,
      quote_version: 'v1',
      agreement_url: 'https://example.test/legal/wechat-auto-renew',
      app_pay: {
        appid: 'wx123',
        partnerid: 'mch456',
        prepayid: 'prepay789',
        noncestr: 'nonce',
        timestamp: 1734150000,
        sign: 'sig',
      },
    });
    expect(purchase.id).toBe('wx-order-1');
    expect(purchase.app_pay).toEqual({
      appid: 'wx123',
      partnerid: 'mch456',
      prepayid: 'prepay789',
      package: 'Sign=WXPay',
      noncestr: 'nonce',
      timestamp: '1734150000',
      sign: 'sig',
    });
  });

  test('catches malformed app_pay to undefined without discarding purchase status', () => {
    const purchase = CloudWechatPurchaseSchema.parse({
      id: 'wx-order-2',
      status: 'pending',
      app_pay: {
        appid: '',
        partnerid: 'mch',
      },
    });
    expect(purchase.id).toBe('wx-order-2');
    expect(purchase.app_pay).toBeUndefined();
  });

  test('parses APP_ENTRUST awaiting_sign purchase payloads and plan pending_purchase metadata', () => {
    const pendingId = '11111111-2222-4333-8444-555555555555';
    expect(CloudPlanPendingPurchaseSchema.parse({ id: pendingId, method: 'wechat_app' })).toEqual({
      id: pendingId,
      method: 'wechat_app',
    });

    const publicPlans = CloudPublicPlansSchema.parse({
      measured_at: '2026-12-24T00:00:00Z',
      plans: [
        {
          id: 'plus',
          display_name: 'Cherry Plus',
          is_free: false,
          pending_purchase: { id: pendingId, method: 'wechat_app' },
          pending_purchase_id: pendingId,
        },
      ],
    });
    expect(publicPlans.available_plans[0]).not.toHaveProperty('pending_purchase');
    expect(publicPlans.available_plans[0]).not.toHaveProperty('pending_purchase_id');

    const entrust = CloudWechatAppEntrustSchema.parse({
      appid: 'wxb1a6c820ef28b26b',
      pre_entrustweb_id: 'pre-entrust-1',
      miniprogram_username: 'gh_1234567890ab',
      miniprogram_path: 'pages/index/index?sign_scene=app&pre_entrustweb_id=pre-entrust-1',
    });
    expect(entrust.miniprogram_type).toBe(0);

    const purchase = CloudWechatPurchaseSchema.parse({
      id: 'wx-entrust-1',
      plan_id: 'plus',
      status: 'awaiting_sign',
      trade_type: 'APP_ENTRUST',
      signed: false,
      can_cancel: true,
      can_refresh: true,
      close_available_at: null,
      app_entrust: entrust,
    });
    expect(purchase.status).toBe('awaiting_sign');
    expect(purchase.can_cancel).toBe(true);
    expect(purchase.can_refresh).toBe(true);
    expect(purchase.close_available_at).toBeUndefined();
    expect(purchase.app_entrust).toEqual(entrust);
  });
});
