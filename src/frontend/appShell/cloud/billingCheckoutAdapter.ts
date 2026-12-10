import { openSystemBrowserUrl } from '@/frontend/utils/openExternalUrl';
import {
  type CloudBillingMethodsState,
  type CloudModule,
  type CloudStoreProvider,
  getActiveCloudEntitlements,
} from '@/shared/contracts/cloud';

import {
  getNativeStoreBilling,
  type NativeStoreBilling,
  type StoreProductInfo,
} from '../../../../modules/store-billing';
import { type CloudBillingResolution, findStoreProductMapping } from './billingChannel';
import {
  type ActiveStorePurchaseOutcome,
  beginActiveStorePurchase,
  verifyAndFinishStoreTransaction,
} from './storeBillingClient';

export type CloudBillingActionResult = Readonly<{
  status:
    | 'opened_external'
    | 'purchased_active'
    | 'pending'
    | 'cancelled'
    | 'unverified'
    | 'product_unavailable'
    | 'synced_active'
    | 'no_active_entitlement'
    | 'not_configured'
    | 'failed';
  code?: string;
  requestId?: string;
  error?: unknown;
}>;

export type CloudBillingCheckoutAdapter = Readonly<{
  openManageSubscription(params: {
    manageUrl?: string;
    storeChannel?: CloudStoreProvider;
  }): Promise<CloudBillingActionResult>;
  restorePurchases(params?: {
    storeChannel?: CloudStoreProvider;
  }): Promise<CloudBillingActionResult>;
  startWebCheckout(params: { planId?: string }): Promise<CloudBillingActionResult>;
  startPurchase(params: {
    planId?: string;
    resolution: CloudBillingResolution;
    billingState?: CloudBillingMethodsState;
    storeProduct?: StoreProductInfo;
  }): Promise<CloudBillingActionResult>;
}>;

type BillingRefreshCloud = Pick<CloudModule, 'refresh' | 'refreshBillingMethods'> &
  Partial<Pick<CloudModule, 'refreshProvider'>>;

export async function refreshCloudBillingAccount(cloud: BillingRefreshCloud): Promise<void> {
  await Promise.all([
    cloud.refreshProvider?.() ?? cloud.refresh('manual'),
    cloud.refreshBillingMethods?.('manual'),
  ]);
}

export function storeBillingErrorKey(code: string | undefined) {
  switch (code) {
    case 'AUTH_REQUIRED':
    case 'SESSION_EXPIRED':
    case 'REAUTH_REQUIRED':
      return 'cloud.billing.errorReauthRequired';
    case 'NETWORK_ERROR':
      return 'cloud.billing.errorNetwork';
    case 'REQUEST_TIMEOUT':
      return 'cloud.billing.errorTimeout';
    case 'PAYMENT_METHOD_UNAVAILABLE':
    case 'STORE_PROVIDER_UNAVAILABLE':
      return 'cloud.billing.errorMethodUnavailable';
    case 'STORE_PURCHASE_NOT_VERIFIED':
      return 'cloud.billing.errorPurchaseNotVerified';
    case 'RATE_LIMITED':
      return 'cloud.billing.errorRateLimited';
    case 'CLOUD_SERVICE_UNAVAILABLE':
      return 'cloud.billing.errorServiceUnavailable';
  }
}

function billingActionFailure(error: unknown): CloudBillingActionResult {
  if (
    error instanceof Error &&
    (error.name === 'HttpError' || error.name === 'CloudGatewayRequestError')
  ) {
    const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
    const requestId =
      'gatewayRequestId' in error
        ? error.gatewayRequestId
        : 'requestId' in error
          ? error.requestId
          : undefined;
    return {
      status: 'failed',
      error,
      ...(code && { code }),
      ...(typeof requestId === 'string' && { requestId }),
    };
  }
  return { status: 'failed', error };
}

