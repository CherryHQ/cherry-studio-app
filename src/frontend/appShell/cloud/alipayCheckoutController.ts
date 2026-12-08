import { randomUUID } from 'expo-crypto';

import { openAlipayAppUrl } from '@/frontend/utils/openExternalUrl';
import {
  type CloudAlipayPurchase,
  type CloudAlipayQuote,
  type CloudModule,
  isAlipayActiveConflictReason,
} from '@/shared/contracts/cloud';

const CREATE_POLL_DELAYS_MS = [1_000, 2_000, 3_000] as const;
const UUID_V4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

type AlipayCloud = Pick<
  CloudModule,
  | 'getAlipayQuote'
  | 'createAlipayPurchase'
  | 'getAlipayPurchase'
  | 'refreshAlipayPurchase'
  | 'cancelAlipayPurchase'
  | 'refresh'
  | 'refreshProvider'
>;

export type AlipayLaunchResult = Readonly<
  | { status: 'opened' }
  | { status: 'agreements_required' }
  | { status: 'quote_expired' }
  | { status: 'alipay_not_installed' }
  | { status: 'already_active'; reason?: string }
  | { status: 'paid' }
  | { status: 'failed'; code?: string }
>;

export type AlipayLoadQuoteResult = Readonly<
  | { status: 'quote'; quote: CloudAlipayQuote; flowId: string }
  | { status: 'agreements_unavailable'; quote: CloudAlipayQuote; flowId: string }
  | { status: 'outcome'; result: AlipayLaunchResult }
>;

export function formatCnyFen(fen: number): string {
  const remainder = fen % 100;
  const yuan = (fen - remainder) / 100;
  return remainder ? `¥${yuan}.${String(remainder).padStart(2, '0')}` : `¥${yuan}`;
}

function isHttpsUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function hasValidAlipayAgreements(quote: CloudAlipayQuote): boolean {
  const agreements = quote.agreement_documents;
  return isHttpsUrl(agreements?.service_terms_url) && isHttpsUrl(agreements?.renewal_terms_url);
}

function isAlipayTerminalStatus(status: string): boolean {
  return ['paid', 'closed', 'superseded', 'create_rejected'].includes(status);
}

function isAlipayInProgressStatus(status: string): boolean {
  return ['reserved', 'creating', 'create_unknown', 'awaiting_customer'].includes(status);
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export function readAlipayHttpError(error: unknown) {
  if (typeof error !== 'object' || error === null) return {};
  const fields = error as Record<string, unknown>;
  const { details } = fields;
  const status = fields.status ?? fields.statusCode;
  return {
    status: typeof status === 'number' ? status : undefined,
    code: readString(fields.code),
    requestId: readString(fields.requestId ?? fields.gatewayRequestId),
    retryAfter: readString(fields.retryAfter),
    reason:
      details && typeof details === 'object' && 'reason' in details
        ? readString(details.reason)
        : undefined,
    purchaseId:
      details && typeof details === 'object' && 'purchase_id' in details
        ? readString(details.purchase_id)
        : undefined,
    kind: readString(fields.kind),
  };
}

function sleepUntilDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener('abort', finish, { once: true });
  });
}

function replacementId(purchase: CloudAlipayPurchase): string | undefined {
  return purchase.replacement_id === purchase.purchase_id ? undefined : purchase.replacement_id;
}

function isPurchaseConflict(http: ReturnType<typeof readAlipayHttpError>): boolean {
  return http.status === 409 && http.code === 'ALIPAY_PURCHASE_CONFLICT';
}

