import { loggerService } from '@logger';
import { randomUUID } from 'expo-crypto';

import type { openAlipayAppUrl } from '@/frontend/utils/openExternalUrl';
import {
  type CloudAlipayPurchase,
  type CloudAlipayQuote,
  type CloudWechatPurchase,
  type CloudWechatQuote,
  getActiveCloudEntitlements,
  isAlipayActiveConflictReason,
} from '@/shared/contracts/cloud';
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';

import type { NativeWechatPay } from '../../../../modules/wechat-pay';
import {
  createAlipayCheckoutDriver,
  createWechatCheckoutDriver,
  type DomesticCheckoutCloud,
  type DomesticCheckoutDriver,
  type DomesticCheckoutLogFailure,
  type DomesticCheckoutPurchase,
  type DomesticCheckoutQuote,
  type DomesticLaunchResult,
  type DomesticLogPhase,
  type DomesticNotInstalledStatus,
} from './domesticCheckoutRegistry';

export type { DomesticLaunchResult } from './domesticCheckoutRegistry';

const CREATE_POLL_DELAYS_MS = [1_000, 2_000, 3_000] as const;
const RETURN_POLL_DELAYS_MS = [1_500, 3_000, 5_000] as const;
const UUID_V4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

export type DomesticReturnCheckResult<
  TPurchase extends DomesticCheckoutPurchase = DomesticCheckoutPurchase,
> = Readonly<
  | { status: 'paid' }
  | { status: 'already_active'; reason?: string }
  | { status: 'awaiting_payment'; purchase: TPurchase }
  | { status: 'verification_pending'; purchase: TPurchase }
  | { status: 'closed' }
  | { status: 'failed'; code?: string }
>;

export type DomesticLoadQuoteResult<
  TQuote extends DomesticCheckoutQuote = DomesticCheckoutQuote,
  TPurchase extends DomesticCheckoutPurchase = DomesticCheckoutPurchase,
  TNotInstalled extends DomesticNotInstalledStatus = DomesticNotInstalledStatus,
> = Readonly<
  | { status: 'quote'; quote: TQuote; flowId: string }
  | { status: 'agreements_unavailable'; quote: TQuote; flowId: string }
  | { status: 'resume'; purchase: TPurchase; flowId: string }
  | { status: 'outcome'; result: DomesticLaunchResult<TPurchase, TNotInstalled> }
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

export function hasValidDomesticAgreements(quote: DomesticCheckoutQuote): boolean {
  const agreements = quote.agreement_documents;
  return isHttpsUrl(agreements?.service_terms_url) && isHttpsUrl(agreements?.renewal_terms_url);
}

function isTerminalStatus(status: string): boolean {
  return ['paid', 'closed', 'superseded', 'create_rejected'].includes(status);
}

function isInProgressStatus(status: string): boolean {
  return ['reserved', 'creating', 'create_unknown', 'awaiting_customer'].includes(status);
}

function isClosedForRetry(status: string): boolean {
  return status === 'closed' || status === 'create_rejected';
}

