import { loggerService } from '@logger';
import { randomUUID } from 'expo-crypto';

import {
  type CloudModule,
  type CloudWechatPayParams,
  type CloudWechatPurchase,
  type CloudWechatQuote,
  getActiveCloudEntitlements,
  isWechatActiveConflictReason,
} from '@/shared/contracts/cloud';
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';

import {
  getNativeWechatPay,
  type NativeWechatPay,
  type WechatPayRequest,
} from '../../../../modules/wechat-pay';

const logger = loggerService.withContext('WechatCheckout');
const WECHAT_CHECKOUT_FAILED = 'WeChat Pay checkout failed';
const CREATE_POLL_DELAYS_MS = [1_000, 2_000, 3_000] as const;
const RETURN_POLL_DELAYS_MS = [1_500, 3_000, 5_000] as const;
const UUID_V4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

type WechatLogOperation =
  | 'wechat.quote'
  | 'wechat.purchase'
  | 'wechat.launch'
  | 'wechat.resume'
  | 'wechat.return';
type WechatLogPhase =
  | 'load_quote'
  | 'submit_purchase'
  | 'resume_purchase'
  | 'launch_from_purchase'
  | 'refresh_purchase'
  | 'invoke_sdk'
  | 'settle_conflict'
  | 'cancel_conflict'
  | 'check_return';

function classifyNonLaunchablePurchase(purchase: CloudWechatPurchase) {
  if (purchase.status !== 'awaiting_payment') return 'status_not_launchable' as const;
  if (!purchase.wechat_pay_params) return 'missing_pay_params' as const;
  if (purchase.params_status === 'expired') return 'params_expired' as const;
  if (purchase.params_status === 'unavailable') return 'params_unavailable' as const;
  return 'not_launchable' as const;
}

function logWechatFailure({
  operation,
  phase,
  reasonCode,
  code,
  status,
  requestId,
  outcome,
}: {
  operation: WechatLogOperation;
  phase: WechatLogPhase;
  reasonCode: string;
  code?: string;
  status?: number;
  requestId?: string;
  outcome?: string;
}): void {
  const safeCode = diagnosticIdentifier(code);
  const safeRequestId = diagnosticIdentifier(requestId);
  const safeOutcome = diagnosticIdentifier(outcome);
  logger.warn(WECHAT_CHECKOUT_FAILED, {
    serviceName: 'WechatCheckout',
    operation,
    phase,
    reasonCode,
    ...(safeCode && { code: safeCode }),
    ...(typeof status === 'number' && Number.isFinite(status) && { status }),
    ...(safeRequestId && { requestId: safeRequestId }),
    ...(safeOutcome && { outcome: safeOutcome }),
  });
}

function logCaughtWechatError({
  error,
  http,
  fallbackCode,
  operation,
  phase,
}: {
  error: unknown;
  http: ReturnType<typeof readWechatHttpError>;
  fallbackCode?: string;
  operation: WechatLogOperation;
  phase: WechatLogPhase;
}): void {
  if (error instanceof Error && error.name === 'ZodError') return;
  logWechatFailure({
    operation,
    phase,
    reasonCode: http.status !== undefined ? 'http_error' : 'unexpected_error',
    code: http.code ?? fallbackCode,
    status: http.status,
    requestId: http.requestId,
  });
}

type WechatCloud = Pick<
  CloudModule,
  | 'getWechatQuote'
  | 'createWechatPurchase'
  | 'getWechatPurchase'
  | 'checkWechatPurchase'
  | 'refreshWechatPurchase'
  | 'cancelWechatPurchase'
  | 'refresh'
  | 'refreshProvider'
> &
  Partial<Pick<CloudModule, 'getState'>>;

export type WechatLaunchResult = Readonly<
  | { status: 'opened'; purchase: CloudWechatPurchase }
  | { status: 'sdk_succeeded'; purchase: CloudWechatPurchase }
  | { status: 'resume'; purchase: CloudWechatPurchase }
  | { status: 'cancelled' }
  | { status: 'agreements_required' }
  | { status: 'quote_expired' }
  | { status: 'wechat_not_installed' }
  | { status: 'already_active'; reason?: string }
  | { status: 'paid' }
  | { status: 'failed'; code?: string }
