import { randomUUID } from 'expo-crypto';

import { openAlipayAppUrl } from '@/frontend/utils/openExternalUrl';
import type { CloudAlipayPurchase, CloudAlipayQuote, CloudModule } from '@/shared/contracts/cloud';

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
    | 'terminal'
    | 'quote_expired'
    | 'contact_required'
    | 'channel_mismatch'
    | 'not_found'
    | 'create_unknown'
    | 'unavailable';
  purchaseId?: string;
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
  onConfirming?: (purchaseId: string) => void;
};
type PurchaseOperation = PurchaseContext & { purchaseId: string };
type RecoveryOperation = PurchaseOperation & { skipCheck?: boolean };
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
  return ['paid', 'closed', 'superseded', 'create_rejected', 'exception'].includes(status);
}

export function isAlipayInProgressStatus(status: string): boolean {
  return ['reserved', 'creating', 'create_unknown', 'awaiting_customer'].includes(status);
}

export function isAlipayCancellableStatus(status: string): boolean {
  return status === 'awaiting_payment' || status === 'awaiting_customer';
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
  if (purchaseNeedsVerification(purchase) || replacementId(purchase)) return {};
  const awaitingPayment = purchase.status === 'awaiting_payment';
  return {
    canOpenAlipay:
      awaitingPayment && purchase.link_status !== 'expired' && Boolean(purchase.alipay_launch_link),
    canRefresh: awaitingPayment && purchase.link_status === 'expired' && purchase.can_refresh,
    canCancel: isAlipayCancellableStatus(purchase.status),
    canContinueOnWeb:
      awaitingPayment && purchase.link_status === 'available' && !purchase.alipay_launch_link,
  };
}

function readPurchaseId(quote: CloudAlipayQuote): string | undefined {
  return quote.purchase?.purchase_id ?? quote.purchase_id ?? quote.existing_purchase_id;
}

