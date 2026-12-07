import {
  CloudAlipayPurchaseSchema,
  CloudAlipayQuoteSchema,
  type CloudModule,
} from '@/shared/contracts/cloud';

import {
  ALIPAY_POLL_MAX_DURATION_MS,
  createAlipayCheckoutController,
  formatCnyFen,
  hasValidAlipayAgreements,
  readAlipayHttpError,
} from '../alipayCheckoutController';
import {
  readPendingAlipayPurchase,
  resetAlipayPendingPurchaseStoreForTests,
  writePendingAlipayPurchase,
} from '../alipayPendingPurchaseStore';

const scope = { apiOrigin: 'https://cloud.example', accountId: 'account' };
const plusScope = { ...scope, planId: 'plus' };
const proScope = { ...scope, planId: 'pro' };
const flowId = 'c087cbbc-6d64-422b-9cf3-52089d3c1d0b';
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
const submit = { scope, planId: 'plus', quote, flowId, agreementsAccepted: true };
const operation = { scope, purchaseId: 'purchase' };

function purchaseConflict(details: { purchase_id?: string; reason?: string }) {
  return { status: 409, code: 'ALIPAY_PURCHASE_CONFLICT', details };
}

function setup() {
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
    refreshBillingMethods: jest.fn().mockResolvedValue(undefined),
  };
  const openAlipayUrl = jest.fn().mockResolvedValue('opened');
  const sleep = jest.fn().mockResolvedValue(undefined);
  const controller = createAlipayCheckoutController({
    cloud,
    openAlipayUrl,
    sleep,
    now: () => 42,
    generateFlowId: () => flowId.toUpperCase(),
  });
  return { cloud, controller, openAlipayUrl, sleep };
}

function resumeFixture() {
  writePendingAlipayPurchase(scope, {
    purchaseId: 'purchase',
    planId: 'plus',
    flowId,
    updatedAt: 41,
  });
}

afterEach(resetAlipayPendingPurchaseStoreForTests);

test.each([
  [4900, '¥49'],
  [4990, '¥49.90'],
  [4950, '¥49.50'],
  [4905, '¥49.05'],
  [0, '¥0'],
])('formats %d fen exactly', (fen, label) => expect(formatCnyFen(fen)).toBe(label));

test('quotes with a strict lowercase UUIDv4 and never substitutes price or offer fields', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  await expect(controller.loadQuote('plus')).resolves.toMatchObject({
    status: 'quote',
    quote,
    flowId,
  });
  expect(cloud.getAlipayQuote).toHaveBeenCalledWith('plus', flowId);
  await expect(controller.submitPurchase(submit)).resolves.toMatchObject({
    status: 'awaiting_return',
  });
  expect(cloud.createAlipayPurchase).toHaveBeenCalledWith({
    planId: 'plus',
    quoteVersion: quote.quote_version,
    offerType: quote.offer_type,
    flowId,
  });
  expect(openAlipayUrl).toHaveBeenCalledWith(deepLink);
  expect(readPendingAlipayPurchase(scope)).toEqual({
    purchaseId: 'purchase',
    planId: 'plus',
    flowId,
    updatedAt: 42,
  });
});

test('requires explicit consent and both HTTPS agreements before creating an order', async () => {
  const { cloud, controller } = setup();
  const noRenewal = CloudAlipayQuoteSchema.parse({
    ...quote,
    agreement_documents: {
      service_terms_url: 'https://example.test/terms',
      renewal_terms_url: null,
    },
  });
  cloud.getAlipayQuote.mockResolvedValueOnce(noRenewal);
  await expect(controller.loadQuote('plus')).resolves.toMatchObject({
    status: 'agreementsUnavailable',
  });
  const loopbackTerms = CloudAlipayQuoteSchema.parse({
    ...quote,
    agreement_documents: {
      service_terms_url: 'http://localhost:8000/terms',
      renewal_terms_url: 'https://example.test/renewal',
    },
  });
  expect(hasValidAlipayAgreements(loopbackTerms)).toBe(false);
  await expect(controller.submitPurchase({ ...submit, quote: loopbackTerms })).resolves.toEqual({
    status: 'agreements_required',
  });
  await expect(controller.submitPurchase({ ...submit, quote: noRenewal })).resolves.toEqual({
    status: 'agreements_required',
  });
  await expect(
    controller.submitPurchase({ ...submit, agreementsAccepted: false }),
  ).resolves.toEqual({ status: 'agreements_required' });
  expect(cloud.createAlipayPurchase).not.toHaveBeenCalled();
});

