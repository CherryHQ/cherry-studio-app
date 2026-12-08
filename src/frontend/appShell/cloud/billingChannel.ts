import type {
  CloudBillingMethods,
  CloudBillingMethodsState,
  CloudDistributionChannel,
  CloudStoreProvider,
} from '@/shared/contracts/cloud';
import { resolveCloudDistributionChannel } from '@/shared/contracts/cloudDistributionChannel';

import { getImplementedBillingMethods } from './storeBillingClient';

export { LAYER4_IMPLEMENTED_BILLING_METHODS } from './storeBillingClient';

export type CloudStoreProductMapping = Readonly<{
  plan_id: string;
  product_id: string;
  base_plan_id?: string;
}>;

export type CloudBillingSurface = 'native' | 'web';
export type CloudBillingMethod = CloudStoreProvider | 'alipay_web' | 'alipay_app' | 'stripe_web';
export type CloudBillingUnavailableReason =
  | 'loading'
  | 'unsupported'
  | 'error'
  | 'legacy_session'
  | 'invalid_channel'
  | 'purchase_disabled'
  | 'method_not_implemented'
  | 'region_unavailable';

export type CloudBillingResolution = Readonly<{
  region?: string;
  distributionChannel: CloudDistributionChannel | null;
  channelStatus?: CloudBillingMethods['channel_status'];
  billingPhase: CloudBillingMethodsState['phase'];
  canPurchase: boolean;
  primaryMethod?: CloudBillingMethod;
  primarySurface?: CloudBillingSurface;
  secondaryMethods: readonly CloudBillingMethod[];
  packageMethod?: CloudBillingMethod;
  unavailableReason?: CloudBillingUnavailableReason;
  supportsRestore: boolean;
  manageUrl?: string;
  storeChannel?: CloudStoreProvider;
}>;

const APK_METHODS: readonly CloudBillingMethod[] = ['alipay_app', 'alipay_web', 'stripe_web'];
const PACKAGE_METHODS: Record<CloudDistributionChannel, readonly CloudBillingMethod[]> = {
  'production-ios': ['app_store'],
  'production-google-play': ['google_play'],
  'production-apk': APK_METHODS,
  'production-domestic-stores': APK_METHODS,
};
const STORE_MANAGEMENT_URLS = {
  app_store: 'https://apps.apple.com/account/subscriptions',
  google_play: 'https://play.google.com/store/account/subscriptions',
};
const METHOD_LABEL_KEYS = {
  app_store: 'cloud.billing.channelAppStore',
  google_play: 'cloud.billing.channelGooglePlay',
  alipay_web: 'cloud.billing.channelAlipay',
  alipay_app: 'cloud.billing.channelAlipayApp',
  stripe_web: 'cloud.billing.channelWeb',
} as const satisfies Record<CloudBillingMethod, string>;

export function cloudBillingMethodLabelKey(method: CloudBillingMethod) {
  return METHOD_LABEL_KEYS[method];
}

export function cloudBillingMethodSurface(method: CloudBillingMethod): CloudBillingSurface {
  return method === 'alipay_web' || method === 'stripe_web' ? 'web' : 'native';
}

export function getStoreProductMappings(
  billingState: CloudBillingMethodsState | undefined,
  provider: CloudStoreProvider,
): readonly CloudStoreProductMapping[] {
  if (billingState?.phase !== 'ready') return [];
  return billingState.data.payment_methods
    .filter(({ method }) => method === provider)
    .flatMap(({ products }) => products ?? [])
    .filter(
      ({ plan_id, product_id, base_plan_id }) =>
        plan_id.trim() && product_id.trim() && (provider !== 'google_play' || base_plan_id?.trim()),
    );
}

export function findStoreProductMapping(
  billingState: CloudBillingMethodsState | undefined,
  provider: CloudStoreProvider,
  planId: string,
): CloudStoreProductMapping | undefined {
  return getStoreProductMappings(billingState, provider).find(
    (mapping) => mapping.plan_id === planId,
  );
}

