import {
  createDomesticCheckoutController,
  type DomesticReturnCheckResult,
  readDomesticHttpError,
} from './domesticCheckoutController';
import {
  type DomesticCheckoutCloud,
  type DomesticCheckoutMethod,
  type DomesticCheckoutPurchase,
  getDomesticCheckoutDriver,
} from './domesticCheckoutRegistry';

export type DomesticReturnSnapshot = Readonly<{
  method: DomesticCheckoutMethod;
  apiOrigin: string;
  accountId: string;
  planId: string;
  planTitle: string;
  purchase: DomesticCheckoutPurchase;
  phase: 'waiting' | 'checking' | 'pending';
  verificationPending: boolean;
  panelVisible: boolean;
  leftForeground: boolean;
  token: symbol;
}>;

export type DomesticReturnOutcome = Readonly<
  | { method: DomesticCheckoutMethod; status: 'paid' }
  | { method: DomesticCheckoutMethod; status: 'already_active'; reason?: string }
  | { method: DomesticCheckoutMethod; status: 'verification_pending' }
  | { method: DomesticCheckoutMethod; status: 'closed'; code?: string }
  | { method: DomesticCheckoutMethod; status: 'review'; code?: string }
  | { method: DomesticCheckoutMethod; status: 'revoked'; code?: string }
  | { method: DomesticCheckoutMethod; status: 'failed'; code?: string }
>;

const AUTH_ERROR_CODES = new Set(['AUTH_REQUIRED', 'SESSION_EXPIRED', 'REAUTH_REQUIRED']);

export function createDomesticReturnTracker() {
  let snapshot: DomesticReturnSnapshot | undefined;
  let activeCheck: { key: string; abort: AbortController } | undefined;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  function setSnapshot(next: DomesticReturnSnapshot | undefined) {
    snapshot = next;
    emit();
  }

  function orderKey(target: DomesticReturnSnapshot): string {
    return JSON.stringify([
      target.method,
      target.apiOrigin,
      target.accountId,
      getDomesticCheckoutDriver(target.method).getPurchaseId(target.purchase),
    ]);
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
      method,
      apiOrigin,
      accountId,
      planId,
      planTitle,
      purchase,
    }: {
      method: DomesticCheckoutMethod;
      apiOrigin: string;
      accountId: string;
      planId: string;
      planTitle: string;
      purchase: DomesticCheckoutPurchase;
    }): symbol {
      const driver = getDomesticCheckoutDriver(method);
      const purchaseId = driver.getPurchaseId(purchase);
      const nextKey = JSON.stringify([method, apiOrigin, accountId, purchaseId]);
      if (activeCheck && activeCheck.key !== nextKey) abortActiveCheck();
      const token = Symbol();
      const keepingSameOrderCheck = activeCheck?.key === nextKey;
      setSnapshot({
        method,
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
      if (
        snapshot &&
        !(signedIn && snapshot.apiOrigin === apiOrigin && snapshot.accountId === accountId)
      ) {
        abortActiveCheck();
        setSnapshot(undefined);
      }
    },
    checkNow({
      cloud,
      onOutcome,
    }: {
      cloud: DomesticCheckoutCloud;
      onOutcome: (outcome: DomesticReturnOutcome) => void;
    }): boolean {
      const currentSnapshot = snapshot;
      if (!currentSnapshot) return false;
      const { method } = currentSnapshot;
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

      const controller = createDomesticCheckoutController({
        driver: getDomesticCheckoutDriver(method),
        cloud,
      });
      const applyResult = (result: DomesticReturnCheckResult) => {
        if (signal.aborted || activeCheck !== current) return;
        activeCheck = undefined;
        const latest = snapshot;
        const keepVisible = Boolean(latest && orderKey(latest) === key && latest.panelVisible);

        switch (result.status) {
          case 'paid':
            setSnapshot(undefined);
            onOutcome({ method, status: 'paid' });
            return;
          case 'already_active':
            setSnapshot(undefined);
            onOutcome({ method, status: 'already_active', reason: result.reason });
            return;
          case 'closed':
            setSnapshot(undefined);
            if (method === 'wechat_app') {
              onOutcome({
                method,
                status: 'closed',
                ...(result.code && { code: result.code }),
              });
            }
            return;
          case 'review':
            setSnapshot(undefined);
            onOutcome({
              method,
              status: 'review',
              ...(result.code && { code: result.code }),
            });
            return;
          case 'revoked':
            setSnapshot(undefined);
            onOutcome({
              method,
              status: 'revoked',
              ...(result.code && { code: result.code }),
            });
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
            onOutcome({ method, status: 'verification_pending' });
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
              method,
              status: 'failed',
              ...(result.code && { code: result.code }),
            });
          }
        }
      };

      void controller
        .checkPurchaseOnReturn({
          purchaseId: getDomesticCheckoutDriver(method).getPurchaseId(currentSnapshot.purchase),
          planId: currentSnapshot.planId,
          signal,
        })
        .then(applyResult, (error: unknown) => {
          if (signal.aborted || activeCheck !== current) return;
          activeCheck = undefined;
          const code = readDomesticHttpError(error).code;
          const latest = snapshot;
          const keepVisible = Boolean(latest && orderKey(latest) === key && latest.panelVisible);
          const authError = Boolean(code && AUTH_ERROR_CODES.has(code));
          setSnapshot(
            !authError && keepVisible && latest ? { ...latest, phase: 'pending' } : undefined,
          );
          onOutcome({ method, status: 'failed', ...(code && { code }) });
        });

      return true;
    },
    cancelActiveCheck() {
      abortActiveCheck();
    },
  };
}

export type DomesticReturnTracker = ReturnType<typeof createDomesticReturnTracker>;
