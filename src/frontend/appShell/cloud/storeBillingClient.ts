import type {
  CloudModule,
  CloudStorePurchase,
  CloudStorePurchaseInput,
} from '@/shared/contracts/cloud';

import { getNativeStoreBilling, type NativeStoreBilling } from '../../../../modules/store-billing';
import type { CloudBillingMethod } from './billingChannel';

export const LAYER4_IMPLEMENTED_BILLING_METHODS: readonly CloudBillingMethod[] = [
  'alipay_web',
  'stripe_web',
];

type VerificationCloud = Pick<CloudModule, 'getState' | 'verifyStorePurchase'>;

let runtimeAccountId: string | undefined;
const verifications = new Map<string, Promise<CloudStorePurchase | null>>();

export function isNativeStoreBillingAvailable(platform: string): boolean {
  return (platform === 'ios' || platform === 'android') && getNativeStoreBilling() !== null;
}

export function getImplementedBillingMethods(platform: string): readonly CloudBillingMethod[] {
  const nativeStore = isNativeStoreBillingAvailable(platform);
  if (platform === 'android') {
    return nativeStore
      ? [...LAYER4_IMPLEMENTED_BILLING_METHODS, 'alipay_app', 'google_play']
      : [...LAYER4_IMPLEMENTED_BILLING_METHODS, 'alipay_app'];
  }
  return nativeStore
    ? [...LAYER4_IMPLEMENTED_BILLING_METHODS, 'app_store']
    : LAYER4_IMPLEMENTED_BILLING_METHODS;
}

export function resetStoreBillingRuntimeState(): void {
  runtimeAccountId = undefined;
  verifications.clear();
}

export function resetStoreBillingForOtherAccounts(accountId?: string): void {
  if (runtimeAccountId === accountId) return;
  resetStoreBillingRuntimeState();
  runtimeAccountId = accountId;
}

export function verifyAndFinishStoreTransaction({
  cloud,
  native,
  provider,
  purchaseReference,
  intent,
  expectedAccountId,
}: CloudStorePurchaseInput & {
  cloud: VerificationCloud;
  native: NativeStoreBilling;
  expectedAccountId: string;
}): Promise<CloudStorePurchase | null> {
  const isCurrentAccount = () => cloud.getState().account?.account.id === expectedAccountId;
  if (!isCurrentAccount() || !cloud.verifyStorePurchase) return Promise.resolve(null);

  resetStoreBillingForOtherAccounts(expectedAccountId);
  const key = JSON.stringify([expectedAccountId, provider, purchaseReference]);
  const existing = verifications.get(key);
  if (existing) return existing;

  const verification = Promise.resolve()
    .then(async () => {
      if (!isCurrentAccount() || verifications.get(key) !== verification) return null;
      const result = await cloud.verifyStorePurchase?.({ provider, purchaseReference, intent });
      if (!result || !isCurrentAccount() || verifications.get(key) !== verification) return null;

      if (result.status !== 'pending' && provider === 'app_store') {
        await native.finishTransaction(purchaseReference).catch(() => {});
        if (!isCurrentAccount() || verifications.get(key) !== verification) return null;
      }
      return result;
    })
    .catch((error: unknown) => {
      if (!isCurrentAccount() || verifications.get(key) !== verification) return null;
      throw error;
    })
    .finally(() => {
      if (verifications.get(key) === verification) verifications.delete(key);
    });

  verifications.set(key, verification);
  return verification;
}
