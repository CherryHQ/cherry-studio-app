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
  | 'checkAlipayPurchase'
  | 'refreshAlipayPurchase'
  | 'cancelAlipayPurchase'
  | 'refresh'
  | 'refreshProvider'
>;

export type AlipayLaunchResult = Readonly<
  | { status: 'opened' }
  | { status: 'resume'; purchase: CloudAlipayPurchase }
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
  | { status: 'resume'; purchase: CloudAlipayPurchase; flowId: string }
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

function isAlipayClosedForRetry(status: string): boolean {
  return status === 'closed' || status === 'create_rejected';
}

function shouldCheckConflictedPurchase(purchase: CloudAlipayPurchase): boolean {
  return (
    purchase.status === 'create_unknown' ||
    purchase.status === 'creating' ||
    (purchase.status === 'awaiting_customer' && !purchase.can_cancel)
  );
}

function failedResult(code?: string): AlipayLaunchResult {
  return code ? { status: 'failed', code } : { status: 'failed' };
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
      const opened = await openAlipayUrl(link);
      signal?.throwIfAborted();
      if (opened === 'opened') return { status: 'opened' };
      clearReturnPending?.();
      return { status: 'alipay_not_installed' };
    } catch (error) {
      clearReturnPending?.();
      if (signal?.aborted) throw error;
      return { status: 'failed', code: 'ALIPAY_LAUNCH_FAILED' };
    }
  }

  function canResumePurchase(purchase: CloudAlipayPurchase, planId: string): boolean {
    return (
      purchase.plan_id === planId &&
      purchase.status === 'awaiting_payment' &&
      purchase.first_cycle_amount_fen !== undefined &&
      !purchase.recovery_pending &&
      purchase.reason !== 'payment_verification_pending' &&
      (Boolean(purchase.alipay_launch_link && purchase.link_status !== 'expired') ||
        Boolean(purchase.can_refresh && cloud.refreshAlipayPurchase))
    );
  }

  async function mapCaughtAlipayError(
    error: unknown,
    fallbackCode?: string,
  ): Promise<AlipayLaunchResult> {
    const http = readAlipayHttpError(error);
    if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
      return alreadyActiveResult(http.reason);
    }
    return failedResult(http.code ?? fallbackCode);
  }

  async function settleConflictedPurchase(
    initialPurchase: CloudAlipayPurchase,
    { fallbackCode, signal }: { fallbackCode?: string; signal?: AbortSignal },
  ): Promise<
    | { kind: 'outcome'; result: AlipayLaunchResult }
    | { kind: 'retry' }
    | { kind: 'active'; purchase: CloudAlipayPurchase }
  > {
    let purchase = initialPurchase;
    const visited = new Set<string>([purchase.purchase_id]);
    const checked = new Set<string>();

    while (true) {
      signal?.throwIfAborted();
      if (purchase.status === 'paid') {
        return { kind: 'outcome', result: { status: 'paid' } };
      }

      const replacement = replacementId(purchase);
      if (replacement && !visited.has(replacement) && cloud.getAlipayPurchase) {
        visited.add(replacement);
        try {
          purchase = await cloud.getAlipayPurchase(replacement);
        } catch (error) {
          signal?.throwIfAborted();
          return { kind: 'outcome', result: await mapCaughtAlipayError(error, fallbackCode) };
        }
        signal?.throwIfAborted();
        continue;
      }

      if (
        cloud.checkAlipayPurchase &&
        !checked.has(purchase.purchase_id) &&
        shouldCheckConflictedPurchase(purchase)
      ) {
        checked.add(purchase.purchase_id);
        try {
          purchase = await cloud.checkAlipayPurchase(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          return { kind: 'outcome', result: await mapCaughtAlipayError(error, fallbackCode) };
        }
        signal?.throwIfAborted();
        continue;
      }

      if (isAlipayClosedForRetry(purchase.status)) {
        return { kind: 'retry' };
      }
      if (purchase.recovery_pending || purchase.reason === 'payment_verification_pending') {
        return {
          kind: 'outcome',
          result: await alreadyActiveResult('payment_verification_pending'),
        };
      }
      return { kind: 'active', purchase };
    }
  }

  async function launchFromPurchase(
    initialPurchase: CloudAlipayPurchase,
    {
      planId,
      signal,
      reloadQuoteOnClosed = false,
    }: { planId: string; signal?: AbortSignal; reloadQuoteOnClosed?: boolean },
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
          return mapCaughtAlipayError(error);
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
          if (http.status === 409 && http.code === 'ALIPAY_QUOTE_EXPIRED') {
            return { status: 'quote_expired' };
          }
          const latestReader = cloud.checkAlipayPurchase ?? cloud.getAlipayPurchase;
          if (
            http.status === 409 &&
            http.code === 'ALIPAY_PURCHASE_NOT_REFRESHABLE' &&
            latestReader
          ) {
            let latest: CloudAlipayPurchase;
            try {
              latest = await latestReader(purchase.purchase_id);
            } catch (readError) {
              signal?.throwIfAborted();
              return mapCaughtAlipayError(readError, http.code);
            }
            signal?.throwIfAborted();
            if (latest.plan_id && latest.plan_id !== planId) {
              return failedResult(http.code);
            }
            if (latest.status === 'paid') return { status: 'paid' };
            if (latest.recovery_pending || latest.reason === 'payment_verification_pending') {
              return alreadyActiveResult('payment_verification_pending');
            }
            if (reloadQuoteOnClosed && isAlipayClosedForRetry(latest.status)) {
              return { status: 'quote_expired' };
            }
            const latestReplacement = replacementId(latest);
            if (
              (latestReplacement && !visited.has(latestReplacement) && cloud.getAlipayPurchase) ||
              (latest.status === 'awaiting_payment' &&
                latest.link_status !== 'expired' &&
                latest.alipay_launch_link)
            ) {
              purchase = latest;
              continue;
            }
          }
          return failedResult(http.code);
        }
        signal?.throwIfAborted();
        continue;
      }

      const pollReader =
        purchase.status === 'create_unknown' && cloud.checkAlipayPurchase
          ? cloud.checkAlipayPurchase
          : cloud.getAlipayPurchase;
      if (
        isAlipayInProgressStatus(purchase.status) &&
        attempts < CREATE_POLL_DELAYS_MS.length &&
        pollReader
      ) {
        await sleep(CREATE_POLL_DELAYS_MS[attempts], signal);
        signal?.throwIfAborted();
        try {
          purchase = await pollReader(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          return mapCaughtAlipayError(error);
        }
        signal?.throwIfAborted();
        attempts += 1;
        continue;
      }

      if (reloadQuoteOnClosed && isAlipayClosedForRetry(purchase.status)) {
        return { status: 'quote_expired' };
      }
      if (purchase.status === 'create_unknown' || purchase.support_required) {
        return failedResult('ALIPAY_PURCHASE_CONFLICT');
      }
      return { status: 'failed' };
    }
  }

  async function resolveError<T>({
    error,
    signal,
    handleExisting,
    retryAfterCancel: retryAfterClear,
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
        return onOutcome(await mapCaughtAlipayError(fetchError, http.code));
      }
      signal?.throwIfAborted();

      const settled = await settleConflictedPurchase(existing, {
        fallbackCode: http.code,
        signal,
      });
      if (settled.kind === 'outcome') return onOutcome(settled.result);
      if (settled.kind === 'retry') {
        return retryAfterClear ? await retryAfterClear() : onOutcome({ status: 'failed' });
      }

      const activePurchase = settled.purchase;
      const handled = await handleExisting?.(activePurchase);
      if (handled !== undefined) return handled;

      if (activePurchase.can_cancel && cloud.cancelAlipayPurchase && retryAfterClear) {
        let cancelled: CloudAlipayPurchase;
        try {
          cancelled = await cloud.cancelAlipayPurchase(activePurchase.purchase_id);
          signal?.throwIfAborted();
        } catch (cancelError) {
          signal?.throwIfAborted();
          return onOutcome(await mapCaughtAlipayError(cancelError, http.code));
        }
        if (cancelled.status === 'paid') return onOutcome({ status: 'paid' });
        if (isAlipayClosedForRetry(cancelled.status)) return await retryAfterClear();
        if (cancelled.recovery_pending || cancelled.reason === 'payment_verification_pending') {
          return onOutcome(await alreadyActiveResult('payment_verification_pending'));
        }
        const handledCancelled = await handleExisting?.(cancelled);
        if (handledCancelled !== undefined) return handledCancelled;
      }
      return onOutcome(failedResult(http.code));
    }
    return onOutcome(failedResult(http.code));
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
        handleExisting: async (existing) =>
          canResumePurchase(existing, planId)
            ? { status: 'resume', purchase: existing, flowId }
            : undefined,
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
          canResumePurchase(existing, planId)
            ? { status: 'resume', purchase: existing }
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
    async resumePurchase(params: {
      planId: string;
      purchase: CloudAlipayPurchase;
      signal?: AbortSignal;
    }): Promise<AlipayLaunchResult> {
      const { planId, purchase, signal } = params;
      signal?.throwIfAborted();
      let latestPurchase = purchase;
      if (cloud.getAlipayPurchase) {
        try {
          latestPurchase = await cloud.getAlipayPurchase(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          return mapCaughtAlipayError(error);
        }
      }
      return launchFromPurchase(latestPurchase, {
        planId,
        signal,
        reloadQuoteOnClosed: true,
      });
    },
  };
}
