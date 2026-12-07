import { randomUUID } from 'expo-crypto';

import { openAlipayAppUrl } from '@/frontend/utils/openExternalUrl';
import {
  type CloudAlipayPurchase,
  type CloudAlipayQuote,
  type CloudModule,
  isAlipayActiveConflictReason,
} from '@/shared/contracts/cloud';
import { deepEqual } from '@/shared/utils/deepEqual';

import {
  type AlipayPendingPurchaseRecord,
  type AlipayPendingPurchaseScope,
  clearPendingAlipayPurchase,
  readPendingAlipayPurchase,
  writePendingAlipayPurchase,
} from './alipayPendingPurchaseStore';
import { refreshCloudBillingAccount } from './billingCheckoutAdapter';

export const ALIPAY_POLL_MAX_DURATION_MS = 120_000;
const POLL_DELAYS_MS = [2_000, 4_000, 8_000] as const;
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
  | 'refreshBillingMethods'
>;

export type AlipayCheckoutOutcome = Readonly<{
  status:
    | 'agreements_required'
    | 'awaiting_return'
    | 'awaiting_payment'
    | 'alipay_not_installed'
    | 'link_unavailable_web_continue'
    | 'link_expired'
    | 'confirming'
    | 'confirming_timeout'
    | 'paid'
    | 'already_active'
    | 'terminal'
    | 'exception'
    | 'quote_expired'
    | 'contact_required'
    | 'channel_mismatch'
    | 'not_found'
    | 'create_unknown'
    | 'unavailable';
  purchaseId?: string;
  reason?: string;
  isPolling?: boolean;
  supportRequired?: boolean;
  canOpenAlipay?: boolean;
  canRefresh?: boolean;
  canCancel?: boolean;
  canContinueOnWeb?: boolean;
  code?: string;
}>;

type PurchaseMetadata = Pick<AlipayPendingPurchaseRecord, 'planId' | 'flowId'>;
type PurchaseContext = {
  scope: AlipayPendingPurchaseScope;
  signal?: AbortSignal;
  onUpdate?: (outcome: AlipayCheckoutOutcome) => void;
};
type PurchaseOperation = PurchaseContext & { purchaseId: string };
type RecoveryOperation = PurchaseOperation & {
  skipCheck?: boolean;
  mode?: 'lookup' | 'foreground_return';
};
type SubmitOperation = PurchaseContext &
  PurchaseMetadata & {
    planId: string;
    quote: CloudAlipayQuote;
    agreementsAccepted: boolean;
  };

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

export function isAlipayTerminalStatus(status: string): boolean {
  return ['paid', 'closed', 'superseded', 'create_rejected'].includes(status);
}

export function isAlipayInProgressStatus(status: string): boolean {
  return ['reserved', 'creating', 'create_unknown', 'awaiting_customer'].includes(status);
}

