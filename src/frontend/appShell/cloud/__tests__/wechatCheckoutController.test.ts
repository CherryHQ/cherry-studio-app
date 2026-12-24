import { installLogWriter, type LogRecord } from '@logger';

import {
  type CloudModule,
  CloudWechatPurchaseSchema,
  CloudWechatQuoteSchema,
} from '@/shared/contracts/cloud';

import type { NativeWechatPay } from '../../../../../modules/wechat-pay';
import {
  createWechatCheckoutController,
  hasValidDomesticAgreements as hasValidWechatAgreements,
  readDomesticHttpError as readWechatHttpError,
} from '../domesticCheckoutController';

const flowId = 'c087cbbc-6d64-422b-9cf3-52089d3c1d0b';
const retryFlowId = '11111111-2222-4333-8444-555555555555';

const quote = CloudWechatQuoteSchema.parse({
  revision: 3,
  plan_id: 'plus',
  plan_name: 'Cherry Plus',
  amount_fen: 4990,
  first_cycle_amount_fen: 4990,
  recurring_amount_fen: 7900,
  quote_version: 'wx-version-v1',
  offer_type: 'introductory',
  agreement_url: 'https://example.test/legal/wechat-auto-renew',
});

const appPay = {
  appid: 'wx-secret-appid',
  partnerid: 'mch-secret-partner',
  prepayid: 'prepay-secret-id',
  package: 'Sign=WXPay',
  noncestr: 'nonce-secret-str',
  timestamp: '1734150000',
  sign: 'secret-pay-signature',
};

const purchase = CloudWechatPurchaseSchema.parse({
  id: 'wx-secret-purchase-id',
  plan_id: 'plus',
  plan_name: 'Cherry Plus',
  amount_fen: 4990,
  first_cycle_amount_fen: 4990,
  recurring_amount_fen: 7900,
  offer_type: 'introductory',
  quote_version: 'wx-version-v1',
  agreement_url: 'https://example.test/legal/wechat-auto-renew',
  status: 'pending',
  trade_type: 'APP',
  app_pay: appPay,
});

const submitParams = {
  planId: 'plus',
  quote,
  flowId,
  agreementsAccepted: true,
};

function purchaseConflict(details: { purchase_id?: string; reason?: string }) {
  return { status: 409, code: 'WECHAT_PURCHASE_CONFLICT', details };
}

function setup(nativePayOverride?: NativeWechatPay | null) {
  const events: string[] = [];
  const cloud = {
    getWechatQuote: jest
      .fn<ReturnType<NonNullable<CloudModule['getWechatQuote']>>, [string, string?]>()
      .mockResolvedValue(quote),
    createWechatPurchase: jest.fn().mockResolvedValue(purchase),
    getWechatPurchase: jest.fn().mockResolvedValue(purchase),
    checkWechatPurchase: jest.fn().mockResolvedValue(purchase),
    refresh: jest.fn().mockResolvedValue(undefined),
    refreshProvider: jest.fn().mockResolvedValue(undefined),
  };
  const nativeWechatPay: NativeWechatPay = {
    apiVersion: 1,
    isWechatInstalled: jest.fn().mockResolvedValue(true),
    pay: jest.fn().mockImplementation(async () => {
      events.push('nativePay');
      return { status: 'ok' as const };
    }),
  };
  const markReturnPending = jest.fn().mockImplementation(() => {
    events.push('markReturnPending');
    return 'pending-token';
  });
  const clearReturnPending = jest.fn().mockImplementation(() => {
    events.push('clearReturnPending');
  });
  const sleep = jest.fn().mockResolvedValue(undefined);
  let flowIndex = 0;
  const flowIds = [flowId.toUpperCase(), retryFlowId.toUpperCase()];
  const controller = createWechatCheckoutController({
    cloud,
    getNativeWechatPay: () =>
      nativePayOverride === undefined ? nativeWechatPay : nativePayOverride,
    markReturnPending,
    clearReturnPending,
    sleep,
    generateFlowId: () => flowIds[flowIndex++] ?? retryFlowId,
  });

  return {
    cloud,
    controller,
    events,
    nativeWechatPay,
    markReturnPending,
    clearReturnPending,
    sleep,
  };
}

test('validates HTTPS agreement_url and parses WeChat HTTP error metadata', () => {
  expect(hasValidWechatAgreements(quote)).toBe(true);
  expect(
    hasValidWechatAgreements({
      ...quote,
      agreement_url: 'http://example.test/legal/wechat-auto-renew',
    }),
  ).toBe(false);
  expect(
    hasValidWechatAgreements({
      ...quote,
      agreement_url: undefined,
    }),
  ).toBe(false);
  expect(
    readWechatHttpError({
      status: 409,
      code: 'WECHAT_PURCHASE_CONFLICT',
      requestId: 'req-1',
      details: { purchase_id: 'p-1', reason: 'active_subscription' },
    }),
  ).toMatchObject({
    status: 409,
    code: 'WECHAT_PURCHASE_CONFLICT',
    requestId: 'req-1',
    purchaseId: 'p-1',
    reason: 'active_subscription',
  });
});

