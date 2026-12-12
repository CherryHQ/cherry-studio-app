import type { CloudAccount, CloudQuotaWindow, CloudState } from '@/shared/contracts/cloud';
import { CLOUD_PROVIDER_ID, CloudModelSchema } from '@/shared/contracts/cloud';

import type { CloudPlanEntitlementSummary, CloudPlanSummary } from '../cloudSubscriptionSummary';
import {
  classifyCloudFailureAction,
  isFreeCloudModel,
  resolveCloudPlanDisplay,
  selectCloudPaidModelPlanNames,
  selectCloudSubscriptionSummary,
} from '../cloudSubscriptionSummary';

const measuredAt = '2026-12-02T00:00:00Z';
const now = Date.parse(measuredAt);
const expiresAt = '2027-01-02T00:00:00Z';
const options = { isEnterprise: false, now };

const freeModel = CloudModelSchema.parse({ id: 'free', is_free: true, requires_plan: false });
const plusModel = CloudModelSchema.parse({ id: 'plus' });
const proModel = CloudModelSchema.parse({ id: 'pro' });
const standaloneModel = CloudModelSchema.parse({ id: 'standalone', requires_plan: false });

const freePlan = { id: 'free-plan', display_name: 'Free', is_free: true };
const plusPlan: CloudPlanSummary = {
  id: 'plus-plan',
  display_name: 'Plus',
  is_free: false,
  models: [{ id: plusModel.id }],
};
const proPlan: CloudPlanSummary = {
  id: 'pro-plan',
  display_name: 'Pro',
  is_free: false,
  models: [{ id: proModel.id }],
};

const rolling: CloudQuotaWindow = {
  window_type: 'rolling',
  duration_seconds: 3600,
  limit_units: 100,
  used_units: 65,
  active_reserved_units: 10,
  remaining_units: 25,
};
const calendarDay: CloudQuotaWindow = {
  ...rolling,
  window_type: 'calendar_day',
  duration_seconds: 86400,
};
const longRolling: CloudQuotaWindow = { ...rolling, duration_seconds: 7 * 86400 };
const subscriptionMonth: CloudQuotaWindow = {
  ...rolling,
  window_type: 'subscription_month',
  duration_seconds: 30 * 86400,
};
const freePool: CloudAccount['quota_pools'][number] = {
  allocation_id: 'free-quota',
  display_name: 'Free quota',
  model_ids: [freeModel.id],
  measurement_kind: 'requests',
  windows: [calendarDay],
};
const plusPool: CloudAccount['quota_pools'][number] = {
  allocation_id: 'plus-quota',
  display_name: 'Live Plus quota',
  model_ids: [plusModel.id],
  measurement_kind: 'money',
  currency: 'USD',
  windows: [calendarDay, rolling, subscriptionMonth, longRolling],
};

const signedOut: CloudState = {
  phase: 'signed_out',
  isRefreshing: false,
  account: null,
  plans: null,
  models: [freeModel, plusModel, proModel, standaloneModel],
};
const freeAccount: CloudAccount = {
  measured_at: measuredAt,
  account: { id: 'user', status: 'active' },
  device: { id: 'device' },
  entitlements: [
    { plan_id: freePlan.id, is_free: true, status: 'active', model_ids: [freeModel.id] },
  ],
  quota_pools: [freePool],
};
const freeState: CloudState = {
  ...signedOut,
  phase: 'ready',
  account: freeAccount,
  plans: {
    measured_at: measuredAt,
    entitlements: [],
    available_plans: [freePlan, plusPlan, proPlan],
  },
};
const paidAccount: CloudAccount = {
  ...freeAccount,
  entitlements: [
    ...freeAccount.entitlements,
    {
      plan_id: plusPlan.id,
      is_free: false,
      status: 'active',
      model_ids: [proModel.id],
      expires_at: expiresAt,
    },
  ],
  quota_pools: [freePool, plusPool],
};
const plusEntry: CloudPlanEntitlementSummary = {
  id: 'plus-entitlement',
  plan: plusPlan,
  state: 'active',
  starts_at: measuredAt,
  expires_at: '2026-12-31T00:00:00Z',
  quota_pools: [{ ...plusPool, display_name: 'Stale Plus quota', windows: [] }],
};
const paidState: CloudState = {
  ...freeState,
  account: paidAccount,
  plans: {
    measured_at: measuredAt,
    available_plans: [freePlan, plusPlan, proPlan],
    entitlements: [
      { ...plusEntry, id: 'free-entitlement', plan: freePlan, quota_pools: [freePool] },
      { ...plusEntry, id: 'pro-entitlement', plan: proPlan },
      { ...plusEntry, id: 'expired-plus', state: 'expired' },
      plusEntry,
    ],
  },
};

