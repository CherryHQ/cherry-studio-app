import { installLogWriter, type LogRecord } from '@logger';

import {
  CloudAlipayPurchaseSchema,
  CloudAlipayQuoteSchema,
  type CloudModule,
} from '@/shared/contracts/cloud';

import {
  createAlipayCheckoutController,
  formatCnyFen,
  hasValidAlipayAgreements,
  readAlipayHttpError,
} from '../alipayCheckoutController';

const flowId = 'c087cbbc-6d64-422b-9cf3-52089d3c1d0b';
const retryFlowId = '11111111-2222-4333-8444-555555555555';
const deepLink = 'alipays://pay?a=%2f+b&x=1&x=2#original';

const quote = CloudAlipayQuoteSchema.parse({
  first_cycle_amount_fen: 4990,
  recurring_amount_fen: 7900,
  quote_version: 'version-v1',
  offer_type: 'introductory',
  agreement_documents: {
    service_terms_url: 'https://example.test/service',
    renewal_terms_url: 'https://example.test/renewal',
  },
  flow_id: flowId,
});

const purchase = CloudAlipayPurchaseSchema.parse({
  purchase_id: 'purchase',
  plan_id: 'plus',
  first_cycle_amount_fen: 3990,
  status: 'awaiting_payment',
  alipay_launch_link: deepLink,
  link_status: 'available',
  can_cancel: true,
});

const submitParams = {
  planId: 'plus',
  quote,
  flowId,
  agreementsAccepted: true,
};

function purchaseConflict(details: { purchase_id?: string; reason?: string }) {
  return { status: 409, code: 'ALIPAY_PURCHASE_CONFLICT', details };
}

function setup() {
  const events: string[] = [];
  const cloud = {
    getAlipayQuote: jest
      .fn<ReturnType<NonNullable<CloudModule['getAlipayQuote']>>, [string, string?]>()
      .mockResolvedValue(quote),
    createAlipayPurchase: jest.fn().mockResolvedValue(purchase),
    getAlipayPurchase: jest.fn().mockResolvedValue(purchase),
    checkAlipayPurchase: jest.fn().mockResolvedValue(purchase),
    refreshAlipayPurchase: jest.fn().mockResolvedValue(purchase),
    cancelAlipayPurchase: jest.fn().mockResolvedValue({ ...purchase, status: 'closed' }),
    refresh: jest.fn().mockResolvedValue(undefined),
    refreshProvider: jest.fn().mockResolvedValue(undefined),
  };
  const openAlipayUrl = jest.fn().mockImplementation(async () => {
    events.push('openAlipayUrl');
    return 'opened' as const;
  });
  const markReturnPending = jest.fn().mockImplementation(() => {
    events.push('markReturnPending');
  });
  const clearReturnPending = jest.fn().mockImplementation(() => {
    events.push('clearReturnPending');
  });
  const sleep = jest.fn().mockResolvedValue(undefined);
  let flowIndex = 0;
  const flowIds = [flowId.toUpperCase(), retryFlowId.toUpperCase()];
  const controller = createAlipayCheckoutController({
    cloud,
    openAlipayUrl,
    markReturnPending,
    clearReturnPending,
    sleep,
    generateFlowId: () => flowIds[flowIndex++] ?? retryFlowId,
  });
  return {
    cloud,
    controller,
    events,
    openAlipayUrl,
    markReturnPending,
    clearReturnPending,
    sleep,
  };
}

test.each([
  [4900, '¥49'],
  [4990, '¥49.90'],
  [4950, '¥49.50'],
  [4905, '¥49.05'],
  [0, '¥0'],
])('formats %d fen exactly', (fen, label) => expect(formatCnyFen(fen)).toBe(label));

test('validates HTTPS agreement documents and extracts structured HTTP errors', () => {
  expect(hasValidAlipayAgreements(quote)).toBe(true);
  const httpTerms = CloudAlipayQuoteSchema.parse({
    ...quote,
    agreement_documents: {
      service_terms_url: 'http://localhost:8000/terms',
      renewal_terms_url: 'https://example.test/renewal',
    },
  });
  expect(hasValidAlipayAgreements(httpTerms)).toBe(false);
  expect(
    hasValidAlipayAgreements(
      CloudAlipayQuoteSchema.parse({
        ...quote,
        agreement_documents: {
          service_terms_url: 'https://example.test/terms',
          renewal_terms_url: null,
        },
      }),
    ),
  ).toBe(false);

  expect(
    readAlipayHttpError({
      statusCode: 409,
      code: 'ALIPAY_PURCHASE_CONFLICT',
      gatewayRequestId: 'req-1',
      retryAfter: '15',
      kind: 'http',
      details: { reason: 'entitlement_active', purchase_id: 'ord-1' },
    }),
  ).toEqual({
    status: 409,
    code: 'ALIPAY_PURCHASE_CONFLICT',
    requestId: 'req-1',
    retryAfter: '15',
    reason: 'entitlement_active',
    purchaseId: 'ord-1',
    kind: 'http',
  });
});

