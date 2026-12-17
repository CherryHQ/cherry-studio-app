import {
  CloudPlansSchema,
  CloudPublicPlansSchema,
  CloudSubscriptionPageConfigSchema,
  type CloudState,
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
});

describe('subscription page_config schema', () => {
  const validConfig = {
    version: 1,
    background: {
      image_url: 'https://cdn.example.com/bg.png',
      color: { light: '#ffffff', dark: '#000000' },
      overlay_opacity: 0.6,
    },
    hero_image: {
      image_url: 'https://cdn.example.com/hero.png',
      aspect_ratio: 1.78,
    },
    blocks: [
      {
        id: 'blk-1',
        type: 'highlights',
        items: [{ icon: 'sparkles', text: { 'zh-CN': '超强性价比', en: 'Flagship models' } }],
      },
      { id: 'blk-2', type: 'note', text: 'Campaign note' },
    ],
    cta: {
      label_template: { 'zh-CN': '订阅 {{price}}', en: 'Subscribe {{price}}' },
      variant: 'default',
      shape: 'pill',
      background_color: { light: '#ff5757', dark: '#ff5757' },
      text_color: { light: '#ffffff', dark: '#ffffff' },
    },
  };

  test('parses minimal { version: 1 } and valid page_config on plan schemas', () => {
    expect(CloudSubscriptionPageConfigSchema.parse({ version: 1 })).toEqual({ version: 1 });

    const privatePlans = CloudPlansSchema.parse({
      measured_at: '2026-12-12T00:00:00Z',
      available_plans: [],
      entitlements: [],
      page_config: validConfig,
    });
    const publicPlans = CloudPublicPlansSchema.parse({
      measured_at: '2026-12-12T00:00:00Z',
      plans: [],
      page_config: validConfig,
    });

    expect(privatePlans.page_config?.version).toBe(1);
    expect(publicPlans.page_config?.version).toBe(1);
    expect(publicPlans.page_config?.blocks).toHaveLength(2);
  });

  test('rejects unknown version, non-https image_url, and invalid hex colors', () => {
    expect(
      CloudSubscriptionPageConfigSchema.safeParse({ ...validConfig, version: 2 }).success,
    ).toBe(false);
    expect(
      CloudSubscriptionPageConfigSchema.safeParse({
        ...validConfig,
        background: { image_url: 'http://cdn.example.com/bg.png' },
      }).success,
    ).toBe(false);
    expect(
      CloudSubscriptionPageConfigSchema.safeParse({
        ...validConfig,
        cta: { background_color: { light: 'red' } },
      }).success,
    ).toBe(false);
  });

  test('drops malformed blocks cleanly and ignores malformed page_config on plan envelopes', () => {
    const parsedConfig = CloudSubscriptionPageConfigSchema.parse({
      version: 1,
      blocks: [
        { id: 'bad-media', type: 'media', image_url: 'javascript:alert(1)' },
        { id: 'unknown-type', type: 'custom_html', html: '<script />' },
        { id: 'good-note', type: 'note', text: 'Valid note' },
      ],
    });
    expect(parsedConfig.blocks).toEqual([{ id: 'good-note', type: 'note', text: 'Valid note' }]);

    const parsedPlan = CloudPlansSchema.parse({
      measured_at: '2026-12-12T00:00:00Z',
      available_plans: [],
      entitlements: [],
      page_config: { version: 99 },
    });
    expect(parsedPlan.page_config).toBeUndefined();
  });
});