test('returns an inert summary for enterprise even with a paid account', () => {
  expect(
    selectCloudSubscriptionSummary(paidState, { ...options, isEnterprise: true }),
  ).toStrictEqual({
    isEligible: false,
    isSubscribed: false,
    activePlanEntry: undefined,
    activePlan: undefined,
    activeExpiresAt: undefined,
    availablePaidPlans: [],
    featuredAvailablePlan: undefined,
    activeQuotaWindows: [],
    primaryQuotaWindow: undefined,
    includedModels: [],
    planAllowanceGroups: [],
    freeModels: [],
  });
});

test('keeps free models visible without claiming paid coverage when signed out without plans', () => {
  expect(selectCloudSubscriptionSummary(signedOut, options)).toEqual({
    isEligible: true,
    isSubscribed: false,
    availablePaidPlans: [],
    activeQuotaWindows: [],
    includedModels: [],
    planAllowanceGroups: [],
    freeModels: [freeModel],
  });
});

test('shows free quota and features the first paid plan covering the requested model', () => {
  const summary = selectCloudSubscriptionSummary(freeState, {
    ...options,
    requestedModelId: proModel.id,
  });
  const quota = {
    allocationId: freePool.allocation_id,
    poolDisplayName: freePool.display_name,
    measurementKind: 'requests',
    window: calendarDay,
    ratio: 0.25,
  };
  expect(summary).toMatchObject({
    isSubscribed: false,
    availablePaidPlans: [plusPlan, proPlan],
    featuredAvailablePlan: proPlan,
    includedModels: [proModel],
    freeModels: [freeModel],
    activeQuotaWindows: [quota],
    primaryQuotaWindow: quota,
  });
  expect(summary.activePlan).toBeUndefined();
});

test('defaults to the first paid plan and leaves included models empty without plan coverage', () => {
  const noCoverage = { ...plusPlan, models: undefined };
  const state: CloudState = {
    ...freeState,
    plans: { measured_at: measuredAt, entitlements: [], available_plans: [noCoverage, proPlan] },
  };
  for (const requestedModelId of [undefined, 'unlisted']) {
    const summary = selectCloudSubscriptionSummary(state, { ...options, requestedModelId });
    expect(summary.featuredAvailablePlan).toBe(noCoverage);
    expect(summary.includedModels).toEqual([]);
  }
});

test('can omit model lists without reading the catalog or changing subscription and quota data', () => {
  const readModels = jest.fn(() => paidState.models);
  const state = Object.defineProperty({ ...paidState }, 'models', { get: readModels });
  expect(selectCloudSubscriptionSummary(state, { ...options, includeModels: false })).toEqual({
    ...selectCloudSubscriptionSummary(paidState, options),
    includedModels: [],
    planAllowanceGroups: [],
    freeModels: [],
  });
  expect(readModels).not.toHaveBeenCalled();
});

test('uses account quota and entitlement IDs, with matching plan metadata for display', () => {
  const summary = selectCloudSubscriptionSummary(paidState, options);

  expect(summary.isSubscribed).toBe(true);
  expect(summary.activePlanEntry).toBe(plusEntry);
  expect(summary.activePlan).toBe(plusPlan);
  expect(summary.activeExpiresAt).toBe(expiresAt);
  expect(summary.includedModels).toEqual([proModel]);
  expect(summary.activeQuotaWindows.map((entry) => entry.window)).toEqual([
    subscriptionMonth,
    longRolling,
    rolling,
    calendarDay,
  ]);
  expect(summary.activeQuotaWindows.map((entry) => entry.allocationId)).toEqual(
    Array(4).fill(plusPool.allocation_id),
  );
  expect(summary.primaryQuotaWindow).toEqual({
    allocationId: plusPool.allocation_id,
    poolDisplayName: plusPool.display_name,
    measurementKind: 'money',
    currency: 'USD',
    window: subscriptionMonth,
    ratio: 0.25,
  });
  expect(plusPool.windows).toEqual([calendarDay, rolling, subscriptionMonth, longRolling]);
});

