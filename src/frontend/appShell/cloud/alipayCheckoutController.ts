import { loggerService } from '@logger';
import { randomUUID } from 'expo-crypto';

import { openAlipayAppUrl } from '@/frontend/utils/openExternalUrl';
import {
  type CloudAlipayPurchase,
  type CloudAlipayQuote,
  type CloudModule,
  getActiveCloudEntitlements,
  isAlipayActiveConflictReason,
} from '@/shared/contracts/cloud';
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';

const logger = loggerService.withContext('AlipayCheckout');
const ALIPAY_CHECKOUT_FAILED = 'Alipay checkout failed';
const CREATE_POLL_DELAYS_MS = [1_000, 2_000, 3_000] as const;
const RETURN_POLL_DELAYS_MS = [1_500, 3_000, 5_000] as const;
const UUID_V4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

type AlipayLogOperation =
  | 'alipay.quote'
  | 'alipay.purchase'
  | 'alipay.launch'
  | 'alipay.resume'
  | 'alipay.return';
type AlipayLogPhase =
  | 'load_quote'
  | 'submit_purchase'
  | 'resume_purchase'
  | 'launch_from_purchase'
  | 'refresh_purchase'
  | 'validate_link'
  | 'open_url'
  | 'settle_conflict'
  | 'cancel_conflict'
  | 'check_return';

function classifyLaunchLinkProtocol(link: string) {
  let parsed: URL;
  try {
    parsed = new URL(link.trim());
  } catch {
    return 'invalid_url' as const;
  }
  switch (parsed.protocol) {
    case 'alipays:':
      return 'alipays' as const;
    case 'alipay:':
      return 'unexpected_protocol_alipay' as const;
    case 'https:':
      return 'unexpected_protocol_https' as const;
    case 'http:':
      return 'unexpected_protocol_http' as const;
    default:
      return 'unexpected_protocol_other' as const;
  }
}

function classifyNonLaunchablePurchase(purchase: CloudAlipayPurchase) {
  if (purchase.status !== 'awaiting_payment') return 'status_not_launchable' as const;
  if (!purchase.alipay_launch_link) return 'missing_launch_link' as const;
  if (purchase.link_status === 'expired') return 'link_expired' as const;
  if (purchase.link_status === 'unavailable') return 'link_unavailable' as const;
  return 'not_launchable' as const;
}

function logAlipayFailure({
  operation,
  phase,
  reasonCode,
  code,
  status,
  requestId,
  outcome,
}: {
  operation: AlipayLogOperation;
  phase: AlipayLogPhase;
  reasonCode: string;
  code?: string;
  status?: number;
  requestId?: string;
  outcome?: string;
}): void {
  const safeCode = diagnosticIdentifier(code);
  const safeRequestId = diagnosticIdentifier(requestId);
  const safeOutcome = diagnosticIdentifier(outcome);
  logger.warn(ALIPAY_CHECKOUT_FAILED, {
    serviceName: 'AlipayCheckout',
    operation,
    phase,
    reasonCode,
    ...(safeCode && { code: safeCode }),
    ...(typeof status === 'number' && Number.isFinite(status) && { status }),
    ...(safeRequestId && { requestId: safeRequestId }),
    ...(safeOutcome && { outcome: safeOutcome }),
  });
}

function logCaughtAlipayError({
  error,
  http,
  fallbackCode,
  operation,
  phase,
}: {
  error: unknown;
  http: ReturnType<typeof readAlipayHttpError>;
  fallbackCode?: string;
  operation: AlipayLogOperation;
  phase: AlipayLogPhase;
}): void {
  if (error instanceof Error && error.name === 'ZodError') return;
  logAlipayFailure({
    operation,
    phase,
    reasonCode: http.status !== undefined ? 'http_error' : 'unexpected_error',
    code: http.code ?? fallbackCode,
    status: http.status,
    requestId: http.requestId,
  });
}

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
> &
  Partial<Pick<CloudModule, 'getState'>>;

