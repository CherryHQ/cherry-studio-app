import { useEffect, useRef } from 'react';

import { useCloud } from '@/frontend/hooks/useCloud';
import { observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import { type CloudStoreProvider, getActiveCloudEntitlements } from '@/shared/contracts/cloud';
import { loggerService } from '@/shared/core/logger/LoggerService';

import {
  getNativeStoreBilling,
  type StoreEntitlementRecord,
} from '../../../../../modules/store-billing';
import {
  isStorePurchaseActive,
  onStorePurchaseEnd,
  resetStoreBillingForOtherAccounts,
  verifyAndFinishStoreTransaction,
} from '../storeBillingClient';

const logger = loggerService.withContext('CloudBilling');

const RECONCILE_COOLDOWN_MS = 60_000;
const REJECTED_UNFINISHED_COOLDOWN_MS = 5 * 60_000;
const MAX_REJECTED_UNFINISHED = 128;

type AccountAttempts = {
  verifiedOrRejected: Set<string>;
  rejectedUnfinishedUntil: Map<string, number>;
};

export function CloudStoreBillingBridge({
  isEnterprise,
  isSignedIn,
  accountId,
  storeChannel,
}: {
  isEnterprise: boolean;
  isSignedIn: boolean;
  accountId?: string;
  storeChannel?: CloudStoreProvider;
}) {
  const { cloud } = useCloud({ enabled: false });
  const activeAccountId = isSignedIn && !isEnterprise ? accountId : undefined;
  const attempted = useRef(new Map<string, AccountAttempts>());

  useEffect(() => {
    resetStoreBillingForOtherAccounts(activeAccountId);
  }, [activeAccountId]);

  useEffect(() => {
    if (!activeAccountId || !storeChannel || !cloud.verifyStorePurchase) return;
    const native = getNativeStoreBilling();
    if (!native) return;

    let stopped = false;
    let isReconciling = false;
    let pendingReconcile = false;
    let lastReconcileAt = 0;
    let deferredReconcile: 'none' | 'foreground' | 'startup' = 'none';
    const deferredUpdates = new Map<string, StoreEntitlementRecord>();
    const scheduleDeferredReconcile = (fromForeground: boolean) => {
      if (!fromForeground) deferredReconcile = 'startup';
      else if (deferredReconcile === 'none') deferredReconcile = 'foreground';
    };
    const accountAttempts = attempted.current.get(activeAccountId) ?? {
      verifiedOrRejected: new Set<string>(),
      rejectedUnfinishedUntil: new Map<string, number>(),
    };
    attempted.current.set(activeAccountId, accountAttempts);
    const { verifiedOrRejected, rejectedUnfinishedUntil } = accountAttempts;
    const isCurrent = () => !stopped && cloud.getState().account?.account.id === activeAccountId;

    const verify = async (record: StoreEntitlementRecord, fromUpdate: boolean) => {
      if (!isCurrent()) return;
      if (record.provider !== storeChannel || record.state !== 'purchased') return;
      if (isStorePurchaseActive()) {
        if (fromUpdate) deferredUpdates.set(record.purchaseReference, record);
        else scheduleDeferredReconcile(false);
        return;
      }

      if (
        !record.isUnfinished &&
        !fromUpdate &&
        getActiveCloudEntitlements(cloud.getState()).length > 0
      )
        return;
      const key = JSON.stringify([storeChannel, record.purchaseReference]);
      if (record.isUnfinished) {
        if (!fromUpdate && (rejectedUnfinishedUntil.get(key) ?? 0) > Date.now()) return;
      } else if (verifiedOrRejected.has(key)) return;

      try {
        const result = await verifyAndFinishStoreTransaction({
          cloud,
          native,
          provider: storeChannel,
          purchaseReference: record.purchaseReference,
          intent: 'restore',
          expectedAccountId: activeAccountId,
        });
        if (!isCurrent() || !result) return;
        if (record.isUnfinished) {
          rejectedUnfinishedUntil.delete(key);
        } else if (result.status !== 'pending') {
          verifiedOrRejected.add(key);
        }
      } catch (error) {
        logger.warn('Store purchase verification failed', error as Error, {
          operation: 'cloud.billing.verify',
          providerId: storeChannel,
          phase: fromUpdate ? 'update' : 'reconcile',
        });
        if (
          isCurrent() &&
          error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'STORE_PURCHASE_NOT_VERIFIED'
        ) {
          if (record.isUnfinished) {
            rejectedUnfinishedUntil.delete(key);
            rejectedUnfinishedUntil.set(key, Date.now() + REJECTED_UNFINISHED_COOLDOWN_MS);
            if (rejectedUnfinishedUntil.size > MAX_REJECTED_UNFINISHED) {
              const oldest = rejectedUnfinishedUntil.keys().next().value;
              if (oldest !== undefined) rejectedUnfinishedUntil.delete(oldest);
            }
          } else {
            verifiedOrRejected.add(key);
          }
        }
      }
    };

    const reconcileEntitlements = async (
      fromForeground = false,
      skipPurchaseReference?: string,
    ) => {
      if (!isCurrent()) return;
      if (isStorePurchaseActive()) {
        scheduleDeferredReconcile(fromForeground);
        return;
      }
      const now = Date.now();
      if (
        fromForeground &&
        now - lastReconcileAt < RECONCILE_COOLDOWN_MS &&
        getActiveCloudEntitlements(cloud.getState()).length > 0
      )
        return;
      if (isReconciling) {
        pendingReconcile = true;
        return;
      }
      isReconciling = true;
      let interruptedByPurchase = false;
      try {
        const records = await native.getCurrentEntitlements();
        if (!isCurrent()) return;
        if (isStorePurchaseActive()) {
          interruptedByPurchase = true;
          scheduleDeferredReconcile(fromForeground);
          return;
        }
        const seen = new Set<string>();
        for (const record of records) {
          if (isStorePurchaseActive()) {
            interruptedByPurchase = true;
            scheduleDeferredReconcile(fromForeground);
            break;
          }
          if (record.provider !== storeChannel || record.state !== 'purchased') continue;
          if (skipPurchaseReference && record.purchaseReference === skipPurchaseReference) continue;
          if (seen.has(record.purchaseReference)) continue;
          seen.add(record.purchaseReference);
          await verify(record, false);
        }
        if (!interruptedByPurchase && isCurrent()) {
          lastReconcileAt = Date.now();
        }
      } catch (error) {
        logger.warn('Store entitlement reconciliation failed', error as Error, {
          operation: 'cloud.billing.reconcile',
          providerId: storeChannel,
          phase: fromForeground ? 'foreground' : 'startup',
        });
        // A later purchase update or foreground entry can retry.
      } finally {
        isReconciling = false;
        if (pendingReconcile && isCurrent()) {
          pendingReconcile = false;
          if (isStorePurchaseActive()) scheduleDeferredReconcile(true);
          else void reconcileEntitlements(true);
        }
      }
    };

    const purchaseEnd = onStorePurchaseEnd((outcome) => {
      if (!isCurrent() || isStorePurchaseActive()) return;
      const handledRef =
        outcome && outcome.provider === storeChannel ? outcome.purchaseReference : undefined;
      if (handledRef) {
        deferredUpdates.delete(handledRef);
        if (outcome?.settled) {
          verifiedOrRejected.add(JSON.stringify([storeChannel, handledRef]));
        }
      }
      const updatesToReplay = [...deferredUpdates.values()];
      deferredUpdates.clear();
      for (const record of updatesToReplay) {
        void verify(record, true);
      }
      const mode = deferredReconcile;
      deferredReconcile = 'none';
      if (mode !== 'none') {
        void reconcileEntitlements(mode === 'foreground', handledRef);
      }
    });

    const updates = native.addListener('purchaseUpdate', (record) => void verify(record, true));
    const lifecycle = observeAppLifecycle({
      onChange: (nextState, { previous }) => {
        const enteringForeground = nextState === 'active' && previous !== 'active';
        if (enteringForeground) void reconcileEntitlements(true);
      },
    });
    void reconcileEntitlements();
    return () => {
      stopped = true;
      purchaseEnd();
      updates.remove();
      lifecycle.remove();
    };
  }, [activeAccountId, cloud, storeChannel]);

  return null;
}
