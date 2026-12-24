import { loggerService } from '@logger';
import { randomUUID } from 'expo-crypto';

import type { openAlipayAppUrl } from '@/frontend/utils/openExternalUrl';
import {
  type CloudAlipayCreatePurchaseInput,
  type CloudAlipayPurchase,
  type CloudAlipayQuote,
  type CloudWechatCreatePurchaseInput,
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
  type DomesticCreatePurchaseInput,
  type DomesticLaunchResult,
  type DomesticLogPhase,
  type DomesticNotInstalledStatus,
  getDomesticCheckoutDriver,
  isDomesticCheckoutMethod,
  isHttpsUrl,
} from './domesticCheckoutRegistry';

export type { DomesticLaunchResult } from './domesticCheckoutRegistry';

const CREATE_POLL_DELAYS_MS = [1_000, 2_000, 3_000] as const;
const RETURN_POLL_DELAYS_MS = [1_500, 3_000, 5_000] as const;
const WECHAT_RETURN_POLL_DELAYS_MS = [2_000, 3_000, 3_000, 5_000, 5_000, 5_000, 7_000] as const;
const UUID_V4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

export type DomesticCancelResult<
  TPurchase extends DomesticCheckoutPurchase = DomesticCheckoutPurchase,
> = Readonly<
  | { status: 'cancelled' }
  | { status: 'paid' }
  | { status: 'already_active'; reason?: string }
  | { status: 'checking'; purchase: TPurchase }
  | { status: 'failed'; code?: string }
>;

export type DomesticReturnCheckResult<
  TPurchase extends DomesticCheckoutPurchase = DomesticCheckoutPurchase,
> = Readonly<
  | { status: 'paid' }
  | { status: 'already_active'; reason?: string }
  | { status: 'awaiting_payment'; purchase: TPurchase }
  | { status: 'verification_pending'; purchase: TPurchase }
  | { status: 'closed'; code?: string }
  | { status: 'review'; code?: string }
  | { status: 'revoked'; code?: string }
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

export function hasValidDomesticAgreements(quote: DomesticCheckoutQuote): boolean {
  if ('revision' in quote) {
    return isHttpsUrl(quote.agreement_url);
  }
  return (
    isHttpsUrl(quote.agreement_documents?.service_terms_url) &&
    isHttpsUrl(quote.agreement_documents?.renewal_terms_url)
  );
}

function readOptionalPurchaseMeta(purchase: DomesticCheckoutPurchase) {
  return {
    replacement_id: 'replacement_id' in purchase ? purchase.replacement_id : undefined,
    recovery_pending: 'recovery_pending' in purchase ? purchase.recovery_pending : undefined,
    can_refresh: 'can_refresh' in purchase ? purchase.can_refresh : undefined,
    can_cancel: 'can_cancel' in purchase ? purchase.can_cancel : undefined,
    ended: 'ended' in purchase ? purchase.ended : undefined,
    support_required: 'support_required' in purchase ? purchase.support_required : undefined,
    reason: 'reason' in purchase ? purchase.reason : undefined,
  };
}

function isTerminalStatus(status: string): boolean {
  return ['paid', 'closed', 'superseded', 'create_rejected'].includes(status);
}