test('keeps confirmed subscriptions and falls back when entitlement plan metadata is absent', () => {
  const summary = selectCloudSubscriptionSummary(
    { ...paidState, phase: 'error', plans: freeState.plans },
    options,
  );

  expect(summary.isSubscribed).toBe(true);
  expect(summary.activePlanEntry).toBeUndefined();
  expect(summary.activePlan).toBe(plusPlan);
  expect(summary.activeExpiresAt).toBe(expiresAt);
  expect(summary.includedModels).toEqual([proModel]);
  expect(summary.activeQuotaWindows).toHaveLength(5);
  expect(summary.activeQuotaWindows.at(-1)?.allocationId).toBe(plusPool.allocation_id);
});

test('uses all account pools and leaves included models empty when active coverage is empty', () => {
  const plan = { ...plusPlan, models: [] };
  const summary = selectCloudSubscriptionSummary(
    {
      ...paidState,
      account: {
        ...paidAccount,
        entitlements: paidAccount.entitlements.map((entry) => ({ ...entry, model_ids: [] })),
      },
      plans: {
        measured_at: measuredAt,
        available_plans: [plan],
        entitlements: [{ ...plusEntry, plan, expires_at: undefined, quota_pools: [] }],
      },
    },
    options,
  );

  expect(summary.isSubscribed).toBe(true);
  expect(summary.activeExpiresAt).toBe(expiresAt);
  expect(summary.activeQuotaWindows).toHaveLength(5);
  expect(summary.includedModels).toEqual([]);
});

test('takes the account expiry for the active plan even when another entitlement comes first', () => {
  const summary = selectCloudSubscriptionSummary(
    {
      ...paidState,
      account: {
        ...paidAccount,
        entitlements: [
          {
            plan_id: proPlan.id,
            status: 'active',
            is_free: false,
            model_ids: [],
            expires_at: '2027-02-02T00:00:00Z',
          },
          ...paidAccount.entitlements,
        ],
      },
      plans: { ...paidState.plans!, entitlements: [plusEntry] },
    },
    options,
  );
  expect(summary.activeExpiresAt).toBe(expiresAt);
});

test('does not present active plan metadata after the account entitlement expires', () => {
  const summary = selectCloudSubscriptionSummary(paidState, {
    ...options,
    now: Date.parse(expiresAt),
  });

  expect(summary.isSubscribed).toBe(false);
  expect(summary.activePlanEntry).toBeUndefined();
  expect(summary.activePlan).toBeUndefined();
  expect(summary.activeExpiresAt).toBeUndefined();
  expect(summary.activeQuotaWindows).toHaveLength(5);
});

test.each<
  [Parameters<typeof classifyCloudFailureAction>[0], ReturnType<typeof classifyCloudFailureAction>]
>([
  [{ code: ' CLOUD_SUBSCRIPTION_REQUIRED ' }, 'subscription_required'],
  [{ code: 'Entitlement_Inactive' }, 'subscription_required'],
  [{ code: ' CLOUD_QUOTA_EXHAUSTED ' }, 'quota_exhausted'],
  [{ reasonCode: 'quota', providerId: CLOUD_PROVIDER_ID }, 'quota_exhausted'],
  [{ reasonCode: 'quota', providerId: 'other' }, undefined],
  [{ reasonCode: 'quota' }, undefined],
  [{ reasonCode: 'rate_limit', providerId: CLOUD_PROVIDER_ID }, undefined],
  [{ code: 'cloud_account_disabled' }, undefined],
  [{ code: 'cloud_subscription_required', isEnterprise: true }, undefined],
  [{ reasonCode: 'quota', providerId: CLOUD_PROVIDER_ID, isEnterprise: true }, undefined],
  [{}, undefined],
])('classifies %j as %s', (params, expected) => {
  expect(classifyCloudFailureAction(params)).toBe(expected);
});

test('identifies free models using the Cloud catalog entry for the failing model', () => {
  expect(isFreeCloudModel(paidState, freeModel.id)).toBe(true);
  expect(isFreeCloudModel(paidState, plusModel.id)).toBe(false);
  expect(isFreeCloudModel(paidState, 'unknown')).toBe(false);
  expect(isFreeCloudModel(paidState, undefined)).toBe(false);
});

test('names models covered by confirmed paid entitlements only', () => {
  expect(selectCloudPaidModelPlanNames(paidState, now)).toEqual(new Map([[proModel.id, 'Plus']]));
  expect(selectCloudPaidModelPlanNames(freeState, now)).toEqual(new Map());
  expect(selectCloudPaidModelPlanNames(paidState, Date.parse(expiresAt))).toEqual(new Map());
});