>;

export type WechatReturnCheckResult = Readonly<
  | { status: 'paid' }
  | { status: 'already_active'; reason?: string }
  | { status: 'awaiting_payment'; purchase: CloudWechatPurchase }
  | { status: 'verification_pending'; purchase: CloudWechatPurchase }
  | { status: 'closed' }
  | { status: 'failed'; code?: string }
>;

export type WechatLoadQuoteResult = Readonly<
  | { status: 'quote'; quote: CloudWechatQuote; flowId: string }
  | { status: 'agreements_unavailable'; quote: CloudWechatQuote; flowId: string }
  | { status: 'resume'; purchase: CloudWechatPurchase; flowId: string }
  | { status: 'outcome'; result: WechatLaunchResult }
>;

function isHttpsUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function hasValidWechatAgreements(quote: CloudWechatQuote): boolean {
  const agreements = quote.agreement_documents;
  return isHttpsUrl(agreements?.service_terms_url) && isHttpsUrl(agreements?.renewal_terms_url);
}

function isWechatTerminalStatus(status: string): boolean {
  return ['paid', 'closed', 'superseded', 'create_rejected'].includes(status);
}

function isWechatInProgressStatus(status: string): boolean {
  return ['reserved', 'creating', 'create_unknown', 'awaiting_customer'].includes(status);
}

function isWechatClosedForRetry(status: string): boolean {
  return status === 'closed' || status === 'create_rejected';
}

function shouldCheckConflictedPurchase(purchase: CloudWechatPurchase): boolean {
  return (
    purchase.status === 'create_unknown' ||
    purchase.status === 'creating' ||
    (purchase.status === 'awaiting_customer' && !purchase.can_cancel)
  );
}

