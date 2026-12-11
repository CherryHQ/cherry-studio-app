import type {
  CloudAccount,
  CloudModel,
  CloudPlanDisplay,
  CloudPlans,
  CloudQuotaWindow,
  CloudState,
} from '@/shared/contracts/cloud';
import { CLOUD_PROVIDER_ID, getActiveCloudEntitlements } from '@/shared/contracts/cloud';

import { getQuotaRemainingRatio } from './cloudQuotaFormatting';

export type CloudQuotaWindowEntry = Readonly<{
  allocationId: string;
  poolDisplayName: string;
  measurementKind: CloudAccount['quota_pools'][number]['measurement_kind'];
  currency?: 'CNY' | 'USD';
  window: CloudQuotaWindow;
  ratio: number;
}>;

export type CloudPlanSummary = CloudPlans['available_plans'][number];
export type CloudPlanEntitlementSummary = CloudPlans['entitlements'][number];

export function resolveCloudPlanDisplay(
  display: CloudPlanDisplay | undefined,
  language: string,
): { badge?: string; subtitle?: string; highlights: readonly string[] } | undefined {
  if (!display) return undefined;
  const tag = language.toLowerCase();
  const localized =
    tag === 'zh-cn' || /^zh-hans(?:-|$)/.test(tag)
      ? display.localizations?.['zh-CN']
      : /^en(?:-|$)/.test(tag)
        ? display.localizations?.en
        : undefined;

  const badge = localized?.badge ?? display.badge;
  const subtitle = localized?.subtitle ?? display.subtitle;
  const highlights = (localized?.highlights ?? display.highlights ?? []).slice(0, 6);
  if (!badge && !subtitle && highlights.length === 0) return undefined;
  return { badge, subtitle, highlights };
}

export type CloudSubscriptionSummary = Readonly<{
  isEligible: boolean;
  isSubscribed: boolean;
  activePlanEntry?: CloudPlanEntitlementSummary;
  activePlan?: CloudPlanSummary;
  activeExpiresAt?: string;
  availablePaidPlans: readonly CloudPlanSummary[];
  featuredAvailablePlan?: CloudPlanSummary;
  activeQuotaWindows: readonly CloudQuotaWindowEntry[];
  primaryQuotaWindow?: CloudQuotaWindowEntry;
  includedModels: readonly CloudModel[];
  freeModels: readonly CloudModel[];
}>;

const QUOTA_WINDOW_RANK: Record<CloudQuotaWindow['window_type'], number> = {
  subscription_month: 0,
  rolling: 1,
  calendar_day: 2,
};