test.each(['unavailable', 'invalid scheme'])(
  'keeps an existing order when the Alipay app launch returns %s',
  async (result) => {
    const { cloud, controller, openAlipayUrl } = setup();
    if (result === 'unavailable') openAlipayUrl.mockResolvedValueOnce(result);
    else openAlipayUrl.mockRejectedValueOnce(new Error('Expected an alipays: URL'));
    await expect(controller.submitPurchase(submit)).resolves.toMatchObject({
      status: 'alipay_not_installed',
      purchaseId: 'purchase',
      canCancel: true,
    });
    cloud.checkAlipayPurchase.mockResolvedValueOnce({
      ...purchase,
      link_status: 'expired',
      can_refresh: true,
    });
    await expect(controller.submitPurchase(submit)).resolves.toMatchObject({
      status: 'link_expired',
    });
    expect(cloud.createAlipayPurchase).toHaveBeenCalledTimes(1);
    expect(openAlipayUrl).toHaveBeenCalledTimes(1);
  },
);

test('offers continuation for a QR-only order and never launches or creates a second order', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.createAlipayPurchase.mockResolvedValueOnce({ ...purchase, alipay_launch_link: undefined });
  await expect(controller.submitPurchase(submit)).resolves.toMatchObject({
    status: 'link_unavailable_web_continue',
    canContinueOnWeb: true,
    purchaseId: 'purchase',
  });
  expect(openAlipayUrl).not.toHaveBeenCalled();
  expect(cloud.createAlipayPurchase).toHaveBeenCalledTimes(1);
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('purchase');
});

test('returns a payable order from lookup after one check with no poll or launch', async () => {
  resumeFixture();
  const { cloud, controller, openAlipayUrl, sleep } = setup();
  await expect(controller.recoverPendingPurchase(operation)).resolves.toMatchObject({
    status: 'awaiting_payment',
    purchaseId: 'purchase',
    canOpenAlipay: true,
    canCancel: true,
  });
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase']]);
  expect(cloud.getAlipayPurchase).not.toHaveBeenCalled();
  expect(sleep).not.toHaveBeenCalled();
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('exposes payable actions on foreground return, then polls with bounded backoff', async () => {
  resumeFixture();
  const { cloud, controller, openAlipayUrl, sleep } = setup();
  const onUpdate = jest.fn();
  const payable = { ...purchase, can_refresh: true, support_required: true };
  cloud.checkAlipayPurchase.mockResolvedValue(payable);
  cloud.getAlipayPurchase.mockResolvedValue(payable);
  sleep.mockImplementationOnce(async () => {
    expect(onUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'awaiting_payment', canOpenAlipay: true, isPolling: true }),
    );
    expect(cloud.getAlipayPurchase).not.toHaveBeenCalled();
  });
  await expect(
    controller.recoverPendingPurchase({ ...operation, mode: 'foreground_return', onUpdate }),
  ).resolves.toMatchObject({
    status: 'confirming_timeout',
    purchaseId: 'purchase',
    supportRequired: true,
    canOpenAlipay: true,
    canRefresh: true,
    canCancel: true,
    isPolling: false,
  });
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase']]);
  expect(cloud.getAlipayPurchase.mock.calls.every(([id]) => id === 'purchase')).toBe(true);
  const delays = sleep.mock.calls.map(([delay]) => delay as number);
  expect(delays.slice(0, 5)).toEqual([2000, 4000, 8000, 8000, 8000]);
  expect(delays.reduce((total, delay) => total + delay, 0)).toBe(ALIPAY_POLL_MAX_DURATION_MS);
  expect(cloud.getAlipayPurchase).toHaveBeenCalledTimes(delays.length - 1);
  expect(onUpdate).toHaveBeenCalledTimes(2);
  expect(openAlipayUrl).not.toHaveBeenCalled();
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('purchase');
});