function failedResult(code?: string): WechatLaunchResult {
  return code ? { status: 'failed', code } : { status: 'failed' };
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export function readWechatHttpError(error: unknown) {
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

function replacementId(purchase: CloudWechatPurchase): string | undefined {
  return purchase.replacement_id === purchase.purchase_id ? undefined : purchase.replacement_id;
}

function isTransientReturnError(http: ReturnType<typeof readWechatHttpError>): boolean {
  return (
    http.code === 'NETWORK_ERROR' ||
    http.code === 'REQUEST_TIMEOUT' ||
    (http.status !== undefined && http.status >= 500)
  );
}

function isPurchaseConflict(http: ReturnType<typeof readWechatHttpError>): boolean {
  return http.status === 409 && http.code === 'WECHAT_PURCHASE_CONFLICT';
}

function toWechatPayRequest(params: CloudWechatPayParams): WechatPayRequest {
  return {
    appId: params.app_id,
    partnerId: params.partner_id,
    prepayId: params.prepay_id,
    packageValue: params.package_value,
    nonceStr: params.nonce_str,
    timeStamp: params.timestamp,
    sign: params.sign,
  };
}

export function createWechatCheckoutController({
  cloud,
  getNativeWechatPay: resolveNativeWechatPay = getNativeWechatPay,
  markReturnPending,
  clearReturnPending,
  sleep = sleepUntilDelay,
  generateFlowId = randomUUID,
}: {
  cloud: WechatCloud;
  getNativeWechatPay?: () => NativeWechatPay | null;
  markReturnPending?: (purchase: CloudWechatPurchase) => unknown;
  clearReturnPending?: (token?: unknown) => void;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  generateFlowId?: () => string;
}) {
  function newFlowId(): string {
    const flowId = generateFlowId().toLowerCase();
    if (flowId.length !== 36 || !UUID_V4.test(flowId))
      throw new Error('Expected a UUIDv4 for WeChat Pay checkout');
    return flowId;
  }

  function hasActiveEntitlement(): boolean {
    return Boolean(cloud.getState && getActiveCloudEntitlements(cloud.getState()).length > 0);
  }

  async function refreshAccountState(): Promise<void> {
    await (cloud.refreshProvider?.() ?? cloud.refresh('manual')).catch(() => {});
  }

  async function alreadyActiveResult(reason?: string): Promise<WechatLaunchResult> {
    await refreshAccountState();
    return { status: 'already_active', reason };
  }

  async function invokeWechatPay(
    purchase: CloudWechatPurchase,
    params: CloudWechatPayParams,
    signal?: AbortSignal,
  ): Promise<WechatLaunchResult> {
    signal?.throwIfAborted();
    const native = resolveNativeWechatPay();
    if (!native) {
      logWechatFailure({
        operation: 'wechat.launch',
        phase: 'invoke_sdk',
        reasonCode: 'sdk_unavailable',
        code: 'WECHAT_SDK_UNAVAILABLE',
      });
      return { status: 'failed', code: 'WECHAT_SDK_UNAVAILABLE' };
    }

    const pendingToken = markReturnPending?.(purchase);
    try {
      const sdkResult = await native.pay(toWechatPayRequest(params));
      signal?.throwIfAborted();
      switch (sdkResult.status) {
        case 'ok':
          return { status: 'sdk_succeeded', purchase };
        case 'returned_without_callback':
          return { status: 'opened', purchase };
        case 'cancelled':
          clearReturnPending?.(pendingToken);
          return { status: 'cancelled' };
        case 'not_installed':
          clearReturnPending?.(pendingToken);
          logWechatFailure({
            operation: 'wechat.launch',
            phase: 'invoke_sdk',
            reasonCode: 'app_unavailable',
          });
          return { status: 'wechat_not_installed' };
        case 'failed':
          clearReturnPending?.(pendingToken);
          logWechatFailure({
            operation: 'wechat.launch',
            phase: 'invoke_sdk',
            reasonCode: 'sdk_failed',
            code: 'WECHAT_LAUNCH_FAILED',
            ...(typeof sdkResult.errCode === 'number' && {
              outcome:
                sdkResult.errCode < 0
                  ? `err_neg_${Math.abs(sdkResult.errCode)}`
                  : `err_${sdkResult.errCode}`,
            }),
          });
          return { status: 'failed', code: 'WECHAT_LAUNCH_FAILED' };
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      clearReturnPending?.(pendingToken);
      logWechatFailure({
        operation: 'wechat.launch',
        phase: 'invoke_sdk',
        reasonCode: 'sdk_rejected',
        code: 'WECHAT_LAUNCH_FAILED',
      });
      return { status: 'failed', code: 'WECHAT_LAUNCH_FAILED' };
    }
  }

  function canResumePurchase(purchase: CloudWechatPurchase, planId: string): boolean {
    return (
      purchase.plan_id === planId &&
      purchase.status === 'awaiting_payment' &&
      purchase.first_cycle_amount_fen !== undefined &&
      !purchase.recovery_pending &&
      purchase.reason !== 'payment_verification_pending' &&
      (Boolean(purchase.wechat_pay_params && purchase.params_status !== 'expired') ||
        Boolean(purchase.can_refresh && cloud.refreshWechatPurchase))
    );
  }

  async function mapCaughtWechatError(
    error: unknown,
    {
      fallbackCode,
      operation,
      phase,
    }: { fallbackCode?: string; operation: WechatLogOperation; phase: WechatLogPhase },
  ): Promise<WechatLaunchResult> {
    const http = readWechatHttpError(error);
    if (isPurchaseConflict(http) && isWechatActiveConflictReason(http.reason)) {
      return alreadyActiveResult(http.reason);
    }
    logCaughtWechatError({ error, http, fallbackCode, operation, phase });
    return failedResult(http.code ?? fallbackCode);
  }

  async function settleConflictedPurchase(
    initialPurchase: CloudWechatPurchase,
    {
      fallbackCode,
      signal,
      operation,
    }: { fallbackCode?: string; signal?: AbortSignal; operation: WechatLogOperation },
  ): Promise<
    | { kind: 'outcome'; result: WechatLaunchResult }
    | { kind: 'retry' }
    | { kind: 'active'; purchase: CloudWechatPurchase }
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
      if (replacement && !visited.has(replacement) && cloud.getWechatPurchase) {
        visited.add(replacement);
        try {
          purchase = await cloud.getWechatPurchase(replacement);
        } catch (error) {
          signal?.throwIfAborted();
          return {
            kind: 'outcome',
            result: await mapCaughtWechatError(error, {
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
        cloud.checkWechatPurchase &&
        !checked.has(purchase.purchase_id) &&
        shouldCheckConflictedPurchase(purchase)
      ) {
        checked.add(purchase.purchase_id);
        try {
          purchase = await cloud.checkWechatPurchase(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          return {
            kind: 'outcome',
            result: await mapCaughtWechatError(error, {
              fallbackCode,
              operation,
              phase: 'settle_conflict',
            }),
          };
        }
        signal?.throwIfAborted();
        continue;
      }

      if (isWechatClosedForRetry(purchase.status)) {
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
    initialPurchase: CloudWechatPurchase,
    {
      planId,
      signal,
      reloadQuoteOnClosed = false,
    }: { planId: string; signal?: AbortSignal; reloadQuoteOnClosed?: boolean },
  ): Promise<WechatLaunchResult> {
    let purchase = initialPurchase;
    const visited = new Set<string>([purchase.purchase_id]);
    let refreshed = false;
    let attempts = 0;

    while (true) {
      signal?.throwIfAborted();
      if (purchase.plan_id && purchase.plan_id !== planId) {
        logWechatFailure({
          operation: 'wechat.launch',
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
      if (replacement && !visited.has(replacement) && cloud.getWechatPurchase) {
        visited.add(replacement);
        try {
          purchase = await cloud.getWechatPurchase(replacement);
        } catch (error) {
          signal?.throwIfAborted();
          return mapCaughtWechatError(error, {
            operation: 'wechat.launch',
            phase: 'launch_from_purchase',
          });
        }
        signal?.throwIfAborted();
        continue;
      }

      if (
        purchase.status === 'awaiting_payment' &&
        purchase.params_status !== 'expired' &&
        purchase.wechat_pay_params
      ) {
        return invokeWechatPay(purchase, purchase.wechat_pay_params, signal);
      }

      if (
        !refreshed &&
        purchase.can_refresh &&
        cloud.refreshWechatPurchase &&
        (purchase.status === 'awaiting_payment' || isWechatTerminalStatus(purchase.status))
      ) {
        refreshed = true;
        try {
          purchase = await cloud.refreshWechatPurchase(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          const http = readWechatHttpError(error);
          if (isPurchaseConflict(http) && isWechatActiveConflictReason(http.reason)) {
            return alreadyActiveResult(http.reason);
          }
          if (http.status === 409 && http.code === 'WECHAT_QUOTE_EXPIRED') {
            return { status: 'quote_expired' };
          }
          const latestReader = cloud.checkWechatPurchase ?? cloud.getWechatPurchase;
          if (
            http.status === 409 &&
            http.code === 'WECHAT_PURCHASE_NOT_REFRESHABLE' &&
            latestReader
          ) {
            let latest: CloudWechatPurchase;
            try {
              latest = await latestReader(purchase.purchase_id);
            } catch (readError) {
              signal?.throwIfAborted();
              return mapCaughtWechatError(readError, {
                fallbackCode: http.code,
                operation: 'wechat.launch',
                phase: 'refresh_purchase',
              });
            }
            signal?.throwIfAborted();
            if (latest.plan_id && latest.plan_id !== planId) {
              logWechatFailure({
                operation: 'wechat.launch',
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
            if (reloadQuoteOnClosed && isWechatClosedForRetry(latest.status)) {
              return { status: 'quote_expired' };
            }
            const latestReplacement = replacementId(latest);
            if (
              (latestReplacement && !visited.has(latestReplacement) && cloud.getWechatPurchase) ||
              (latest.status === 'awaiting_payment' &&
                latest.params_status !== 'expired' &&
                latest.wechat_pay_params)
            ) {
              purchase = latest;
              continue;
            }
          }
          logCaughtWechatError({
            error,
            http,
            operation: 'wechat.launch',
            phase: 'refresh_purchase',
          });
          return failedResult(http.code);
        }
        signal?.throwIfAborted();
        continue;
      }

      const pollReader =
        purchase.status === 'create_unknown' && cloud.checkWechatPurchase
          ? cloud.checkWechatPurchase
          : cloud.getWechatPurchase;
      if (
        isWechatInProgressStatus(purchase.status) &&
        attempts < CREATE_POLL_DELAYS_MS.length &&
        pollReader
      ) {
        await sleep(CREATE_POLL_DELAYS_MS[attempts], signal);
        signal?.throwIfAborted();
        try {
          purchase = await pollReader(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          return mapCaughtWechatError(error, {
            operation: 'wechat.launch',
            phase: 'launch_from_purchase',
          });
        }
        signal?.throwIfAborted();
        attempts += 1;
        continue;
      }

      if (reloadQuoteOnClosed && isWechatClosedForRetry(purchase.status)) {
        return { status: 'quote_expired' };
      }
      if (purchase.status === 'create_unknown' || purchase.support_required) {
        logWechatFailure({
          operation: 'wechat.launch',
          phase: 'launch_from_purchase',
          reasonCode: purchase.support_required ? 'support_required' : 'create_unknown',
          code: 'WECHAT_PURCHASE_CONFLICT',
          outcome: purchase.status,
        });
        return failedResult('WECHAT_PURCHASE_CONFLICT');
      }
      logWechatFailure({
        operation: 'wechat.launch',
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
    operation: WechatLogOperation;
    phase: WechatLogPhase;
    signal?: AbortSignal;
    handleExisting?: (existing: CloudWechatPurchase) => Promise<T | undefined>;
    retryAfterCancel?: () => Promise<T>;
    onOutcome: (result: WechatLaunchResult) => T;
  }): Promise<T> {
    const http = readWechatHttpError(error);
    if (http.status === 409 && http.code === 'WECHAT_QUOTE_EXPIRED') {
      return onOutcome({ status: 'quote_expired' });
    }
    if (isPurchaseConflict(http) && isWechatActiveConflictReason(http.reason)) {
      return onOutcome(await alreadyActiveResult(http.reason));
    }
    if (isPurchaseConflict(http) && http.purchaseId && cloud.getWechatPurchase) {
      let existing: CloudWechatPurchase;
      try {
        existing = await cloud.getWechatPurchase(http.purchaseId);
      } catch (fetchError) {
        signal?.throwIfAborted();
        return onOutcome(
          await mapCaughtWechatError(fetchError, {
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
        logWechatFailure({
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

      if (activePurchase.can_cancel && cloud.cancelWechatPurchase && retryAfterClear) {
        let cancelled: CloudWechatPurchase;
        try {
          cancelled = await cloud.cancelWechatPurchase(activePurchase.purchase_id);
          signal?.throwIfAborted();
        } catch (cancelError) {
          signal?.throwIfAborted();
          return onOutcome(
            await mapCaughtWechatError(cancelError, {
              fallbackCode: http.code,
              operation,
              phase: 'cancel_conflict',
            }),
          );
        }
        if (cancelled.status === 'paid') return onOutcome({ status: 'paid' });
        if (isWechatClosedForRetry(cancelled.status)) return await retryAfterClear();
        if (cancelled.recovery_pending || cancelled.reason === 'payment_verification_pending') {
          return onOutcome(await alreadyActiveResult('payment_verification_pending'));
        }
        const handledCancelled = await handleExisting?.(cancelled);
        if (handledCancelled !== undefined) return handledCancelled;
        logWechatFailure({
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
      logWechatFailure({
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
    logCaughtWechatError({ error, http, operation, phase });
    return onOutcome(failedResult(http.code));
  }

  async function loadQuoteAttempt(
    planId: string,
    flowId: string,
    signal: AbortSignal | undefined,
    allowCancelRetry: boolean,
  ): Promise<WechatLoadQuoteResult> {
    signal?.throwIfAborted();
    if (!cloud.getWechatQuote) {
      logWechatFailure({
        operation: 'wechat.quote',
        phase: 'load_quote',
        reasonCode: 'method_unavailable',
      });
      return { status: 'outcome', result: { status: 'failed' } };
    }
    try {
      const quote = await cloud.getWechatQuote(planId, flowId);
      signal?.throwIfAborted();
      return {
        status: hasValidWechatAgreements(quote) ? 'quote' : 'agreements_unavailable',
        quote,
        flowId,
      };
    } catch (error) {
      signal?.throwIfAborted();
      return resolveError({
        error,
        operation: 'wechat.quote',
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

  async function submitPurchaseAttempt(
    {
      planId,
      quote,
      flowId,
      agreementsAccepted,
      signal,
    }: {
      planId: string;
      quote: CloudWechatQuote;
      flowId?: string;
      agreementsAccepted: boolean;
      signal?: AbortSignal;
    },
    allowCancelRetry: boolean,
  ): Promise<WechatLaunchResult> {
    if (!agreementsAccepted || !hasValidWechatAgreements(quote)) {
      return { status: 'agreements_required' };
    }
    signal?.throwIfAborted();
    if (!cloud.createWechatPurchase) {
      logWechatFailure({
        operation: 'wechat.purchase',
        phase: 'submit_purchase',
        reasonCode: 'method_unavailable',
      });
      return { status: 'failed' };
    }

    try {
      const purchase = await cloud.createWechatPurchase({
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
        operation: 'wechat.purchase',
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
  }): Promise<WechatReturnCheckResult> {
    signal?.throwIfAborted();
    const reader = cloud.checkWechatPurchase ?? cloud.getWechatPurchase;
    if (!reader) {
      logWechatFailure({
        operation: 'wechat.return',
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
      let purchase: CloudWechatPurchase;
      try {
        purchase = await reader(currentId);
      } catch (error) {
        signal?.throwIfAborted();
        const http = readWechatHttpError(error);
        if (isPurchaseConflict(http) && isWechatActiveConflictReason(http.reason)) {
          await refreshAccountState();
          signal?.throwIfAborted();
          return { status: 'already_active', reason: http.reason };
        }
        if (isTransientReturnError(http) && checks < maxChecks) {
          await sleep(RETURN_POLL_DELAYS_MS[checks - 1], signal);
          continue;
        }
        logCaughtWechatError({
          error,
          http,
          operation: 'wechat.return',
          phase: 'check_return',
        });
        return http.code ? { status: 'failed', code: http.code } : { status: 'failed' };
      }

      signal?.throwIfAborted();
      if (planId && purchase.plan_id && purchase.plan_id !== planId) {
        logWechatFailure({
          operation: 'wechat.return',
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

      if (isWechatClosedForRetry(purchase.status)) {
        return { status: 'closed' };
      }

      if (
        verificationPending ||
        purchase.status === 'awaiting_payment' ||
        isWechatInProgressStatus(purchase.status)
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

      logWechatFailure({
        operation: 'wechat.return',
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
    ): Promise<WechatLoadQuoteResult> {
      return loadQuoteAttempt(planId, flowId, signal, true);
    },
    submitPurchase(params: {
      planId: string;
      quote: CloudWechatQuote;
      flowId?: string;
      agreementsAccepted: boolean;
      signal?: AbortSignal;
    }): Promise<WechatLaunchResult> {
      return submitPurchaseAttempt(params, true);
    },
    checkPurchaseOnReturn,
    async resumePurchase(params: {
      planId: string;
      purchase: CloudWechatPurchase;
      signal?: AbortSignal;
    }): Promise<WechatLaunchResult> {
      const { planId, purchase, signal } = params;
      signal?.throwIfAborted();
      let latestPurchase = purchase;
      if (cloud.getWechatPurchase) {
        try {
          latestPurchase = await cloud.getWechatPurchase(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          return mapCaughtWechatError(error, {
            operation: 'wechat.resume',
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