export function createCloudBillingCheckoutAdapter({
  cloud,
  openUrl = openSystemBrowserUrl,
  markReturnPending,
  clearReturnPending,
  nativeBilling = getNativeStoreBilling(),
}: {
  cloud: Pick<
    CloudModule,
    'getState' | 'createWebCheckout' | 'associateStoreAccount' | 'verifyStorePurchase'
  > &
    BillingRefreshCloud;
  openUrl?: (url: string) => Promise<void>;
  markReturnPending?: () => void;
  clearReturnPending?: () => void;
  nativeBilling?: NativeStoreBilling | null;
}): CloudBillingCheckoutAdapter {
  async function openCheckoutUrl(url: string): Promise<CloudBillingActionResult> {
    markReturnPending?.();
    try {
      await openUrl(url);
      return { status: 'opened_external' };
    } catch (error) {
      clearReturnPending?.();
      return billingActionFailure(error);
    }
  }

  async function startWebCheckout({
    planId,
  }: {
    planId?: string;
  }): Promise<CloudBillingActionResult> {
    if (!cloud.createWebCheckout) return { status: 'not_configured' };
    try {
      const session = await cloud.createWebCheckout(planId);
      return await openCheckoutUrl(session.url);
    } catch (error) {
      return billingActionFailure(error);
    }
  }

  async function reconcileStoreRecords({
    storeChannel,
    accountId,
  }: {
    storeChannel: CloudStoreProvider;
    accountId: string;
  }): Promise<CloudBillingActionResult | undefined> {
    if (!nativeBilling) return undefined;
    const accountChanged = () => cloud.getState().account?.account.id !== accountId;
    const records = await nativeBilling.getCurrentEntitlements();
    if (accountChanged()) return { status: 'cancelled' };
    let sawActive = false;
    let sawPending = false;
    let failure: CloudBillingActionResult | undefined;
    for (const record of records) {
      if (record.provider !== storeChannel) continue;
      if (record.state === 'pending') sawPending = true;
      if (record.state !== 'purchased') continue;
      try {
        const result = await verifyAndFinishStoreTransaction({
          cloud,
          native: nativeBilling,
          provider: storeChannel,
          purchaseReference: record.purchaseReference,
          intent: 'restore',
          expectedAccountId: accountId,
        });
        if (!result) return { status: 'cancelled' };
        if (result.status === 'active') sawActive = true;
        if (result.status === 'pending') sawPending = true;
      } catch (error) {
        failure ??= billingActionFailure(error);
      }
    }
    if (sawActive) return { status: 'synced_active' };
    if (sawPending) return { status: 'pending' };
    if (failure) return failure;
    return undefined;
  }

  async function restorePurchases({
    storeChannel,
  }: { storeChannel?: CloudStoreProvider } = {}): Promise<CloudBillingActionResult> {
    const accountId =
      storeChannel && nativeBilling && cloud.verifyStorePurchase
        ? cloud.getState().account?.account.id
        : undefined;
    const accountChanged = () =>
      Boolean(accountId && cloud.getState().account?.account.id !== accountId);
    try {
      if (storeChannel && nativeBilling && accountId) {
        if (storeChannel === 'app_store') await nativeBilling.syncAppStore();
        if (accountChanged()) return { status: 'cancelled' };
        const reconciled = await reconcileStoreRecords({ storeChannel, accountId });
        if (reconciled) return reconciled;
      }
      await refreshCloudBillingAccount(cloud);
      if (accountChanged()) return { status: 'cancelled' };
      return getActiveCloudEntitlements(cloud.getState()).length > 0
        ? { status: 'synced_active' }
        : { status: 'no_active_entitlement' };
    } catch (error) {
      return accountChanged() ? { status: 'cancelled' } : billingActionFailure(error);
    }
  }

  async function startStorePurchase({
    planId,
    provider,
    billingState,
    storeProduct,
  }: {
    planId?: string;
    provider: CloudStoreProvider;
    billingState?: CloudBillingMethodsState;
    storeProduct?: StoreProductInfo;
  }): Promise<CloudBillingActionResult> {
    const native = nativeBilling;
    const accountId = cloud.getState().account?.account.id;
    if (!native || !cloud.associateStoreAccount || !cloud.verifyStorePurchase || !accountId)
      return { status: 'not_configured' };
    if (!planId) return { status: 'product_unavailable' };

    const accountChanged = () => cloud.getState().account?.account.id !== accountId;
    let purchaseReference: string | undefined;
    try {
      const mapping = findStoreProductMapping(billingState, provider, planId);
      if (!mapping) return { status: 'product_unavailable' };
      const { account_token } = await cloud.associateStoreAccount(provider);
      if (accountChanged()) return { status: 'cancelled' };

      const endPurchase = beginActiveStorePurchase();
      let purchaseOutcome: ActiveStorePurchaseOutcome | undefined;
      try {
        const purchase = await native.purchase({
          productId: mapping.product_id,
          basePlanId: mapping.base_plan_id,
          offerToken: storeProduct?.offerToken,
          accountToken: account_token,
        });
        if (accountChanged()) return { status: 'cancelled' };
        if (purchase.status !== 'purchased') return { status: purchase.status };
        purchaseReference = purchase.purchaseReference;
        purchaseOutcome = { provider, purchaseReference, settled: false };

        const result = await verifyAndFinishStoreTransaction({
          cloud,
          native,
          provider,
          purchaseReference,
          intent: 'purchase',
          expectedAccountId: accountId,
        });
        if (!result) {
          purchaseOutcome = undefined;
          return { status: 'cancelled' };
        }
        if (result.status !== 'pending') {
          purchaseOutcome = { provider, purchaseReference, settled: true };
        }
        if (result.status === 'active') return { status: 'purchased_active' };
        if (result.status === 'pending') return { status: 'pending' };
        return { status: 'unverified' };
      } finally {
        endPurchase(purchaseOutcome);
      }
    } catch (error) {
      if (accountChanged()) return { status: 'cancelled' };
      if (!purchaseReference && error && typeof error === 'object' && 'code' in error) {
        if (error.code === 'ERR_ITEM_ALREADY_OWNED')
          return restorePurchases({ storeChannel: provider });
        if (error.code === 'ERR_PRODUCT_NOT_FOUND' || error.code === 'ERR_OFFER_NOT_FOUND')
          return { status: 'product_unavailable' };
      }
      const failure = billingActionFailure(error);
      return purchaseReference && !storeBillingErrorKey(failure.code)
        ? { ...failure, code: 'STORE_PURCHASE_NOT_VERIFIED' }
        : failure;
    }
  }

  return {
    async openManageSubscription({ manageUrl, storeChannel }) {
      if (storeChannel === 'app_store' && nativeBilling?.showManageSubscriptions) {
        markReturnPending?.();
        try {
          await nativeBilling.showManageSubscriptions();
          await refreshCloudBillingAccount(cloud).catch(() => {});
          return { status: 'opened_external' };
        } catch {
          clearReturnPending?.();
          if (!manageUrl) return { status: 'failed' };
        }
      }
      return manageUrl ? openCheckoutUrl(manageUrl) : { status: 'not_configured' };
    },
    restorePurchases,
    startWebCheckout,
    async startPurchase({ planId, resolution, billingState, storeProduct }) {
      if (!resolution.canPurchase) return { status: 'not_configured' };
      switch (resolution.primaryMethod) {
        case 'alipay_web':
        case 'stripe_web':
          return startWebCheckout({ planId });
        case 'app_store':
        case 'google_play':
          return startStorePurchase({
            planId,
            provider: resolution.primaryMethod,
            billingState,
            storeProduct,
          });
        default:
          return { status: 'not_configured' };
      }
    },
  };
}
