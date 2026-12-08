import { useEffect, useRef, useState } from 'react';

import type { CloudAlipayQuote, CloudModule } from '@/shared/contracts/cloud';

import {
  type AlipayLaunchResult,
  createAlipayCheckoutController,
  readAlipayHttpError,
} from './alipayCheckoutController';

type AlipayQuoteSelection = { planId: string; planTitle: string; flowId?: string };

export type AlipayCheckoutView =
  | { type: 'loading' }
  | { type: 'quote'; quote: CloudAlipayQuote; selection: AlipayQuoteSelection };

type ActiveCheckout = {
  scopeKey: string;
  abort: AbortController;
};

type RunOutcome =
  | { kind: 'view'; view: AlipayCheckoutView }
  | { kind: 'keep_quote'; view: AlipayCheckoutView; result: AlipayLaunchResult }
  | { kind: 'done'; result: AlipayLaunchResult };

const AUTH_ERROR_CODES = new Set(['AUTH_REQUIRED', 'SESSION_EXPIRED', 'REAUTH_REQUIRED']);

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
  markReturnPending?: () => void;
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
    if (!activeScopeKey || !canStart) return;
    if (active.current?.scopeKey === activeScopeKey) return;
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
        onResult(outcome.result);
      },
      (error: unknown) => {
        if (signal.aborted || active.current !== current) return;
        active.current = undefined;
        const code = readAlipayHttpError(error).code;
        if (initial.type === 'quote' && (!code || !AUTH_ERROR_CODES.has(code))) {
          setState({ scopeKey: targetScopeKey, busy: false, view: initial });
        } else {
          setState(undefined);
        }
        onResult({ status: 'failed', ...(code && { code }) });
      },
    );
  }

  function begin(selection: AlipayQuoteSelection) {
    if (!canStart) return;
    run({ type: 'loading' }, async (signal) => {
      const result = await controller.loadQuote(selection.planId, {
        flowId: selection.flowId,
        signal,
      });
      signal.throwIfAborted();
      if (result.status === 'outcome') {
        return { kind: 'done', result: result.result };
      }
      return {
        kind: 'view',
        view: {
          type: 'quote',
          quote: result.quote,
          selection: { ...selection, flowId: result.flowId },
        },
      };
    });
  }

  function submit(agreementsAccepted: boolean) {
    if (view?.type !== 'quote' || !canStart || !agreementsAccepted) return;
    const { quote, selection } = view;
    run(view, async (signal, targetScopeKey) => {
      const result = await controller.submitPurchase({
        planId: selection.planId,
        quote,
        flowId: selection.flowId,
        agreementsAccepted,
        signal,
      });
      signal.throwIfAborted();
      if (result.status === 'quote_expired') {
        onResult(result);
        setState({ scopeKey: targetScopeKey, busy: true, view: { type: 'loading' } });
        const reloaded = await controller.loadQuote(selection.planId, {
          flowId: selection.flowId,
          signal,
        });
        signal.throwIfAborted();
        if (reloaded.status === 'outcome') {
          return { kind: 'done', result: reloaded.result };
        }
        return {
          kind: 'view',
          view: {
            type: 'quote',
            quote: reloaded.quote,
            selection: { ...selection, flowId: reloaded.flowId },
          },
        };
      }
      if (result.status === 'failed' && (!result.code || !AUTH_ERROR_CODES.has(result.code))) {
        return { kind: 'keep_quote', view, result };
      }
      return { kind: 'done', result };
    });
  }

  function dismiss() {
    active.current?.abort.abort();
    active.current = undefined;
    setState(undefined);
  }

  return { view, busy, begin, submit, dismiss };
}
