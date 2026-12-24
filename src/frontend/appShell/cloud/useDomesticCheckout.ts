import { useEffect, useRef, useState } from 'react';

import {
  createDomesticCheckoutController,
  type DomesticLaunchResult,
  type DomesticLoadQuoteResult,
  readDomesticHttpError,
} from './domesticCheckoutController';
import {
  type DomesticCheckoutCloud,
  type DomesticCheckoutMethod,
  type DomesticCheckoutPurchase,
  type DomesticCheckoutQuote,
  getDomesticCheckoutDriver,
} from './domesticCheckoutRegistry';

export type DomesticQuoteSelection = { planId: string; planTitle: string; flowId?: string };

export type DomesticCheckoutView =
  | { type: 'loading'; method: DomesticCheckoutMethod }
  | {
      type: 'quote';
      method: DomesticCheckoutMethod;
      quote: DomesticCheckoutQuote;
      selection: DomesticQuoteSelection;
    }
  | {
      type: 'resume';
      method: DomesticCheckoutMethod;
      purchase: DomesticCheckoutPurchase;
      selection: DomesticQuoteSelection;
    };

type ActiveCheckout = {
  scopeKey: string;
  abort: AbortController;
};

type RunOutcome =
  | { kind: 'view'; view: DomesticCheckoutView }
  | { kind: 'keep_quote'; view: DomesticCheckoutView; result: DomesticLaunchResult }
  | { kind: 'done'; result: DomesticLaunchResult }
  | { kind: 'clear' };

const AUTH_ERROR_CODES = new Set(['AUTH_REQUIRED', 'SESSION_EXPIRED', 'REAUTH_REQUIRED']);

function toQuoteOutcome(
  method: DomesticCheckoutMethod,
  result: DomesticLoadQuoteResult,
  selection: DomesticQuoteSelection,
): RunOutcome {
  if (result.status === 'outcome') {
    return { kind: 'done', result: result.result };
  }
  if (result.status === 'resume') {
    return {
      kind: 'view',
      view: {
        type: 'resume',
        method,
        purchase: result.purchase,
        selection: { ...selection, flowId: result.flowId },
      },
    };
  }
  return {
    kind: 'view',
    view: {
      type: 'quote',
      method,
      quote: result.quote,
      selection: { ...selection, flowId: result.flowId },
    },
  };
}