test('publishes changed actions during foreground polling and stops on a verified payment', async () => {
  resumeFixture();
  const { cloud, controller } = setup();
  const onUpdate = jest.fn();
  cloud.getAlipayPurchase
    .mockResolvedValueOnce({ ...purchase, can_cancel: false, can_refresh: true })
    .mockResolvedValueOnce({ ...purchase, status: 'paid' });
  await expect(
    controller.recoverPendingPurchase({ ...operation, mode: 'foreground_return', onUpdate }),
  ).resolves.toMatchObject({ status: 'paid', isPolling: false });
  expect(onUpdate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      status: 'awaiting_payment',
      isPolling: true,
      canCancel: false,
      canRefresh: true,
    }),
  );
  expect(readPendingAlipayPurchase(scope)).toBeUndefined();
});

test('handles asynchronous creation, transient reads, and Retry-After while tracking a replacement', async () => {
  const { cloud, controller, openAlipayUrl, sleep } = setup();
  cloud.createAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'creating' });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    status: 'superseded',
    replacement_id: 'replacement',
  });
  cloud.getAlipayPurchase
    .mockRejectedValueOnce({ status: 429, code: 'RATE_LIMITED', retryAfter: '12' })
    .mockRejectedValueOnce({ kind: 'network' })
    .mockResolvedValueOnce({ ...purchase, purchase_id: 'replacement', status: 'paid' });
  await expect(controller.submitPurchase(submit)).resolves.toEqual({
    status: 'paid',
    purchaseId: 'replacement',
    planId: 'plus',
  });
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase']]);
  expect(cloud.getAlipayPurchase.mock.calls).toEqual([
    ['replacement'],
    ['replacement'],
    ['replacement'],
  ]);
  expect(sleep.mock.calls.map(([delay]) => delay)).toEqual([2000, 12_000, 8_000]);
  expect(readPendingAlipayPurchase(scope)).toBeUndefined();
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);
  expect(cloud.refreshBillingMethods).toHaveBeenCalledWith('manual');
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('aborts during recovery before issuing any further status request', async () => {
  resumeFixture();
  const { cloud, controller, sleep } = setup();
  const abort = new AbortController();
  sleep.mockImplementationOnce(async () => abort.abort());
  await expect(
    controller.recoverPendingPurchase({
      ...operation,
      signal: abort.signal,
      mode: 'foreground_return',
    }),
  ).rejects.toThrow();
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledTimes(1);
  expect(cloud.getAlipayPurchase).not.toHaveBeenCalled();
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('purchase');
});