function shouldCheckConflictedPurchase(purchase: DomesticCheckoutPurchase): boolean {
  return (
    purchase.status === 'create_unknown' ||
    purchase.status === 'creating' ||
    (purchase.status === 'awaiting_customer' && !purchase.can_cancel)
  );
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export function readDomesticHttpError(error: unknown) {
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

function replacementId(purchase: DomesticCheckoutPurchase): string | undefined {
  return purchase.replacement_id === purchase.purchase_id ? undefined : purchase.replacement_id;
}

function isTransientReturnError(http: ReturnType<typeof readDomesticHttpError>): boolean {
  return (
    http.code === 'NETWORK_ERROR' ||
    http.code === 'REQUEST_TIMEOUT' ||
    (http.status !== undefined && http.status >= 500)
  );
}

export function createDomesticCheckoutController<
  TQuote extends DomesticCheckoutQuote = DomesticCheckoutQuote,
  TPurchase extends DomesticCheckoutPurchase = DomesticCheckoutPurchase,
  TNotInstalled extends DomesticNotInstalledStatus = DomesticNotInstalledStatus,
>({
  driver,
  cloud,
  markReturnPending,
  clearReturnPending,
  sleep = sleepUntilDelay,
  generateFlowId = randomUUID,
}: {
  driver: DomesticCheckoutDriver<TQuote, TPurchase, TNotInstalled>;
  cloud: DomesticCheckoutCloud;
  markReturnPending?: (purchase: TPurchase) => unknown;
  clearReturnPending?: (token?: unknown) => void;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  generateFlowId?: () => string;
}) {
  const logger = loggerService.withContext(driver.serviceName);
  const endpoints = driver.getEndpoints(cloud);
  const opQuote = `${driver.operationPrefix}.quote`;
  const opPurchase = `${driver.operationPrefix}.purchase`;
  const opLaunch = `${driver.operationPrefix}.launch`;
  const opResume = `${driver.operationPrefix}.resume`;
  const opReturn = `${driver.operationPrefix}.return`;

  const logFailure: DomesticCheckoutLogFailure = ({
    operation,
    phase,
    reasonCode,
    code,
    status,
    requestId,
    outcome,
  }) => {
    const safeCode = diagnosticIdentifier(code);
    const safeRequestId = diagnosticIdentifier(requestId);
    const safeOutcome = diagnosticIdentifier(outcome);
    logger.warn(driver.logFailedMessage, {
      serviceName: driver.serviceName,
      operation,
      phase,
      reasonCode,
      ...(safeCode && { code: safeCode }),
      ...(typeof status === 'number' && { status }),
      ...(safeRequestId && { requestId: safeRequestId }),
      ...(safeOutcome && { outcome: safeOutcome }),
    });
  };

  function logCaughtError({
    error,
    http,
    fallbackCode,
    operation,
    phase,
  }: {
    error: unknown;
    http: ReturnType<typeof readDomesticHttpError>;
    fallbackCode?: string;
    operation: string;
    phase: DomesticLogPhase;
  }): void {
    if (error instanceof Error && error.name === 'ZodError') return;
    logFailure({
      operation,
      phase,
      reasonCode: http.status !== undefined ? 'http_error' : 'unexpected_error',
      code: http.code ?? fallbackCode,
      status: http.status,
      requestId: http.requestId,
    });
  }

  function failedResult(code?: string): DomesticLaunchResult<TPurchase, TNotInstalled> {
    return code ? { status: 'failed', code } : { status: 'failed' };
  }

  function isPurchaseConflict(http: ReturnType<typeof readDomesticHttpError>): boolean {
    return http.status === 409 && http.code === driver.errorCodes.purchaseConflict;
  }

  function newFlowId(): string {
    const flowId = generateFlowId().toLowerCase();
    if (flowId.length !== 36 || !UUID_V4.test(flowId))
      throw new Error(`Expected a UUIDv4 for ${driver.uuidErrorLabel} checkout`);
    return flowId;
  }

  function hasActiveEntitlement(): boolean {
    return Boolean(cloud.getState && getActiveCloudEntitlements(cloud.getState()).length > 0);
  }

  async function refreshAccountState(): Promise<void> {
    await (cloud.refreshProvider?.() ?? cloud.refresh('manual')).catch(() => {});
  }

  async function alreadyActiveResult(
    reason?: string,
  ): Promise<DomesticLaunchResult<TPurchase, TNotInstalled>> {
    await refreshAccountState();
    return { status: 'already_active', reason };
  }

  function canResumePurchase(purchase: TPurchase, planId: string): boolean {
    return (
      purchase.plan_id === planId &&
      purchase.status === 'awaiting_payment' &&
      purchase.first_cycle_amount_fen !== undefined &&
      !purchase.recovery_pending &&
      purchase.reason !== 'payment_verification_pending' &&
      (driver.hasLaunchablePayload(purchase) ||
        Boolean(purchase.can_refresh && endpoints.refreshPurchase))
    );
  }

  async function mapCaughtError(
    error: unknown,
    {
      fallbackCode,
      operation,
      phase,
    }: { fallbackCode?: string; operation: string; phase: DomesticLogPhase },
  ): Promise<DomesticLaunchResult<TPurchase, TNotInstalled>> {
    const http = readDomesticHttpError(error);
    if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
      return alreadyActiveResult(http.reason);
    }
    logCaughtError({ error, http, fallbackCode, operation, phase });
    return failedResult(http.code ?? fallbackCode);
  }

  async function settleConflictedPurchase(
    initialPurchase: TPurchase,
    {
      fallbackCode,
      signal,
      operation,
    }: { fallbackCode?: string; signal?: AbortSignal; operation: string },
  ): Promise<
    | { kind: 'outcome'; result: DomesticLaunchResult<TPurchase, TNotInstalled> }
    | { kind: 'retry' }
    | { kind: 'active'; purchase: TPurchase }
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
      if (replacement && !visited.has(replacement) && endpoints.getPurchase) {
        visited.add(replacement);
        try {
          purchase = await endpoints.getPurchase(replacement);
        } catch (error) {
          signal?.throwIfAborted();
          return {
            kind: 'outcome',
            result: await mapCaughtError(error, {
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
        endpoints.checkPurchase &&
        !checked.has(purchase.purchase_id) &&
        shouldCheckConflictedPurchase(purchase)
      ) {
        checked.add(purchase.purchase_id);
        try {
          purchase = await endpoints.checkPurchase(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          return {
            kind: 'outcome',
            result: await mapCaughtError(error, {
              fallbackCode,
              operation,
              phase: 'settle_conflict',
            }),
          };
        }
        signal?.throwIfAborted();
        continue;
      }

      if (isClosedForRetry(purchase.status)) {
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
    initialPurchase: TPurchase,
    {
      planId,
      signal,
      reloadQuoteOnClosed = false,
    }: { planId: string; signal?: AbortSignal; reloadQuoteOnClosed?: boolean },
  ): Promise<DomesticLaunchResult<TPurchase, TNotInstalled>> {
    let purchase = initialPurchase;
    const visited = new Set<string>([purchase.purchase_id]);
    let refreshed = false;
    let attempts = 0;

    while (true) {
      signal?.throwIfAborted();
      if (purchase.plan_id && purchase.plan_id !== planId) {
        logFailure({
          operation: opLaunch,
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
      if (replacement && !visited.has(replacement) && endpoints.getPurchase) {
        visited.add(replacement);
        try {
          purchase = await endpoints.getPurchase(replacement);
        } catch (error) {
          signal?.throwIfAborted();
          return mapCaughtError(error, {
            operation: opLaunch,
            phase: 'launch_from_purchase',
          });
        }
        signal?.throwIfAborted();
        continue;
      }

      if (driver.hasLaunchablePayload(purchase)) {
        return driver.triggerLaunch({
          purchase,
          signal,
          markReturnPending,
          clearReturnPending,
          logFailure,
        });
      }

      if (
        !refreshed &&
        purchase.can_refresh &&
        endpoints.refreshPurchase &&
        (purchase.status === 'awaiting_payment' || isTerminalStatus(purchase.status))
      ) {
        refreshed = true;
        try {
          purchase = await endpoints.refreshPurchase(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          const http = readDomesticHttpError(error);
          if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
            return alreadyActiveResult(http.reason);
          }
          if (http.status === 409 && http.code === driver.errorCodes.quoteExpired) {
            return { status: 'quote_expired' };
          }
          const latestReader = endpoints.checkPurchase ?? endpoints.getPurchase;
          if (
            http.status === 409 &&
            http.code === driver.errorCodes.purchaseNotRefreshable &&
            latestReader
          ) {
            let latest: TPurchase;
            try {
              latest = await latestReader(purchase.purchase_id);
            } catch (readError) {
              signal?.throwIfAborted();
              return mapCaughtError(readError, {
                fallbackCode: http.code,
                operation: opLaunch,
                phase: 'refresh_purchase',
              });
            }
            signal?.throwIfAborted();
            if (latest.plan_id && latest.plan_id !== planId) {
              logFailure({
                operation: opLaunch,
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
            if (reloadQuoteOnClosed && isClosedForRetry(latest.status)) {
              return { status: 'quote_expired' };
            }
            const latestReplacement = replacementId(latest);
            if (
              (latestReplacement && !visited.has(latestReplacement) && endpoints.getPurchase) ||
              driver.hasLaunchablePayload(latest)
            ) {
              purchase = latest;
              continue;
            }
          }
          logCaughtError({
            error,
            http,
            operation: opLaunch,
            phase: 'refresh_purchase',
          });
          return failedResult(http.code);
        }
        signal?.throwIfAborted();
        continue;
      }

      const pollReader =
        purchase.status === 'create_unknown' && endpoints.checkPurchase
          ? endpoints.checkPurchase
          : endpoints.getPurchase;
      if (
        isInProgressStatus(purchase.status) &&
        attempts < CREATE_POLL_DELAYS_MS.length &&
        pollReader
      ) {
        await sleep(CREATE_POLL_DELAYS_MS[attempts], signal);
        signal?.throwIfAborted();
        try {
          purchase = await pollReader(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          return mapCaughtError(error, {
            operation: opLaunch,
            phase: 'launch_from_purchase',
          });
        }
        signal?.throwIfAborted();
        attempts += 1;
        continue;
      }

      if (reloadQuoteOnClosed && isClosedForRetry(purchase.status)) {
        return { status: 'quote_expired' };
      }
      if (purchase.status === 'create_unknown' || purchase.support_required) {
        logFailure({
          operation: opLaunch,
          phase: 'launch_from_purchase',
          reasonCode: purchase.support_required ? 'support_required' : 'create_unknown',
          code: driver.errorCodes.purchaseConflict,
          outcome: purchase.status,
        });
        return failedResult(driver.errorCodes.purchaseConflict);
      }
      logFailure({
        operation: opLaunch,
        phase: 'launch_from_purchase',
        reasonCode: driver.classifyNonLaunchablePurchase(purchase),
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
    operation: string;
    phase: DomesticLogPhase;
    signal?: AbortSignal;
    handleExisting?: (existing: TPurchase) => Promise<T | undefined>;
    retryAfterCancel?: () => Promise<T>;
    onOutcome: (result: DomesticLaunchResult<TPurchase, TNotInstalled>) => T;
  }): Promise<T> {
    const http = readDomesticHttpError(error);
    if (http.status === 409 && http.code === driver.errorCodes.quoteExpired) {
      return onOutcome({ status: 'quote_expired' });
    }
    if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
      return onOutcome(await alreadyActiveResult(http.reason));
    }
    if (isPurchaseConflict(http) && http.purchaseId && endpoints.getPurchase) {
      let existing: TPurchase;
      try {
        existing = await endpoints.getPurchase(http.purchaseId);
      } catch (fetchError) {
        signal?.throwIfAborted();
        return onOutcome(
          await mapCaughtError(fetchError, {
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
        logFailure({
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

      if (activePurchase.can_cancel && endpoints.cancelPurchase && retryAfterClear) {
        let cancelled: TPurchase;
        try {
          cancelled = await endpoints.cancelPurchase(activePurchase.purchase_id);
          signal?.throwIfAborted();
        } catch (cancelError) {
          signal?.throwIfAborted();
          return onOutcome(
            await mapCaughtError(cancelError, {
              fallbackCode: http.code,
              operation,
              phase: 'cancel_conflict',
            }),
          );
        }
        if (cancelled.status === 'paid') return onOutcome({ status: 'paid' });
        if (isClosedForRetry(cancelled.status)) return await retryAfterClear();
        if (cancelled.recovery_pending || cancelled.reason === 'payment_verification_pending') {
          return onOutcome(await alreadyActiveResult('payment_verification_pending'));
        }
        const handledCancelled = await handleExisting?.(cancelled);
        if (handledCancelled !== undefined) return handledCancelled;
        logFailure({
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
      logFailure({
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
    logCaughtError({ error, http, operation, phase });
    return onOutcome(failedResult(http.code));
  }

  async function loadQuoteAttempt(
    planId: string,
    flowId: string,
    signal: AbortSignal | undefined,
    allowCancelRetry: boolean,
  ): Promise<DomesticLoadQuoteResult<TQuote, TPurchase, TNotInstalled>> {
    signal?.throwIfAborted();
    if (!endpoints.getQuote) {
      logFailure({
        operation: opQuote,
        phase: 'load_quote',
        reasonCode: 'method_unavailable',
      });
      return { status: 'outcome', result: { status: 'failed' } };
    }
    try {
      const quote = await endpoints.getQuote(planId, flowId);
      signal?.throwIfAborted();
      return {
        status: hasValidDomesticAgreements(quote) ? 'quote' : 'agreements_unavailable',
        quote,
        flowId,
      };
    } catch (error) {
      signal?.throwIfAborted();
      return resolveError({
        error,
        operation: opQuote,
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
      quote: TQuote;
      flowId?: string;
      agreementsAccepted: boolean;
      signal?: AbortSignal;
    },
    allowCancelRetry: boolean,
  ): Promise<DomesticLaunchResult<TPurchase, TNotInstalled>> {
    if (!agreementsAccepted || !hasValidDomesticAgreements(quote)) {
      return { status: 'agreements_required' };
    }
    signal?.throwIfAborted();
    if (!endpoints.createPurchase) {
      logFailure({
        operation: opPurchase,
        phase: 'submit_purchase',
        reasonCode: 'method_unavailable',
      });
      return { status: 'failed' };
    }

    try {
      const purchase = await endpoints.createPurchase({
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
        operation: opPurchase,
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
  }): Promise<DomesticReturnCheckResult<TPurchase>> {
    signal?.throwIfAborted();
    const reader = endpoints.checkPurchase ?? endpoints.getPurchase;
    if (!reader) {
      logFailure({
        operation: opReturn,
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
      let purchase: TPurchase;
      try {
        purchase = await reader(currentId);
      } catch (error) {
        signal?.throwIfAborted();
        const http = readDomesticHttpError(error);
        if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
          await refreshAccountState();
          signal?.throwIfAborted();
          return { status: 'already_active', reason: http.reason };
        }
        if (isTransientReturnError(http) && checks < maxChecks) {
          await sleep(RETURN_POLL_DELAYS_MS[checks - 1], signal);
          continue;
        }
        logCaughtError({
          error,
          http,
          operation: opReturn,
          phase: 'check_return',
        });
        return http.code ? { status: 'failed', code: http.code } : { status: 'failed' };
      }

      signal?.throwIfAborted();
      if (planId && purchase.plan_id && purchase.plan_id !== planId) {
        logFailure({
          operation: opReturn,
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

      if (isClosedForRetry(purchase.status)) {
        return { status: 'closed' };
      }

      if (
        verificationPending ||
        purchase.status === 'awaiting_payment' ||
        isInProgressStatus(purchase.status)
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

      logFailure({
        operation: opReturn,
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
    ): Promise<DomesticLoadQuoteResult<TQuote, TPurchase, TNotInstalled>> {
      return loadQuoteAttempt(planId, flowId, signal, true);
    },
    submitPurchase(params: {
      planId: string;
      quote: TQuote;
      flowId?: string;
      agreementsAccepted: boolean;
      signal?: AbortSignal;
    }): Promise<DomesticLaunchResult<TPurchase, TNotInstalled>> {
      return submitPurchaseAttempt(params, true);
    },
    checkPurchaseOnReturn,
    async resumePurchase(params: {
      planId: string;
      purchase: TPurchase;
      signal?: AbortSignal;
    }): Promise<DomesticLaunchResult<TPurchase, TNotInstalled>> {
      const { planId, purchase, signal } = params;
      signal?.throwIfAborted();
      let latestPurchase = purchase;
      if (endpoints.getPurchase) {
        try {
          latestPurchase = await endpoints.getPurchase(purchase.purchase_id);
        } catch (error) {
          signal?.throwIfAborted();
          return mapCaughtError(error, {
            operation: opResume,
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

export type DomesticCheckoutController = ReturnType<typeof createDomesticCheckoutController>;

export function createAlipayCheckoutController({
  cloud,
  openAlipayUrl,
  markReturnPending,
  clearReturnPending,
  sleep,
  generateFlowId,
}: {
  cloud: DomesticCheckoutCloud;
  openAlipayUrl?: typeof openAlipayAppUrl;
  markReturnPending?: (purchase: CloudAlipayPurchase) => unknown;
  clearReturnPending?: (token?: unknown) => void;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  generateFlowId?: () => string;
}) {
  return createDomesticCheckoutController<
    CloudAlipayQuote,
    CloudAlipayPurchase,
    'alipay_not_installed'
  >({
    driver: createAlipayCheckoutDriver({ openAlipayUrl }),
    cloud,
    markReturnPending,
    clearReturnPending,
    sleep,
    generateFlowId,
  });
}

export function createWechatCheckoutController({
  cloud,
  getNativeWechatPay,
  markReturnPending,
  clearReturnPending,
  sleep,
  generateFlowId,
}: {
  cloud: DomesticCheckoutCloud;
  getNativeWechatPay?: () => NativeWechatPay | null;
  markReturnPending?: (purchase: CloudWechatPurchase) => unknown;
  clearReturnPending?: (token?: unknown) => void;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  generateFlowId?: () => string;
}) {
  return createDomesticCheckoutController<
    CloudWechatQuote,
    CloudWechatPurchase,
    'wechat_not_installed'
  >({
    driver: createWechatCheckoutDriver({ getNativeWechatPay }),
    cloud,
    markReturnPending,
    clearReturnPending,
    sleep,
    generateFlowId,
  });
}
