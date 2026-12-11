import { useEffect, useRef, useState } from 'react';

import type { CloudAlipayPurchase, CloudAlipayQuote, CloudModule } from '@/shared/contracts/cloud';

import {
  type AlipayLaunchResult,
  type AlipayLoadQuoteResult,
  createAlipayCheckoutController,
  readAlipayHttpError,
} from './alipayCheckoutController';

type AlipayQuoteSelection = { planId: string; planTitle: string; flowId?: string };

export type AlipayCheckoutView =
  | { type: 'loading' }
  | { type: 'quote'; quote: CloudAlipayQuote; selection: AlipayQuoteSelection }
  | { type: 'resume'; purchase: CloudAlipayPurchase; selection: AlipayQuoteSelection }
  | {
      type: 'awaiting_return';
      purchase: CloudAlipayPurchase;
      selection: AlipayQuoteSelection;
      phase: 'waiting' | 'checking' | 'pending';
    };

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
  markReturnPending?: (purchase: CloudAlipayPurchase) => void;
  clearReturnPending?: () => void;
  onResult: (result: AlipayLaunchResult) => void;
}) {
  const scopeKey =
    apiOrigin && accountId ? JSON.stringify([apiOrigin, accountId, planId ?? null]) : undefined;
  const activeScopeKey = sheetOpen ? scopeKey : undefined;
  const [state, setState] = useState<{
    scopeKey: string;
    busy: boolean;
    view: AlipayCheckoutView;
  }>();
  if (state && state.scopeKey !== activeScopeKey) setState(undefined);
  const view = state?.scopeKey === activeScopeKey ? state?.view : undefined;
  const busy = state?.scopeKey === activeScopeKey && Boolean(state?.busy);
  const active = useRef<ActiveCheckout | undefined>(undefined);
  const controller = createAlipayCheckoutController({
    cloud,
    markReturnPending,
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
    initial: AlipayCheckoutView,
    operation: (signal: AbortSignal, targetScopeKey: string) => Promise<RunOutcome>,
  ) {
    if (!activeScopeKey || !canStart) return false;
    if (active.current?.scopeKey === activeScopeKey) return false;
    active.current?.abort.abort();
    const targetScopeKey = activeScopeKey;
    const current: ActiveCheckout = {
      scopeKey: targetScopeKey,
      abort: new AbortController(),
    };
    active.current = current;
    const { signal } = current.abort;
    setState({ scopeKey: targetScopeKey, busy: true, view: initial });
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
        if (initial.type !== 'loading' && (!code || !AUTH_ERROR_CODES.has(code))) {
          const fallbackView =
            initial.type === 'awaiting_return'
              ? { ...initial, phase: 'pending' as const }
              : initial;
          setState({ scopeKey: targetScopeKey, busy: false, view: fallbackView });
        } else {
          setState(undefined);
        }
        onResult({ status: 'failed', ...(code && { code }) });
      },
    );
    return true;
  }

  async function resolveLaunchOutcome(
    result: AlipayLaunchResult,
    {
      fallbackView,
      selection,
      signal,
      targetScopeKey,
    }: {
      fallbackView: AlipayCheckoutView;
      selection: AlipayQuoteSelection;
      signal: AbortSignal;
      targetScopeKey: string;
    },
  ): Promise<RunOutcome> {
    if (result.status === 'opened') {
      return {
        kind: 'view',
        view: {
          type: 'awaiting_return',
          purchase: result.purchase,
          selection,
          phase: 'waiting',
        },
      };
    }
    if (result.status === 'resume') {
      return { kind: 'view', view: { type: 'resume', purchase: result.purchase, selection } };
    }
    if (result.status === 'quote_expired') {
      onResult(result);
      setState({ scopeKey: targetScopeKey, busy: true, view: { type: 'loading' } });
      const reloaded = await controller.loadQuote(selection.planId, {
        flowId: selection.flowId,
        signal,
      });
      signal.throwIfAborted();
      return toQuoteOutcome(reloaded, selection);
    }
    if (result.status === 'failed' && (!result.code || !AUTH_ERROR_CODES.has(result.code))) {
      return { kind: 'keep_quote', view: fallbackView, result };
    }
    return { kind: 'done', result };
  }

  function begin(selection: AlipayQuoteSelection) {
    if (!canStart) return;
    run({ type: 'loading' }, async (signal) => {
      const result = await controller.loadQuote(selection.planId, {
        flowId: selection.flowId,
        signal,
      });
      signal.throwIfAborted();
      return toQuoteOutcome(result, selection);
    });
  }

  function submit(agreementsAccepted = true) {
    if (!view || (view.type !== 'quote' && view.type !== 'resume') || !canStart) return;
    if (view.type === 'quote' && !agreementsAccepted) return;
    const currentView = view;
    const { selection } = currentView;
    run(currentView, async (signal, targetScopeKey) => {
      const result =
        currentView.type === 'resume'
          ? await controller.resumePurchase({
              planId: selection.planId,
              purchase: currentView.purchase,
              signal,
            })
          : await controller.submitPurchase({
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

  function verifyReturn({ poll = true }: { poll?: boolean } = {}): boolean {
    if (!view || view.type !== 'awaiting_return' || !canStart) return false;
    if (active.current?.scopeKey === activeScopeKey) return true;
    const currentView = view;
    return run({ ...currentView, phase: 'checking' }, async (signal) => {
      const checkResult = await controller.checkPurchaseOnReturn({
        purchaseId: currentView.purchase.purchase_id,
        signal,
        poll,
      });
      signal.throwIfAborted();
      if (checkResult.status === 'paid') {
        clearReturnPending?.();
        return { kind: 'done', result: { status: 'paid' } };
      }
      if (checkResult.status === 'already_active') {
        clearReturnPending?.();
        return {
          kind: 'done',
          result: { status: 'already_active', reason: checkResult.reason },
        };
      }
      if (checkResult.status === 'closed') {
        clearReturnPending?.();
        return { kind: 'clear' };
      }
      if (checkResult.status === 'awaiting_payment') {
        return {
          kind: 'view',
          view: {
            type: 'awaiting_return',
            purchase: checkResult.purchase,
            selection: currentView.selection,
            phase: 'pending',
          },
        };
      }
      if (!checkResult.code || !AUTH_ERROR_CODES.has(checkResult.code)) {
        return {
          kind: 'keep_quote',
          view: { ...currentView, phase: 'pending' },
          result: { status: 'failed', ...(checkResult.code && { code: checkResult.code }) },
        };
      }
      return {
        kind: 'done',
        result: { status: 'failed', code: checkResult.code },
      };
    });
  }

  function reopen() {
    if (!view || view.type !== 'awaiting_return' || !canStart) return;
    const currentView = view;
    const { selection } = currentView;
    run({ ...currentView, phase: 'waiting' }, async (signal, targetScopeKey) => {
      const result = await controller.resumePurchase({
        planId: selection.planId,
        purchase: currentView.purchase,
        signal,
      });
      signal.throwIfAborted();
      return resolveLaunchOutcome(result, {
        fallbackView: { ...currentView, phase: 'pending' },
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

  return { view, busy, begin, submit, verifyReturn, reopen, dismiss };
}