export function useDomesticCheckout({
  cloud,
  apiOrigin,
  accountId,
  planId,
  sheetOpen,
  canStartMethod,
  markReturnPending,
  clearReturnPending,
  onSdkReturned,
  onResult,
}: {
  cloud: DomesticCheckoutCloud;
  apiOrigin: string | undefined;
  accountId: string | undefined;
  planId: string | undefined;
  sheetOpen: boolean;
  canStartMethod: (method: DomesticCheckoutMethod) => boolean;
  markReturnPending?: (
    method: DomesticCheckoutMethod,
    purchase: DomesticCheckoutPurchase,
    selection: DomesticQuoteSelection,
  ) => unknown;
  clearReturnPending?: (token?: unknown) => void;
  onSdkReturned?: (
    method: DomesticCheckoutMethod,
    purchase: DomesticCheckoutPurchase,
    selection: DomesticQuoteSelection,
  ) => void;
  onResult: (method: DomesticCheckoutMethod, result: DomesticLaunchResult) => void;
}) {
  const scopeKey =
    apiOrigin && accountId ? JSON.stringify([apiOrigin, accountId, planId ?? null]) : undefined;
  const activeScopeKey = sheetOpen ? scopeKey : undefined;
  const [state, setState] = useState<{
    scopeKey: string;
    busy: boolean;
    view?: DomesticCheckoutView;
  }>();
  if (state && state.scopeKey !== activeScopeKey) setState(undefined);
  const view = state?.scopeKey === activeScopeKey ? state?.view : undefined;
  const busy = state?.scopeKey === activeScopeKey && Boolean(state?.busy);
  const active = useRef<ActiveCheckout | undefined>(undefined);

  const createScopedController = (
    method: DomesticCheckoutMethod,
    selection?: DomesticQuoteSelection,
  ) =>
    createDomesticCheckoutController({
      driver: getDomesticCheckoutDriver(method),
      cloud,
      ...(selection && markReturnPending
        ? { markReturnPending: (purchase) => markReturnPending(method, purchase, selection) }
        : {}),
      clearReturnPending,
    });

  useEffect(() => {
    return () => {
      if (active.current) {
        active.current.abort.abort();
        active.current = undefined;
      }
    };
  }, [activeScopeKey, cloud]);

  function run(
    method: DomesticCheckoutMethod,
    initial: DomesticCheckoutView | undefined,
    operation: (signal: AbortSignal, targetScopeKey: string) => Promise<RunOutcome>,
  ) {
    if (!activeScopeKey || !canStartMethod(method)) return;
    if (active.current?.scopeKey === activeScopeKey) return;
    active.current?.abort.abort();
    const targetScopeKey = activeScopeKey;
    const current: ActiveCheckout = {
      scopeKey: targetScopeKey,
      abort: new AbortController(),
    };
    active.current = current;
    const { signal } = current.abort;
    setState({ scopeKey: targetScopeKey, busy: true, ...(initial ? { view: initial } : {}) });
    void operation(signal, targetScopeKey).then(
      (outcome) => {
        if (signal.aborted || active.current !== current) return;
        active.current = undefined;
        if (outcome.kind === 'view') {
          setState({ scopeKey: targetScopeKey, busy: false, view: outcome.view });
          return;
        }
        if (outcome.kind === 'keep_quote') {
          setState({ scopeKey: targetScopeKey, busy: false, view: outcome.view });
          onResult(method, outcome.result);
          return;
        }
        setState(undefined);
        if (outcome.kind === 'done') onResult(method, outcome.result);
      },
      (error: unknown) => {
        if (signal.aborted || active.current !== current) return;
        active.current = undefined;
        const code = readDomesticHttpError(error).code;
        if (initial && initial.type !== 'loading' && (!code || !AUTH_ERROR_CODES.has(code))) {
          setState({ scopeKey: targetScopeKey, busy: false, view: initial });
        } else {
          setState(undefined);
        }
        onResult(method, { status: 'failed', ...(code && { code }) });
      },
    );
  }

  async function resolveLaunchOutcome(
    method: DomesticCheckoutMethod,
    result: DomesticLaunchResult,
    {
      fallbackView,
      selection,
      signal,
      targetScopeKey,
    }: {
      fallbackView?: DomesticCheckoutView;
      selection: DomesticQuoteSelection;
      signal: AbortSignal;
      targetScopeKey: string;
    },
  ): Promise<RunOutcome> {
    if (
      result.status === 'opened' ||
      result.status === 'sdk_succeeded' ||
      (result.status === 'cancelled' &&
        result.purchase &&
        getDomesticCheckoutDriver(method).triggerReturnCheckOnSdkReturn)
    ) {
      const shouldCheckImmediately =
        result.status === 'sdk_succeeded' ||
        result.status === 'cancelled' ||
        Boolean(result.checkImmediately);
      if (
        shouldCheckImmediately &&
        getDomesticCheckoutDriver(method).triggerReturnCheckOnSdkReturn &&
        result.purchase
      ) {
        onSdkReturned?.(method, result.purchase, selection);
      }
      return { kind: 'clear' };
    }
    if (result.status === 'resume') {
      return {
        kind: 'view',
        view: { type: 'resume', method, purchase: result.purchase, selection },
      };
    }
    if (result.status === 'quote_expired') {
      clearReturnPending?.();
      onResult(method, result);
      setState({ scopeKey: targetScopeKey, busy: true, view: { type: 'loading', method } });
      const reloaded = await createScopedController(method).loadQuote(selection.planId, {
        flowId: selection.flowId,
        signal,
      });
      signal.throwIfAborted();
      return toQuoteOutcome(method, reloaded, selection);
    }
    if (result.status === 'paid' || result.status === 'already_active') {
      clearReturnPending?.();
    }
    if (
      fallbackView &&
      (result.status === 'cancelled' ||
        (result.status === 'failed' && (!result.code || !AUTH_ERROR_CODES.has(result.code))))
    ) {
      return { kind: 'keep_quote', view: fallbackView, result };
    }
    return { kind: 'done', result };
  }

  function begin(method: DomesticCheckoutMethod, selection: DomesticQuoteSelection) {
    if (!canStartMethod(method)) return;
    run(method, { type: 'loading', method }, async (signal) => {
      const result = await createScopedController(method).loadQuote(selection.planId, {
        flowId: selection.flowId,
        signal,
      });
      signal.throwIfAborted();
      return toQuoteOutcome(method, result, selection);
    });
  }

  function submit(agreementsAccepted = true) {
    if (!view || view.type === 'loading' || !canStartMethod(view.method)) return;
    if (view.type === 'quote' && !agreementsAccepted) return;
    const currentView = view;
    const { method, selection } = currentView;
    run(method, currentView, async (signal, targetScopeKey) => {
      const launchController = createScopedController(method, selection);
      const result =
        currentView.type === 'resume'
          ? await launchController.resumePurchase({
              planId: selection.planId,
              purchase: currentView.purchase,
              signal,
            })
          : await launchController.submitPurchase({
              planId: selection.planId,
              quote: currentView.quote,
              flowId: selection.flowId,
              agreementsAccepted,
              signal,
            });
      signal.throwIfAborted();
      return resolveLaunchOutcome(method, result, {
        fallbackView: currentView,
        selection,
        signal,
        targetScopeKey,
      });
    });
  }

  function reopen({
    method,
    purchase,
    selection,
  }: {
    method: DomesticCheckoutMethod;
    purchase: DomesticCheckoutPurchase;
    selection: DomesticQuoteSelection;
  }) {
    if (!canStartMethod(method)) return;
    run(method, undefined, async (signal, targetScopeKey) => {
      const result = await createScopedController(method, selection).resumePurchase({
        planId: selection.planId,
        purchase,
        signal,
      });
      signal.throwIfAborted();
      return resolveLaunchOutcome(method, result, {
        selection,
        signal,
        targetScopeKey,
      });
    });
  }

  function resumeById(
    method: DomesticCheckoutMethod,
    purchaseId: string,
    selection: DomesticQuoteSelection,
  ) {
    if (!canStartMethod(method)) return;
    run(method, { type: 'loading', method }, async (signal, targetScopeKey) => {
      const result = await createScopedController(method, selection).resumePurchaseById({
        planId: selection.planId,
        purchaseId,
        signal,
      });
      signal.throwIfAborted();
      return resolveLaunchOutcome(method, result, {
        selection,
        signal,
        targetScopeKey,
      });
    });
  }

  function dismiss() {
    active.current?.abort.abort();
    active.current = undefined;
    setState(undefined);
  }

  return { view, busy, begin, submit, reopen, resumeById, dismiss };
}
