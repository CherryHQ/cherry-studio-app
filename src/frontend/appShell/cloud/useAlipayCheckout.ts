import { useEffect, useRef, useState } from 'react';

import type { CloudAlipayPurchase, CloudAlipayQuote, CloudModule } from '@/shared/contracts/cloud';

import {
  type AlipayLaunchResult,
  type AlipayLoadQuoteResult,
  createAlipayCheckoutController,
  readAlipayHttpError,
} from './alipayCheckoutController';

export type AlipayQuoteSelection = {
  planId: string;
  planTitle: string;
  flowId?: string;
  pendingPurchaseId?: string;
};

export type AlipayCheckoutView =
  | { type: 'loading' }
  | { type: 'quote'; quote: CloudAlipayQuote; selection: AlipayQuoteSelection }
  | { type: 'resume'; purchase: CloudAlipayPurchase; selection: AlipayQuoteSelection };

type ActiveCheckout = {
  scopeKey: string;
  abort: AbortController;
};

type RunOutcome =
  | { kind: 'view'; view: AlipayCheckoutView }
  | { kind: 'keep_quote'; view: AlipayCheckoutView; result: AlipayLaunchResult }
  | { kind: 'done'; result: AlipayLaunchResult }
  | { kind: 'clear' };

const AUTH_ERROR_CODES = new Set(['AUTH_REQUIRED', 'SESSION_EXPIRED', 'REAUTH_REQUIRED']);

function toQuoteOutcome(
  result: AlipayLoadQuoteResult,
  selection: AlipayQuoteSelection,
): RunOutcome {
  if (result.status === 'outcome') {
    return { kind: 'done', result: result.result };
  }
  if (result.status === 'resume') {
    return {
      kind: 'view',
      view: {
        type: 'resume',
        purchase: result.purchase,
        selection: { ...selection, flowId: result.flowId },
      },
    };
  }
  return {
    kind: 'view',
    view: {
      type: 'quote',
      quote: result.quote,
      selection: { ...selection, flowId: result.flowId },
    },
  };
}

