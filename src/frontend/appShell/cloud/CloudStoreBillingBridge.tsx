import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { useCloud } from '@/frontend/hooks/useCloud';
import { type CloudStoreProvider, getActiveCloudEntitlements } from '@/shared/contracts/cloud';

import {
  getNativeStoreBilling,
  type StoreEntitlementRecord,
} from '../../../../modules/store-billing';
import {
  resetStoreBillingForOtherAccounts,
  verifyAndFinishStoreTransaction,
} from './storeBillingClient';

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
  const attemptedFinished = useRef(new Map<string, Set<string>>());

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
    let appState = AppState.currentState;
    const finished = attemptedFinished.current.get(activeAccountId) ?? new Set<string>();
    attemptedFinished.current.set(activeAccountId, finished);
    const isCurrent = () => !stopped && cloud.getState().account?.account.id === activeAccountId;

    const verify = async (record: StoreEntitlementRecord, fromUpdate: boolean) => {
      if (!isCurrent()) return;
      if (record.provider !== storeChannel || record.state !== 'purchased') return;

      let key: string | undefined;
      if (!record.isUnfinished) {
        if (!fromUpdate && getActiveCloudEntitlements(cloud.getState()).length > 0) return;
        key = JSON.stringify([storeChannel, record.purchaseReference]);
        if (finished.has(key)) return;
      }

      try {
        const result = await verifyAndFinishStoreTransaction({
          cloud,
          native,
          provider: storeChannel,
          purchaseReference: record.purchaseReference,
          intent: 'restore',
          expectedAccountId: activeAccountId,
        });
        if (key && isCurrent() && result && result.status !== 'pending') {
          finished.add(key);
        }
      } catch (error) {
        if (
          key &&
          isCurrent() &&
          error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'STORE_PURCHASE_NOT_VERIFIED'
        ) {
          finished.add(key);
        }
      }
    };

    const reconcileEntitlements = async () => {
      if (isReconciling) {
        pendingReconcile = true;
        return;
      }
      if (!isCurrent()) return;
      isReconciling = true;
      try {
        const records = await native.getCurrentEntitlements();
        const seen = new Set<string>();
        for (const record of records) {
          if (record.provider !== storeChannel || record.state !== 'purchased') continue;
          if (seen.has(record.purchaseReference)) continue;
          seen.add(record.purchaseReference);
          await verify(record, false);
        }
      } catch {
        // A later purchase update or foreground entry can retry.
      } finally {
        isReconciling = false;
        if (pendingReconcile && isCurrent()) {
          pendingReconcile = false;
          void reconcileEntitlements();
        }
      }
    };

    const updates = native.addListener('purchaseUpdate', (record) => void verify(record, true));
    const lifecycle = AppState.addEventListener('change', (nextState) => {
      const enteringForeground = nextState === 'active' && appState !== 'active';
      appState = nextState;
      if (enteringForeground) void reconcileEntitlements();
    });
    void reconcileEntitlements();
    return () => {
      stopped = true;
      updates.remove();
      lifecycle.remove();
    };
  }, [activeAccountId, cloud, storeChannel]);

  return null;
}