test('manual GET-only polling does not check or automatically launch an expired order', async () => {
  resumeFixture();
  const { cloud, controller, openAlipayUrl, sleep } = setup();
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    link_status: 'expired',
    can_refresh: true,
  });
  await expect(
    controller.recoverPendingPurchase({ ...operation, skipCheck: true }),
  ).resolves.toMatchObject({
    status: 'link_expired',
    canRefresh: true,
    canCancel: true,
    canOpenAlipay: false,
  });
  expect(cloud.checkAlipayPurchase).not.toHaveBeenCalled();
  expect(sleep).not.toHaveBeenCalled();
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('does not expose pay or cancel actions while Cloud is verifying payment', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.createAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    reason: 'payment_verification_pending',
  });
  const verifying = {
    ...purchase,
    status: 'exception',
    recovery_pending: true,
    support_required: true,
    can_refresh: true,
  };
  cloud.checkAlipayPurchase.mockResolvedValue(verifying);
  cloud.getAlipayPurchase.mockResolvedValue(verifying);
  const outcome = await controller.submitPurchase(submit);
  expect(outcome).toEqual({
    status: 'confirming_timeout',
    purchaseId: 'purchase',
    planId: 'plus',
    canCancel: false,
    canOpenAlipay: false,
    canContinueOnWeb: false,
    canRefresh: false,
    supportRequired: false,
  });
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('purchase');
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('attaches an existing purchase from a quote conflict without creating an order', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'other',
  });
  await expect(
    controller.recoverConflict(
      purchaseConflict({ purchase_id: 'other' }),
      { scope },
      {
        planId: 'plus',
        flowId,
      },
    ),
  ).resolves.toMatchObject({ status: 'awaiting_payment', purchaseId: 'other' });
  expect(readPendingAlipayPurchase(scope)).toMatchObject({
    purchaseId: 'other',
    planId: 'plus',
    flowId,
  });
  expect(cloud.createAlipayPurchase).not.toHaveBeenCalled();
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('uses the conflict order’s server-confirmed plan and removes its legacy duplicate', async () => {
  const { cloud, controller } = setup();
  writePendingAlipayPurchase(scope, { purchaseId: 'purchase', updatedAt: 1 });
  await expect(
    controller.resolveFailure(
      purchaseConflict({ purchase_id: 'purchase' }),
      { scope: proScope },
      { planId: 'pro', flowId },
    ),
  ).resolves.toMatchObject({ status: 'awaiting_payment', purchaseId: 'purchase', planId: 'plus' });

  expect(cloud.checkAlipayPurchase).toHaveBeenCalledWith('purchase');
  expect(readPendingAlipayPurchase(plusScope)).toEqual({
    purchaseId: 'purchase',
    planId: 'plus',
    updatedAt: 42,
  });
  expect(readPendingAlipayPurchase(scope)).toEqual(readPendingAlipayPurchase(plusScope));
  expect(readPendingAlipayPurchase(proScope)).toBeUndefined();
});

test.each([
  { error: { status: 404, code: 'ALIPAY_PURCHASE_NOT_FOUND' }, status: 'not_found' },
  { error: purchaseConflict({ reason: 'active_subscription' }), status: 'already_active' },
  { error: { status: 503, code: 'CLOUD_SERVICE_UNAVAILABLE' }, status: 'confirming_timeout' },
])(
  'does not assign a conflict order to the selected plan after $status',
  async ({ error, status }) => {
    const { cloud, controller } = setup();
    cloud.checkAlipayPurchase.mockRejectedValue(error);
    cloud.getAlipayPurchase.mockRejectedValue(error);
    await expect(
      controller.resolveFailure(
        purchaseConflict({ purchase_id: 'unknown-owner' }),
        { scope: proScope },
        { planId: 'pro', flowId },
      ),
    ).resolves.toMatchObject({ status, purchaseId: 'unknown-owner' });
    expect(readPendingAlipayPurchase(scope)).toBeUndefined();
    expect(readPendingAlipayPurchase(plusScope)).toBeUndefined();
    expect(readPendingAlipayPurchase(proScope)).toBeUndefined();
  },
);

test.each(['awaiting_payment', 'exception'])(
  'creates Pro while Plus has a %s order',
  async (status) => {
    resumeFixture();
    const { cloud, controller } = setup();
    cloud.checkAlipayPurchase.mockResolvedValue({ ...purchase, status });
    cloud.createAlipayPurchase.mockResolvedValue({
      ...purchase,
      purchase_id: 'order-pro',
      plan_id: 'pro',
    });

    await expect(controller.submitPurchase({ ...submit, planId: 'pro' })).resolves.toMatchObject({
      status: 'awaiting_return',
      purchaseId: 'order-pro',
      planId: 'pro',
    });
    expect(cloud.createAlipayPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ planId: 'pro' }),
    );
    expect(cloud.checkAlipayPurchase).not.toHaveBeenCalled();
    expect(readPendingAlipayPurchase(plusScope)?.purchaseId).toBe('purchase');
    expect(readPendingAlipayPurchase(proScope)?.purchaseId).toBe('order-pro');
  },
);

