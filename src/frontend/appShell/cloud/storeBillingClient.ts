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
type PendingStoreVerification = Readonly<{
  accountId: string;
  provider: CloudStorePurchaseInput['provider'];
  planId: string;
  purchaseReference: string;
}>;

let runtimeAccountId: string | undefined;
const verifications = new Map<string, Promise<CloudStorePurchase | null>>();
const pendingVerifications = new Map<string, PendingStoreVerification>();
const awaitingStorePurchases = new Set<string>();

export function isNativeStoreBillingAvailable(platform: string): boolean {
  return (platform === 'ios' || platform === 'android') && getNativeStoreBilling() !== null;
}

export function getImplementedBillingMethods(platform: string): readonly CloudBillingMethod[] {
  return isNativeStoreBillingAvailable(platform)
    ? [...LAYER4_IMPLEMENTED_BILLING_METHODS, platform === 'ios' ? 'app_store' : 'google_play']
    : LAYER4_IMPLEMENTED_BILLING_METHODS;
}

export function resetStoreBillingRuntimeState(): void {
  runtimeAccountId = undefined;
  verifications.clear();
  pendingVerifications.clear();
  awaitingStorePurchases.clear();
}

export function clearPendingStoreVerificationsForOtherAccounts(accountId?: string): void {
  if (runtimeAccountId === accountId) return;
  resetStoreBillingRuntimeState();
  runtimeAccountId = accountId;
}

function pendingKey(provider: PendingStoreVerification['provider'], planId: string): string {
  return JSON.stringify([provider, planId]);
}

// A store can report pending without a reference that Cloud can verify yet.
export function rememberAwaitingStorePurchase(
  accountId: string,
  provider: PendingStoreVerification['provider'],
  planId: string,
): void {
  clearPendingStoreVerificationsForOtherAccounts(accountId);
  awaitingStorePurchases.add(pendingKey(provider, planId));
}

export function isAwaitingStorePurchase(
  accountId: string,
  provider: PendingStoreVerification['provider'],
  planId: string,
): boolean {
  return runtimeAccountId === accountId && awaitingStorePurchases.has(pendingKey(provider, planId));
}

export function clearAwaitingStorePurchases(
  accountId: string,
  provider: PendingStoreVerification['provider'],
): void {
  if (runtimeAccountId !== accountId) return;
  const providerPrefix = `${JSON.stringify([provider]).slice(0, -1)},`;
  for (const key of awaitingStorePurchases) {
    if (key.startsWith(providerPrefix)) awaitingStorePurchases.delete(key);
  }
}

export function rememberPendingStoreVerification(record: PendingStoreVerification): void {
  clearPendingStoreVerificationsForOtherAccounts(record.accountId);
  pendingVerifications.set(pendingKey(record.provider, record.planId), record);
}

export function getPendingStoreVerification(
  accountId: string,
  provider: PendingStoreVerification['provider'],
  planId: string,
): PendingStoreVerification | undefined {
  clearPendingStoreVerificationsForOtherAccounts(accountId);
  return pendingVerifications.get(pendingKey(provider, planId));
}

export function clearPendingStoreVerification(
  accountId: string,
  provider: PendingStoreVerification['provider'],
  planId: string,
): void {
  if (runtimeAccountId === accountId) pendingVerifications.delete(pendingKey(provider, planId));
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

  clearPendingStoreVerificationsForOtherAccounts(expectedAccountId);
  const key = JSON.stringify([expectedAccountId, provider, purchaseReference]);
  const existing = verifications.get(key);
  if (existing) return existing;

  const verification = Promise.resolve()
    .then(async () => {
      if (!isCurrentAccount() || verifications.get(key) !== verification) return null;
      const result = await cloud.verifyStorePurchase?.({ provider, purchaseReference, intent });
      if (!result || !isCurrentAccount() || verifications.get(key) !== verification) return null;

      if (result.status !== 'pending') {
        if (provider === 'app_store') {
          await native.finishTransaction(purchaseReference).catch(() => {});
        }
        if (!isCurrentAccount() || verifications.get(key) !== verification) return null;
        awaitingStorePurchases.delete(pendingKey(provider, result.plan_id));
        // Restore and background verification can also resolve a previous Buy attempt.
        for (const pending of pendingVerifications.values()) {
          if (pending.provider === provider && pending.purchaseReference === purchaseReference) {
            clearPendingStoreVerification(expectedAccountId, provider, pending.planId);
          }
        }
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
