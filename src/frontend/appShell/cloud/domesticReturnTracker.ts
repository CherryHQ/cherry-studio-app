import { createMMKV } from 'react-native-mmkv';

import { CloudWechatPurchaseSchema } from '@/shared/contracts/cloud';
import { profileScopedName } from '@/shared/data/activeProfile';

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

export type DomesticReturnStorage = Readonly<{
  getString: (key: string) => string | undefined;
  set: (key: string, value: string) => void;
  remove: (key: string) => void;
}>;

type PersistedDomesticReturnRecord = Readonly<{
  method: 'wechat_app';
  apiOrigin: string;
  accountId: string;
  planId: string;
  planTitle: string;
  purchaseId: string;
  firstCycleAmountFen?: number;
  recurringAmountFen?: number;
  savedAt: number;
}>;

const AUTH_ERROR_CODES = new Set(['AUTH_REQUIRED', 'SESSION_EXPIRED', 'REAUTH_REQUIRED']);
const PERSISTED_RETURN_KEY = 'pending_domestic_return_v1';
const PERSISTED_RETURN_TTL_MS = 20 * 60 * 1000;

let defaultStorage: DomesticReturnStorage | null | undefined;

function getDefaultStorage(): DomesticReturnStorage | undefined {
  if (defaultStorage !== undefined) return defaultStorage ?? undefined;
  try {
    const mmkv = createMMKV({ id: profileScopedName('cherry-domestic-return') });
    defaultStorage = {
      getString: (key) => mmkv.getString(key),
      set: (key, value) => mmkv.set(key, value),
      remove: (key) => {
        mmkv.remove(key);
      },
    };
  } catch {
    defaultStorage = null;
  }
  return defaultStorage ?? undefined;
}

function readPersistedRecord(
  storage: DomesticReturnStorage | undefined,
): PersistedDomesticReturnRecord | undefined {
  if (!storage) return undefined;
  try {
    const raw = storage.getString(PERSISTED_RETURN_KEY);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      storage.remove(PERSISTED_RETURN_KEY);
      return undefined;
    }
    const candidate = parsed as Partial<PersistedDomesticReturnRecord>;
    if (
      candidate.method !== 'wechat_app' ||
      typeof candidate.apiOrigin !== 'string' ||
      !candidate.apiOrigin ||
      typeof candidate.accountId !== 'string' ||
      !candidate.accountId ||
      typeof candidate.planId !== 'string' ||
      !candidate.planId ||
      typeof candidate.planTitle !== 'string' ||
      typeof candidate.purchaseId !== 'string' ||
      !candidate.purchaseId ||
      typeof candidate.savedAt !== 'number' ||
      !Number.isFinite(candidate.savedAt) ||
      Date.now() - candidate.savedAt > PERSISTED_RETURN_TTL_MS
    ) {
      storage.remove(PERSISTED_RETURN_KEY);
      return undefined;
    }
    return {
      method: 'wechat_app',
      apiOrigin: candidate.apiOrigin,
      accountId: candidate.accountId,
      planId: candidate.planId,
      planTitle: candidate.planTitle,
      purchaseId: candidate.purchaseId,
      ...(typeof candidate.firstCycleAmountFen === 'number' && {
        firstCycleAmountFen: candidate.firstCycleAmountFen,
      }),
      ...(typeof candidate.recurringAmountFen === 'number' && {
        recurringAmountFen: candidate.recurringAmountFen,
      }),
      savedAt: candidate.savedAt,
    };
  } catch {
    try {
      storage.remove(PERSISTED_RETURN_KEY);
    } catch {
      // Ignore storage cleanup failures.
    }
    return undefined;
  }
}