test('quotes with lowercase UUIDv4, enforces consent/agreements, and marks return pending before launching Alipay', async () => {
  const { cloud, controller, events, openAlipayUrl, markReturnPending, clearReturnPending } =
    setup();
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'quote',
    quote,
    flowId,
  });
  expect(cloud.getAlipayQuote).toHaveBeenCalledWith('plus', flowId);

  const missingAgreements = CloudAlipayQuoteSchema.parse({
    ...quote,
    agreement_documents: null,
  });
  cloud.getAlipayQuote.mockResolvedValueOnce(missingAgreements);
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'agreements_unavailable',
    quote: missingAgreements,
    flowId: retryFlowId,
  });

  await expect(
    controller.submitPurchase({ ...submitParams, agreementsAccepted: false }),
  ).resolves.toEqual({ status: 'agreements_required' });
  await expect(
    controller.submitPurchase({ ...submitParams, quote: missingAgreements }),
  ).resolves.toEqual({ status: 'agreements_required' });
  expect(cloud.createAlipayPurchase).not.toHaveBeenCalled();

  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'opened',
    purchase,
  });
  expect(cloud.createAlipayPurchase).toHaveBeenCalledWith({
    planId: 'plus',
    quoteVersion: quote.quote_version,
    offerType: quote.offer_type,
    flowId,
  });
  expect(openAlipayUrl).toHaveBeenCalledWith(deepLink);
  expect(markReturnPending).toHaveBeenCalledWith(purchase);
  expect(clearReturnPending).not.toHaveBeenCalled();
  expect(events).toEqual(['markReturnPending', 'openAlipayUrl']);
});

test.each([
  ['unavailable', { status: 'alipay_not_installed' }],
  ['throw', { status: 'failed', code: 'ALIPAY_LAUNCH_FAILED' }],
] as const)('clears pending return and classifies launch outcome %s', async (mode, expected) => {
  const { controller, openAlipayUrl, markReturnPending, clearReturnPending } = setup();
  if (mode === 'unavailable') openAlipayUrl.mockResolvedValueOnce('unavailable');
  else openAlipayUrl.mockRejectedValueOnce(new Error('Expected an alipays: URL'));

  await expect(controller.submitPurchase(submitParams)).resolves.toEqual(expected);
  expect(markReturnPending).toHaveBeenCalledTimes(1);
  expect(clearReturnPending).toHaveBeenCalledTimes(1);
});

test('clears pending return and throws when aborted during Alipay launch', async () => {
  const { controller, openAlipayUrl, clearReturnPending } = setup();
  const abort = new AbortController();
  openAlipayUrl.mockImplementationOnce(async () => {
    abort.abort();
    return 'opened' as const;
  });

  await expect(
    controller.submitPurchase({ ...submitParams, signal: abort.signal }),
  ).rejects.toThrow();
  expect(clearReturnPending).toHaveBeenCalledTimes(1);
});

test.each(['entitlement_active', 'active_subscription', 'paid_period_active'])(
  'refreshes account and reports already_active for %s on quote and submit',
  async (reason) => {
    const { cloud, controller, openAlipayUrl } = setup();
    const conflict = purchaseConflict({ reason, purchase_id: 'existing' });
    cloud.getAlipayQuote.mockRejectedValueOnce(conflict);
    await expect(controller.loadQuote('plus')).resolves.toEqual({
      status: 'outcome',
      result: { status: 'already_active', reason },
    });

    cloud.createAlipayPurchase.mockRejectedValueOnce(conflict);
    await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
      status: 'already_active',
      reason,
    });
    expect(cloud.refreshProvider).toHaveBeenCalledTimes(2);
    expect(openAlipayUrl).not.toHaveBeenCalled();
  },
);