export function createAlipayCheckoutController({
  cloud,
  openAlipayUrl = openAlipayAppUrl,
  markReturnPending,
  clearReturnPending,
  sleep = sleepUntilDelay,
  generateFlowId = randomUUID,
}: {
  cloud: AlipayCloud;
  openAlipayUrl?: typeof openAlipayAppUrl;
  markReturnPending?: () => void;
  clearReturnPending?: () => void;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  generateFlowId?: () => string;
}) {
  function newFlowId(): string {
    const flowId = generateFlowId().toLowerCase();
    if (flowId.length !== 36 || !UUID_V4.test(flowId))
      throw new Error('Expected a UUIDv4 for Alipay checkout');
    return flowId;
  }

  async function alreadyActiveResult(reason?: string): Promise<AlipayLaunchResult> {
    await (cloud.refreshProvider?.() ?? cloud.refresh('manual')).catch(() => {});
    return { status: 'already_active', reason };
  }

  async function openLaunchLink(link: string, signal?: AbortSignal): Promise<AlipayLaunchResult> {
    signal?.throwIfAborted();
    markReturnPending?.();
    try {
      const opened = await openAlipayUrl(link).catch(() => 'unavailable');
      signal?.throwIfAborted();
      if (opened === 'opened') return { status: 'opened' };
      clearReturnPending?.();
      return { status: 'alipay_not_installed' };
    } catch (error) {
      clearReturnPending?.();
      throw error;
    }
  }

  async function launchFromPurchase(
    initialPurchase: CloudAlipayPurchase,
    { planId, signal }: { planId: string; signal?: AbortSignal },
  ): Promise<AlipayLaunchResult> {
    let purchase = initialPurchase;
    const visited = new Set<string>([purchase.purchase_id]);
    let refreshed = false;
    let attempts = 0;

    while (true) {
      signal?.throwIfAborted();
      if (purchase.plan_id && purchase.plan_id !== planId) return { status: 'failed' };
      if (purchase.status === 'paid') return { status: 'paid' };
      if (purchase.recovery_pending || purchase.reason === 'payment_verification_pending') {
        return alreadyActiveResult('payment_verification_pending');
      }

      const replacement = replacementId(purchase);
      if (replacement && !visited.has(replacement) && cloud.getAlipayPurchase) {
        visited.add(replacement);
        try {
          purchase = await cloud.getAlipayPurchase(replacement);
        } catch (error) {
          signal?.throwIfAborted();
          const http = readAlipayHttpError(error);
          if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
            return alreadyActiveResult(http.reason);
          }
          return { status: 'failed', code: http.code };
        }
        signal?.throwIfAborted();
        continue;
      }

      if (
        purchase.status === 'awaiting_payment' &&
        purchase.link_status !== 'expired' &&
        purchase.alipay_launch_link
      ) {
        return openLaunchLink(purchase.alipay_launch_link, signal);
      }

      if (
        !refreshed &&
        purchase.can_refresh &&
        cloud.refreshAlipayPurchase &&
        (purchase.status === 'awaiting_payment' || isAlipayTerminalStatus(purchase.status))
      ) {
        refreshed = true;
        try {
          purchase = await cloud.refreshAlipayPurchase(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          const http = readAlipayHttpError(error);
          if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
            return alreadyActiveResult(http.reason);
          }
          if (
            http.status === 409 &&
            http.code === 'ALIPAY_PURCHASE_NOT_REFRESHABLE' &&
            cloud.getAlipayPurchase
          ) {
            try {
              const latest = await cloud.getAlipayPurchase(purchase.purchase_id);
              signal?.throwIfAborted();
              if (latest.plan_id && latest.plan_id !== planId) {
                return { status: 'failed', code: http.code };
              }
              if (latest.status === 'paid') return { status: 'paid' };
            } catch (readError) {
              signal?.throwIfAborted();
              return { status: 'failed', code: readAlipayHttpError(readError).code ?? http.code };
            }
          }
          return { status: 'failed', code: http.code };
        }
        signal?.throwIfAborted();
        continue;
      }

      if (
        isAlipayInProgressStatus(purchase.status) &&
        attempts < CREATE_POLL_DELAYS_MS.length &&
        cloud.getAlipayPurchase
      ) {
        await sleep(CREATE_POLL_DELAYS_MS[attempts], signal);
        signal?.throwIfAborted();
        try {
          purchase = await cloud.getAlipayPurchase(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          const http = readAlipayHttpError(error);
          if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
            return alreadyActiveResult(http.reason);
          }
          return { status: 'failed', code: http.code };
        }
        signal?.throwIfAborted();
        attempts += 1;
        continue;
      }

      return { status: 'failed' };
    }
  }

  async function resolveError<T>({
    error,
    signal,
    handleExisting,
    retryAfterCancel,
    onOutcome,
  }: {
    error: unknown;
    signal?: AbortSignal;
    handleExisting?: (existing: CloudAlipayPurchase) => Promise<T | undefined>;
    retryAfterCancel?: () => Promise<T>;
    onOutcome: (result: AlipayLaunchResult) => T;
  }): Promise<T> {
    const http = readAlipayHttpError(error);
    if (http.status === 409 && http.code === 'ALIPAY_QUOTE_EXPIRED') {
      return onOutcome({ status: 'quote_expired' });
    }
    if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
      return onOutcome(await alreadyActiveResult(http.reason));
    }
    if (isPurchaseConflict(http) && http.purchaseId && cloud.getAlipayPurchase) {
      let existing: CloudAlipayPurchase;
      try {
        existing = await cloud.getAlipayPurchase(http.purchaseId);
      } catch (fetchError) {
        signal?.throwIfAborted();
        const fetchHttp = readAlipayHttpError(fetchError);
        if (isPurchaseConflict(fetchHttp) && isAlipayActiveConflictReason(fetchHttp.reason)) {
          return onOutcome(await alreadyActiveResult(fetchHttp.reason));
        }
        return onOutcome({ status: 'failed', code: fetchHttp.code ?? http.code });
      }
      signal?.throwIfAborted();
      if (existing.status === 'paid') return onOutcome({ status: 'paid' });
      if (existing.recovery_pending || existing.reason === 'payment_verification_pending') {
        return onOutcome(await alreadyActiveResult('payment_verification_pending'));
      }
      const handled = await handleExisting?.(existing);
      if (handled !== undefined) return handled;
      if (existing.can_cancel && cloud.cancelAlipayPurchase && retryAfterCancel) {
        try {
          const cancelled = await cloud.cancelAlipayPurchase(existing.purchase_id);
          signal?.throwIfAborted();
          if (cancelled.status === 'paid') return onOutcome({ status: 'paid' });
          return await retryAfterCancel();
        } catch (cancelError) {
          signal?.throwIfAborted();
          const cancelHttp = readAlipayHttpError(cancelError);
          if (isPurchaseConflict(cancelHttp) && isAlipayActiveConflictReason(cancelHttp.reason)) {
            return onOutcome(await alreadyActiveResult(cancelHttp.reason));
          }
          return onOutcome({ status: 'failed', code: cancelHttp.code ?? http.code });
        }
      }
      return onOutcome({ status: 'failed', code: http.code });
    }
    return onOutcome({ status: 'failed', code: http.code });
  }

  async function loadQuoteAttempt(
    planId: string,
    flowId: string,
    signal: AbortSignal | undefined,
    allowCancelRetry: boolean,
  ): Promise<AlipayLoadQuoteResult> {
    signal?.throwIfAborted();
    if (!cloud.getAlipayQuote) {
      return { status: 'outcome', result: { status: 'failed' } };
    }
    try {
      const quote = await cloud.getAlipayQuote(planId, flowId);
      signal?.throwIfAborted();
      return {
        status: hasValidAlipayAgreements(quote) ? 'quote' : 'agreements_unavailable',
        quote,
        flowId,
      };
    } catch (error) {
      signal?.throwIfAborted();
      return resolveError({
        error,
        signal,
        retryAfterCancel: allowCancelRetry
          ? () => loadQuoteAttempt(planId, newFlowId(), signal, false)
          : undefined,
        onOutcome: (result) => ({ status: 'outcome', result }),
      });
    }
  }

  async function submitPurchaseAttempt(
    {
      planId,
      quote,
      flowId,
      agreementsAccepted,
      signal,
    }: {
      planId: string;
      quote: CloudAlipayQuote;
      flowId?: string;
      agreementsAccepted: boolean;
      signal?: AbortSignal;
    },
    allowCancelRetry: boolean,
  ): Promise<AlipayLaunchResult> {
    if (!agreementsAccepted || !hasValidAlipayAgreements(quote)) {
      return { status: 'agreements_required' };
    }
    signal?.throwIfAborted();
    if (!cloud.createAlipayPurchase) return { status: 'failed' };

    try {
      const purchase = await cloud.createAlipayPurchase({
        planId,
        quoteVersion: quote.quote_version,
        offerType: quote.offer_type,
        flowId: flowId ?? quote.flow_id,
      });
      signal?.throwIfAborted();
      return await launchFromPurchase(purchase, { planId, signal });
    } catch (error) {
      signal?.throwIfAborted();
      return resolveError({
        error,
        signal,
        handleExisting: async (existing) =>
          existing.plan_id === planId
            ? launchFromPurchase(existing, { planId, signal })
            : undefined,
        retryAfterCancel: allowCancelRetry
          ? () =>
              submitPurchaseAttempt({ planId, quote, flowId, agreementsAccepted, signal }, false)
          : undefined,
        onOutcome: (result) => result,
      });
    }
  }

  return {
    loadQuote(
      planId: string,
      { flowId = newFlowId(), signal }: { flowId?: string; signal?: AbortSignal } = {},
    ): Promise<AlipayLoadQuoteResult> {
      return loadQuoteAttempt(planId, flowId, signal, true);
    },
    submitPurchase(params: {
      planId: string;
      quote: CloudAlipayQuote;
      flowId?: string;
      agreementsAccepted: boolean;
      signal?: AbortSignal;
    }): Promise<AlipayLaunchResult> {
      return submitPurchaseAttempt(params, true);
    },
  };
}