test.each([
  { kind: 'network' },
  { kind: 'timeout' },
  { status: 503, code: 'CLOUD_SERVICE_UNAVAILABLE' },
])('locates a lost create response from the same flow (%o)', async (error) => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.createAlipayPurchase.mockRejectedValueOnce(error);
  cloud.getAlipayQuote.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'located' }));
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'located',
    link_status: 'expired',
  });
  await expect(controller.submitPurchase(submit)).resolves.toMatchObject({
    status: 'link_expired',
    purchaseId: 'located',
  });
  expect(cloud.getAlipayQuote.mock.calls).toEqual([['plus', flowId]]);
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['located']]);
  expect(cloud.createAlipayPurchase).toHaveBeenCalledTimes(1);
  expect(openAlipayUrl).not.toHaveBeenCalled();
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('located');
});

test('reports unknown creation after one lookup fails to locate an ID', async () => {
  const { cloud, controller } = setup();
  cloud.createAlipayPurchase.mockRejectedValueOnce({ kind: 'network' });
  await expect(controller.submitPurchase(submit)).resolves.toEqual({ status: 'create_unknown' });
  expect(cloud.getAlipayQuote.mock.calls).toEqual([['plus', flowId]]);
  expect(cloud.createAlipayPurchase).toHaveBeenCalledTimes(1);
});

test('tracks existing orders in create conflict error details', async () => {
  const { cloud, controller } = setup();
  cloud.createAlipayPurchase.mockRejectedValueOnce(purchaseConflict({ purchase_id: 'existing' }));
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'existing',
    link_status: 'expired',
  });
  await expect(controller.submitPurchase(submit)).resolves.toMatchObject({
    status: 'link_expired',
    purchaseId: 'existing',
  });
  expect(cloud.createAlipayPurchase).toHaveBeenCalledTimes(1);
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('existing');
});

test('moves an uncertain create result when the server confirms a different owner plan', async () => {
  const { cloud, controller } = setup();
  cloud.createAlipayPurchase.mockRejectedValueOnce({
    status: 503,
    code: 'CLOUD_SERVICE_UNAVAILABLE',
    details: { purchase_id: 'purchase' },
  });
  await expect(controller.submitPurchase({ ...submit, planId: 'pro' })).resolves.toMatchObject({
    status: 'awaiting_payment',
    planId: 'plus',
    purchaseId: 'purchase',
  });
  expect(readPendingAlipayPurchase(plusScope)?.purchaseId).toBe('purchase');
  expect(readPendingAlipayPurchase(proScope)).toBeUndefined();
});

test.each(['entitlement_active', 'active_subscription', 'paid_period_active'])(
  'returns already_active for %s from create, re-quote, check and refresh',
  async (reason) => {
    const { cloud, controller } = setup();
    const error = purchaseConflict({ reason, purchase_id: 'purchase' });
    const expected = { status: 'already_active', purchaseId: 'purchase', planId: 'plus', reason };
    cloud.createAlipayPurchase.mockRejectedValueOnce(error);
    await expect(controller.submitPurchase(submit)).resolves.toEqual(expected);

    cloud.createAlipayPurchase.mockRejectedValueOnce({ kind: 'timeout' });
    cloud.getAlipayQuote.mockRejectedValueOnce(error);
    await expect(controller.submitPurchase(submit)).resolves.toEqual(expected);

    resumeFixture();
    cloud.checkAlipayPurchase.mockRejectedValueOnce(error);
    await expect(controller.recoverPendingPurchase(operation)).resolves.toEqual(expected);
    expect(readPendingAlipayPurchase(scope)).toBeUndefined();

    resumeFixture();
    cloud.refreshAlipayPurchase.mockRejectedValueOnce(error);
    await expect(controller.refreshPurchase(operation)).resolves.toEqual(expected);
    expect(readPendingAlipayPurchase(scope)).toBeUndefined();
    expect(cloud.refreshProvider).toHaveBeenCalledTimes(4);
    expect(cloud.refreshBillingMethods).toHaveBeenCalledTimes(4);
  },
);