test('never launches Alipay on loadQuote 409 conflicts: cancels unsent orders, resumes same-plan pending orders, and rejects unclosed cross-plan cancels', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  // Same-plan unsent conflict cancels locally and loads fresh quote instead of launching unconsented.
  cloud.getAlipayQuote
    .mockRejectedValueOnce(purchaseConflict({ purchase_id: 'plus-unsent' }))
    .mockResolvedValueOnce({ ...quote, flow_id: retryFlowId });
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'plus-unsent',
    plan_id: 'plus',
    status: 'reserved',
    alipay_launch_link: undefined,
    link_status: undefined,
    can_cancel: true,
  });

  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'quote',
    quote: { ...quote, flow_id: retryFlowId },
    flowId: retryFlowId,
  });
  expect(cloud.cancelAlipayPurchase).toHaveBeenCalledWith('plus-unsent');
  expect(openAlipayUrl).not.toHaveBeenCalled();

  // Same-plan awaiting_payment with active launch link returns resume without cancelling or auto-opening.
  const activePending = {
    ...purchase,
    purchase_id: 'plus-active-link',
    plan_id: 'plus',
    status: 'awaiting_payment',
    alipay_launch_link: 'alipays://pay?resume=1',
    link_status: 'available',
    can_cancel: true,
  };
  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'plus-active-link' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce(activePending).mockResolvedValueOnce(activePending);
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'resume',
    purchase: activePending,
    flowId: retryFlowId,
  });
  expect(cloud.cancelAlipayPurchase).toHaveBeenCalledTimes(1);
  expect(openAlipayUrl).not.toHaveBeenCalled();
  await expect(
    controller.resumePurchase({ planId: 'plus', purchase: activePending }),
  ).resolves.toEqual({ status: 'opened', purchase: activePending });
  expect(openAlipayUrl).toHaveBeenLastCalledWith('alipays://pay?resume=1');

  // Same-plan expired awaiting_payment with can_refresh returns resume; confirming refreshes and launches.
  const expiredRefreshable = {
    ...purchase,
    purchase_id: 'plus-expired',
    plan_id: 'plus',
    status: 'awaiting_payment',
    alipay_launch_link: undefined,
    link_status: 'expired',
    can_refresh: true,
    can_cancel: false,
  };
  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'plus-expired' }));
  cloud.getAlipayPurchase
    .mockResolvedValueOnce(expiredRefreshable)
    .mockResolvedValueOnce(expiredRefreshable);
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'resume',
    purchase: expiredRefreshable,
    flowId: retryFlowId,
  });
  const refreshedActive = {
    ...purchase,
    purchase_id: 'plus-refreshed',
    plan_id: 'plus',
    alipay_launch_link: 'alipays://pay?refreshed-resume=1',
  };
  cloud.refreshAlipayPurchase.mockResolvedValueOnce(refreshedActive);
  await expect(
    controller.resumePurchase({ planId: 'plus', purchase: expiredRefreshable }),
  ).resolves.toEqual({ status: 'opened', purchase: refreshedActive });
  expect(cloud.refreshAlipayPurchase).toHaveBeenCalledWith('plus-expired');
  expect(openAlipayUrl).toHaveBeenLastCalledWith('alipays://pay?refreshed-resume=1');

  // Cross-plan cancellable conflict cancels and loads requested Pro quote.
  cloud.getAlipayQuote
    .mockRejectedValueOnce(purchaseConflict({ purchase_id: 'plus-order' }))
    .mockResolvedValueOnce({ ...quote, plan_id: 'pro', flow_id: retryFlowId });
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'plus-order',
    plan_id: 'plus',
    status: 'awaiting_customer',
    alipay_launch_link: undefined,
    link_status: undefined,
    can_cancel: true,
  });

  await expect(controller.loadQuote('pro')).resolves.toEqual({
    status: 'quote',
    quote: { ...quote, plan_id: 'pro', flow_id: retryFlowId },
    flowId: retryFlowId,
  });
  expect(cloud.cancelAlipayPurchase).toHaveBeenCalledWith('plus-order');
  expect(openAlipayUrl).toHaveBeenCalledTimes(2);

  // Cross-plan cancel returning 202 awaiting_payment (unclosed) does not retry loadQuote.
  const callsBeforeUnclosed = cloud.getAlipayQuote.mock.calls.length;
  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'plus-unclosed' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'plus-unclosed',
    plan_id: 'plus',
    can_cancel: true,
  });
  cloud.cancelAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'plus-unclosed',
    plan_id: 'plus',
    status: 'awaiting_payment',
    can_cancel: false,
  });
  await expect(controller.loadQuote('pro')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'failed', code: 'ALIPAY_PURCHASE_CONFLICT' },
  });
  expect(cloud.getAlipayQuote).toHaveBeenCalledTimes(callsBeforeUnclosed + 1);

  // Non-cancellable conflict returns failed and never launches Alipay.
  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'locked' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'locked',
    plan_id: 'plus',
    status: 'exception',
    alipay_launch_link: undefined,
    can_refresh: false,
    can_cancel: false,
  });
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'failed', code: 'ALIPAY_PURCHASE_CONFLICT' },
  });
  expect(openAlipayUrl).toHaveBeenCalledTimes(2);

  // Already-paid or recovery_pending conflict on loadQuote resolves appropriately without launching.
  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'paid-existing' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'paid-existing',
    status: 'paid',
  });
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'paid' },
  });
  expect(cloud.refreshProvider).not.toHaveBeenCalled();

  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'verifying' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'verifying',
    recovery_pending: true,
  });
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'already_active', reason: 'payment_verification_pending' },
  });
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);
  expect(openAlipayUrl).toHaveBeenCalledTimes(2);
});

