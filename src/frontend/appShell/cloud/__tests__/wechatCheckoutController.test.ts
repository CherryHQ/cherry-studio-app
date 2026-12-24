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
import { createDomesticReturnTracker, type DomesticReturnStorage } from '../domesticReturnTracker';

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

test('handles cancelled, failed-with-errCode, precheck not_installed, and unavailable SDK states', async () => {
  const { controller, cloud, nativeWechatPay, clearReturnPending } = setup();

  jest.mocked(nativeWechatPay.pay).mockResolvedValueOnce({ status: 'cancelled' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'cancelled',
    purchase,
  });
  expect(clearReturnPending).not.toHaveBeenCalled();

  jest.mocked(nativeWechatPay.pay).mockResolvedValueOnce({ status: 'failed', errCode: -1 });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'opened',
    purchase,
  });
  expect(clearReturnPending).not.toHaveBeenCalled();

  // sendReq returning false (no errCode) never opened WeChat, so clear pending
  jest.mocked(nativeWechatPay.pay).mockResolvedValueOnce({ status: 'failed' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'failed',
    code: 'WECHAT_LAUNCH_FAILED',
  });
  expect(clearReturnPending).toHaveBeenCalledWith('pending-token');

  // Pre-create installation check prevents creating a blocking server order
  cloud.createWechatPurchase.mockClear();
  jest.mocked(nativeWechatPay.isWechatInstalled).mockResolvedValueOnce(false);
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'wechat_not_installed',
  });
  expect(nativeWechatPay.isWechatInstalled).toHaveBeenCalledWith(null);
  expect(cloud.createWechatPurchase).not.toHaveBeenCalled();

  const missingNative = setup(null);
  await expect(missingNative.controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'failed',
    code: 'WECHAT_SDK_UNAVAILABLE',
  });
});

test('returns WECHAT_PURCHASE_CONFLICT cleanly when backend 409 omits purchase_id', async () => {
  const { controller, cloud } = setup();
  cloud.getWechatQuote.mockRejectedValueOnce({
    status: 409,
    code: 'WECHAT_PURCHASE_CONFLICT',
  });
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'failed', code: 'WECHAT_PURCHASE_CONFLICT' },
  });
});

test('maps quote expiry, uses POST check then GET polling, and preserves review/revoked/failed outcomes', async () => {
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

  // First return attempt calls POST /check; subsequent poll attempts call GET /purchases/{id}
  sleep.mockClear();
  cloud.checkWechatPurchase.mockClear();
  cloud.getWechatPurchase.mockClear();
  cloud.checkWechatPurchase.mockResolvedValueOnce(pendingNoParams);
  cloud.getWechatPurchase.mockResolvedValueOnce({ ...purchase, status: 'paid' });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: purchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'paid' });
  expect(cloud.checkWechatPurchase).toHaveBeenCalledTimes(1);
  expect(cloud.getWechatPurchase).toHaveBeenCalledTimes(1);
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
  ).resolves.toEqual({ status: 'closed', code: 'ORDER_CLOSED' });

  cloud.checkWechatPurchase.mockResolvedValueOnce({
    ...purchase,
    status: 'review',
    app_pay: undefined,
    failure_code: 'MANUAL_REVIEW',
  });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: purchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'review', code: 'MANUAL_REVIEW' });

  cloud.refreshProvider.mockClear();
  cloud.checkWechatPurchase.mockResolvedValueOnce({
    ...purchase,
    status: 'revoked',
    app_pay: undefined,
    failure_code: 'REFUNDED',
  });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: purchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'revoked', code: 'REFUNDED' });
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);
});

test('persists minimal non-secret pending WeChat order and clears it on terminal statuses', async () => {
  const store = new Map<string, string>();
  const storage: DomesticReturnStorage = {
    getString: (key) => store.get(key),
    set: (key, value) => {
      store.set(key, value);
    },
    remove: (key) => {
      store.delete(key);
    },
  };

  const trackerA = createDomesticReturnTracker({ storage });
  trackerA.markLaunched({
    method: 'wechat_app',
    apiOrigin: 'https://cloud.example',
    accountId: 'acc-1',
    planId: 'plus',
    planTitle: 'Cherry Plus',
    purchase,
  });

  const persistedRaw = [...store.values()].join('');
  expect(persistedRaw).toContain(purchase.id);
  for (const secret of [
    'app_pay',
    appPay.appid,
    appPay.partnerid,
    appPay.prepayid,
    appPay.noncestr,
    appPay.sign,
  ]) {
    expect(persistedRaw).not.toContain(secret);
  }

  // Fresh tracker simulates process recreation; restoring=true must NOT wipe persisted record
  const trackerB = createDomesticReturnTracker({ storage });
  trackerB.clearForScopeChange(undefined, undefined, false, { restoring: true });
  expect(store.size).toBe(1);

  const restored = trackerB.restoreForScope({
    apiOrigin: 'https://cloud.example',
    accountId: 'acc-1',
    showPanel: true,
  });
  expect(restored?.leftForeground).toBe(true);
  expect(restored?.purchase).toMatchObject({ id: purchase.id, status: 'pending' });

  // Terminal review/revoked/closed outcomes clear both snapshot and persisted storage
  for (const terminalStatus of ['review', 'revoked', 'failed'] as const) {
    trackerB.markLaunched({
      method: 'wechat_app',
      apiOrigin: 'https://cloud.example',
      accountId: 'acc-1',
      planId: 'plus',
      planTitle: 'Cherry Plus',
      purchase,
    });
    const { cloud } = setup();
    cloud.checkWechatPurchase.mockResolvedValueOnce({
      ...purchase,
      status: terminalStatus,
      app_pay: undefined,
      failure_code: `CODE_${terminalStatus.toUpperCase()}`,
    });
    const onOutcome = jest.fn();
    trackerB.checkNow({ cloud, onOutcome });
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(trackerB.getSnapshot()).toBeUndefined();
    expect(store.size).toBe(0);
    expect(onOutcome).toHaveBeenCalledWith({
      method: 'wechat_app',
      status: terminalStatus === 'failed' ? 'closed' : terminalStatus,
      code: `CODE_${terminalStatus.toUpperCase()}`,
    });
  }
});

test('redacts payment secrets from failure diagnostic logs', async () => {
  const logs: LogRecord[] = [];
  const uninstall = installLogWriter((record) => logs.push(record));
  try {
    const { controller, nativeWechatPay } = setup();
    jest.mocked(nativeWechatPay.pay).mockResolvedValueOnce({ status: 'failed', errCode: -1 });
    await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
      status: 'opened',
      purchase,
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