function shouldCheckConflictedPurchase(purchase: DomesticCheckoutPurchase): boolean {
  const meta = readOptionalPurchaseMeta(purchase);
  return (
    purchase.status === 'create_unknown' ||
    purchase.status === 'creating' ||
    (purchase.status === 'awaiting_customer' && !meta.can_cancel)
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
  const rawPending =
    details && typeof details === 'object' && 'pending_purchase' in details
      ? (details as Record<string, unknown>).pending_purchase
      : undefined;
  const pendingId =
    rawPending && typeof rawPending === 'object' && 'id' in rawPending
      ? readString((rawPending as Record<string, unknown>).id)
      : undefined;
  const pendingMethod =
    rawPending && typeof rawPending === 'object' && 'method' in rawPending
      ? readString((rawPending as Record<string, unknown>).method)
      : undefined;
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
    pendingPurchase:
      pendingId && pendingMethod ? { id: pendingId, method: pendingMethod } : undefined,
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

function replacementId(purchase: DomesticCheckoutPurchase, purchaseId: string): string | undefined {
  const id = readOptionalPurchaseMeta(purchase).replacement_id;
  return id === purchaseId ? undefined : id;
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
  TCreateInput extends DomesticCreatePurchaseInput = DomesticCreatePurchaseInput,
>({
  driver,
  cloud,
  markReturnPending,
  clearReturnPending,
  sleep = sleepUntilDelay,
  generateFlowId = randomUUID,
}: {
  driver: DomesticCheckoutDriver<TQuote, TPurchase, TNotInstalled, TCreateInput>;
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
    const meta = readOptionalPurchaseMeta(purchase);
    return (
      purchase.plan_id === planId &&
      driver.isAwaitingPayment(purchase) &&
      purchase.first_cycle_amount_fen !== undefined &&
      !meta.recovery_pending &&
      meta.reason !== 'payment_verification_pending' &&
      (driver.hasLaunchablePayload(purchase) ||
        Boolean(meta.can_refresh && endpoints.refreshPurchase))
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
    const visited = new Set<string>([driver.getPurchaseId(purchase)]);
    const checked = new Set<string>();

    while (true) {
      signal?.throwIfAborted();
      if (purchase.status === 'paid') {
        return { kind: 'outcome', result: { status: 'paid' } };
      }
      if (driver.isSignedAwaitingDebit(purchase)) {
        markReturnPending?.(purchase);
        return { kind: 'outcome', result: { status: 'opened', purchase, checkImmediately: true } };
      }

      const currentId = driver.getPurchaseId(purchase);
      const replacement = replacementId(purchase, currentId);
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
        !checked.has(currentId) &&
        shouldCheckConflictedPurchase(purchase)
      ) {
        checked.add(currentId);
        try {
          purchase = await endpoints.checkPurchase(currentId);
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

      if (driver.isClosedPurchase(purchase)) {
        return { kind: 'retry' };
      }
      const meta = readOptionalPurchaseMeta(purchase);
      if (meta.recovery_pending || meta.reason === 'payment_verification_pending') {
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
      requireFreshLaunch = false,
    }: {
      planId: string;
      signal?: AbortSignal;
      reloadQuoteOnClosed?: boolean;
      requireFreshLaunch?: boolean;
    },
  ): Promise<DomesticLaunchResult<TPurchase, TNotInstalled>> {
    let purchase = initialPurchase;
    const visited = new Set<string>([driver.getPurchaseId(purchase)]);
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
      if (driver.isSignedAwaitingDebit(purchase)) {
        markReturnPending?.(purchase);
        return { status: 'opened', purchase, checkImmediately: true };
      }
      const meta = readOptionalPurchaseMeta(purchase);
      if (meta.recovery_pending || meta.reason === 'payment_verification_pending') {
        return alreadyActiveResult('payment_verification_pending');
      }

      const currentId = driver.getPurchaseId(purchase);
      const replacement = replacementId(purchase, currentId);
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

      const needsRefreshBeforeLaunch =
        requireFreshLaunch &&
        driver.method === 'wechat_app' &&
        !refreshed &&
        Boolean(meta.can_refresh && endpoints.refreshPurchase);
      if (!needsRefreshBeforeLaunch && driver.hasLaunchablePayload(purchase)) {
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
        meta.can_refresh &&
        endpoints.refreshPurchase &&
        (driver.isAwaitingPayment(purchase) || isTerminalStatus(purchase.status))
      ) {
        refreshed = true;
        try {
          purchase = await endpoints.refreshPurchase(currentId);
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
              latest = await latestReader(currentId);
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
            if (driver.isSignedAwaitingDebit(latest)) {
              purchase = latest;
              continue;
            }
            const latestMeta = readOptionalPurchaseMeta(latest);
            if (
              latestMeta.recovery_pending ||
              latestMeta.reason === 'payment_verification_pending'
            ) {
              return alreadyActiveResult('payment_verification_pending');
            }
            if (reloadQuoteOnClosed && driver.isClosedPurchase(latest)) {
              return { status: 'quote_expired' };
            }
            const latestReplacement = replacementId(latest, driver.getPurchaseId(latest));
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
        driver.isInProgressStatus(purchase.status) &&
        attempts < CREATE_POLL_DELAYS_MS.length &&
        pollReader
      ) {
        await sleep(CREATE_POLL_DELAYS_MS[attempts], signal);
        signal?.throwIfAborted();
        try {
          purchase = await pollReader(currentId);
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

      if (reloadQuoteOnClosed && driver.isClosedPurchase(purchase)) {
        return { status: 'quote_expired' };
      }
      if (purchase.status === 'create_unknown' || meta.support_required) {
        logFailure({
          operation: opLaunch,
          phase: 'launch_from_purchase',
          reasonCode: meta.support_required ? 'support_required' : 'create_unknown',
          code: driver.errorCodes.purchaseConflict,
          outcome: purchase.status,
        });
        return failedResult(driver.errorCodes.purchaseConflict);
      }
      logFailure({
        operation: opLaunch,
        phase: 'launch_from_purchase',
        reasonCode: driver.classifyNonLaunchablePurchase(purchase),
        code: driver.getFailureCode(purchase),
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
    if (
      isPurchaseConflict(http) &&
      http.pendingPurchase &&
      isDomesticCheckoutMethod(http.pendingPurchase.method) &&
      http.pendingPurchase.method !== driver.method &&
      retryAfterClear
    ) {
      const otherController = createDomesticCheckoutController({
        driver: getDomesticCheckoutDriver(http.pendingPurchase.method),
        cloud,
        sleep,
      });
      const cancelResult = await otherController.cancelPendingPurchase({
        purchaseId: http.pendingPurchase.id,
        signal,
      });
      signal?.throwIfAborted();
      if (cancelResult.status === 'paid') return onOutcome({ status: 'paid' });
      if (cancelResult.status === 'already_active') {
        return onOutcome({ status: 'already_active', reason: cancelResult.reason });
      }
      if (cancelResult.status === 'cancelled') {
        void refreshAccountState();
        return await retryAfterClear();
      }
      void refreshAccountState();
      logFailure({
        operation,
        phase: 'cancel_conflict',
        reasonCode: 'conflict_unresolved',
        code: cancelResult.status === 'failed' ? (cancelResult.code ?? http.code) : http.code,
        status: http.status,
        requestId: http.requestId,
        outcome: cancelResult.status,
      });
      return onOutcome(
        failedResult(
          cancelResult.status === 'failed' ? (cancelResult.code ?? http.code) : http.code,
        ),
      );
    }
    const conflictPurchaseId =
      http.purchaseId ??
      (http.pendingPurchase?.method === driver.method ? http.pendingPurchase.id : undefined);
    if (isPurchaseConflict(http) && conflictPurchaseId && endpoints.getPurchase) {
      let existing: TPurchase;
      try {
        existing = await endpoints.getPurchase(conflictPurchaseId);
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

      if (
        readOptionalPurchaseMeta(activePurchase).can_cancel &&
        endpoints.cancelPurchase &&
        retryAfterClear
      ) {
        const cancelResult = await cancelPendingPurchase({
          purchaseId: driver.getPurchaseId(activePurchase),
          signal,
          pollOnPending: driver.returnPollUsesGetAfterCheck,
        });
        signal?.throwIfAborted();
        if (cancelResult.status === 'paid') return onOutcome({ status: 'paid' });
        if (cancelResult.status === 'already_active') {
          return onOutcome({ status: 'already_active', reason: cancelResult.reason });
        }
        if (cancelResult.status === 'cancelled') return await retryAfterClear();
        if (cancelResult.status === 'checking') {
          if (driver.isSignedAwaitingDebit(cancelResult.purchase)) {
            markReturnPending?.(cancelResult.purchase);
            return onOutcome({
              status: 'opened',
              purchase: cancelResult.purchase,
              checkImmediately: true,
            });
          }
          const handledPending = await handleExisting?.(cancelResult.purchase);
          if (handledPending !== undefined) return handledPending;
        }
        logFailure({
          operation,
          phase: 'cancel_conflict',
          reasonCode: 'conflict_unresolved',
          code: cancelResult.status === 'failed' ? (cancelResult.code ?? http.code) : http.code,
          status: http.status,
          requestId: http.requestId,
          outcome: cancelResult.status,
        });
        return onOutcome(
          failedResult(
            cancelResult.status === 'failed' ? (cancelResult.code ?? http.code) : http.code,
          ),
        );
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
        status: driver.hasValidAgreements(quote) ? 'quote' : 'agreements_unavailable',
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
    if (!agreementsAccepted || !driver.hasValidAgreements(quote)) {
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

    const precheck = await driver.checkBeforeCreate?.({ signal, logFailure });
    if (precheck) return precheck;

    try {
      const purchase = await endpoints.createPurchase(
        driver.buildCreatePurchaseInput({ planId, quote, flowId }),
      );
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
    if (!endpoints.checkPurchase && !endpoints.getPurchase) {
      logFailure({
        operation: opReturn,
        phase: 'check_return',
        reasonCode: 'method_unavailable',
      });
      return { status: 'failed' };
    }

    const pollDelays = driver.returnPollUsesGetAfterCheck
      ? WECHAT_RETURN_POLL_DELAYS_MS
      : RETURN_POLL_DELAYS_MS;
    const maxChecks = pollDelays.length + 1;
    let currentId = purchaseId;
    const visited = new Set<string>([purchaseId]);
    let checks = 0;
    let checkCompleted = false;

    while (checks < maxChecks) {
      signal?.throwIfAborted();
      checks += 1;
      const useCheckEndpoint = !checkCompleted || !driver.returnPollUsesGetAfterCheck;
      const attemptReader = useCheckEndpoint
        ? (endpoints.checkPurchase ?? endpoints.getPurchase)
        : (endpoints.getPurchase ?? endpoints.checkPurchase);
      let purchase: TPurchase;
      try {
        purchase = await attemptReader!(currentId);
        if (useCheckEndpoint) checkCompleted = true;
      } catch (error) {
        signal?.throwIfAborted();
        const http = readDomesticHttpError(error);
        if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
          await refreshAccountState();
          signal?.throwIfAborted();
          return { status: 'already_active', reason: http.reason };
        }
        if (isTransientReturnError(http) && checks < maxChecks) {
          await sleep(pollDelays[checks - 1], signal);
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

      const replacement = replacementId(purchase, driver.getPurchaseId(purchase));
      const meta = readOptionalPurchaseMeta(purchase);
      const verificationPending = Boolean(
        meta.recovery_pending ||
        meta.reason === 'payment_verification_pending' ||
        driver.isSignedAwaitingDebit(purchase),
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

      if (driver.isRevokedStatus(purchase.status)) {
        await refreshAccountState();
        signal?.throwIfAborted();
        const failureCode = driver.getFailureCode(purchase);
        return failureCode ? { status: 'revoked', code: failureCode } : { status: 'revoked' };
      }

      if (driver.isReviewStatus(purchase.status)) {
        const failureCode = driver.getFailureCode(purchase);
        return failureCode ? { status: 'review', code: failureCode } : { status: 'review' };
      }

      if (driver.isClosedPurchase(purchase)) {
        const failureCode = driver.getFailureCode(purchase);
        return failureCode ? { status: 'closed', code: failureCode } : { status: 'closed' };
      }

      if (
        driver.method === 'wechat_app' &&
        purchase.status === 'awaiting_sign' &&
        !verificationPending
      ) {
        await refreshAccountState();
        signal?.throwIfAborted();
        return { status: 'awaiting_payment', purchase };
      }

      if (
        verificationPending ||
        driver.isAwaitingPayment(purchase) ||
        driver.isInProgressStatus(purchase.status)
      ) {
        if (checks < maxChecks) {
          await sleep(pollDelays[checks - 1], signal);
          continue;
        }
        await refreshAccountState();
        signal?.throwIfAborted();
        return verificationPending
          ? { status: 'verification_pending', purchase }
          : { status: 'awaiting_payment', purchase };
      }

      const failureCode = driver.getFailureCode(purchase);
      logFailure({
        operation: opReturn,
        phase: 'check_return',
        reasonCode: 'unexpected_purchase_status',
        code: failureCode,
        outcome: purchase.status,
      });
      return failureCode ? { status: 'failed', code: failureCode } : { status: 'failed' };
    }

    return { status: 'failed' };
  }

  async function classifyCancelPurchase(
    purchase: TPurchase,
    signal?: AbortSignal,
  ): Promise<DomesticCancelResult<TPurchase> | undefined> {
    if (purchase.status === 'paid') {
      await refreshAccountState();
      signal?.throwIfAborted();
      return { status: 'paid' };
    }
    const meta = readOptionalPurchaseMeta(purchase);
    if (meta.recovery_pending || meta.reason === 'payment_verification_pending') {
      await refreshAccountState();
      signal?.throwIfAborted();
      return { status: 'already_active', reason: 'payment_verification_pending' };
    }
    if (driver.isClosedPurchase(purchase)) {
      return { status: 'cancelled' };
    }
    return undefined;
  }

  async function cancelPendingPurchase({
    purchaseId,
    signal,
    pollOnPending = true,
  }: {
    purchaseId: string;
    signal?: AbortSignal;
    pollOnPending?: boolean;
  }): Promise<DomesticCancelResult<TPurchase>> {
    signal?.throwIfAborted();
    if (!endpoints.cancelPurchase) {
      return { status: 'failed' };
    }
    let cancelled: TPurchase;
    try {
      cancelled = await endpoints.cancelPurchase(purchaseId);
      signal?.throwIfAborted();
    } catch (error) {
      signal?.throwIfAborted();
      const http = readDomesticHttpError(error);
      if (isPurchaseConflict(http) && isAlipayActiveConflictReason(http.reason)) {
        await refreshAccountState();
        signal?.throwIfAborted();
        return { status: 'already_active', reason: http.reason };
      }
      if (
        http.status === 409 &&
        (http.code === 'WECHAT_PURCHASE_NOT_CANCELLABLE' ||
          http.code === 'ALIPAY_PURCHASE_NOT_CANCELLABLE')
      ) {
        const reader = endpoints.checkPurchase ?? endpoints.getPurchase;
        if (reader) {
          try {
            const latest = await reader(purchaseId);
            signal?.throwIfAborted();
            const classified = await classifyCancelPurchase(latest, signal);
            if (classified) return classified;
            if (driver.isSignedAwaitingDebit(latest) || driver.isInProgressStatus(latest.status)) {
              return { status: 'checking', purchase: latest };
            }
          } catch (readError) {
            signal?.throwIfAborted();
            const readHttp = readDomesticHttpError(readError);
            return readHttp.code ? { status: 'failed', code: readHttp.code } : { status: 'failed' };
          }
        }
      }
      logCaughtError({ error, http, operation: opPurchase, phase: 'cancel_conflict' });
      return http.code ? { status: 'failed', code: http.code } : { status: 'failed' };
    }

    const initialResult = await classifyCancelPurchase(cancelled, signal);
    if (initialResult) return initialResult;
    if (!pollOnPending) {
      return { status: 'checking', purchase: cancelled };
    }

    let latest = cancelled;
    for (
      let attempt = 0;
      attempt < CREATE_POLL_DELAYS_MS.length && endpoints.getPurchase;
      attempt++
    ) {
      await sleep(CREATE_POLL_DELAYS_MS[attempt], signal);
      signal?.throwIfAborted();
      try {
        latest = await endpoints.getPurchase(purchaseId);
        signal?.throwIfAborted();
      } catch (pollError) {
        signal?.throwIfAborted();
        const pollHttp = readDomesticHttpError(pollError);
        return pollHttp.code ? { status: 'failed', code: pollHttp.code } : { status: 'failed' };
      }
      const pollResult = await classifyCancelPurchase(latest, signal);
      if (pollResult) return pollResult;
    }
    return { status: 'checking', purchase: latest };
  }

  async function resumePurchaseById({
    planId,
    purchaseId,
    signal,
  }: {
    planId: string;
    purchaseId: string;
    signal?: AbortSignal;
  }): Promise<DomesticLaunchResult<TPurchase, TNotInstalled>> {
    signal?.throwIfAborted();
    const reader = endpoints.getPurchase ?? endpoints.checkPurchase;
    if (!reader) {
      logFailure({
        operation: opResume,
        phase: 'resume_purchase',
        reasonCode: 'method_unavailable',
      });
      return { status: 'failed' };
    }
    let latestPurchase: TPurchase;
    try {
      latestPurchase = await reader(purchaseId);
    } catch (error) {
      signal?.throwIfAborted();
      return mapCaughtError(error, {
        operation: opResume,
        phase: 'resume_purchase',
      });
    }
    return launchFromPurchase(latestPurchase, {
      planId,
      signal,
      reloadQuoteOnClosed: true,
      requireFreshLaunch: true,
    });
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
    cancelPendingPurchase,
    resumePurchaseById,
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
          latestPurchase = await endpoints.getPurchase(driver.getPurchaseId(purchase));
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
        requireFreshLaunch: true,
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
    'alipay_not_installed',
    CloudAlipayCreatePurchaseInput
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
    'wechat_not_installed',
    CloudWechatCreatePurchaseInput
  >({
    driver: createWechatCheckoutDriver({ getNativeWechatPay }),
    cloud,
    markReturnPending,
    clearReturnPending,
    sleep,
    generateFlowId,
  });
}