test('recovers create_unknown 409 conflicts via checkAlipayPurchase across all terminal/resume outcomes', async () => {
  const { cloud, controller, openAlipayUrl } = setup();

  // Recovers to closed / create_rejected -> re-quotes cleanly.
  for (const terminalStatus of ['closed', 'create_rejected'] as const) {
    cloud.getAlipayQuote
      .mockRejectedValueOnce(purchaseConflict({ purchase_id: `unknown-${terminalStatus}` }))
      .mockResolvedValueOnce({ ...quote, flow_id: retryFlowId });
    cloud.getAlipayPurchase.mockResolvedValueOnce({
      ...purchase,
      purchase_id: `unknown-${terminalStatus}`,
      status: 'create_unknown',
      alipay_launch_link: undefined,
      can_cancel: false,
    });
    cloud.checkAlipayPurchase.mockResolvedValueOnce({
      ...purchase,
      purchase_id: `unknown-${terminalStatus}`,
      status: terminalStatus,
      alipay_launch_link: undefined,
      can_cancel: false,
    });
    await expect(controller.loadQuote('plus')).resolves.toEqual({
      status: 'quote',
      quote: { ...quote, flow_id: retryFlowId },
      flowId: retryFlowId,
    });
    expect(cloud.checkAlipayPurchase).toHaveBeenLastCalledWith(`unknown-${terminalStatus}`);
  }

  // Recovers to paid -> returns paid.
  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'unknown-paid' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'unknown-paid',
    status: 'create_unknown',
    alipay_launch_link: undefined,
    can_cancel: false,
  });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'unknown-paid',
    status: 'paid',
  });
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'paid' },
  });

  // Recovers to same-plan awaiting_payment -> returns resume without cancelling or auto-launching.
  const recoveredPending = {
    ...purchase,
    purchase_id: 'unknown-awaiting',
    plan_id: 'plus',
    status: 'awaiting_payment',
    alipay_launch_link: 'alipays://pay?recovered=1',
    link_status: 'available',
    can_cancel: true,
  };
  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'unknown-awaiting' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'unknown-awaiting',
    status: 'create_unknown',
    alipay_launch_link: undefined,
    can_cancel: false,
  });
  cloud.checkAlipayPurchase.mockResolvedValueOnce(recoveredPending);
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'resume',
    purchase: recoveredPending,
    flowId: retryFlowId,
  });
  expect(cloud.cancelAlipayPurchase).not.toHaveBeenCalled();

  // Stays create_unknown with recovery_pending: true -> returns already_active (payment_verification_pending).
  cloud.getAlipayQuote.mockRejectedValueOnce(
    purchaseConflict({ purchase_id: 'unknown-recovering' }),
  );
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'unknown-recovering',
    status: 'create_unknown',
    alipay_launch_link: undefined,
    can_cancel: false,
  });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'unknown-recovering',
    status: 'create_unknown',
    recovery_pending: true,
    alipay_launch_link: undefined,
    can_cancel: false,
  });
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'already_active', reason: 'payment_verification_pending' },
  });

  // Stays create_unknown with support_required: true -> fails with ALIPAY_PURCHASE_CONFLICT.
  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'unknown-stuck' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'unknown-stuck',
    status: 'create_unknown',
    alipay_launch_link: undefined,
    can_cancel: false,
  });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'unknown-stuck',
    status: 'create_unknown',
    support_required: true,
    alipay_launch_link: undefined,
    can_cancel: false,
  });
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'failed', code: 'ALIPAY_PURCHASE_CONFLICT' },
  });
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('polls create_unknown via checkAlipayPurchase and handles closed resume order cleanly', async () => {
  const { cloud, controller, openAlipayUrl, sleep } = setup();
  cloud.createAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'poll-unknown',
    status: 'create_unknown',
    alipay_launch_link: undefined,
  });
  const polledPurchase = {
    ...purchase,
    purchase_id: 'poll-unknown',
    status: 'awaiting_payment',
    alipay_launch_link: 'alipays://pay?from-check=1',
  };
  cloud.checkAlipayPurchase.mockResolvedValueOnce(polledPurchase);
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'opened',
    purchase: polledPurchase,
  });
  expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000]);
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledWith('poll-unknown');
  expect(openAlipayUrl).toHaveBeenCalledWith('alipays://pay?from-check=1');

  // Exhausting create_unknown polling returns failed with ALIPAY_PURCHASE_CONFLICT.
  cloud.createAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'poll-still-unknown',
    status: 'create_unknown',
    alipay_launch_link: undefined,
  });
  cloud.checkAlipayPurchase.mockResolvedValue({
    ...purchase,
    purchase_id: 'poll-still-unknown',
    status: 'create_unknown',
    alipay_launch_link: undefined,
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'failed',
    code: 'ALIPAY_PURCHASE_CONFLICT',
  });
});

test('uses the latest status instead of opening a previously payable link', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  for (const [status, expected] of [
    ['closed', 'quote_expired'],
    ['paid', 'paid'],
  ]) {
    cloud.getAlipayPurchase.mockResolvedValueOnce({ ...purchase, status });
    await expect(controller.resumePurchase({ planId: 'plus', purchase })).resolves.toEqual({
      status: expected,
    });
  }
  expect(cloud.getAlipayPurchase.mock.calls).toEqual([['purchase'], ['purchase']]);
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('classifies errors fetching the latest order and respects cancellation', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.getAlipayPurchase.mockRejectedValueOnce({ code: 'NETWORK_ERROR' });
  await expect(controller.resumePurchase({ planId: 'plus', purchase })).resolves.toEqual({
    status: 'failed',
    code: 'NETWORK_ERROR',
  });
  const abort = new AbortController();
  cloud.getAlipayPurchase.mockImplementationOnce(async () => {
    abort.abort();
    return purchase;
  });
  const parameters = { planId: 'plus', purchase, signal: abort.signal };
  await expect(controller.resumePurchase(parameters)).rejects.toThrow();
  await expect(controller.resumePurchase(parameters)).rejects.toThrow();
  expect(cloud.getAlipayPurchase).toHaveBeenCalledTimes(2);
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('reloads the quote when a launch link refresh returns ALIPAY_QUOTE_EXPIRED', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    link_status: 'expired',
    can_refresh: true,
  });
  cloud.refreshAlipayPurchase.mockRejectedValueOnce({ status: 409, code: 'ALIPAY_QUOTE_EXPIRED' });
  await expect(controller.resumePurchase({ planId: 'plus', purchase })).resolves.toEqual({
    status: 'quote_expired',
  });
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('uses the latest order after an expired launch link becomes unrefreshable', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  const expired = { ...purchase, link_status: 'expired', can_refresh: true };
  cloud.getAlipayPurchase.mockResolvedValueOnce(expired);
  cloud.refreshAlipayPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'ALIPAY_PURCHASE_NOT_REFRESHABLE',
  });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'closed' });
  await expect(controller.resumePurchase({ planId: 'plus', purchase })).resolves.toEqual({
    status: 'quote_expired',
  });

  const resumedReplacement = {
    ...purchase,
    purchase_id: 'resumed-replacement',
    alipay_launch_link: 'alipays://pay?resumed-replacement=1',
  };
  cloud.getAlipayPurchase.mockResolvedValueOnce(expired).mockResolvedValueOnce(resumedReplacement);
  cloud.refreshAlipayPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'ALIPAY_PURCHASE_NOT_REFRESHABLE',
  });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    status: 'superseded',
    replacement_id: 'resumed-replacement',
  });
  await expect(controller.resumePurchase({ planId: 'plus', purchase })).resolves.toEqual({
    status: 'opened',
    purchase: resumedReplacement,
  });
  expect(cloud.getAlipayPurchase).toHaveBeenLastCalledWith('resumed-replacement');
  expect(openAlipayUrl).toHaveBeenCalledWith('alipays://pay?resumed-replacement=1');
});

