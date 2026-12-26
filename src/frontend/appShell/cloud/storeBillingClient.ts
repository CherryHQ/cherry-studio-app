import type {
  CloudModule,
  CloudStoreProvider,
  CloudStorePurchase,
  CloudStorePurchaseInput,
} from '@/shared/contracts/cloud';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { getNativeStoreBilling, type NativeStoreBilling } from '../../../../modules/store-billing';
import { getNativeWechatPay } from '../../../../modules/wechat-pay';
import type { CloudBillingMethod } from './billingChannel';

const logger = loggerService.withContext('CloudBilling');

export const LAYER4_IMPLEMENTED_BILLING_METHODS: readonly CloudBillingMethod[] = [
  'alipay_web',
  'stripe_web',
];

export type ActiveStorePurchaseOutcome = Readonly<{
  provider: CloudStoreProvider;
  purchaseReference: string;
  settled: boolean;
}>;

type VerificationCloud = Pick<CloudModule, 'getState' | 'verifyStorePurchase'>;
type InFlightVerification = Readonly<{
  intent: CloudStorePurchaseInput['intent'];
  promise: Promise<CloudStorePurchase | null>;
}>;

let runtimeAccountId: string | undefined;
const verifications = new Map<string, InFlightVerification>();
const pendingPurchaseIntents = new Set<string>();
const activePurchases = new Set<symbol>();
const activePurchaseEndListeners = new Set<(outcome?: ActiveStorePurchaseOutcome) => void>();

export function isNativeStoreBillingAvailable(platform: string): boolean {
  return (platform === 'ios' || platform === 'android') && getNativeStoreBilling() !== null;
}

export function isNativeWechatPayAvailable(platform: string): boolean {
  return platform === 'android' && getNativeWechatPay() !== null;
}

export function getImplementedBillingMethods(platform: string): readonly CloudBillingMethod[] {
  const nativeStore = isNativeStoreBillingAvailable(platform);
  if (platform === 'android') {
    const methods: CloudBillingMethod[] = [...LAYER4_IMPLEMENTED_BILLING_METHODS, 'alipay_app'];
    if (isNativeWechatPayAvailable(platform)) methods.push('wechat_app');
    if (nativeStore) methods.push('google_play');
    return methods;
  }
  return nativeStore
    ? [...LAYER4_IMPLEMENTED_BILLING_METHODS, 'app_store']
    : LAYER4_IMPLEMENTED_BILLING_METHODS;
}

export function isStorePurchaseActive(): boolean {
  return activePurchases.size > 0;
}

export function onStorePurchaseEnd(
  listener: (outcome?: ActiveStorePurchaseOutcome) => void,
): () => void {
  activePurchaseEndListeners.add(listener);
  return () => {
    activePurchaseEndListeners.delete(listener);
  };
}

export function beginActiveStorePurchase(): (outcome?: ActiveStorePurchaseOutcome) => void {
  const token = Symbol('activeStorePurchase');
  activePurchases.add(token);
  let ended = false;
  return (outcome) => {
    if (ended) return;
    ended = true;
    activePurchases.delete(token);
    if (activePurchases.size === 0) {
      for (const listener of [...activePurchaseEndListeners]) {
        listener(outcome);
      }
    }
  };
}

export function resetStoreBillingRuntimeState(): void {
  runtimeAccountId = undefined;
  verifications.clear();
  pendingPurchaseIntents.clear();
  activePurchases.clear();
  activePurchaseEndListeners.clear();
}

export function resetStoreBillingForOtherAccounts(accountId?: string): void {
  if (runtimeAccountId === accountId) return;
  runtimeAccountId = accountId;
  verifications.clear();
  pendingPurchaseIntents.clear();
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
  if (intent === 'purchase') {
    pendingPurchaseIntents.add(key);
  }
  const effectiveIntent: CloudStorePurchaseInput['intent'] =
    intent === 'restore' && pendingPurchaseIntents.has(key) ? 'purchase' : intent;
  const existing = verifications.get(key);
  if (existing && (existing.intent === 'purchase' || effectiveIntent === 'restore')) {
    return existing.promise;
  }

  const verification = Promise.resolve()
    .then(async () => {
      if (!isCurrentAccount() || verifications.get(key)?.promise !== verification) return null;
      const result = await cloud.verifyStorePurchase?.({
        provider,
        purchaseReference,
        intent: effectiveIntent,
      });
      if (!result || !isCurrentAccount() || verifications.get(key)?.promise !== verification) {
        return null;
      }

      if (result.status !== 'pending') {
        pendingPurchaseIntents.delete(key);
        if (provider === 'app_store') {
          await native.finishTransaction(purchaseReference).catch((error: unknown) => {
            logger.warn('Store transaction finish failed', error as Error, {
              operation: 'cloud.billing.finish',
              providerId: provider,
            });
          });
          if (!isCurrentAccount() || verifications.get(key)?.promise !== verification) return null;
        }
      }
      return result;
    })
    .catch((error: unknown) => {
      if (!isCurrentAccount() || verifications.get(key)?.promise !== verification) return null;
      throw error;
    })
    .finally(() => {
      if (verifications.get(key)?.promise === verification) verifications.delete(key);
    });

  verifications.set(key, { intent: effectiveIntent, promise: verification });
  return verification;
}
