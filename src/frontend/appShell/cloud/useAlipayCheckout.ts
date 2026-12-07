import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { openSystemBrowserUrl } from '@/frontend/utils/openExternalUrl';
import type { CloudAlipayQuote, CloudModule } from '@/shared/contracts/cloud';

import {
  type AlipayCheckoutOutcome,
  createAlipayCheckoutController,
  readAlipayHttpError,
} from './alipayCheckoutController';
import {
  type AlipayPendingPurchaseScope,
  readPendingAlipayPurchase,
} from './alipayPendingPurchaseStore';

type PurchaseProgress = (purchaseId: string) => void;
type ActiveCheckout = {
  scopeKey: string;
  abort: AbortController;
  canLaunch: boolean;
  returned: boolean;
};

type AlipayQuoteSelection = { planId: string; planTitle: string; flowId?: string };
export type AlipayCheckoutView =
  | { type: 'loading' }
  | { type: 'quote'; quote: CloudAlipayQuote; selection: AlipayQuoteSelection }
  | { type: 'outcome'; outcome: AlipayCheckoutOutcome; retryQuote?: AlipayQuoteSelection };

export function useAlipayCheckout({
  cloud,
  apiOrigin,
  accountId,
  sheetOpen,
  canStart,
}: {
  cloud: CloudModule;
  apiOrigin: string | undefined;
  accountId: string | undefined;
  sheetOpen: boolean;
  canStart: boolean;
}) {
  const scope = apiOrigin && accountId ? { apiOrigin, accountId } : undefined;
  const scopeKey = scope ? JSON.stringify([scope.apiOrigin, scope.accountId]) : undefined;
  const [state, setState] = useState<{
    scopeKey: string;
    busy: boolean;
    view: AlipayCheckoutView;
  }>();
  const view = state?.scopeKey === scopeKey ? state?.view : undefined;
  const busy = state?.scopeKey === scopeKey && Boolean(state?.busy);
  const active = useRef<ActiveCheckout | undefined>(undefined);
  const controller = createAlipayCheckoutController({ cloud });

  function run(
    initial: AlipayCheckoutView,
    operation: (
      scope: AlipayPendingPurchaseScope,
      signal: AbortSignal,
      onConfirming: PurchaseProgress,
    ) => Promise<AlipayCheckoutView>,
    canLaunch = false,
  ) {
    if (!scope || !scopeKey || active.current?.scopeKey === scopeKey) return;
    active.current?.abort.abort();
    const current = { scopeKey, abort: new AbortController(), canLaunch, returned: false };
    active.current = current;
    const { signal } = current.abort;
    setState({ scopeKey, busy: true, view: initial });
    const onConfirming: PurchaseProgress = (purchaseId) => {
      if (!signal.aborted && active.current === current) {
        setState({
          scopeKey,
          busy: true,
          view: { type: 'outcome', outcome: { status: 'confirming', purchaseId } },
        });
      }
    };
    void operation(scope, signal, onConfirming)
      .catch(
        (error: unknown): AlipayCheckoutView => ({
          type: 'outcome',
          outcome: {
            status: 'unavailable',
            purchaseId: readPendingAlipayPurchase(scope)?.purchaseId,
            code: readAlipayHttpError(error).code,
          },
        }),
      )
      .then((next) => {
        if (signal.aborted || active.current !== current) return;
        active.current = undefined;
        setState({ scopeKey, busy: false, view: next });
        if (
          current.returned &&
          next.type === 'outcome' &&
          next.outcome.status === 'awaiting_return'
        )
          purchaseAction('check');
      });
  }

  async function quoteView(
    selection: AlipayQuoteSelection,
    scope: AlipayPendingPurchaseScope,
    signal: AbortSignal,
    onConfirming: PurchaseProgress,
    retryUnknown = false,
  ): Promise<AlipayCheckoutView> {
    const { planId } = selection;
    const context = { scope, signal, onConfirming };
    const pending = readPendingAlipayPurchase(scope);
    if (pending) {
      const outcome = await controller.recoverPendingPurchase({
        ...context,
        purchaseId: pending.purchaseId,
      });
      return { type: 'outcome', outcome };
    }

    const loaded = await controller.loadQuote(planId, selection.flowId).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    signal.throwIfAborted();
    if ('error' in loaded) {
      const outcome = await controller.resolveFailure(loaded.error, context, selection);
      return {
        type: 'outcome',
        outcome,
        retryQuote: retryUnknown && !outcome.purchaseId ? selection : undefined,
      };
    }

    const { quote, flowId, status } = loaded.result;
    if (status === 'existing') {
      const outcome = await controller.resumeQuotePurchase(quote, context, { planId, flowId });
      if (outcome) return { type: 'outcome', outcome };
    }
    return { type: 'quote', quote, selection: { ...selection, flowId } };
  }

  function begin(selection: AlipayQuoteSelection) {
    const retryUnknown = view?.type === 'outcome' && selection === view.retryQuote;
    if (canStart) {
      run({ type: 'loading' }, (scope, signal, onConfirming) =>
        quoteView(selection, scope, signal, onConfirming, retryUnknown),
      );
    }
  }

  function submit(agreementsAccepted: boolean) {
    if (view?.type !== 'quote' || !canStart || !agreementsAccepted) return;
    const { quote, selection } = view;
    run(
      view,
      async (scope, signal, onConfirming) => {
        const outcome = await controller.submitPurchase({
          scope,
          planId: selection.planId,
          quote,
          flowId: selection.flowId,
          agreementsAccepted,
          signal,
          onConfirming,
        });
        signal.throwIfAborted();
        if (outcome.status === 'quote_expired') {
          if (scopeKey) setState({ scopeKey, busy: true, view: { type: 'loading' } });
          return quoteView(selection, scope, signal, onConfirming);
        }
        return {
          type: 'outcome',
          outcome,
          retryQuote: outcome.status === 'create_unknown' ? selection : undefined,
        };
      },
      true,
    );
  }

  function purchaseAction(action: 'check' | 'open' | 'refresh' | 'cancel', purchaseId?: string) {
    if (!scope) return;
    const pending = readPendingAlipayPurchase(scope);
    if (!pending || (purchaseId && pending.purchaseId !== purchaseId)) return;
    const id = pending.purchaseId;
    run(
      { type: 'outcome', outcome: { status: 'confirming', purchaseId: id } },
      async (scope, signal, onConfirming) => {
        const operation = { scope, purchaseId: id, signal, onConfirming };
        const outcome =
          action === 'check'
            ? await controller.recoverPendingPurchase(operation)
            : action === 'open'
              ? await controller.openPendingPurchase(operation)
              : action === 'refresh'
                ? await controller.refreshPurchase(operation)
                : await controller.cancelPurchase(operation);
        return { type: 'outcome', outcome };
      },
      action === 'open' || action === 'refresh',
    );
  }

  const resume = useEffectEvent((foreground = false) => {
    if (foreground && active.current?.scopeKey === scopeKey && active.current?.canLaunch) {
      active.current.returned = true;
    } else {
      purchaseAction('check');
    }
  });
  useEffect(() => {
    if (!scopeKey) return;
    resume();
    const listener = AppState.addEventListener('change', (next) => {
      if (next === 'active') resume(true);
    });
    return () => {
      listener.remove();
      if (active.current?.scopeKey === scopeKey) {
        active.current.abort.abort();
        active.current = undefined;
      }
    };
  }, [cloud, scopeKey]);

  useEffect(() => {
    if (sheetOpen && scopeKey) resume();
  }, [scopeKey, sheetOpen]);

  function dismiss(): boolean {
    if (!scope || active.current?.scopeKey === scopeKey) return false;
    if (readPendingAlipayPurchase(scope) || (view?.type === 'outcome' && view.retryQuote))
      return false;
    setState(undefined);
    return true;
  }

  function openAccountCenter() {
    if (!scope) return Promise.resolve();
    return openSystemBrowserUrl(`${scope.apiOrigin}/account`);
  }

  return { view, busy, begin, submit, purchaseAction, dismiss, openAccountCenter };
}