test('on submit conflicts, prompts to confirm matching orders and cancels or fails mismatches', async () => {
  const { cloud, controller, openAlipayUrl } = setup();

  const existing = { ...purchase, purchase_id: 'existing', first_cycle_amount_fen: 2490 };
  cloud.createAlipayPurchase.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'existing' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce(existing);
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'resume',
    purchase: existing,
  });
  expect(cloud.refreshAlipayPurchase).not.toHaveBeenCalled();
  expect(openAlipayUrl).not.toHaveBeenCalled();

  // Conflict with missing plan_id does not blindly launch; cancels and retries createAlipayPurchase once.
  const freshPlusPurchase = { ...purchase, purchase_id: 'fresh-plus', plan_id: 'plus' };
  cloud.createAlipayPurchase
    .mockRejectedValueOnce(purchaseConflict({ purchase_id: 'unknown-plan' }))
    .mockResolvedValueOnce(freshPlusPurchase);
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'unknown-plan',
    plan_id: undefined,
    can_cancel: true,
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'opened',
    purchase: freshPlusPurchase,
  });
  expect(cloud.cancelAlipayPurchase).toHaveBeenCalledWith('unknown-plan');
  expect(openAlipayUrl).toHaveBeenLastCalledWith(deepLink);

  // Non-cancellable cross-plan conflict refuses to launch wrong plan link.
  cloud.createAlipayPurchase.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'pro-locked' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'pro-locked',
    plan_id: 'pro',
    can_cancel: false,
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'failed',
    code: 'ALIPAY_PURCHASE_CONFLICT',
  });
  expect(openAlipayUrl).toHaveBeenCalledTimes(1);
});

test('cancels and re-quotes a matching conflict without a confirmed first-cycle amount', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'purchase' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce({ ...purchase, first_cycle_amount_fen: undefined });
  await expect(controller.loadQuote('plus')).resolves.toMatchObject({ status: 'quote' });
  expect(cloud.cancelAlipayPurchase).toHaveBeenCalledWith('purchase');
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('returns a generic failure when a closed order conflicts after the single retry', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.createAlipayPurchase.mockRejectedValue(purchaseConflict({ purchase_id: 'purchase' }));
  cloud.getAlipayPurchase.mockResolvedValue({ ...purchase, status: 'closed' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'failed' });
  expect(cloud.createAlipayPurchase).toHaveBeenCalledTimes(2);
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('refuses to launch if replacement_id or refreshAlipayPurchase returns a different plan_id', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.createAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    status: 'superseded',
    replacement_id: 'other-plan-order',
  });
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'other-plan-order',
    plan_id: 'pro',
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'failed' });

  cloud.createAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    link_status: 'expired',
    can_refresh: true,
  });
  cloud.refreshAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'refreshed-wrong-plan',
    plan_id: 'pro',
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'failed' });
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('resolves async order creation and replacement_id within bounded retries', async () => {
  const { cloud, controller, openAlipayUrl, sleep } = setup();
  cloud.createAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'creating' });
  const replacementPurchase = {
    ...purchase,
    purchase_id: 'replacement',
    alipay_launch_link: 'alipays://pay?replacement=1',
  };
  cloud.getAlipayPurchase
    .mockResolvedValueOnce({
      ...purchase,
      status: 'superseded',
      replacement_id: 'replacement',
    })
    .mockResolvedValueOnce(replacementPurchase);

  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'opened',
    purchase: replacementPurchase,
  });
  expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000]);
  expect(cloud.getAlipayPurchase.mock.calls).toEqual([['purchase'], ['replacement']]);
  expect(openAlipayUrl).toHaveBeenCalledWith('alipays://pay?replacement=1');

  cloud.createAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'reserved' });
  cloud.getAlipayPurchase.mockResolvedValue({ ...purchase, status: 'creating' });
  sleep.mockClear();
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'failed' });
  expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000, 3000]);
});