export function selectCloudSubscriptionSummary(
  state: CloudState,
  options: {
    isEnterprise: boolean;
    requestedModelId?: string;
    selectedPlanId?: string;
    includeModels?: boolean;
    now?: number;
  },
): CloudSubscriptionSummary {
  if (options.isEnterprise) {
    return {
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
      freeModels: [],
    };
  }

  const { requestedModelId } = options;
  const now = options.now ?? Date.now();
  const activeEntitlements = getActiveCloudEntitlements(state, now);
  const isSubscribed = activeEntitlements.length > 0;
  const activePlanIds = new Set(activeEntitlements.map((entry) => entry.plan_id));
  const activePlanEntry = state.plans?.entitlements.find(
    (entry) => entry.state === 'active' && !entry.plan.is_free && activePlanIds.has(entry.plan.id),
  );
  const activePlan =
    activePlanEntry?.plan ??
    state.plans?.available_plans.find((plan) => activePlanIds.has(plan.id));
  const activeExpiresAt =
    (activePlanEntry
      ? activeEntitlements.find((entry) => entry.plan_id === activePlanEntry.plan.id)?.expires_at
      : undefined) ??
    activeEntitlements[0]?.expires_at ??
    activePlanEntry?.expires_at;

  const availablePaidPlans = state.plans?.available_plans.filter((plan) => !plan.is_free) ?? [];
  const requestedPlan =
    requestedModelId === undefined
      ? undefined
      : availablePaidPlans.find((plan) =>
          plan.models?.some((model) => model.id === requestedModelId),
        );
  const featuredAvailablePlan = requestedPlan ?? availablePaidPlans[0];
  const accountPools = state.account?.quota_pools ?? [];
  const planPools = activePlanEntry?.quota_pools;
  const allocationIds = new Set(planPools?.map((pool) => pool.allocation_id));
  const quotaPools = allocationIds.size
    ? accountPools.filter((pool) => allocationIds.has(pool.allocation_id))
    : accountPools;
  const entries: CloudQuotaWindowEntry[] = quotaPools.flatMap((pool) =>
    pool.windows.map((window) => ({
      allocationId: pool.allocation_id,
      poolDisplayName: pool.display_name,
      measurementKind: pool.measurement_kind,
      currency: pool.currency,
      window,
      ratio: getQuotaRemainingRatio(window),
    })),
  );
  const activeQuotaWindows = [...entries].sort(
    (a, b) =>
      QUOTA_WINDOW_RANK[a.window.window_type] - QUOTA_WINDOW_RANK[b.window.window_type] ||
      b.window.duration_seconds - a.window.duration_seconds,
  );

  let includedModels: CloudModel[] = [];
  let freeModels: CloudModel[] = [];
  if (options.includeModels !== false) {
    const selectedPlan =
      availablePaidPlans.find((plan) => plan.id === options.selectedPlanId) ??
      featuredAvailablePlan;
    const modelIds = new Set(
      isSubscribed
        ? activeEntitlements.flatMap((entry) => entry.model_ids)
        : selectedPlan?.models?.map((model) => model.id),
    );
    if (modelIds.size) includedModels = state.models.filter((model) => modelIds.has(model.id));
    freeModels = state.models.filter((model) => model.is_free);
  }

  return {
    isEligible: true,
    isSubscribed,
    activePlanEntry,
    activePlan,
    activeExpiresAt,
    availablePaidPlans,
    featuredAvailablePlan,
    activeQuotaWindows,
    primaryQuotaWindow: activeQuotaWindows[0],
    includedModels,
    freeModels,
  };
}

/** Coverage comes from confirmed account entitlements; plan records supply display names. */
export function selectCloudPaidModelPlanNames(state: CloudState, now = Date.now()) {
  const names = new Map<string, string>();
  for (const entitlement of getActiveCloudEntitlements(state, now)) {
    const plan =
      state.plans?.entitlements.find(
        (entry) =>
          entry.plan.id === entitlement.plan_id && entry.state === 'active' && !entry.plan.is_free,
      )?.plan ??
      state.plans?.available_plans.find(
        (entry) => entry.id === entitlement.plan_id && !entry.is_free,
      );
    if (!plan?.display_name) continue;
    for (const modelId of entitlement.model_ids) {
      if (!names.has(modelId)) names.set(modelId, plan.display_name);
    }
  }
  return names;
}

export function isFreeCloudModel(state: CloudState, modelId: string | undefined): boolean {
  return state.models.some((model) => model.id === modelId && model.is_free);
}

export function classifyCloudFailureAction(params: {
  code?: string;
  reasonCode?: unknown;
  providerId?: unknown;
  isEnterprise?: boolean;
}): 'subscription_required' | 'quota_exhausted' | undefined {
  if (params.isEnterprise) return undefined;
  const code = params.code?.trim().toLowerCase();
  if (code === 'cloud_subscription_required' || code === 'entitlement_inactive') {
    return 'subscription_required';
  }
  if (
    code === 'cloud_quota_exhausted' ||
    (params.reasonCode === 'quota' && params.providerId === CLOUD_PROVIDER_ID)
  ) {
    return 'quota_exhausted';
  }
  return undefined;
}
