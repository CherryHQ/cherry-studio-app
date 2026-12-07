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
  isAlipayCancellableStatus,
  readAlipayHttpError,
} from '../alipayCheckoutController';
import {
  readPendingAlipayPurchase,
  resetAlipayPendingPurchaseStoreForTests,
  writePendingAlipayPurchase,
} from '../alipayPendingPurchaseStore';

const scope = { apiOrigin: 'https://cloud.example', accountId: 'account' };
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
});
const submit = { scope, planId: 'plus', quote, flowId, agreementsAccepted: true };
const operation = { scope, purchaseId: 'purchase' };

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
  expect(
    hasValidAlipayAgreements({
      ...quote,
      agreement_documents: {
        service_terms_url: 'http://example.test',
        renewal_terms_url: 'https://example.test',
      },
    }),
  ).toBe(false);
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

test('checks once and polls with bounded backoff without launching on recovery', async () => {
  resumeFixture();
  const { cloud, controller, openAlipayUrl, sleep } = setup();
  await expect(controller.recoverPendingPurchase(operation)).resolves.toMatchObject({
    status: 'confirming_timeout',
    purchaseId: 'purchase',
    canOpenAlipay: true,
    canCancel: true,
  });
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase']]);
  expect(cloud.getAlipayPurchase.mock.calls.every(([id]) => id === 'purchase')).toBe(true);
  const delays = sleep.mock.calls.map(([delay]) => delay as number);
  expect(delays.slice(0, 5)).toEqual([2000, 4000, 8000, 8000, 8000]);
  expect(delays.reduce((total, delay) => total + delay, 0)).toBe(ALIPAY_POLL_MAX_DURATION_MS);
  expect(cloud.getAlipayPurchase).toHaveBeenCalledTimes(delays.length - 1);
  expect(openAlipayUrl).not.toHaveBeenCalled();
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('purchase');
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
    controller.recoverPendingPurchase({ ...operation, signal: abort.signal }),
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
  cloud.checkAlipayPurchase.mockResolvedValue({ ...purchase, recovery_pending: true });
  cloud.getAlipayPurchase.mockResolvedValue({ ...purchase, recovery_pending: true });
  const outcome = await controller.submitPurchase(submit);
  expect(outcome).toEqual({ status: 'confirming_timeout', purchaseId: 'purchase' });
  expect(openAlipayUrl).not.toHaveBeenCalled();
  expect(isAlipayCancellableStatus('paid')).toBe(false);
});

test('attaches an existing purchase returned by a quote without changing plans or creating an order', async () => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.getAlipayQuote.mockResolvedValueOnce({
    ...quote,
    existing_purchase_id: 'other',
    agreement_documents: undefined,
  });
  const located = await controller.loadQuote('plus', flowId);
  expect(located).toMatchObject({ status: 'existing', purchaseId: 'other' });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    purchase_id: 'other',
    status: 'closed',
  });
  await expect(
    controller.resumeQuotePurchase(located.quote, { scope }, { planId: 'plus', flowId }),
  ).resolves.toMatchObject({ status: 'terminal', purchaseId: 'other' });
  expect(cloud.createAlipayPurchase).not.toHaveBeenCalled();
  expect(openAlipayUrl).not.toHaveBeenCalled();
});

test.each([
  { kind: 'network' },
  { kind: 'timeout' },
  { status: 503, code: 'CLOUD_SERVICE_UNAVAILABLE' },
])('locates a lost create response from the same flow (%o)', async (error) => {
  const { cloud, controller, openAlipayUrl } = setup();
  cloud.createAlipayPurchase.mockRejectedValueOnce(error);
  cloud.getAlipayQuote.mockResolvedValueOnce({ ...quote, purchase_id: 'located' });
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

test('tracks existing orders in conflict error details and handles active entitlement', async () => {
  const { cloud, controller } = setup();
  cloud.createAlipayPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'ALIPAY_PURCHASE_CONFLICT',
    details: { purchase_id: 'existing' },
  });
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

  cloud.checkAlipayPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'ALIPAY_PURCHASE_CONFLICT',
    details: { reason: 'active_entitlement' },
  });
  await expect(
    controller.recoverPendingPurchase({ scope, purchaseId: 'existing' }),
  ).resolves.toMatchObject({ status: 'paid' });
  expect(readPendingAlipayPurchase(scope)).toBeUndefined();
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);
});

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
  });
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('purchase');
  cloud.checkAlipayPurchase.mockRejectedValueOnce({ status: 409, code: 'ALIPAY_CONTACT_REQUIRED' });
  await expect(controller.recoverPendingPurchase(operation)).resolves.toEqual({
    status: 'contact_required',
    purchaseId: 'purchase',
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
  });
  expect(readPendingAlipayPurchase(scope)).toBeUndefined();
  expect(readPendingAlipayPurchase(otherScope)?.purchaseId).toBe('unrelated');
});

test('keeps the order ID for terminal support and channel mismatch feedback', async () => {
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
  });
  expect(readPendingAlipayPurchase(scope)?.purchaseId).toBe('purchase');
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...purchase,
    status: 'exception',
    support_required: true,
  });
  await expect(controller.recoverPendingPurchase(operation)).resolves.toEqual({
    status: 'terminal',
    supportRequired: true,
    purchaseId: 'purchase',
  });
  expect(readPendingAlipayPurchase(scope)).toBeUndefined();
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