test('handles quote expiry, synchronous paid without duplicate refresh, payment_verification_pending, and unrefreshable paid fallback', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.createAlipayPurchase.mockRejectedValueOnce({ status: 409, code: 'ALIPAY_QUOTE_EXPIRED' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'quote_expired',
  });

  cloud.createAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'paid' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'paid' });
  expect(cloud.refreshProvider).not.toHaveBeenCalled();

  cloud.createAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    recovery_pending: true,
    reason: 'payment_verification_pending',
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'already_active',
    reason: 'payment_verification_pending',
  });
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);

  cloud.createAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    link_status: 'expired',
    can_refresh: true,
  });
  cloud.refreshAlipayPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'ALIPAY_PURCHASE_NOT_REFRESHABLE',
  });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'paid' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'paid' });

  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('aborts async creation wait cleanly without opening Alipay', async () => {
  const { cloud, controller, openAlipayUrl, sleep } = setup();
  const abort = new AbortController();
  cloud.createAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'creating' });
  sleep.mockImplementationOnce(async () => abort.abort());

  await expect(
    controller.submitPurchase({ ...submitParams, signal: abort.signal }),
  ).rejects.toThrow();
  expect(cloud.getAlipayPurchase).not.toHaveBeenCalled();
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test.each([
  'ALIPAY_ACQUISITION_PAUSED',
  'ALIPAY_AGREEMENT_UNAVAILABLE',
  'ALIPAY_CHANNEL_NOT_READY',
])('returns failed with %s without retries', async (code) => {
  const { cloud, controller, sleep } = setup();
  cloud.createAlipayPurchase.mockRejectedValueOnce({ status: 503, code });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'failed',
    code,
  });
  expect(cloud.getAlipayQuote).not.toHaveBeenCalled();
  expect(sleep).not.toHaveBeenCalled();
});

test('emits privacy-safe diagnostic logs for Alipay launch and order failures without leaking URLs or purchase IDs', async () => {
  const logs: LogRecord[] = [];
  const uninstall = installLogWriter((record) => logs.push(record));
  try {
    const { cloud, controller, openAlipayUrl } = setup();
    const secretPurchaseId = 'secret-purchase-123';

    openAlipayUrl.mockRejectedValueOnce(new Error('Expected an alipays: URL'));
    cloud.createAlipayPurchase.mockResolvedValueOnce({
      ...purchase,
      purchase_id: secretPurchaseId,
      alipay_launch_link: 'https://openapi.alipay.com/gateway.do?sign=secret123',
    });
    await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
      status: 'failed',
      code: 'ALIPAY_LAUNCH_FAILED',
    });
    expect(logs.at(-1)).toMatchObject({
      level: 'warn',
      module: 'AlipayCheckout',
      message: 'Alipay checkout failed',
      serviceName: 'AlipayCheckout',
      operation: 'alipay.launch',
      phase: 'validate_link',
      reasonCode: 'unexpected_protocol_https',
      code: 'ALIPAY_LAUNCH_FAILED',
    });
    expect(JSON.stringify(logs.at(-1))).not.toMatch(
      /openapi\.alipay\.com|secret123|secret-purchase-123/,
    );

    openAlipayUrl.mockRejectedValueOnce(new Error('No activity found'));
    cloud.createAlipayPurchase.mockResolvedValueOnce({
      ...purchase,
      purchase_id: secretPurchaseId,
      alipay_launch_link: 'alipays://platformapi/startapp?sign=secret456',
    });
    await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
      status: 'failed',
      code: 'ALIPAY_LAUNCH_FAILED',
    });
    expect(logs.at(-1)).toMatchObject({
      level: 'warn',
      module: 'AlipayCheckout',
      message: 'Alipay checkout failed',
      serviceName: 'AlipayCheckout',
      operation: 'alipay.launch',
      phase: 'open_url',
      reasonCode: 'open_url_rejected',
      code: 'ALIPAY_LAUNCH_FAILED',
    });
    expect(JSON.stringify(logs.at(-1))).not.toMatch(/secret456|secret-purchase-123/);

    openAlipayUrl.mockResolvedValueOnce('unavailable');
    cloud.createAlipayPurchase.mockResolvedValueOnce({
      ...purchase,
      purchase_id: secretPurchaseId,
    });
    await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
      status: 'alipay_not_installed',
    });
    expect(logs.at(-1)).toMatchObject({
      level: 'warn',
      module: 'AlipayCheckout',
      message: 'Alipay checkout failed',
      serviceName: 'AlipayCheckout',
      operation: 'alipay.launch',
      phase: 'open_url',
      reasonCode: 'app_unavailable',
    });

    cloud.createAlipayPurchase.mockResolvedValueOnce({
      ...purchase,
      purchase_id: secretPurchaseId,
      status: 'create_rejected',
      reason: 'rejected:INVALID_PARAMETER:parameter_price_id',
      alipay_launch_link: undefined,
    });
    await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'failed' });
    expect(logs.at(-1)).toMatchObject({
      level: 'warn',
      module: 'AlipayCheckout',
      message: 'Alipay checkout failed',
      serviceName: 'AlipayCheckout',
      operation: 'alipay.launch',
      phase: 'launch_from_purchase',
      reasonCode: 'status_not_launchable',
      code: 'rejected:INVALID_PARAMETER:parameter_price_id',
      outcome: 'create_rejected',
    });
    expect(JSON.stringify(logs.at(-1))).not.toContain(secretPurchaseId);

    cloud.createAlipayPurchase.mockResolvedValueOnce({
      ...purchase,
      purchase_id: secretPurchaseId,
      status: 'awaiting_payment',
      alipay_launch_link: undefined,
      reason: undefined,
    });
    await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'failed' });
    expect(logs.at(-1)).toMatchObject({
      level: 'warn',
      module: 'AlipayCheckout',
      message: 'Alipay checkout failed',
      serviceName: 'AlipayCheckout',
      operation: 'alipay.launch',
      phase: 'launch_from_purchase',
      reasonCode: 'missing_launch_link',
      outcome: 'awaiting_payment',
    });

    cloud.createAlipayPurchase.mockResolvedValueOnce({
      ...purchase,
      purchase_id: secretPurchaseId,
      plan_id: 'other-plan',
    });
    await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'failed' });
    expect(logs.at(-1)).toMatchObject({
      level: 'warn',
      module: 'AlipayCheckout',
      message: 'Alipay checkout failed',
      serviceName: 'AlipayCheckout',
      operation: 'alipay.launch',
      phase: 'launch_from_purchase',
      reasonCode: 'plan_mismatch',
      outcome: 'awaiting_payment',
    });
  } finally {
    uninstall();
  }
});

