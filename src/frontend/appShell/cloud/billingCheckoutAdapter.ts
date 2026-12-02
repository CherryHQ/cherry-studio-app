import { type CloudModule, getActiveCloudEntitlements } from '@/shared/contracts/cloud';

import type { CloudBillingCapability } from './billingChannel';

export type CloudBillingActionResult = Readonly<{
  status:
    | 'opened_external'
    | 'synced_active'
    | 'no_active_entitlement'
    | 'not_configured'
    | 'failed';
  error?: unknown;
}>;

export type CloudBillingCheckoutAdapter = Readonly<{
  openManageSubscription(params: {
    capability: CloudBillingCapability;
  }): Promise<CloudBillingActionResult>;
  restorePurchases(): Promise<CloudBillingActionResult>;
  startPurchase(params: {
    planId: string;
    capability: CloudBillingCapability;
  }): Promise<CloudBillingActionResult>;
}>;

export function createCloudBillingCheckoutAdapter({
  cloud,
  openUrl,
  markReturnPending,
}: {
  cloud: Pick<CloudModule, 'getState' | 'refresh'>;
  openUrl: (url: string) => Promise<void>;
  markReturnPending?: () => void;
}): CloudBillingCheckoutAdapter {
  return {
    async openManageSubscription({ capability }) {
      if (!capability.manageUrl) return { status: 'not_configured' };
      try {
        markReturnPending?.();
        await openUrl(capability.manageUrl);
        return { status: 'opened_external' };
      } catch (error) {
        return { status: 'failed', error };
      }
    },
    async restorePurchases() {
      try {
        await cloud.refresh('manual');
        return getActiveCloudEntitlements(cloud.getState()).length > 0
          ? { status: 'synced_active' }
          : { status: 'no_active_entitlement' };
      } catch (error) {
        return { status: 'failed', error };
      }
    },
    async startPurchase() {
      return { status: 'not_configured' };
    },
  };
}
