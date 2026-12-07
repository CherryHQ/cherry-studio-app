import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { openSystemBrowserUrl } from '@/frontend/utils/openExternalUrl';
import {
  type CloudAlipayQuote,
  type CloudModule,
  getActiveCloudEntitlements,
} from '@/shared/contracts/cloud';

import {
  type AlipayCheckoutOutcome,
  createAlipayCheckoutController,
  readAlipayHttpError,
} from './alipayCheckoutController';
import {
  type AlipayPendingPurchaseScope,
  readPendingAlipayPurchase,
} from './alipayPendingPurchaseStore';

type CheckoutOperation = {
  scope: AlipayPendingPurchaseScope;
  signal: AbortSignal;
  onUpdate: (outcome: AlipayCheckoutOutcome) => void;
};
type ActiveCheckout = {
  scopeKey: string;
  abort: AbortController;
  canLaunch: boolean;
  returned: boolean;
  background: boolean;
};

type AlipayQuoteSelection = { planId: string; planTitle: string; flowId?: string };
export type AlipayCheckoutView =
  | { type: 'loading' }
  | { type: 'quote'; quote: CloudAlipayQuote; selection: AlipayQuoteSelection }
  | {
      type: 'outcome';
      outcome: AlipayCheckoutOutcome;
      planId?: string;
      retryQuote?: AlipayQuoteSelection;
    };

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
  const launchedExternal = useRef<string | undefined>(undefined);
  const controller = createAlipayCheckoutController({ cloud });

  function run(
    initial: AlipayCheckoutView,
    operation: (operation: CheckoutOperation) => Promise<AlipayCheckoutView>,
    canLaunch = false,
  ) {
    if (!scope || !scopeKey) return;
    if (active.current?.scopeKey === scopeKey && !active.current.background) return;
    active.current?.abort.abort();
    if (canLaunch) launchedExternal.current = undefined;
    const current: ActiveCheckout = {
      scopeKey,
      abort: new AbortController(),
      canLaunch,
      returned: false,
      background: false,
    };
    active.current = current;
    const { signal } = current.abort;
    setState({ scopeKey, busy: true, view: initial });
    const onUpdate = (outcome: AlipayCheckoutOutcome) => {
      if (signal.aborted || active.current !== current) return;
      current.background = outcome.status !== 'confirming';
      setState({ scopeKey, busy: !current.background, view: { type: 'outcome', outcome } });
    };
    void operation({ scope, signal, onUpdate })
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
        if (
          next.type === 'outcome' &&
          next.outcome.status === 'already_active' &&
          getActiveCloudEntitlements(cloud.getState()).length > 0
        ) {
          setState(undefined);
          return;
        }
        setState({ scopeKey, busy: false, view: next });
        if (next.type === 'outcome' && next.outcome.status === 'awaiting_return') {
          launchedExternal.current = scopeKey;
        }
        if (current.returned && launchedExternal.current === scopeKey) {
          launchedExternal.current = undefined;
          purchaseAction('check', undefined, 'foreground_return');
        }
      });
  }

  async function quoteView(
    selection: AlipayQuoteSelection,
    operation: CheckoutOperation,
    retryUnknown = false,
  ): Promise<AlipayCheckoutView> {
    const { planId } = selection;
    const { scope, signal } = operation;
    const pending = readPendingAlipayPurchase(scope);
    if (pending) {
      const outcome = await controller.recoverPendingPurchase({
        ...operation,
        purchaseId: pending.purchaseId,
      });
      return { type: 'outcome', outcome, planId };
    }

    const flowId = selection.flowId ?? controller.newFlowId();
    const quotedSelection = { ...selection, flowId };
    try {
      const { quote } = await controller.loadQuote(planId, flowId);
      signal.throwIfAborted();
      return { type: 'quote', quote, selection: quotedSelection };
    } catch (error) {
      const outcome = await controller.resolveFailure(error, operation, quotedSelection);
      return {
        type: 'outcome',
        outcome,
        planId,
        retryQuote:
          retryUnknown && outcome.status === 'unavailable' && !outcome.purchaseId
            ? quotedSelection
            : undefined,
      };
    }
  }

  function begin(selection: AlipayQuoteSelection) {
    const retryUnknown = view?.type === 'outcome' && selection === view.retryQuote;
    if (canStart) {
      run({ type: 'loading' }, (operation) => quoteView(selection, operation, retryUnknown));
    }
  }

  function submit(agreementsAccepted: boolean) {
    if (view?.type !== 'quote' || !canStart || !agreementsAccepted) return;
    const { quote, selection } = view;
    run(
      view,
      async (operation) => {
        const outcome = await controller.submitPurchase({
          ...operation,
          planId: selection.planId,
          quote,
          flowId: selection.flowId,
          agreementsAccepted,
        });
        operation.signal.throwIfAborted();
        if (outcome.status === 'quote_expired') {
          if (scopeKey) setState({ scopeKey, busy: true, view: { type: 'loading' } });
          return quoteView(selection, operation);
        }
        return {
          type: 'outcome',
          outcome,
          planId: selection.planId,
          retryQuote: outcome.status === 'create_unknown' ? selection : undefined,
        };
      },
      true,
    );
  }

  function purchaseAction(
    action: 'check' | 'open' | 'refresh' | 'cancel',
    purchaseId?: string,
    mode: 'lookup' | 'foreground_return' = 'lookup',
  ) {
    if (!scope) return;
    const pending = readPendingAlipayPurchase(scope);
    if (!pending || (purchaseId && pending.purchaseId !== purchaseId)) return;
    const id = pending.purchaseId;
    run(
      { type: 'outcome', outcome: { status: 'confirming', purchaseId: id } },
      async (context) => {
        const operation = { ...context, purchaseId: id };
        const outcome =
          action === 'check'
            ? await controller.recoverPendingPurchase({ ...operation, mode })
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

  const resume = useEffectEvent((returningToApp = false) => {
    const current = active.current;
    if (current && current.scopeKey === scopeKey) {
      if (returningToApp && current.canLaunch) current.returned = true;
      return;
    }
    const externalReturn = returningToApp && launchedExternal.current === scopeKey;
    if (externalReturn) launchedExternal.current = undefined;
    purchaseAction('check', undefined, externalReturn ? 'foreground_return' : 'lookup');
  });
  useEffect(() => {
    if (!scopeKey) return;
    resume();
    let lastAppState = AppState.currentState;
    const listener = AppState.addEventListener('change', (next) => {
      const wasAway = lastAppState === 'background' || lastAppState === 'inactive';
      lastAppState = next;
      if (next === 'active' && wasAway) resume(true);
    });
    return () => {
      listener.remove();
      if (launchedExternal.current === scopeKey) launchedExternal.current = undefined;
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
    if (!scope || !scopeKey) return false;
    const current = active.current;
    const stoppedBackground = Boolean(
      current && current.scopeKey === scopeKey && current.background,
    );
    if (current && current.scopeKey === scopeKey) {
      if (!current.background) return false;
      current.abort.abort();
      active.current = undefined;
    }
    if (readPendingAlipayPurchase(scope) || (view?.type === 'outcome' && view.retryQuote)) {
      if (stoppedBackground && view?.type === 'outcome' && view.outcome.isPolling) {
        setState({
          scopeKey,
          busy: false,
          view: { ...view, outcome: { ...view.outcome, isPolling: false } },
        });
      }
      return false;
    }
    setState(undefined);
    return true;
  }

  function openAccountCenter() {
    if (!scope) return Promise.resolve();
    return openSystemBrowserUrl(`${scope.apiOrigin}/account`);
  }

  function continueOnWeb() {
    if (view?.type !== 'outcome' || !scope || !scopeKey) return;
    const pending = readPendingAlipayPurchase(scope);
    if (!pending || pending.purchaseId !== view.outcome.purchaseId) return;
    run(
      view,
      async ({ scope, signal }) => {
        const planId = pending.planId ?? view.planId;
        const session = await cloud.createWebCheckout?.(planId).catch(() => undefined);
        signal.throwIfAborted();
        await openSystemBrowserUrl(session?.url ?? `${scope.apiOrigin}/account`);
        signal.throwIfAborted();
        launchedExternal.current = scopeKey;
        return { ...view, outcome: { ...view.outcome, isPolling: false } };
      },
      true,
    );
  }

  return { view, busy, begin, submit, purchaseAction, dismiss, openAccountCenter, continueOnWeb };
}