test('returns actionable quote expiry and contact verification outcomes', async () => {
  const { cloud, controller } = setup();
  cloud.createAlipayPurchase
    .mockRejectedValueOnce({ status: 409, code: 'ALIPAY_QUOTE_EXPIRED' })
    .mockRejectedValueOnce({
      status: 409,
      code: 'ALIPAY_CONTACT_REQUIRED',
      details: { purchase_id: 'purchase' },
    });
  await expect(controller.submitPurchase(submit)).resolves.toEqual({ status: 'quote_expired' });
  await expect(controller.submitPurchase(submit)).resolves.toEqual({
    status: 'contact_required',
    purchaseId: 'purchase',
    planId: 'plus',
  });
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('purchase');
  cloud.checkAlipayPurchase.mockRejectedValueOnce({ status: 409, code: 'ALIPAY_CONTACT_REQUIRED' });
  await expect(controller.recoverPendingPurchase(operation)).resolves.toEqual({
    status: 'contact_required',
    purchaseId: 'purchase',
    planId: 'plus',
  });
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('purchase');
});

test.each([
  'ALIPAY_ACQUISITION_PAUSED',
  'ALIPAY_AGREEMENT_UNAVAILABLE',
  'ALIPAY_CHANNEL_NOT_READY',
])('returns %s without retries', async (code) => {
  const { cloud, controller, sleep } = setup();
  cloud.createAlipayPurchase.mockRejectedValueOnce({ status: 503, code });
  await expect(controller.submitPurchase(submit)).resolves.toMatchObject({
    status: 'unavailable',
    code,
  });
  expect(cloud.getAlipayQuote).not.toHaveBeenCalled();
  expect(sleep).not.toHaveBeenCalled();
});

test('refreshes into a new purchase before opening the new deep link', async () => {
  resumeFixture();
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.refreshAlipayPurchase.mockResolvedValueOnce({ ...purchase, purchase_id: 'new_id' });
  await expect(controller.refreshPurchase(operation)).resolves.toMatchObject({
    status: 'awaiting_return',
    purchaseId: 'new_id',
  });
  expect(cloud.refreshAlipayPurchase.mock.calls).toEqual([['purchase']]);
  expect(openAlipayUrl).toHaveBeenCalledWith(deepLink);
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('new_id');
});

test.each([
  ['refreshPurchase', 'refreshAlipayPurchase', 'ALIPAY_PURCHASE_NOT_REFRESHABLE'],
  ['cancelPurchase', 'cancelAlipayPurchase', 'ALIPAY_PURCHASE_NOT_CANCELLABLE'],
] as const)('runs one check when %s is refused', async (action, endpoint, code) => {
  resumeFixture();
  const { cloud, controller, openAlipayUrl } = setup();
  cloud[endpoint].mockRejectedValueOnce({ status: 409, code });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({ ...purchase, status: 'paid' });
  await expect(controller[action](operation)).resolves.toMatchObject({ status: 'paid' });
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase']]);
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test('cancels an unpaid order and reports a missing order without clearing other scopes', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  const otherScope = { ...scope, accountId: 'other' };
  writePendingAlipayPurchase(otherScope, { purchaseId: 'unrelated', updatedAt: 1 });
  resumeFixture();
  await expect(controller.cancelPurchase(operation)).resolves.toMatchObject({ status: 'terminal' });
  expect(cloud.cancelAlipayPurchase.mock.calls).toEqual([['purchase']]);
  expect(readPendingAlipayPurchase(scope)).toBeUndefined();
  expect(openAlipayUrl).not.toHaveBeenCalled();
  resumeFixture();
  cloud.checkAlipayPurchase.mockRejectedValueOnce({
    status: 404,
    code: 'ALIPAY_PURCHASE_NOT_FOUND',
  });
  await expect(controller.recoverPendingPurchase(operation)).resolves.toEqual({
    status: 'not_found',
    purchaseId: 'purchase',
    planId: 'plus',
  });
  expect(readPendingAlipayPurchase(scope)).toBeUndefined();
  expect(readPendingAlipayPurchase(otherScope)?.purchaseId).toBe('unrelated');
});

test('keeps the order ID for exception support and channel mismatch feedback', async () => {
  resumeFixture();
  const { cloud, controller } = setup();
  cloud.refreshAlipayPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'ALIPAY_PURCHASE_CHANNEL_MISMATCH',
  });
  await expect(controller.refreshPurchase(operation)).resolves.toEqual({
    status: 'channel_mismatch',
    supportRequired: true,
    purchaseId: 'purchase',
    planId: 'plus',
  });
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('purchase');
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    status: 'exception',
    support_required: true,
  });
  await expect(controller.recoverPendingPurchase(operation)).resolves.toMatchObject({
    status: 'exception',
    supportRequired: true,
    purchaseId: 'purchase',
  });
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('purchase');
});