function replacementId(purchase: CloudAlipayPurchase): string | undefined {
  return purchase.replacement_id === purchase.purchase_id ? undefined : purchase.replacement_id;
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
    const purchaseId = readPurchaseId(quote);
    const status = purchaseId
      ? 'existing'
      : hasValidAlipayAgreements(quote)
        ? 'quote'
        : 'agreementsUnavailable';
    return { quote, flowId, purchaseId, status } as const;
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
    if (status === 404 && code === 'ALIPAY_PURCHASE_NOT_FOUND') {
      clearPendingAlipayPurchase(scope);
      return { status: 'not_found', purchaseId };
    }
    if (status === 409) {
      if (code === 'ALIPAY_PURCHASE_CONFLICT' && reason === 'active_entitlement') {
        return paid(scope, purchaseId);
      }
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
    const actions = purchaseActions(purchase);
    if (purchase.status === 'paid') return paid(scope, purchaseId);
    if (purchaseNeedsVerification(purchase) || replacementId(purchase)) {
      return { status: 'confirming', purchaseId };
    }
    if (isAlipayTerminalStatus(purchase.status)) {
      clearPendingAlipayPurchase(scope);
      return {
        status: 'terminal',
        purchaseId,
        supportRequired: Boolean(purchase.support_required),
      };
    }
    if (purchase.status === 'awaiting_payment') {
      if (purchase.link_status === 'expired')
        return { status: 'link_expired', purchaseId, ...actions };
      const link = purchase.alipay_launch_link;
      if (link && actions.canOpenAlipay && launch) {
        const opened = await openAlipayUrl(link).catch(() => 'unavailable');
        signal?.throwIfAborted();
        return {
          status: opened === 'opened' ? 'awaiting_return' : 'alipay_not_installed',
          purchaseId,
          ...actions,
        };
      }
      if (purchase.link_status === 'available' && !link)
        return { status: 'link_unavailable_web_continue', purchaseId, ...actions };
      return { status: 'awaiting_payment', purchaseId, ...actions };
    }
    return { status: 'confirming', purchaseId, ...actions };
  }

  async function recoverPendingPurchase({
    scope,
    purchaseId,
    signal,
    skipCheck,
    onConfirming,
  }: RecoveryOperation): Promise<AlipayCheckoutOutcome> {
    signal?.throwIfAborted();
    const get = cloud.getAlipayPurchase;
    const firstRead = skipCheck ? get : cloud.checkAlipayPurchase;
    if (!get || !firstRead) return { status: 'unavailable', purchaseId };

    onConfirming?.(purchaseId);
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
        const nextId = replacementId(purchase) ?? purchase.purchase_id;
        if (nextId !== currentId) {
          currentId = nextId;
          remember(scope, currentId, { planId: purchase.plan_id });
          onConfirming?.(currentId);
        }
        const keepPolling =
          purchase.status !== 'paid' &&
          (nextId !== purchase.purchase_id ||
            purchaseNeedsVerification(purchase) ||
            isAlipayInProgressStatus(purchase.status) ||
            (purchase.status === 'awaiting_payment' && purchase.link_status === 'available'));
        if (!keepPolling)
          return purchaseOutcome(purchase, { scope, purchaseId: currentId, signal });
        retryDelay = 0;
      } catch (error) {
        signal?.throwIfAborted();
        const http = readAlipayHttpError(error);
        retryDelay = 0;
        if (http.status === 429) retryDelay = getRetryAfterDelay(http.retryAfter, now());
        else if (!isUncertainResponse(http))
          return failure(error, { scope, purchaseId: currentId });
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

    return {
      status: 'confirming_timeout',
      purchaseId: currentId,
      ...(purchase?.purchase_id === currentId && purchaseActions(purchase)),
    };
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

  async function resumeQuotePurchase(
    quote: CloudAlipayQuote,
    operation: PurchaseContext,
    metadata: PurchaseMetadata,
  ): Promise<AlipayCheckoutOutcome | undefined> {
    const { scope, signal } = operation;
    signal?.throwIfAborted();
    const purchaseId = readPurchaseId(quote);
    if (!purchaseId) return undefined;
    if (quote.purchase?.status === 'paid') return paid(scope, purchaseId);
    const currentId = (quote.purchase && replacementId(quote.purchase)) ?? purchaseId;
    remember(scope, currentId, { ...metadata, planId: quote.purchase?.plan_id ?? metadata.planId });
    return recoverPendingPurchase({ ...operation, purchaseId: currentId });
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
    const existing = await resumeQuotePurchase(quote, operation, metadata);
    if (existing) return existing;
    signal?.throwIfAborted();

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
      if (
        http.status === 409 &&
        http.code === 'ALIPAY_PURCHASE_CONFLICT' &&
        http.reason === 'active_entitlement'
      ) {
        return paid(scope);
      }
      if (
        http.purchaseId &&
        ((http.status === 409 && http.code === 'ALIPAY_PURCHASE_CONFLICT') ||
          isUncertainResponse(http))
      ) {
        remember(scope, http.purchaseId, metadata);
        return recoverPendingPurchase({ ...operation, purchaseId: http.purchaseId });
      }
      if (isUncertainResponse(http) || error instanceof TypeError) {
        const located = await cloud
          .getAlipayQuote?.(planId, metadata.flowId)
          .catch(() => undefined);
        signal?.throwIfAborted();
        if (located) {
          const recovered = await resumeQuotePurchase(located, operation, metadata);
          if (recovered) return recovered;
        }
        return { status: 'create_unknown' };
      }
      return failure(error, { scope }, metadata);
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
      return failure(error, operation);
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
    loadQuote,
    submitPurchase,
    recoverPendingPurchase,
    resumeQuotePurchase,
    resolveFailure: failure,
    openPendingPurchase: (operation: PurchaseOperation) => updatePurchase('open', operation),
    refreshPurchase: (operation: PurchaseOperation) => updatePurchase('refresh', operation),
    cancelPurchase: (operation: PurchaseOperation) => updatePurchase('cancel', operation),
  };
}