test('loads quote, submits purchase with exact backend fields, maps PayReq fields, and handles SDK ok/returned results', async () => {
  const { controller, cloud, events, nativeWechatPay, markReturnPending, clearReturnPending } =
    setup();

  await expect(controller.loadQuote('plus')).resolves.toMatchObject({
    status: 'quote',
    quote,
    flowId: flowId.toLowerCase(),
  });

  const result = await controller.submitPurchase(submitParams);
  expect(result).toEqual({ status: 'sdk_succeeded', purchase });
  expect(cloud.createWechatPurchase).toHaveBeenCalledWith({
    planId: 'plus',
    revision: 3,
    amountFen: 4990,
    quoteVersion: 'wx-version-v1',
    offerType: 'introductory',
    agreementUrl: 'https://example.test/legal/wechat-auto-renew',
  });
  expect(nativeWechatPay.pay).toHaveBeenCalledWith({
    appId: appPay.appid,
    partnerId: appPay.partnerid,
    prepayId: appPay.prepayid,
    packageValue: appPay.package,
    nonceStr: appPay.noncestr,
    timeStamp: appPay.timestamp,
    sign: appPay.sign,
  });
  expect(events).toEqual(['markReturnPending', 'nativePay']);
  expect(markReturnPending).toHaveBeenCalledWith(purchase);
  expect(clearReturnPending).not.toHaveBeenCalled();

  jest.mocked(nativeWechatPay.pay).mockResolvedValueOnce({ status: 'returned_without_callback' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'opened',
    purchase,
  });
  expect(clearReturnPending).not.toHaveBeenCalled();
});

test('handles cancelled, not_installed, and unavailable SDK states cleanly', async () => {
  const { controller, nativeWechatPay, clearReturnPending } = setup();

  jest.mocked(nativeWechatPay.pay).mockResolvedValueOnce({ status: 'cancelled' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({ status: 'cancelled' });
  expect(clearReturnPending).toHaveBeenCalledWith('pending-token');

  jest.mocked(nativeWechatPay.pay).mockResolvedValueOnce({ status: 'not_installed' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'wechat_not_installed',
  });

  const missingNative = setup(null);
  await expect(missingNative.controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'failed',
    code: 'WECHAT_SDK_UNAVAILABLE',
  });
});

test('settles 409 conflicts by resuming pending orders or retrying failed ones', async () => {
  const resumable = setup();
  resumable.cloud.getWechatQuote.mockRejectedValueOnce(
    purchaseConflict({ purchase_id: purchase.id }),
  );
  await expect(resumable.controller.loadQuote('plus')).resolves.toMatchObject({
    status: 'resume',
    purchase,
  });

  const retryable = setup();
  retryable.cloud.createWechatPurchase
    .mockRejectedValueOnce(purchaseConflict({ purchase_id: 'old-order' }))
    .mockResolvedValueOnce(purchase);
  retryable.cloud.getWechatPurchase.mockResolvedValueOnce({
    ...purchase,
    id: 'old-order',
    status: 'failed',
    app_pay: undefined,
  });
  await expect(retryable.controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'sdk_succeeded',
    purchase,
  });
  expect(retryable.cloud.createWechatPurchase).toHaveBeenCalledTimes(2);
});

test('maps quote expiry, polls pending orders without app_pay, and handles failed/revoked statuses', async () => {
  const { controller, cloud, sleep } = setup();
  cloud.createWechatPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'WECHAT_QUOTE_EXPIRED',
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'quote_expired',
  });

  // 202 Accepted pending without app_pay polls until app_pay arrives
  const pendingNoParams = { ...purchase, app_pay: undefined };
  cloud.createWechatPurchase.mockResolvedValueOnce(pendingNoParams);
  cloud.getWechatPurchase.mockResolvedValueOnce(purchase);
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'sdk_succeeded',
    purchase,
  });
  expect(sleep).toHaveBeenCalledTimes(1);

  sleep.mockClear();
  cloud.checkWechatPurchase
    .mockResolvedValueOnce(pendingNoParams)
    .mockResolvedValueOnce({ ...purchase, status: 'paid' });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: purchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'paid' });
  expect(sleep).toHaveBeenCalledTimes(1);
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);

  cloud.checkWechatPurchase.mockResolvedValueOnce({
    ...purchase,
    status: 'failed',
    app_pay: undefined,
    failure_code: 'ORDER_CLOSED',
  });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: purchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'closed' });

  cloud.refreshProvider.mockClear();
  cloud.checkWechatPurchase.mockResolvedValueOnce({
    ...purchase,
    status: 'revoked',
    app_pay: undefined,
    failure_code: 'REFUNDED',
  });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: purchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'failed', code: 'REFUNDED' });
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);
});

test('redacts payment secrets from failure diagnostic logs', async () => {
  const logs: LogRecord[] = [];
  const uninstall = installLogWriter((record) => logs.push(record));
  try {
    const { controller, nativeWechatPay } = setup();
    jest.mocked(nativeWechatPay.pay).mockResolvedValueOnce({ status: 'failed', errCode: -1 });
    await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
      status: 'failed',
      code: 'WECHAT_LAUNCH_FAILED',
    });

    const serialized = JSON.stringify(logs);
    expect(serialized).toContain('WECHAT_LAUNCH_FAILED');
    for (const secret of [
      appPay.appid,
      appPay.partnerid,
      appPay.prepayid,
      appPay.noncestr,
      appPay.sign,
      purchase.id,
    ]) {
      expect(serialized).not.toContain(secret);
    }
  } finally {
    uninstall();
  }
});