test('resolves localized plan display with per-field and whole-array highlight fallbacks', () => {
  const display = {
    subtitle: '适合日常使用',
    badge: '推荐',
    highlights: ['多端共用套餐', '按月提供额度'],
    sort_order: 10,
    localizations: {
      en: {
        subtitle: 'For everyday use',
        badge: 'Recommended',
      },
      'zh-CN': {
        highlights: ['简体中文卖点一', '简体中文卖点二'],
      },
    },
  };

  expect(resolveCloudPlanDisplay(display, 'en-US')).toEqual({
    subtitle: 'For everyday use',
    badge: 'Recommended',
    highlights: ['多端共用套餐', '按月提供额度'],
  });
  expect(resolveCloudPlanDisplay(display, 'zh-Hans-HK')).toEqual({
    subtitle: '适合日常使用',
    badge: '推荐',
    highlights: ['简体中文卖点一', '简体中文卖点二'],
  });
  expect(resolveCloudPlanDisplay(display, 'zh-TW')).toEqual({
    subtitle: '适合日常使用',
    badge: '推荐',
    highlights: ['多端共用套餐', '按月提供额度'],
  });
  expect(resolveCloudPlanDisplay(display, 'ja-JP')).toEqual({
    subtitle: '适合日常使用',
    badge: '推荐',
    highlights: ['多端共用套餐', '按月提供额度'],
  });
  expect(resolveCloudPlanDisplay({ sort_order: 10 }, 'zh-CN')).toBeUndefined();
  expect(resolveCloudPlanDisplay(undefined, 'en-US')).toBeUndefined();
});

test('derives independent allowance scales and uses server display money only', () => {
  const money = {
    allocation_id: 'money',
    measurement_kind: 'money',
    currency: 'CNY',
    limit_units: 900_000_000,
    display_limit_units: 60_000_000,
  } as const;
  const plan: CloudPlanSummary = {
    ...proPlan,
    models: [
      { id: proModel.id, display_name: 'Plan model name', monthly_allowance: money },
      { id: 'half', monthly_allowance: { ...money, display_limit_units: 30_000_000 } },
      { id: 'internal-only', monthly_allowance: { ...money, display_limit_units: undefined } },
      {
        id: 'usd',
        monthly_allowance: { ...money, currency: 'USD', display_limit_units: 1_000_000 },
      },
      {
        id: plusModel.id,
        monthly_allowance: {
          ...money,
          measurement_kind: 'requests',
          limit_units: 20,
          window_type: 'rolling',
          duration_seconds: 604_800,
        },
      },
      { id: 'no-currency', monthly_allowance: { ...money, currency: undefined } },
    ],
  };
  const summary = selectCloudSubscriptionSummary(
    { ...freeState, plans: { ...freeState.plans!, available_plans: [plusPlan, plan] } },
    { ...options, selectedPlanId: plan.id },
  );
  expect(summary.planAllowanceGroups).toMatchObject([
    {
      kind: 'CNY',
      scale: 60_000_000,
      hasRollingWindow: false,
      models: [
        {
          id: proModel.id,
          displayName: 'Plan model name',
          catalogModel: proModel,
          displayUnits: 60_000_000,
          ratio: 1,
        },
        { id: 'half', displayName: 'half', displayUnits: 30_000_000, ratio: 0.5 },
        { id: 'internal-only', displayUnits: undefined, ratio: undefined },
      ],
    },
    { kind: 'USD', scale: 1_000_000, models: [{ ratio: 1 }] },
    {
      kind: 'requests',
      scale: 20,
      hasRollingWindow: true,
      models: [{ displayName: plusModel.display_name, displayUnits: 20, ratio: 1 }],
    },
    { kind: 'unknown', models: [{ id: 'no-currency' }] },
  ]);
});

test('uses active plan models before catalog-only entitlements and falls back for older plans', () => {
  const summary = selectCloudSubscriptionSummary(paidState, {
    ...options,
    selectedPlanId: proPlan.id,
  });
  expect(summary.planAllowanceGroups[0]?.models[0]?.id).toBe(plusModel.id);

  const oldEntry = { ...plusEntry, plan: { ...plusPlan, models: [] } };
  const fallback = selectCloudSubscriptionSummary(
    { ...paidState, plans: { ...paidState.plans!, entitlements: [oldEntry] } },
    options,
  );
  expect(fallback.planAllowanceGroups).toMatchObject([
    {
      kind: 'unknown',
      scale: 0,
      models: [{ id: proModel.id, displayUnits: undefined, ratio: undefined }],
    },
  ]);
});