test('checkPurchaseOnReturn polls checkAlipayPurchase with short backoff until paid, closed, awaiting_payment, or replacement', async () => {
  const { cloud, controller, sleep } = setup();

  // Delayed webhook: awaiting_payment -> awaiting_payment -> paid on third check.
  cloud.checkAlipayPurchase
    .mockResolvedValueOnce(purchase)
    .mockResolvedValueOnce(purchase)
    .mockResolvedValueOnce({ ...purchase, status: 'paid' });

  await expect(controller.checkPurchaseOnReturn({ purchaseId: 'purchase' })).resolves.toEqual({
    status: 'paid',
  });
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase'], ['purchase'], ['purchase']]);
  expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1500, 3000]);
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);

  // Follows replacement_id during return check.
  sleep.mockClear();
  cloud.checkAlipayPurchase
    .mockResolvedValueOnce({ ...purchase, status: 'superseded', replacement_id: 'rep-order' })
    .mockResolvedValueOnce({ ...purchase, purchase_id: 'rep-order', status: 'paid' });
  await expect(controller.checkPurchaseOnReturn({ purchaseId: 'purchase' })).resolves.toEqual({
    status: 'paid',
  });
  expect(cloud.checkAlipayPurchase.mock.calls.slice(-2)).toEqual([['purchase'], ['rep-order']]);
  expect(sleep).not.toHaveBeenCalled();

  // Closed order returns closed immediately without waiting.
  cloud.checkAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'closed' });
  await expect(controller.checkPurchaseOnReturn({ purchaseId: 'purchase' })).resolves.toEqual({
    status: 'closed',
  });

  // Exhausting return polls while unpaid returns awaiting_payment with latest purchase.
  sleep.mockClear();
  cloud.checkAlipayPurchase.mockResolvedValue(purchase);
  await expect(controller.checkPurchaseOnReturn({ purchaseId: 'purchase' })).resolves.toEqual({
    status: 'awaiting_payment',
    purchase,
  });
  expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1500, 3000, 5000]);

  // Recovers across transient NETWORK_ERROR and succeeds once checkAlipayPurchase responds paid.
  sleep.mockClear();
  cloud.checkAlipayPurchase
    .mockRejectedValueOnce({ code: 'NETWORK_ERROR' })
    .mockResolvedValueOnce({ ...purchase, status: 'paid' });
  await expect(controller.checkPurchaseOnReturn({ purchaseId: 'purchase' })).resolves.toEqual({
    status: 'paid',
  });
  expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1500]);

  // Rejects mismatched plan_id when following replacement_id during return check.
  sleep.mockClear();
  cloud.checkAlipayPurchase
    .mockResolvedValueOnce({ ...purchase, status: 'superseded', replacement_id: 'pro-rep' })
    .mockResolvedValueOnce({
      ...purchase,
      purchase_id: 'pro-rep',
      plan_id: 'pro',
      status: 'paid',
    });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: 'purchase', planId: 'plus' }),
  ).resolves.toEqual({ status: 'failed' });
  expect(sleep).not.toHaveBeenCalled();

  // Returns verification_pending after exhausting budget without refreshing mid-loop.
  sleep.mockClear();
  cloud.refreshProvider.mockClear();
  const pendingVerification = { ...purchase, recovery_pending: true };
  cloud.checkAlipayPurchase.mockResolvedValue(pendingVerification);
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: 'purchase', planId: 'plus' }),
  ).resolves.toEqual({
    status: 'verification_pending',
    purchase: pendingVerification,
  });
  expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1500, 3000, 5000]);
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);

  // Replacement hops count against the single total request budget (4 max checks).
  sleep.mockClear();
  cloud.checkAlipayPurchase
    .mockResolvedValueOnce({ ...purchase, status: 'superseded', replacement_id: 'hop-1' })
    .mockResolvedValueOnce({ ...purchase, purchase_id: 'hop-1', status: 'awaiting_payment' })
    .mockResolvedValueOnce({
      ...purchase,
      purchase_id: 'hop-1',
      status: 'superseded',
      replacement_id: 'hop-2',
    })
    .mockResolvedValueOnce({ ...purchase, purchase_id: 'hop-2', status: 'awaiting_payment' });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: 'purchase', planId: 'plus' }),
  ).resolves.toEqual({
    status: 'awaiting_payment',
    purchase: { ...purchase, purchase_id: 'hop-2', status: 'awaiting_payment' },
  });
  expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([3000]);
});

test('passes launch pending token into clearReturnPending when launch fails or is unavailable', async () => {
  const token = Symbol('launch-1');
  const markReturnPending = jest.fn().mockReturnValue(token);
  const clearReturnPending = jest.fn();
  const { cloud, openAlipayUrl } = setup();
  const customController = createAlipayCheckoutController({
    cloud,
    openAlipayUrl,
    markReturnPending,
    clearReturnPending,
    generateFlowId: () => flowId,
  });

  openAlipayUrl.mockResolvedValueOnce('unavailable');
  await expect(customController.submitPurchase(submitParams)).resolves.toEqual({
    status: 'alipay_not_installed',
  });
  expect(markReturnPending).toHaveBeenCalledWith(purchase);
  expect(clearReturnPending).toHaveBeenCalledWith(token);
});

