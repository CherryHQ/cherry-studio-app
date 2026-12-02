import { openSystemBrowserUrl } from '@/frontend/utils/openExternalUrl';
import { type CloudModule, getActiveCloudEntitlements } from '@/shared/contracts/cloud';

import type { CloudBillingResolution } from './billingChannel';

export type CloudBillingActionResult = Readonly<{
  status:
    | 'opened_external'
    | 'synced_active'
    | 'no_active_entitlement'
    | 'not_configured'
    | 'failed';
  code?: string;
  requestId?: string;
  error?: unknown;
}>;

export type CloudBillingCheckoutAdapter = Readonly<{
  openManageSubscription(params: { manageUrl?: string }): Promise<CloudBillingActionResult>;
  restorePurchases(): Promise<CloudBillingActionResult>;
  startWebCheckout(params: { planId?: string }): Promise<CloudBillingActionResult>;
  startPurchase(params: {
    planId?: string;
    resolution: CloudBillingResolution;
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
}: {
  cloud: Pick<CloudModule, 'getState' | 'createWebCheckout'> & BillingRefreshCloud;
  openUrl?: (url: string) => Promise<void>;
  markReturnPending?: () => void;
  clearReturnPending?: () => void;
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

  return {
    async openManageSubscription({ manageUrl }) {
      return manageUrl ? openCheckoutUrl(manageUrl) : { status: 'not_configured' };
    },
    async restorePurchases() {
      try {
        await refreshCloudBillingAccount(cloud);
        return getActiveCloudEntitlements(cloud.getState()).length > 0
          ? { status: 'synced_active' }
          : { status: 'no_active_entitlement' };
      } catch (error) {
        return billingActionFailure(error);
      }
    },
    startWebCheckout,
    async startPurchase({ planId, resolution }) {
      if (
        resolution.canPurchase &&
        (resolution.primaryMethod === 'alipay_web' || resolution.primaryMethod === 'stripe_web')
      )
        return startWebCheckout({ planId });
      return { status: 'not_configured' };
    },
  };
}