export function resolveCloudBillingResolution({
  platform,
  distributionChannel,
  billingState,
  implementedMethods = getImplementedBillingMethods(platform),
}: {
  platform: string;
  distributionChannel?: CloudDistributionChannel | null;
  billingState?: CloudBillingMethodsState;
  implementedMethods?: readonly CloudBillingMethod[];
}): CloudBillingResolution {
  const channel = resolveCloudDistributionChannel({ platform, updateChannel: distributionChannel });
  const storeChannel =
    channel === 'production-ios'
      ? 'app_store'
      : channel === 'production-google-play'
        ? 'google_play'
        : undefined;
  const allowedMethods = channel ? PACKAGE_METHODS[channel] : [];
  const data = billingState?.phase === 'ready' ? billingState.data : undefined;
  const billingPhase = billingState?.phase ?? 'idle';
  const availableMethods = new Set<CloudBillingMethod>();
  let reportedMethod: CloudBillingMethod | undefined;
  for (const payment of data?.payment_methods ?? []) {
    const method = allowedMethods.find((allowed) => allowed === payment.method);
    if (!method || (method === 'alipay_app' && data?.region !== 'cn')) continue;
    reportedMethod ??= method;
    if (payment.available_for_session) availableMethods.add(method);
  }
  const eligibleMethods = [...availableMethods].filter((method) =>
    implementedMethods.includes(method),
  );
  const alipayAppIndex = eligibleMethods.indexOf('alipay_app');
  if (alipayAppIndex > 0) {
    eligibleMethods.splice(alipayAppIndex, 1);
    eligibleMethods.unshift('alipay_app');
  }

  let unavailableReason: CloudBillingUnavailableReason | undefined;
  if (
    !channel ||
    data?.channel_status === 'unrecognized' ||
    data?.channel_status === 'platform_mismatch' ||
    (data?.channel_status === 'recognized' &&
      (data.distribution_channel !== channel || data.client_platform !== platform))
  )
    unavailableReason = 'invalid_channel';
  else if (billingPhase === 'unsupported' || billingPhase === 'error')
    unavailableReason = billingPhase;
  else if (!data) unavailableReason = 'loading';
  else if (data.channel_status === 'legacy') unavailableReason = 'legacy_session';
  else if (!data.new_purchase_available) unavailableReason = 'purchase_disabled';
  else if (availableMethods.size === 0) unavailableReason = 'region_unavailable';
  else if (eligibleMethods.length === 0) unavailableReason = 'method_not_implemented';

  const [primaryMethod, ...secondaryMethods] = unavailableReason ? [] : eligibleMethods;
  return {
    region: data?.region,
    distributionChannel: channel,
    channelStatus: data?.channel_status,
    billingPhase,
    canPurchase: primaryMethod !== undefined,
    primaryMethod,
    primarySurface: primaryMethod && cloudBillingMethodSurface(primaryMethod),
    secondaryMethods,
    packageMethod:
      storeChannel ?? primaryMethod ?? availableMethods.values().next().value ?? reportedMethod,
    unavailableReason,
    supportsRestore: storeChannel !== undefined,
    manageUrl: storeChannel && STORE_MANAGEMENT_URLS[storeChannel],
    storeChannel,
  };
}

export function canShowCloudUpgradeEntries({
  platform,
  distributionChannel,
  billingState,
  implementedMethods,
}: {
  platform: string;
  distributionChannel?: CloudDistributionChannel | null;
  billingState?: CloudBillingMethodsState;
  implementedMethods?: readonly CloudBillingMethod[];
}): boolean {
  const channel = resolveCloudDistributionChannel({ platform, updateChannel: distributionChannel });
  if (channel !== 'production-google-play') return true;
  const resolution = resolveCloudBillingResolution({
    platform,
    distributionChannel,
    billingState,
    implementedMethods,
  });
  return (
    resolution.canPurchase &&
    resolution.primaryMethod === 'google_play' &&
    getStoreProductMappings(billingState, 'google_play').length > 0
  );
}
