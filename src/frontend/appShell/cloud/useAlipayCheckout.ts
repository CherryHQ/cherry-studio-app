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
  canCancel: boolean;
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
      webContinueErrorCode?: string;
    };

export function useAlipayCheckout({
  cloud,
  apiOrigin,
  accountId,
  planId,
  sheetOpen,
  canStart,
}: {
  cloud: CloudModule;
  apiOrigin: string | undefined;
  accountId: string | undefined;
  planId: string | undefined;
  sheetOpen: boolean;
  canStart: boolean;
}) {
  const scope = apiOrigin && accountId ? { apiOrigin, accountId, planId } : undefined;
  const scopeKey = scope
    ? JSON.stringify([scope.apiOrigin, scope.accountId, planId ?? null])
    : undefined;
  const [state, setState] = useState<{
    scopeKey: string;
    busy: boolean;
    view: AlipayCheckoutView;
  }>();
  if (state && state.scopeKey !== scopeKey) setState(undefined);
  const view = state?.scopeKey === scopeKey ? state?.view : undefined;
  const busy = state?.scopeKey === scopeKey && Boolean(state?.busy);
  const active = useRef<ActiveCheckout | undefined>(undefined);
  const launchedExternal = useRef<{ scopeKey: string; planId?: string; purchaseId?: string }>(
    undefined,
  );
  const controller = createAlipayCheckoutController({ cloud });

  function run(
    initial: AlipayCheckoutView,
    operation: (operation: CheckoutOperation) => Promise<AlipayCheckoutView>,
    {
      canLaunch = false,
      preemptIfCancellable = false,
      targetScope = scope,
    }: {
      canLaunch?: boolean;
      preemptIfCancellable?: boolean;
      targetScope?: AlipayPendingPurchaseScope;
    } = {},
  ) {
    if (!targetScope || !scopeKey) return;
    const running = active.current;
    if (
      running?.scopeKey === scopeKey &&
      !running.background &&
      !(preemptIfCancellable && running.canCancel)
    )
      return;
    running?.abort.abort();
    if (canLaunch) launchedExternal.current = undefined;
    const current: ActiveCheckout = {
      scopeKey,
      abort: new AbortController(),
      canLaunch,
      canCancel: false,
      returned: false,
      background: false,
    };
    active.current = current;
    const { signal } = current.abort;
    setState({ scopeKey, busy: true, view: initial });
    const onUpdate = (outcome: AlipayCheckoutOutcome) => {
      if (signal.aborted || active.current !== current) return;
      current.background = outcome.status !== 'confirming';
      current.canCancel = Boolean(outcome.canCancel);
      setState({ scopeKey, busy: !current.background, view: { type: 'outcome', outcome } });
    };
    void operation({ scope: targetScope, signal, onUpdate })
      .catch(
        (error: unknown): AlipayCheckoutView => ({
          type: 'outcome',
          outcome: {
            status: 'unavailable',
            purchaseId: readPendingAlipayPurchase(targetScope)?.purchaseId,
            planId: targetScope.planId,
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
          launchedExternal.current = {
            scopeKey,
            planId: next.outcome.planId ?? targetScope.planId,
            purchaseId: next.outcome.purchaseId,
          };
        }
        const launched = launchedExternal.current;
        if (current.returned && launched?.scopeKey === scopeKey) {
          launchedExternal.current = undefined;
          purchaseAction('check', launched.purchaseId, 'foreground_return', launched.planId);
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
    const planOperation = { ...operation, scope: { ...scope, planId } };
    const pending = readPendingAlipayPurchase(planOperation.scope);
    if (pending) {
      const outcome = await controller.recoverPendingPurchase({
        ...planOperation,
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
      const outcome = await controller.resolveFailure(error, planOperation, quotedSelection);
      return {
        type: 'outcome',
        outcome,
        planId: outcome.purchaseId ? outcome.planId : planId,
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
          planId: outcome.purchaseId ? outcome.planId : selection.planId,
          retryQuote: outcome.status === 'create_unknown' ? selection : undefined,
        };
      },
      { canLaunch: true },
    );
  }

  function purchaseAction(
    action: 'check' | 'open' | 'refresh' | 'cancel',
    purchaseId?: string,
    mode: 'lookup' | 'foreground_return' = 'lookup',
    actionPlanId?: string,
  ) {
    if (!scope) return;
    const outcomeView =
      purchaseId && view?.type === 'outcome' && view.outcome.purchaseId === purchaseId
        ? view
        : undefined;
    const targetScope = {
      ...scope,
      planId:
        actionPlanId ?? (outcomeView ? (outcomeView.outcome.planId ?? outcomeView.planId) : planId),
    };
    const pending = readPendingAlipayPurchase(targetScope);
    // A conflict lookup may time out before the server confirms the order's plan.
    const unscopedCheck = action === 'check' && !targetScope.planId && Boolean(outcomeView);
    const id = purchaseId ?? pending?.purchaseId;
    if (!id || (pending?.purchaseId !== id && !unscopedCheck)) return;
    run(
      {
        type: 'outcome',
        outcome: { status: 'confirming', purchaseId: id, planId: targetScope.planId },
      },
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
      {
        canLaunch: action === 'open' || action === 'refresh',
        preemptIfCancellable: action === 'cancel',
        targetScope,
      },
    );
  }

  const resume = useEffectEvent((returningToApp = false) => {
    const current = active.current;
    if (current && current.scopeKey === scopeKey) {
      if (returningToApp && current.canLaunch) current.returned = true;
      return;
    }
    const launched = launchedExternal.current;
    if (returningToApp && launched && launched.scopeKey === scopeKey) {
      launchedExternal.current = undefined;
      purchaseAction('check', launched.purchaseId, 'foreground_return', launched.planId);
    } else {
      purchaseAction('check');
    }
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
      if (launchedExternal.current?.scopeKey === scopeKey) launchedExternal.current = undefined;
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
    const outcomeScope =
      view?.type === 'outcome'
        ? { ...scope, planId: view.outcome.planId ?? view.planId ?? planId }
        : scope;
    if (readPendingAlipayPurchase(outcomeScope) || (view?.type === 'outcome' && view.retryQuote)) {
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
    const targetScope = { ...scope, planId: view.outcome.planId ?? view.planId ?? planId };
    const pending = readPendingAlipayPurchase(targetScope);
    if (!pending || pending.purchaseId !== view.outcome.purchaseId) return;
    run(
      view,
      async ({ signal }) => {
        const resolvedPlanId = pending.planId ?? targetScope.planId;
        const next = { ...view, outcome: { ...view.outcome, isPolling: false } };
        try {
          const session = await cloud.createWebCheckout?.(resolvedPlanId);
          signal.throwIfAborted();
          if (!session?.url) return { ...next, webContinueErrorCode: 'CLOUD_SERVICE_UNAVAILABLE' };
          await openSystemBrowserUrl(session.url);
          signal.throwIfAborted();
          launchedExternal.current = {
            scopeKey,
            planId: resolvedPlanId,
            purchaseId: pending.purchaseId,
          };
          return { ...next, webContinueErrorCode: undefined };
        } catch (error) {
          signal.throwIfAborted();
          return {
            ...next,
            webContinueErrorCode: readAlipayHttpError(error).code ?? 'CLOUD_SERVICE_UNAVAILABLE',
          };
        }
      },
      { canLaunch: true, targetScope },
    );
  }

  return { view, busy, begin, submit, purchaseAction, dismiss, openAccountCenter, continueOnWeb };
}