function writePersistedRecord(
  storage: DomesticReturnStorage | undefined,
  record: PersistedDomesticReturnRecord,
): void {
  if (!storage) return;
  try {
    storage.set(PERSISTED_RETURN_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage write failures; in-memory tracking still runs.
  }
}

function removePersistedRecord(storage: DomesticReturnStorage | undefined): void {
  if (!storage) return;
  try {
    storage.remove(PERSISTED_RETURN_KEY);
  } catch {
    // Ignore storage removal failures.
  }
}

export function clearPersistedDomesticReturn(
  storage: DomesticReturnStorage | undefined = getDefaultStorage(),
): void {
  removePersistedRecord(storage);
}

export function createDomesticReturnTracker({
  storage = getDefaultStorage(),
}: {
  storage?: DomesticReturnStorage;
} = {}) {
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

  function clearTrackedAndPersisted() {
    removePersistedRecord(storage);
    setSnapshot(undefined);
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
      // Persist only minimal non-secret order metadata (never app_entrust or signing credentials).
      if (driver.persistPendingReturn && method === 'wechat_app') {
        writePersistedRecord(storage, {
          method,
          apiOrigin,
          accountId,
          planId,
          planTitle,
          purchaseId,
          ...(purchase.first_cycle_amount_fen !== undefined && {
            firstCycleAmountFen: purchase.first_cycle_amount_fen,
          }),
          ...(purchase.recurring_amount_fen !== undefined && {
            recurringAmountFen: purchase.recurring_amount_fen,
          }),
          savedAt: Date.now(),
        });
      }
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
    restoreForScope({
      apiOrigin,
      accountId,
      showPanel = true,
    }: {
      apiOrigin: string;
      accountId: string;
      showPanel?: boolean;
    }): DomesticReturnSnapshot | undefined {
      if (snapshot) {
        if (snapshot.apiOrigin !== apiOrigin || snapshot.accountId !== accountId) {
          return undefined;
        }
        if (!getDomesticCheckoutDriver(snapshot.method).persistPendingReturn) {
          return undefined;
        }
        if (showPanel && !snapshot.panelVisible) {
          const next = { ...snapshot, panelVisible: true };
          setSnapshot(next);
          return next;
        }
        return snapshot;
      }

      const record = readPersistedRecord(storage);
      if (!record || record.apiOrigin !== apiOrigin || record.accountId !== accountId) {
        return undefined;
      }
      const purchase = CloudWechatPurchaseSchema.parse({
        id: record.purchaseId,
        plan_id: record.planId,
        status: 'pending',
        first_cycle_amount_fen: record.firstCycleAmountFen,
        recurring_amount_fen: record.recurringAmountFen,
      });
      const restored: DomesticReturnSnapshot = {
        method: record.method,
        apiOrigin: record.apiOrigin,
        accountId: record.accountId,
        planId: record.planId,
        planTitle: record.planTitle,
        purchase,
        phase: 'waiting',
        verificationPending: false,
        panelVisible: showPanel,
        leftForeground: true,
        token: Symbol(),
      };
      setSnapshot(restored);
      return restored;
    },
    clearLaunch(token?: unknown) {
      if (!snapshot) return;
      if (token !== undefined && snapshot.token !== token) return;
      abortActiveCheck();
      clearTrackedAndPersisted();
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
      clearTrackedAndPersisted();
    },
    clearIdlePanel() {
      if (!snapshot || snapshot.phase === 'checking') return;
      if (getDomesticCheckoutDriver(snapshot.method).persistPendingReturn) {
        if (snapshot.panelVisible) setSnapshot({ ...snapshot, panelVisible: false });
        return;
      }
      setSnapshot(undefined);
    },
    clearForScopeChange(
      apiOrigin: string | undefined,
      accountId: string | undefined,
      signedIn: boolean,
      { restoring = false }: { restoring?: boolean } = {},
    ) {
      const matchesScope = (targetOrigin: string, targetAccountId: string) =>
        signedIn && targetOrigin === apiOrigin && targetAccountId === accountId;
      if (snapshot && !matchesScope(snapshot.apiOrigin, snapshot.accountId)) {
        abortActiveCheck();
        setSnapshot(undefined);
      }
      if (!restoring) {
        const record = readPersistedRecord(storage);
        if (record && !matchesScope(record.apiOrigin, record.accountId)) {
          removePersistedRecord(storage);
        }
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
            clearTrackedAndPersisted();
            onOutcome({ method, status: 'paid' });
            return;
          case 'already_active':
            clearTrackedAndPersisted();
            onOutcome({ method, status: 'already_active', reason: result.reason });
            return;
          case 'closed':
            clearTrackedAndPersisted();
            if (method === 'wechat_app') {
              onOutcome({
                method,
                status: 'closed',
                ...(result.code && { code: result.code }),
              });
            }
            return;
          case 'review':
            clearTrackedAndPersisted();
            onOutcome({
              method,
              status: 'review',
              ...(result.code && { code: result.code }),
            });
            return;
          case 'revoked':
            clearTrackedAndPersisted();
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
            if (authError) removePersistedRecord(storage);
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
          if (authError) removePersistedRecord(storage);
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
