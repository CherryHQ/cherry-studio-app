import type { CloudAlipayPurchase, CloudModule } from '@/shared/contracts/cloud';

import {
  type AlipayReturnCheckResult,
  createAlipayCheckoutController,
  readAlipayHttpError,
} from './alipayCheckoutController';

export type AlipayReturnSnapshot = Readonly<{
  apiOrigin: string;
  accountId: string;
  planId: string;
  planTitle: string;
  purchase: CloudAlipayPurchase;
  phase: 'waiting' | 'checking' | 'pending';
  verificationPending: boolean;
  panelVisible: boolean;
  leftForeground: boolean;
  token: symbol;
}>;

export type AlipayReturnOutcome = Readonly<
  | { status: 'paid' }
  | { status: 'already_active'; reason?: string }
  | { status: 'verification_pending' }
  | { status: 'failed'; code?: string }
>;

type TrackerCloud = Pick<
  CloudModule,
  | 'getAlipayQuote'
  | 'createAlipayPurchase'
  | 'getAlipayPurchase'
  | 'checkAlipayPurchase'
  | 'refreshAlipayPurchase'
  | 'cancelAlipayPurchase'
  | 'refresh'
  | 'refreshProvider'
  | 'getState'
>;

const AUTH_ERROR_CODES = new Set(['AUTH_REQUIRED', 'SESSION_EXPIRED', 'REAUTH_REQUIRED']);

export function createAlipayReturnTracker() {
  let snapshot: AlipayReturnSnapshot | undefined;
  let activeCheck: { key: string; abort: AbortController } | undefined;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  function setSnapshot(next: AlipayReturnSnapshot | undefined) {
    snapshot = next;
    emit();
  }

  function orderKey(target: AlipayReturnSnapshot): string {
    return JSON.stringify([target.apiOrigin, target.accountId, target.purchase.purchase_id]);
  }

  function abortActiveCheck() {
    activeCheck?.abort.abort();
    activeCheck = undefined;
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return snapshot;
    },
    markLaunched({
      apiOrigin,
      accountId,
      planId,
      planTitle,
      purchase,
    }: {
      apiOrigin: string;
      accountId: string;
      planId: string;
      planTitle: string;
      purchase: CloudAlipayPurchase;
    }): symbol {
      const nextKey = JSON.stringify([apiOrigin, accountId, purchase.purchase_id]);
      if (activeCheck && activeCheck.key !== nextKey) abortActiveCheck();
      const token = Symbol();
      const keepingSameOrderCheck = activeCheck?.key === nextKey;
      setSnapshot({
        apiOrigin,
        accountId,
        planId,
        planTitle,
        purchase,
        phase: keepingSameOrderCheck ? 'checking' : 'waiting',
        verificationPending: false,
        panelVisible: true,
        leftForeground: false,
        token,
      });
      return token;
    },
    clearLaunch(token?: unknown) {
      if (!snapshot) return;
      if (token !== undefined && snapshot.token !== token) return;
      abortActiveCheck();
      setSnapshot(undefined);
    },
    markLeftForeground() {
      if (!snapshot || snapshot.leftForeground) return;
      snapshot = { ...snapshot, leftForeground: true };
    },
    hidePanel({ keepPending = false } = {}) {
      if (!snapshot) return;
      if (keepPending || snapshot.phase === 'checking') {
        if (snapshot.panelVisible) setSnapshot({ ...snapshot, panelVisible: false });
        return;
      }
      setSnapshot(undefined);
    },
    clearIdlePanel() {
      if (!snapshot || snapshot.phase === 'checking') return;
      setSnapshot(undefined);
    },
    clearForScopeChange(
      apiOrigin: string | undefined,
      accountId: string | undefined,
      signedIn: boolean,
    ) {
      if (!snapshot) return;
      if (!signedIn || snapshot.apiOrigin !== apiOrigin || snapshot.accountId !== accountId) {
        abortActiveCheck();
        setSnapshot(undefined);
      }
    },
    checkNow({
      cloud,
      onOutcome,
    }: {
      cloud: TrackerCloud;
      onOutcome: (outcome: AlipayReturnOutcome) => void;
    }): boolean {
      const currentSnapshot = snapshot;
      if (!currentSnapshot) return false;
      const key = orderKey(currentSnapshot);
      if (activeCheck?.key === key) {
        if (currentSnapshot.leftForeground) {
          setSnapshot({ ...currentSnapshot, leftForeground: false });
        }
        return true;
      }
      abortActiveCheck();
      const current = { key, abort: new AbortController() };
      activeCheck = current;
      const { signal } = current.abort;
      setSnapshot({
        ...currentSnapshot,
        phase: 'checking',
        leftForeground: false,
      });

      const controller = createAlipayCheckoutController({ cloud });
      const applyResult = (result: AlipayReturnCheckResult) => {
        if (signal.aborted || activeCheck !== current) return;
        activeCheck = undefined;
        const latest = snapshot;
        const keepVisible = Boolean(latest && orderKey(latest) === key && latest.panelVisible);

        switch (result.status) {
          case 'paid':
            setSnapshot(undefined);
            onOutcome({ status: 'paid' });
            return;
          case 'already_active':
            setSnapshot(undefined);
            onOutcome({ status: 'already_active', reason: result.reason });
            return;
          case 'closed':
            setSnapshot(undefined);
            return;
          case 'verification_pending':
            setSnapshot(
              keepVisible && latest
                ? {
                    ...latest,
                    purchase: result.purchase,
                    phase: 'pending',
                    verificationPending: true,
                  }
                : undefined,
            );
            onOutcome({ status: 'verification_pending' });
            return;
          case 'awaiting_payment':
            setSnapshot(
              keepVisible && latest
                ? {
                    ...latest,
                    purchase: result.purchase,
                    phase: 'pending',
                    verificationPending: false,
                  }
                : undefined,
            );
            return;
          case 'failed': {
            const authError = Boolean(result.code && AUTH_ERROR_CODES.has(result.code));
            setSnapshot(
              !authError && keepVisible && latest ? { ...latest, phase: 'pending' } : undefined,
            );
            onOutcome({
              status: 'failed',
              ...(result.code && { code: result.code }),
            });
          }
        }
      };

      void controller
        .checkPurchaseOnReturn({
          purchaseId: currentSnapshot.purchase.purchase_id,
          planId: currentSnapshot.planId,
          signal,
        })
        .then(applyResult, (error: unknown) => {
          if (signal.aborted || activeCheck !== current) return;
          activeCheck = undefined;
          const code = readAlipayHttpError(error).code;
          const latest = snapshot;
          const keepVisible = Boolean(latest && orderKey(latest) === key && latest.panelVisible);
          const authError = Boolean(code && AUTH_ERROR_CODES.has(code));
          setSnapshot(
            !authError && keepVisible && latest ? { ...latest, phase: 'pending' } : undefined,
          );
          onOutcome({ status: 'failed', ...(code && { code }) });
        });

      return true;
    },
    cancelActiveCheck() {
      abortActiveCheck();
    },
  };
}

export type AlipayReturnTracker = ReturnType<typeof createAlipayReturnTracker>;