export function getAlipayPollDelay(attempt: number): number {
  return POLL_DELAYS_MS[attempt] ?? POLL_DELAYS_MS[2];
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

function getRetryAfterDelay(retryAfter: string | undefined, now: number): number {
  if (!retryAfter) return 30_000;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;
  const date = Date.parse(retryAfter);
  return Number.isNaN(date) ? 30_000 : Math.max(0, date - now);
}

function sleepUntilPoll(ms: number, signal?: AbortSignal): Promise<void> {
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

function purchaseNeedsVerification(purchase: CloudAlipayPurchase): boolean {
  return Boolean(purchase.recovery_pending || purchase.reason === 'payment_verification_pending');
}

function purchaseActions(purchase: CloudAlipayPurchase) {
  if (purchaseNeedsVerification(purchase) || replacementId(purchase)) {
    return { canOpenAlipay: false, canRefresh: false, canCancel: false, canContinueOnWeb: false };
  }
  const awaitingPayment = purchase.status === 'awaiting_payment';
  return {
    canOpenAlipay:
      awaitingPayment && purchase.link_status !== 'expired' && Boolean(purchase.alipay_launch_link),
    canRefresh: Boolean(purchase.can_refresh),
    canCancel: Boolean(purchase.can_cancel),
    canContinueOnWeb:
      awaitingPayment && purchase.link_status === 'available' && !purchase.alipay_launch_link,
  };
}

function purchaseSupportRequired(purchase: CloudAlipayPurchase): boolean {
  return Boolean(purchase.support_required && !purchase.recovery_pending);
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
  sleep = sleepUntilPoll,
  now = Date.now,
  generateFlowId = randomUUID,
}: {
  cloud: AlipayCloud;
  openAlipayUrl?: typeof openAlipayAppUrl;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
  generateFlowId?: () => string;
}) {
  function newFlowId(): string {
    const flowId = generateFlowId().toLowerCase();
    if (flowId.length !== 36 || !UUID_V4.test(flowId))
      throw new Error('Expected a UUIDv4 for Alipay checkout');
    return flowId;
  }

  async function loadQuote(planId: string, flowId = newFlowId()) {
    if (!cloud.getAlipayQuote) throw new Error('Alipay checkout is unavailable');
    const quote = await cloud.getAlipayQuote(planId, flowId);
    const status = hasValidAlipayAgreements(quote) ? 'quote' : 'agreementsUnavailable';
    return { quote, flowId, status } as const;
  }

  function remember(
    scope: AlipayPendingPurchaseScope,
    purchaseId: string,
    metadata?: PurchaseMetadata,
  ) {
    const previous = readPendingAlipayPurchase(scope);
    writePendingAlipayPurchase(scope, {
      purchaseId,
      planId: metadata?.planId ?? previous?.planId,
      flowId: metadata?.flowId ?? previous?.flowId,
      updatedAt: now(),
    });
  }

  async function paid(
    scope: AlipayPendingPurchaseScope,
    purchaseId?: string,
  ): Promise<AlipayCheckoutOutcome> {
    clearPendingAlipayPurchase(scope);
    await refreshCloudBillingAccount(cloud).catch(() => {});
    return { status: 'paid', purchaseId };
  }

  async function failure(
    error: unknown,
    { scope, purchaseId }: { scope: AlipayPendingPurchaseScope; purchaseId?: string },
    metadata?: PurchaseMetadata,
  ): Promise<AlipayCheckoutOutcome> {
    const http = readAlipayHttpError(error);
    const { status, code, reason } = http;
    if (isPurchaseConflict(http) && isAlipayActiveConflictReason(reason)) {
      clearPendingAlipayPurchase(scope);
      await refreshCloudBillingAccount(cloud).catch(() => {});
      return { status: 'already_active', purchaseId: http.purchaseId ?? purchaseId, reason };
    }
    if (status === 404 && code === 'ALIPAY_PURCHASE_NOT_FOUND') {
      clearPendingAlipayPurchase(scope);
      return { status: 'not_found', purchaseId };
    }
    if (status === 409) {
      if (code === 'ALIPAY_CONTACT_REQUIRED') {
        const id = http.purchaseId ?? purchaseId;
        if (id) remember(scope, id, metadata);
        return { status: 'contact_required', purchaseId: id };
      }
      if (code === 'ALIPAY_PURCHASE_CHANNEL_MISMATCH')
        return { status: 'channel_mismatch', purchaseId, supportRequired: true };
      if (code === 'ALIPAY_QUOTE_EXPIRED') return { status: 'quote_expired' };
    }
    return { status: 'unavailable', purchaseId, code };
  }

  async function purchaseOutcome(
    purchase: CloudAlipayPurchase,
    operation: PurchaseOperation,
    launch = false,
  ): Promise<AlipayCheckoutOutcome> {
    const { scope, signal } = operation;
    const purchaseId = purchase.purchase_id;
    const supportRequired = purchaseSupportRequired(purchase);
    const actions = purchaseActions(purchase);
    const details = { purchaseId, supportRequired, ...actions };
    if (purchase.status === 'paid') return paid(scope, purchaseId);
    if (purchaseNeedsVerification(purchase) || replacementId(purchase)) {
      return { status: 'confirming', ...details };
    }
    if (isAlipayTerminalStatus(purchase.status)) {
      clearPendingAlipayPurchase(scope);
      return { status: 'terminal', purchaseId, supportRequired };
    }
    if (purchase.status === 'exception') return { status: 'exception', ...details };
    if (purchase.status === 'awaiting_payment') {
      if (purchase.link_status === 'expired') return { status: 'link_expired', ...details };
      const link = purchase.alipay_launch_link;
      if (link && actions.canOpenAlipay && launch) {
        const opened = await openAlipayUrl(link).catch(() => 'unavailable');
        signal?.throwIfAborted();
        return {
          status: opened === 'opened' ? 'awaiting_return' : 'alipay_not_installed',
          ...details,
        };
      }
      if (actions.canContinueOnWeb) return { status: 'link_unavailable_web_continue', ...details };
      return { status: 'awaiting_payment', ...details };
    }
    return { status: 'confirming', ...details };
  }

  async function recoverPendingPurchase({
    scope,
    purchaseId,
    signal,
    skipCheck,
    mode = 'lookup',
    onUpdate,
  }: RecoveryOperation): Promise<AlipayCheckoutOutcome> {
    signal?.throwIfAborted();
    const get = cloud.getAlipayPurchase;
    const firstRead = skipCheck ? get : cloud.checkAlipayPurchase;
    if (!get || !firstRead) return { status: 'unavailable', purchaseId };

    const foregroundReturn = mode === 'foreground_return';
    let lastUpdate: AlipayCheckoutOutcome | undefined;
    const publish = (outcome: AlipayCheckoutOutcome) => {
      if (!onUpdate || deepEqual(outcome, lastUpdate)) return;
      lastUpdate = outcome;
      onUpdate({ ...outcome, isPolling: true });
    };
    const complete = (outcome: AlipayCheckoutOutcome) =>
      foregroundReturn ? { ...outcome, isPolling: false } : outcome;

    publish({ status: 'confirming', purchaseId });
    const deadline = now() + ALIPAY_POLL_MAX_DURATION_MS;
    let waited = 0;
    let currentId = purchaseId;
    let purchase: CloudAlipayPurchase | undefined;
    let retryDelay = 0;
    let attempt = 0;
    let read = firstRead;

    while (true) {
      try {
        purchase = await read.call(cloud, currentId);
        signal?.throwIfAborted();
        const replacement = replacementId(purchase);
        const nextId = (purchase.status !== 'paid' && replacement) || purchase.purchase_id;
        if (
          nextId !== currentId ||
          (purchase.plan_id && purchase.plan_id !== readPendingAlipayPurchase(scope)?.planId)
        ) {
          remember(scope, nextId, { planId: purchase.plan_id });
        }
        currentId = nextId;
        const outcome = await purchaseOutcome(purchase, { scope, purchaseId: currentId, signal });
        signal?.throwIfAborted();
        const keepPolling =
          (outcome.status === 'confirming' &&
            (replacement ||
              purchaseNeedsVerification(purchase) ||
              isAlipayInProgressStatus(purchase.status))) ||
          (foregroundReturn &&
            (outcome.status === 'awaiting_payment' ||
              outcome.status === 'link_unavailable_web_continue'));
        if (!keepPolling) return complete(outcome);
        publish({ ...outcome, purchaseId: currentId });
        retryDelay = 0;
      } catch (error) {
        signal?.throwIfAborted();
        const http = readAlipayHttpError(error);
        retryDelay = 0;
        if (http.status === 429) {
          retryDelay = getRetryAfterDelay(http.retryAfter, now());
        } else if (
          isPurchaseConflict(http) &&
          !isAlipayActiveConflictReason(http.reason) &&
          http.purchaseId
        ) {
          if (http.purchaseId !== currentId) {
            currentId = http.purchaseId;
            remember(scope, currentId);
          }
          purchase = undefined;
          publish({ status: 'confirming', purchaseId: currentId });
        } else if (!isUncertainResponse(http)) {
          return complete(await failure(error, { scope, purchaseId: currentId }));
        }
      }
      read = get;
      const remaining = Math.min(deadline - now(), ALIPAY_POLL_MAX_DURATION_MS - waited);
      if (remaining <= 0 || retryDelay >= remaining) break;
      const delay = Math.min(remaining, Math.max(retryDelay, getAlipayPollDelay(attempt)));
      await sleep(delay, signal);
      signal?.throwIfAborted();
      waited += delay;
      if (waited >= ALIPAY_POLL_MAX_DURATION_MS || now() >= deadline) break;
      attempt += 1;
    }

    return complete({
      status: 'confirming_timeout',
      purchaseId: currentId,
      ...(purchase?.purchase_id === currentId && {
        supportRequired: purchaseSupportRequired(purchase),
        ...purchaseActions(purchase),
      }),
    });
  }

  function isUncertainResponse({ status, code, kind }: ReturnType<typeof readAlipayHttpError>) {
    return (
      kind === 'network' ||
      kind === 'timeout' ||
      kind === 'invalid_response' ||
      (status === 503 && (!code || code === 'CLOUD_SERVICE_UNAVAILABLE'))
    );
  }

  async function handlePurchase(
    purchase: CloudAlipayPurchase,
    operation: PurchaseContext,
    options: { launch?: boolean; metadata?: PurchaseMetadata } = {},
  ): Promise<AlipayCheckoutOutcome> {
    const { scope, signal } = operation;
    signal?.throwIfAborted();
    const replacement = replacementId(purchase);
    const purchaseId = replacement ?? purchase.purchase_id;
    remember(scope, purchaseId, {
      ...options.metadata,
      planId: purchase.plan_id ?? options.metadata?.planId,
    });
    if (
      purchase.status !== 'paid' &&
      (replacement ||
        purchaseNeedsVerification(purchase) ||
        isAlipayInProgressStatus(purchase.status))
    )
      return recoverPendingPurchase({ ...operation, purchaseId });
    return purchaseOutcome(purchase, { scope, signal, purchaseId }, options.launch);
  }

  async function recoverConflict(
    error: unknown,
    operation: PurchaseContext & { purchaseId?: string },
    metadata?: PurchaseMetadata,
  ): Promise<AlipayCheckoutOutcome | undefined> {
    const { scope, signal } = operation;
    signal?.throwIfAborted();
    const http = readAlipayHttpError(error);
    if (!isPurchaseConflict(http)) return undefined;
    if (isAlipayActiveConflictReason(http.reason)) return failure(error, operation);
    const { purchaseId } = http;
    if (!purchaseId) return undefined;
    remember(scope, purchaseId, metadata);
    return recoverPendingPurchase({ ...operation, purchaseId, mode: 'lookup' });
  }

  async function resolveFailure(
    error: unknown,
    operation: PurchaseContext & { purchaseId?: string },
    metadata?: PurchaseMetadata,
  ): Promise<AlipayCheckoutOutcome> {
    const recovered = await recoverConflict(error, operation, metadata);
    operation.signal?.throwIfAborted();
    return recovered ?? failure(error, operation, metadata);
  }

  async function submitPurchase({
    planId,
    quote,
    flowId,
    agreementsAccepted,
    ...operation
  }: SubmitOperation): Promise<AlipayCheckoutOutcome> {
    if (!agreementsAccepted || !hasValidAlipayAgreements(quote))
      return { status: 'agreements_required' };
    const { scope, signal } = operation;
    signal?.throwIfAborted();
    if (!cloud.createAlipayPurchase) return { status: 'unavailable' };

    const pending = readPendingAlipayPurchase(scope);
    if (pending) return recoverPendingPurchase({ ...operation, purchaseId: pending.purchaseId });
    const metadata = { planId, flowId: flowId ?? quote.flow_id };

    let purchase: CloudAlipayPurchase;
    try {
      purchase = await cloud.createAlipayPurchase({
        planId,
        quoteVersion: quote.quote_version,
        offerType: quote.offer_type,
        flowId: metadata.flowId,
      });
    } catch (error) {
      signal?.throwIfAborted();
      const http = readAlipayHttpError(error);
      if (http.purchaseId && isUncertainResponse(http)) {
        remember(scope, http.purchaseId, metadata);
        return recoverPendingPurchase({ ...operation, purchaseId: http.purchaseId });
      }
      if (isUncertainResponse(http) || error instanceof TypeError) {
        try {
          await cloud.getAlipayQuote?.(planId, metadata.flowId);
          signal?.throwIfAborted();
        } catch (quoteError) {
          const recovered = await recoverConflict(quoteError, operation, metadata);
          if (recovered) return recovered;
        }
        return { status: 'create_unknown' };
      }
      return resolveFailure(error, operation, metadata);
    }
    return handlePurchase(purchase, operation, { launch: true, metadata });
  }

  async function updatePurchase(
    action: 'open' | 'refresh' | 'cancel',
    operation: PurchaseOperation,
  ): Promise<AlipayCheckoutOutcome> {
    const { purchaseId, signal } = operation;
    signal?.throwIfAborted();
    const request =
      action === 'open'
        ? cloud.getAlipayPurchase
        : action === 'refresh'
          ? cloud.refreshAlipayPurchase
          : cloud.cancelAlipayPurchase;
    if (!request) return { status: 'unavailable', purchaseId };

    let purchase: CloudAlipayPurchase;
    try {
      purchase = await request.call(cloud, purchaseId);
    } catch (error) {
      signal?.throwIfAborted();
      const { code, status } = readAlipayHttpError(error);
      if (
        status === 409 &&
        ((action === 'refresh' && code === 'ALIPAY_PURCHASE_NOT_REFRESHABLE') ||
          (action === 'cancel' && code === 'ALIPAY_PURCHASE_NOT_CANCELLABLE'))
      )
        return recoverPendingPurchase(operation);
      return resolveFailure(error, operation);
    }
    signal?.throwIfAborted();
    const replacement = replacementId(purchase);
    if (action === 'refresh' && replacement && purchase.status !== 'paid') {
      remember(operation.scope, replacement, { planId: purchase.plan_id });
      // Resolve the replacement explicitly before opening any payment link.
      return updatePurchase('open', { ...operation, purchaseId: replacement });
    }
    return handlePurchase(purchase, operation, { launch: action !== 'cancel' });
  }

  return {
    newFlowId,
    loadQuote,
    submitPurchase,
    recoverPendingPurchase,
    recoverConflict,
    resolveFailure,
    openPendingPurchase: (operation: PurchaseOperation) => updatePurchase('open', operation),
    refreshPurchase: (operation: PurchaseOperation) => updatePurchase('refresh', operation),
    cancelPurchase: (operation: PurchaseOperation) => updatePurchase('cancel', operation),
  };
}