test('loadPendingPurchase resumes awaiting_payment order directly without calling getAlipayQuote', async () => {
  const { cloud, controller } = setup();
  const pending = { ...purchase, purchase_id: 'pending-direct' };
  cloud.getAlipayPurchase.mockResolvedValueOnce(pending);

  await expect(controller.loadPendingPurchase('plus', 'pending-direct')).resolves.toEqual({
    status: 'resume',
    purchase: pending,
    flowId,
  });
  expect(cloud.getAlipayPurchase).toHaveBeenCalledWith('pending-direct');
  expect(cloud.getAlipayQuote).not.toHaveBeenCalled();
});

test('loadPendingPurchase falls back to getAlipayQuote only when closed or ALIPAY_PURCHASE_NOT_FOUND, and refreshes plans', async () => {
  const { cloud, controller } = setup();
  cloud.getAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'closed' });

  await expect(controller.loadPendingPurchase('plus', 'closed-order')).resolves.toEqual({
    status: 'quote',
    quote,
    flowId,
  });
  expect(cloud.refresh).toHaveBeenCalledWith('manual');
  expect(cloud.getAlipayQuote).toHaveBeenCalledWith('plus', flowId);

  cloud.refresh.mockClear();
  cloud.getAlipayPurchase.mockRejectedValueOnce({
    status: 404,
    code: 'ALIPAY_PURCHASE_NOT_FOUND',
  });
  await expect(controller.loadPendingPurchase('plus', 'missing-order')).resolves.toEqual({
    status: 'quote',
    quote,
    flowId: retryFlowId,
  });
  expect(cloud.refresh).toHaveBeenCalledWith('manual');
  expect(cloud.getAlipayQuote).toHaveBeenCalledWith('plus', retryFlowId);

  cloud.getAlipayQuote.mockClear();
  cloud.getAlipayPurchase.mockRejectedValueOnce({
    status: 404,
    code: 'ALIPAY_CHECKOUT_UNAVAILABLE',
  });
  await expect(controller.loadPendingPurchase('plus', 'paused-order')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'failed', code: 'ALIPAY_CHECKOUT_UNAVAILABLE' },
  });
  expect(cloud.getAlipayQuote).not.toHaveBeenCalled();
});

test('loadPendingPurchase returns paid outcome when the pending order is already paid', async () => {
  const { cloud, controller } = setup();
  cloud.getAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'paid' });

  await expect(controller.loadPendingPurchase('plus', 'paid-order')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'paid' },
  });
  expect(cloud.getAlipayQuote).not.toHaveBeenCalled();
});

test('loadPendingPurchase follows superseded replacement_id to resume the replacement order', async () => {
  const { cloud, controller } = setup();
  const replacement = { ...purchase, purchase_id: 'replacement-order' };
  cloud.getAlipayPurchase
    .mockResolvedValueOnce({
      ...purchase,
      purchase_id: 'old-order',
      status: 'superseded',
      replacement_id: 'replacement-order',
    })
    .mockResolvedValueOnce(replacement);

  await expect(controller.loadPendingPurchase('plus', 'old-order')).resolves.toEqual({
    status: 'resume',
    purchase: replacement,
    flowId,
  });
  expect(cloud.getAlipayPurchase.mock.calls).toEqual([['old-order'], ['replacement-order']]);
  expect(cloud.getAlipayQuote).not.toHaveBeenCalled();
});

test('loadPendingPurchase never silently cancels non-resumable active orders even when can_cancel is true', async () => {
  const { cloud, controller } = setup();

  // QR-only order (link_status=available without alipay_launch_link)
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'qr-only',
    alipay_launch_link: undefined,
    link_status: 'available',
    can_cancel: true,
  });
  await expect(controller.loadPendingPurchase('plus', 'qr-only')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'failed', code: 'ALIPAY_PURCHASE_CONFLICT' },
  });

  // awaiting_customer + reason=contact_required
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'need-contact',
    status: 'awaiting_customer',
    reason: 'contact_required',
    alipay_launch_link: undefined,
    can_cancel: true,
  });
  await expect(controller.loadPendingPurchase('plus', 'need-contact')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'failed', code: 'ALIPAY_CONTACT_REQUIRED' },
  });

  // awaiting_customer + support_required
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'need-support',
    status: 'awaiting_customer',
    support_required: true,
    alipay_launch_link: undefined,
    can_cancel: true,
  });
  await expect(controller.loadPendingPurchase('plus', 'need-support')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'failed', code: 'ALIPAY_PURCHASE_CONFLICT' },
  });

  // Expired link with can_refresh=false
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'expired-no-refresh',
    link_status: 'expired',
    can_refresh: false,
    can_cancel: true,
  });
  await expect(controller.loadPendingPurchase('plus', 'expired-no-refresh')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'failed', code: 'ALIPAY_PURCHASE_CONFLICT' },
  });

  expect(cloud.cancelAlipayPurchase).not.toHaveBeenCalled();
  expect(cloud.getAlipayQuote).not.toHaveBeenCalled();
});