export type AlipayLaunchResult = Readonly<
  | { status: 'opened'; purchase: CloudAlipayPurchase }
  | { status: 'resume'; purchase: CloudAlipayPurchase }
  | { status: 'agreements_required' }
  | { status: 'quote_expired' }
  | { status: 'alipay_not_installed' }
  | { status: 'already_active'; reason?: string }
  | { status: 'paid' }
  | { status: 'failed'; code?: string }
>;

export type AlipayReturnCheckResult = Readonly<
  | { status: 'paid' }
  | { status: 'already_active'; reason?: string }
  | { status: 'awaiting_payment'; purchase: CloudAlipayPurchase }
  | { status: 'verification_pending'; purchase: CloudAlipayPurchase }
  | { status: 'closed' }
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

function isTransientReturnError(http: ReturnType<typeof readAlipayHttpError>): boolean {
  return (
    http.code === 'NETWORK_ERROR' ||
    http.code === 'REQUEST_TIMEOUT' ||
    (http.status !== undefined && http.status >= 500)
  );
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
  markReturnPending?: (purchase: CloudAlipayPurchase) => unknown;
  clearReturnPending?: (token?: unknown) => void;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  generateFlowId?: () => string;
}) {
  function newFlowId(): string {
    const flowId = generateFlowId().toLowerCase();
    if (flowId.length !== 36 || !UUID_V4.test(flowId))
      throw new Error('Expected a UUIDv4 for Alipay checkout');
    return flowId;
  }

  function hasActiveEntitlement(): boolean {
    return Boolean(cloud.getState && getActiveCloudEntitlements(cloud.getState()).length > 0);
  }

  async function refreshAccountState(): Promise<void> {
    await (cloud.refreshProvider?.() ?? cloud.refresh('manual')).catch(() => {});
  }

  async function alreadyActiveResult(reason?: string): Promise<AlipayLaunchResult> {
    await refreshAccountState();
    return { status: 'already_active', reason };
  }

  async function openLaunchLink(
    purchase: CloudAlipayPurchase,
    link: string,
    signal?: AbortSignal,
  ): Promise<AlipayLaunchResult> {
    signal?.throwIfAborted();
    const pendingToken = markReturnPending?.(purchase);
    try {
      const opened = await openAlipayUrl(link);
      signal?.throwIfAborted();
      if (opened === 'opened') return { status: 'opened', purchase };
      clearReturnPending?.(pendingToken);
      logAlipayFailure({
        operation: 'alipay.launch',
        phase: 'open_url',
        reasonCode: 'app_unavailable',
      });
      return { status: 'alipay_not_installed' };
    } catch (error) {
      clearReturnPending?.(pendingToken);
      if (signal?.aborted) throw error;
      const protocol = classifyLaunchLinkProtocol(link);
      if (protocol !== 'alipays') {
        logAlipayFailure({
          operation: 'alipay.launch',
          phase: 'validate_link',
          reasonCode: protocol,
          code: 'ALIPAY_LAUNCH_FAILED',
        });
      } else {
        logAlipayFailure({
          operation: 'alipay.launch',
          phase: 'open_url',
          reasonCode: 'open_url_rejected',
          code: 'ALIPAY_LAUNCH_FAILED',
        });
      }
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
    {
      fallbackCode,
      operation,
      phase,
    }: { fallbackCode?: string; operation: AlipayLogOperation; phase: AlipayLogPhase },
  ): Promise<AlipayLaunchResult> {
    const http = readAlipayHttpError(error);
    if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
      return alreadyActiveResult(http.reason);
    }
    logCaughtAlipayError({ error, http, fallbackCode, operation, phase });
    return failedResult(http.code ?? fallbackCode);
  }

  async function settleConflictedPurchase(
    initialPurchase: CloudAlipayPurchase,
    {
      fallbackCode,
      signal,
      operation,
    }: { fallbackCode?: string; signal?: AbortSignal; operation: AlipayLogOperation },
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
          return {
            kind: 'outcome',
            result: await mapCaughtAlipayError(error, {
              fallbackCode,
              operation,
              phase: 'settle_conflict',
            }),
          };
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
          return {
            kind: 'outcome',
            result: await mapCaughtAlipayError(error, {
              fallbackCode,
              operation,
              phase: 'settle_conflict',
            }),
          };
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
      if (purchase.plan_id && purchase.plan_id !== planId) {
        logAlipayFailure({
          operation: 'alipay.launch',
          phase: 'launch_from_purchase',
          reasonCode: 'plan_mismatch',
          outcome: purchase.status,
        });
        return { status: 'failed' };
      }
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
          return mapCaughtAlipayError(error, {
            operation: 'alipay.launch',
            phase: 'launch_from_purchase',
          });
        }
        signal?.throwIfAborted();
        continue;
      }

      if (
        purchase.status === 'awaiting_payment' &&
        purchase.link_status !== 'expired' &&
        purchase.alipay_launch_link
      ) {
        return openLaunchLink(purchase, purchase.alipay_launch_link, signal);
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
              return mapCaughtAlipayError(readError, {
                fallbackCode: http.code,
                operation: 'alipay.launch',
                phase: 'refresh_purchase',
              });
            }
            signal?.throwIfAborted();
            if (latest.plan_id && latest.plan_id !== planId) {
              logAlipayFailure({
                operation: 'alipay.launch',
                phase: 'refresh_purchase',
                reasonCode: 'plan_mismatch',
                code: http.code,
                outcome: latest.status,
              });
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
          logCaughtAlipayError({
            error,
            http,
            operation: 'alipay.launch',
            phase: 'refresh_purchase',
          });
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
          return mapCaughtAlipayError(error, {
            operation: 'alipay.launch',
            phase: 'launch_from_purchase',
          });
        }
        signal?.throwIfAborted();
        attempts += 1;
        continue;
      }

      if (reloadQuoteOnClosed && isAlipayClosedForRetry(purchase.status)) {
        return { status: 'quote_expired' };
      }
      if (purchase.status === 'create_unknown' || purchase.support_required) {
        logAlipayFailure({
          operation: 'alipay.launch',
          phase: 'launch_from_purchase',
          reasonCode: purchase.support_required ? 'support_required' : 'create_unknown',
          code: 'ALIPAY_PURCHASE_CONFLICT',
          outcome: purchase.status,
        });
        return failedResult('ALIPAY_PURCHASE_CONFLICT');
      }
      logAlipayFailure({
        operation: 'alipay.launch',
        phase: 'launch_from_purchase',
        reasonCode: classifyNonLaunchablePurchase(purchase),
        code: purchase.reason,
        outcome: purchase.status,
      });
      return { status: 'failed' };
    }
  }

  async function resolveError<T>({
    error,
    operation,
    phase,
    signal,
    handleExisting,
    retryAfterCancel: retryAfterClear,
    onOutcome,
  }: {
    error: unknown;
    operation: AlipayLogOperation;
    phase: AlipayLogPhase;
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
        return onOutcome(
          await mapCaughtAlipayError(fetchError, {
            fallbackCode: http.code,
            operation,
            phase: 'settle_conflict',
          }),
        );
      }
      signal?.throwIfAborted();

      const settled = await settleConflictedPurchase(existing, {
        fallbackCode: http.code,
        signal,
        operation,
      });
      if (settled.kind === 'outcome') return onOutcome(settled.result);
      if (settled.kind === 'retry') {
        if (retryAfterClear) return await retryAfterClear();
        logAlipayFailure({
          operation,
          phase: 'settle_conflict',
          reasonCode: 'retry_unavailable',
          code: http.code,
          status: http.status,
          requestId: http.requestId,
        });
        return onOutcome({ status: 'failed' });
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
          return onOutcome(
            await mapCaughtAlipayError(cancelError, {
              fallbackCode: http.code,
              operation,
              phase: 'cancel_conflict',
            }),
          );
        }
        if (cancelled.status === 'paid') return onOutcome({ status: 'paid' });
        if (isAlipayClosedForRetry(cancelled.status)) return await retryAfterClear();
        if (cancelled.recovery_pending || cancelled.reason === 'payment_verification_pending') {
          return onOutcome(await alreadyActiveResult('payment_verification_pending'));
        }
        const handledCancelled = await handleExisting?.(cancelled);
        if (handledCancelled !== undefined) return handledCancelled;
        logAlipayFailure({
          operation,
          phase: 'cancel_conflict',
          reasonCode: 'conflict_unresolved',
          code: http.code,
          status: http.status,
          requestId: http.requestId,
          outcome: cancelled.status,
        });
        return onOutcome(failedResult(http.code));
      }
      logAlipayFailure({
        operation,
        phase: 'cancel_conflict',
        reasonCode: 'conflict_unresolved',
        code: http.code,
        status: http.status,
        requestId: http.requestId,
        outcome: activePurchase.status,
      });
      return onOutcome(failedResult(http.code));
    }
    logCaughtAlipayError({ error, http, operation, phase });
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
      logAlipayFailure({
        operation: 'alipay.quote',
        phase: 'load_quote',
        reasonCode: 'method_unavailable',
      });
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
        operation: 'alipay.quote',
        phase: 'load_quote',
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

  async function loadPendingPurchaseAttempt(
    planId: string,
    purchaseId: string,
    flowId: string,
    signal: AbortSignal | undefined,
  ): Promise<AlipayLoadQuoteResult> {
    signal?.throwIfAborted();
    if (!cloud.getAlipayPurchase) {
      return loadQuoteAttempt(planId, flowId, signal, true);
    }
    let existing: CloudAlipayPurchase;
    try {
      existing = await cloud.getAlipayPurchase(purchaseId);
    } catch (error) {
      signal?.throwIfAborted();
      const http = readAlipayHttpError(error);
      if (http.status === 404 && http.code === 'ALIPAY_PURCHASE_NOT_FOUND') {
        void cloud.refresh('manual').catch(() => {});
        return loadQuoteAttempt(planId, flowId, signal, true);
      }
      return {
        status: 'outcome',
        result: await mapCaughtAlipayError(error, {
          operation: 'alipay.resume',
          phase: 'resume_purchase',
        }),
      };
    }
    signal?.throwIfAborted();

    const settled = await settleConflictedPurchase(existing, {
      fallbackCode: 'ALIPAY_PURCHASE_CONFLICT',
      signal,
      operation: 'alipay.resume',
    });
    if (settled.kind === 'outcome') {
      return { status: 'outcome', result: settled.result };
    }
    if (settled.kind === 'retry') {
      void cloud.refresh('manual').catch(() => {});
      return loadQuoteAttempt(planId, flowId, signal, true);
    }

    const activePurchase = settled.purchase;
    if (canResumePurchase(activePurchase, planId)) {
      return { status: 'resume', purchase: activePurchase, flowId };
    }
    if (activePurchase.reason === 'contact_required') {
      logAlipayFailure({
        operation: 'alipay.resume',
        phase: 'resume_purchase',
        reasonCode: 'contact_required',
        code: 'ALIPAY_CONTACT_REQUIRED',
        outcome: activePurchase.status,
      });
      return { status: 'outcome', result: { status: 'failed', code: 'ALIPAY_CONTACT_REQUIRED' } };
    }
    logAlipayFailure({
      operation: 'alipay.resume',
      phase: 'resume_purchase',
      reasonCode: activePurchase.support_required
        ? 'support_required'
        : activePurchase.plan_id && activePurchase.plan_id !== planId
          ? 'plan_mismatch'
          : classifyNonLaunchablePurchase(activePurchase),
      code: 'ALIPAY_PURCHASE_CONFLICT',
      outcome: activePurchase.status,
    });
    return { status: 'outcome', result: { status: 'failed', code: 'ALIPAY_PURCHASE_CONFLICT' } };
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
    if (!cloud.createAlipayPurchase) {
      logAlipayFailure({
        operation: 'alipay.purchase',
        phase: 'submit_purchase',
        reasonCode: 'method_unavailable',
      });
      return { status: 'failed' };
    }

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
        operation: 'alipay.purchase',
        phase: 'submit_purchase',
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

  async function checkPurchaseOnReturn({
    purchaseId,
    planId,
    signal,
  }: {
    purchaseId: string;
    planId?: string;
    signal?: AbortSignal;
  }): Promise<AlipayReturnCheckResult> {
    signal?.throwIfAborted();
    const reader = cloud.checkAlipayPurchase ?? cloud.getAlipayPurchase;
    if (!reader) {
      logAlipayFailure({
        operation: 'alipay.return',
        phase: 'check_return',
        reasonCode: 'method_unavailable',
      });
      return { status: 'failed' };
    }

    const maxChecks = RETURN_POLL_DELAYS_MS.length + 1;
    let currentId = purchaseId;
    const visited = new Set<string>([purchaseId]);
    let checks = 0;

    while (checks < maxChecks) {
      signal?.throwIfAborted();
      checks += 1;
      let purchase: CloudAlipayPurchase;
      try {
        purchase = await reader(currentId);
      } catch (error) {
        signal?.throwIfAborted();
        const http = readAlipayHttpError(error);
        if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
          await refreshAccountState();
          signal?.throwIfAborted();
          return { status: 'already_active', reason: http.reason };
        }
        if (isTransientReturnError(http) && checks < maxChecks) {
          await sleep(RETURN_POLL_DELAYS_MS[checks - 1], signal);
          continue;
        }
        logCaughtAlipayError({
          error,
          http,
          operation: 'alipay.return',
          phase: 'check_return',
        });
        return http.code ? { status: 'failed', code: http.code } : { status: 'failed' };
      }

      signal?.throwIfAborted();
      if (planId && purchase.plan_id && purchase.plan_id !== planId) {
        logAlipayFailure({
          operation: 'alipay.return',
          phase: 'check_return',
          reasonCode: 'plan_mismatch',
          outcome: purchase.status,
        });
        return { status: 'failed' };
      }
      if (purchase.status === 'paid') {
        if (!hasActiveEntitlement()) {
          await refreshAccountState();
          signal?.throwIfAborted();
        }
        return { status: 'paid' };
      }

      const replacement = replacementId(purchase);
      const verificationPending = Boolean(
        purchase.recovery_pending || purchase.reason === 'payment_verification_pending',
      );
      if (replacement && !visited.has(replacement)) {
        if (checks < maxChecks) {
          visited.add(replacement);
          currentId = replacement;
          continue;
        }
        await refreshAccountState();
        signal?.throwIfAborted();
        return verificationPending
          ? { status: 'verification_pending', purchase }
          : { status: 'awaiting_payment', purchase };
      }

      if (isAlipayClosedForRetry(purchase.status)) {
        return { status: 'closed' };
      }

      if (
        verificationPending ||
        purchase.status === 'awaiting_payment' ||
        isAlipayInProgressStatus(purchase.status)
      ) {
        if (checks < maxChecks) {
          await sleep(RETURN_POLL_DELAYS_MS[checks - 1], signal);
          continue;
        }
        await refreshAccountState();
        signal?.throwIfAborted();
        return verificationPending
          ? { status: 'verification_pending', purchase }
          : { status: 'awaiting_payment', purchase };
      }

      logAlipayFailure({
        operation: 'alipay.return',
        phase: 'check_return',
        reasonCode: 'unexpected_purchase_status',
        code: purchase.reason,
        outcome: purchase.status,
      });
      return purchase.reason ? { status: 'failed', code: purchase.reason } : { status: 'failed' };
    }

    return { status: 'failed' };
  }

  return {
    loadQuote(
      planId: string,
      { flowId = newFlowId(), signal }: { flowId?: string; signal?: AbortSignal } = {},
    ): Promise<AlipayLoadQuoteResult> {
      return loadQuoteAttempt(planId, flowId, signal, true);
    },
    loadPendingPurchase(
      planId: string,
      purchaseId: string,
      { flowId = newFlowId(), signal }: { flowId?: string; signal?: AbortSignal } = {},
    ): Promise<AlipayLoadQuoteResult> {
      return loadPendingPurchaseAttempt(planId, purchaseId, flowId, signal);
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
    checkPurchaseOnReturn,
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
          return mapCaughtAlipayError(error, {
            operation: 'alipay.resume',
            phase: 'resume_purchase',
          });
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
