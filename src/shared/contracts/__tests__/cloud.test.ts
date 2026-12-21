import {
  CloudPlansSchema,
  CloudPublicPlansSchema,
  type CloudState,
  CloudWechatPurchaseSchema,
  CloudWechatQuoteSchema,
  getActiveCloudEntitlements,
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
});

describe('WeChat Pay schemas', () => {
  test('parses valid WeChat quote and purchase payloads with numeric timestamps and default package_value', () => {
    const quote = CloudWechatQuoteSchema.parse({
      plan_id: 'plus',
      first_cycle_amount_fen: 4990,
      recurring_amount_fen: 7900,
      quote_version: 'v1',
      offer_type: 'introductory',
      agreement_documents: {
        service_terms_url: 'https://example.test/service',
        renewal_terms_url: 'https://example.test/renewal',
      },
      flow_id: 'flow-1',
    });
    expect(quote.first_cycle_amount_fen).toBe(4990);

    const purchase = CloudWechatPurchaseSchema.parse({
      purchase_id: 'wx-order-1',
      plan_id: 'plus',
      status: 'awaiting_payment',
      offer_type: 'regular',
      first_cycle_amount_fen: 7900,
      recurring_amount_fen: 7900,
      params_status: 'available',
      wechat_pay_params: {
        app_id: 'wx123',
        partner_id: 'mch456',
        prepay_id: 'prepay789',
        nonce_str: 'nonce',
        timestamp: 1734150000,
        sign: 'sig',
      },
    });
    expect(purchase.wechat_pay_params).toEqual({
      app_id: 'wx123',
      partner_id: 'mch456',
      prepay_id: 'prepay789',
      package_value: 'Sign=WXPay',
      nonce_str: 'nonce',
      timestamp: '1734150000',
      sign: 'sig',
    });
  });

  test('catches malformed wechat_pay_params to undefined without discarding purchase status', () => {
    const purchase = CloudWechatPurchaseSchema.parse({
      purchase_id: 'wx-order-2',
      status: 'awaiting_payment',
      wechat_pay_params: {
        app_id: '',
        partner_id: 'mch',
      },
    });
    expect(purchase.purchase_id).toBe('wx-order-2');
    expect(purchase.wechat_pay_params).toBeUndefined();
  });
});