test('allows refresh when the link is unavailable and defaults cancellation to false', async () => {
  resumeFixture();
  const { cloud, controller } = setup();
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    alipay_launch_link: undefined,
    link_status: 'unavailable',
    can_refresh: true,
    can_cancel: undefined,
    support_required: true,
  });
  await expect(controller.recoverPendingPurchase(operation)).resolves.toMatchObject({
    status: 'awaiting_payment',
    canRefresh: true,
    canCancel: false,
    supportRequired: true,
  });
});

test('preserves permitted cancellation and support for a reserved order through timeout', async () => {
  resumeFixture();
  const { cloud, controller } = setup();
  const onUpdate = jest.fn();
  const reserved = { ...purchase, status: 'reserved', support_required: true };
  cloud.checkAlipayPurchase.mockResolvedValue(reserved);
  cloud.getAlipayPurchase.mockResolvedValue(reserved);
  await expect(
    controller.recoverPendingPurchase({ ...operation, onUpdate }),
  ).resolves.toMatchObject({
    status: 'confirming_timeout',
    canCancel: true,
    canOpenAlipay: false,
    supportRequired: true,
  });
  expect(onUpdate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      status: 'confirming',
      isPolling: true,
      canCancel: true,
      supportRequired: true,
    }),
  );
});

test.each([
  { canRefresh: true, status: 'link_expired' },
  { canRefresh: false, status: 'terminal' },
])('handles closed orders with can_refresh=$canRefresh', async ({ canRefresh, status }) => {
  resumeFixture();
  const { cloud, controller, sleep } = setup();
  cloud.checkAlipayPurchase.mockResolvedValue({
    ...purchase,
    status: 'closed',
    reason: 'channel_terminal_unpaid',
    can_refresh: canRefresh,
  });
  const outcome = await controller.recoverPendingPurchase({ ...operation, scope: plusScope });
  expect(outcome).toMatchObject({ status, purchaseId: 'purchase', planId: 'plus' });
  if (canRefresh) {
    expect(outcome.canRefresh).toBe(true);
    expect(readPendingAlipayPurchase(plusScope)?.purchaseId).toBe('purchase');
  } else {
    expect(readPendingAlipayPurchase(plusScope)).toBeUndefined();
  }
  expect(sleep).not.toHaveBeenCalled();
});

test('reads only structured error diagnostics', () => {
  expect(
    readAlipayHttpError({
      status: 429,
      code: 'RATE_LIMITED',
      requestId: 'request',
      retryAfter: '90',
      details: { reason: 'example_reason', purchase_id: 'purchase', message: 'unused' },
    }),
  ).toMatchObject({
    status: 429,
    code: 'RATE_LIMITED',
    requestId: 'request',
    retryAfter: '90',
    reason: 'example_reason',
    purchaseId: 'purchase',
  });
});

test('resolves a refresh replacement before opening its link', async () => {
  resumeFixture();
  const { cloud, controller, openAlipayUrl } = setup();
  const replacementLink = 'alipays://new?a=%2F';
  cloud.refreshAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    status: 'superseded',
    replacement_id: 'replacement',
  });
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'replacement',
    alipay_launch_link: replacementLink,
  });
  await expect(controller.refreshPurchase(operation)).resolves.toMatchObject({
    status: 'awaiting_return',
    purchaseId: 'replacement',
  });
  expect(openAlipayUrl.mock.calls).toEqual([[replacementLink]]);
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('replacement');
});