export function useAlipayCheckout({
  cloud,
  apiOrigin,
  accountId,
  planId,
  sheetOpen,
  canStart,
  canResume = canStart,
  markReturnPending,
  clearReturnPending,
  onResult,
}: {
  cloud: CloudModule;
  apiOrigin: string | undefined;
  accountId: string | undefined;
  planId: string | undefined;
  sheetOpen: boolean;
  canStart: boolean;
  canResume?: boolean;
  markReturnPending?: (purchase: CloudAlipayPurchase, selection: AlipayQuoteSelection) => unknown;
  clearReturnPending?: (token?: unknown) => void;
  onResult: (result: AlipayLaunchResult) => void;
}) {
  const scopeKey =
    apiOrigin && accountId ? JSON.stringify([apiOrigin, accountId, planId ?? null]) : undefined;
  const activeScopeKey = sheetOpen ? scopeKey : undefined;
  const [state, setState] = useState<{
    scopeKey: string;
    busy: boolean;
    view?: AlipayCheckoutView;
  }>();
  if (state && state.scopeKey !== activeScopeKey) setState(undefined);
  const view = state?.scopeKey === activeScopeKey ? state?.view : undefined;
  const busy = state?.scopeKey === activeScopeKey && Boolean(state?.busy);
  const active = useRef<ActiveCheckout | undefined>(undefined);
  const createScopedController = (selection?: AlipayQuoteSelection) =>
    createAlipayCheckoutController({
      cloud,
      ...(selection && markReturnPending
        ? { markReturnPending: (purchase) => markReturnPending(purchase, selection) }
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
    initial: AlipayCheckoutView | undefined,
    allowed: boolean,
    operation: (signal: AbortSignal, targetScopeKey: string) => Promise<RunOutcome>,
  ) {
    if (!activeScopeKey || !allowed) return;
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
          onResult(outcome.result);
          return;
        }
        setState(undefined);
        if (outcome.kind === 'done') onResult(outcome.result);
      },
      (error: unknown) => {
        if (signal.aborted || active.current !== current) return;
        active.current = undefined;
        const code = readAlipayHttpError(error).code;
        if (initial && initial.type !== 'loading' && (!code || !AUTH_ERROR_CODES.has(code))) {
          setState({ scopeKey: targetScopeKey, busy: false, view: initial });
        } else {
          setState(undefined);
        }
        onResult({ status: 'failed', ...(code && { code }) });
      },
    );
  }

  async function resolveLaunchOutcome(
    result: AlipayLaunchResult,
    {
      fallbackView,
      selection,
      signal,
      targetScopeKey,
    }: {
      fallbackView?: AlipayCheckoutView;
      selection: AlipayQuoteSelection;
      signal: AbortSignal;
      targetScopeKey: string;
    },
  ): Promise<RunOutcome> {
    if (result.status === 'opened') {
      // The host return tracker owns the launched order once Alipay opens.
      return { kind: 'clear' };
    }
    if (result.status === 'resume') {
      return { kind: 'view', view: { type: 'resume', purchase: result.purchase, selection } };
    }
    if (result.status === 'quote_expired') {
      clearReturnPending?.();
      onResult(result);
      setState({ scopeKey: targetScopeKey, busy: true, view: { type: 'loading' } });
      const reloaded = await createScopedController().loadQuote(selection.planId, {
        flowId: selection.flowId,
        signal,
      });
      signal.throwIfAborted();
      return toQuoteOutcome(reloaded, selection);
    }
    if (result.status === 'paid' || result.status === 'already_active') {
      clearReturnPending?.();
    }
    if (
      fallbackView &&
      result.status === 'failed' &&
      (!result.code || !AUTH_ERROR_CODES.has(result.code))
    ) {
      return { kind: 'keep_quote', view: fallbackView, result };
    }
    return { kind: 'done', result };
  }

  function begin(selection: AlipayQuoteSelection) {
    const isPendingResume = Boolean(selection.pendingPurchaseId && cloud.getAlipayPurchase);
    const allowed = isPendingResume ? canStart || canResume : canStart;
    if (!allowed) return;
    run({ type: 'loading' }, allowed, async (signal) => {
      const controller = createScopedController();
      const result =
        isPendingResume && selection.pendingPurchaseId
          ? await controller.loadPendingPurchase(selection.planId, selection.pendingPurchaseId, {
              flowId: selection.flowId,
              signal,
            })
          : await controller.loadQuote(selection.planId, {
              flowId: selection.flowId,
              signal,
            });
      signal.throwIfAborted();
      return toQuoteOutcome(result, selection);
    });
  }

  function submit(agreementsAccepted = true) {
    if (!view || view.type === 'loading') return;
    const allowed = view.type === 'resume' ? canStart || canResume : canStart;
    if (!allowed) return;
    if (view.type === 'quote' && !agreementsAccepted) return;
    const currentView = view;
    const { selection } = currentView;
    run(currentView, allowed, async (signal, targetScopeKey) => {
      const launchController = createScopedController(selection);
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
      return resolveLaunchOutcome(result, {
        fallbackView: currentView,
        selection,
        signal,
        targetScopeKey,
      });
    });
  }

  function reopen({
    purchase,
    selection,
  }: {
    purchase: CloudAlipayPurchase;
    selection: AlipayQuoteSelection;
  }) {
    const allowed = canStart || canResume;
    if (!allowed) return;
    run(undefined, allowed, async (signal, targetScopeKey) => {
      const result = await createScopedController(selection).resumePurchase({
        planId: selection.planId,
        purchase,
        signal,
      });
      signal.throwIfAborted();
      return resolveLaunchOutcome(result, {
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

  return { view, busy, begin, submit, reopen, dismiss };
}
