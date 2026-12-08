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
    refreshAlipayPurchase: jest.fn().mockResolvedValue(purchase),
    cancelAlipayPurchase: jest.fn().mockResolvedValue({ ...purchase, status: 'closed' }),
    refresh: jest.fn().mockResolvedValue(undefined),
    refreshProvider: jest.fn().mockResolvedValue(undefined),
    refreshBillingMethods: jest.fn().mockResolvedValue(undefined),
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

  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'opened' });
  expect(cloud.createAlipayPurchase).toHaveBeenCalledWith({
    planId: 'plus',
    quoteVersion: quote.quote_version,
    offerType: quote.offer_type,
    flowId,
  });
  expect(openAlipayUrl).toHaveBeenCalledWith(deepLink);
  expect(markReturnPending).toHaveBeenCalledTimes(1);
  expect(clearReturnPending).not.toHaveBeenCalled();
  expect(events).toEqual(['markReturnPending', 'openAlipayUrl']);
});

test.each(['unavailable', 'throw'] as const)(
  'clears pending return and reports alipay_not_installed when launch returns %s',
  async (mode) => {
    const { controller, openAlipayUrl, markReturnPending, clearReturnPending } = setup();
    if (mode === 'unavailable') openAlipayUrl.mockResolvedValueOnce('unavailable');
    else openAlipayUrl.mockRejectedValueOnce(new Error('Expected an alipays: URL'));

    await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
      status: 'alipay_not_installed',
    });
    expect(markReturnPending).toHaveBeenCalledTimes(1);
    expect(clearReturnPending).toHaveBeenCalledTimes(1);
  },
);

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
    expect(cloud.refreshBillingMethods).toHaveBeenCalledTimes(2);
    expect(openAlipayUrl).not.toHaveBeenCalled();
  },
);

test('transparently launches or refreshes a same-plan conflict from loadQuote or submitPurchase', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'existing' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce({ ...purchase, purchase_id: 'existing' });
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'opened' },
  });
  expect(cloud.getAlipayPurchase).toHaveBeenCalledWith('existing');
  expect(openAlipayUrl).toHaveBeenCalledWith(deepLink);
  expect(cloud.createAlipayPurchase).not.toHaveBeenCalled();

  cloud.createAlipayPurchase.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'expired-id' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'expired-id',
    plan_id: undefined,
    link_status: 'expired',
    can_refresh: true,
  });
  cloud.refreshAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'refreshed-id',
    alipay_launch_link: 'alipays://pay?refreshed=1',
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'opened' });
  expect(cloud.refreshAlipayPurchase).toHaveBeenCalledWith('expired-id');
  expect(openAlipayUrl).toHaveBeenLastCalledWith('alipays://pay?refreshed=1');
});

test('cancels a cancellable cross-plan conflict and retries once, without launching wrong plan link', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.getAlipayQuote
    .mockRejectedValueOnce(purchaseConflict({ purchase_id: 'plus-order' }))
    .mockResolvedValueOnce({ ...quote, plan_id: 'pro', flow_id: retryFlowId });
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'plus-order',
    plan_id: 'plus',
    can_cancel: true,
  });

  await expect(controller.loadQuote('pro')).resolves.toEqual({
    status: 'quote',
    quote: { ...quote, plan_id: 'pro', flow_id: retryFlowId },
    flowId: retryFlowId,
  });
  expect(cloud.cancelAlipayPurchase).toHaveBeenCalledWith('plus-order');
  expect(cloud.getAlipayQuote).toHaveBeenCalledTimes(2);
  expect(openAlipayUrl).not.toHaveBeenCalled();

  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'plus-locked' }));
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'plus-locked',
    plan_id: 'plus',
    can_cancel: false,
  });
  await expect(controller.loadQuote('pro')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'failed', code: 'ALIPAY_PURCHASE_CONFLICT' },
  });
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('resolves async order creation and replacement_id within bounded retries', async () => {
  const { cloud, controller, openAlipayUrl, sleep } = setup();
  cloud.createAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'creating' });
  cloud.getAlipayPurchase
    .mockResolvedValueOnce({
      ...purchase,
      status: 'superseded',
      replacement_id: 'replacement',
    })
    .mockResolvedValueOnce({
      ...purchase,
      purchase_id: 'replacement',
      alipay_launch_link: 'alipays://pay?replacement=1',
    });

  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'opened' });
  expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000]);
  expect(cloud.getAlipayPurchase.mock.calls).toEqual([['purchase'], ['replacement']]);
  expect(openAlipayUrl).toHaveBeenCalledWith('alipays://pay?replacement=1');

  cloud.createAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'reserved' });
  cloud.getAlipayPurchase.mockResolvedValue({ ...purchase, status: 'creating' });
  sleep.mockClear();
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'failed' });
  expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000, 3000]);
});

test('handles quote expiry, synchronous paid, payment_verification_pending, and unrefreshable paid fallback', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.createAlipayPurchase.mockRejectedValueOnce({ status: 409, code: 'ALIPAY_QUOTE_EXPIRED' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'quote_expired',
  });

  cloud.createAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'paid' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'paid' });

  cloud.createAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    recovery_pending: true,
    reason: 'payment_verification_pending',
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'already_active',
    reason: 'payment_verification_pending',
  });

  cloud.createAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    link_status: 'expired',
    can_refresh: true,
  });
  cloud.refreshAlipayPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'ALIPAY_PURCHASE_NOT_REFRESHABLE',
  });
  cloud.getAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'paid' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'paid' });

  expect(cloud.refreshProvider).toHaveBeenCalledTimes(3);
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
