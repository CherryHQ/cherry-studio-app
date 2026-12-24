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
    refreshWechatPurchase: jest.fn().mockResolvedValue(purchase),
    cancelWechatPurchase: jest
      .fn()
      .mockResolvedValue({ ...purchase, status: 'failed', ended: true }),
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
    checkImmediately: true,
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
    checkImmediately: true,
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
      checkImmediately: true,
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

test('launches APP_ENTRUST via mini program, refreshes expired params, polls signed debit, and cancels cleanly', async () => {
  const entrust = {
    appid: 'wxb1a6c820ef28b26b',
    pre_entrustweb_id: 'secret-entrust-id',
    miniprogram_username: 'gh_1234567890ab',
    miniprogram_path: 'pages/index/index?sign_scene=app&pre_entrustweb_id=secret-entrust-id',
    miniprogram_type: 0,
  };
  const entrustPurchase = CloudWechatPurchaseSchema.parse({
    id: 'wx-entrust-order-1',
    plan_id: 'plus',
    status: 'awaiting_sign',
    trade_type: 'APP_ENTRUST',
    signed: false,
    can_cancel: true,
    can_refresh: true,
    first_cycle_amount_fen: 4990,
    recurring_amount_fen: 7900,
    app_entrust: entrust,
  });
  const launchMiniProgram = jest.fn().mockResolvedValue({ status: 'opened' as const });
  const { cloud, controller, nativeWechatPay, sleep } = setup();
  nativeWechatPay.launchMiniProgram = launchMiniProgram;

  cloud.createWechatPurchase.mockResolvedValueOnce(entrustPurchase);
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'opened',
    purchase: entrustPurchase,
  });
  expect(cloud.createWechatPurchase).toHaveBeenCalledWith({
    planId: 'plus',
    revision: 3,
    amountFen: 4990,
    quoteVersion: 'wx-version-v1',
    offerType: 'introductory',
    agreementUrl: 'https://example.test/legal/wechat-auto-renew',
    checkoutMode: 'app_entrust',
  });
  expect(launchMiniProgram).toHaveBeenCalledWith({
    appId: entrust.appid,
    userName: entrust.miniprogram_username,
    path: entrust.miniprogram_path,
    miniprogramType: 0,
  });

  // resumePurchaseById refreshes when app_entrust is absent and can_refresh is true
  cloud.getWechatPurchase.mockResolvedValueOnce({ ...entrustPurchase, app_entrust: undefined });
  cloud.refreshWechatPurchase.mockResolvedValueOnce(entrustPurchase);
  await expect(
    controller.resumePurchaseById({ planId: 'plus', purchaseId: entrustPurchase.id }),
  ).resolves.toEqual({ status: 'opened', purchase: entrustPurchase });
  expect(cloud.refreshWechatPurchase).toHaveBeenCalledWith(entrustPurchase.id);

  // unsigned awaiting_sign returns immediately after POST /check without polling GET
  sleep.mockClear();
  cloud.checkWechatPurchase.mockClear();
  cloud.getWechatPurchase.mockClear();
  cloud.refreshProvider.mockClear();
  const unsignedAwaitingSign = {
    ...entrustPurchase,
    signed: false,
    status: 'awaiting_sign' as const,
    app_entrust: undefined,
  };
  cloud.checkWechatPurchase.mockResolvedValueOnce(unsignedAwaitingSign);
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: entrustPurchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'awaiting_payment', purchase: unsignedAwaitingSign });
  expect(cloud.checkWechatPurchase).toHaveBeenCalledTimes(1);
  expect(cloud.getWechatPurchase).not.toHaveBeenCalled();
  expect(sleep).not.toHaveBeenCalled();
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);

  // signed=true + awaiting_sign polls GET until paid
  sleep.mockClear();
  cloud.checkWechatPurchase.mockClear();
  cloud.getWechatPurchase.mockClear();
  cloud.checkWechatPurchase.mockResolvedValueOnce({
    ...entrustPurchase,
    signed: true,
    app_entrust: undefined,
  });
  cloud.getWechatPurchase.mockResolvedValueOnce({
    ...entrustPurchase,
    signed: true,
    status: 'paid',
    app_entrust: undefined,
  });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: entrustPurchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'paid' });
  expect(cloud.checkWechatPurchase).toHaveBeenCalledTimes(1);
  expect(cloud.getWechatPurchase).toHaveBeenLastCalledWith(entrustPurchase.id);

  // cancelPendingPurchase handles 200 closed, 202 polling, and 409 NOT_CANCELLABLE
  cloud.cancelWechatPurchase.mockResolvedValueOnce({
    ...entrustPurchase,
    status: 'failed',
    ended: true,
  });
  await expect(
    controller.cancelPendingPurchase({ purchaseId: entrustPurchase.id }),
  ).resolves.toEqual({ status: 'cancelled' });

  cloud.cancelWechatPurchase.mockResolvedValueOnce({ ...entrustPurchase, status: 'awaiting_sign' });
  cloud.getWechatPurchase.mockResolvedValueOnce({
    ...entrustPurchase,
    status: 'failed',
    ended: true,
  });
  await expect(
    controller.cancelPendingPurchase({ purchaseId: entrustPurchase.id }),
  ).resolves.toEqual({ status: 'cancelled' });

  cloud.cancelWechatPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'WECHAT_PURCHASE_NOT_CANCELLABLE',
  });
  cloud.checkWechatPurchase.mockResolvedValueOnce({
    ...entrustPurchase,
    signed: true,
    status: 'pending',
    app_entrust: undefined,
  });
  await expect(
    controller.cancelPendingPurchase({ purchaseId: entrustPurchase.id }),
  ).resolves.toMatchObject({ status: 'checking' });

  // 409 unresolved_purchase: same-plan returns resume without cancelling
  const existingSamePlan = {
    ...entrustPurchase,
    id: 'same-plan-entrust',
    plan_id: 'plus',
    can_cancel: true,
  };
  cloud.cancelWechatPurchase.mockClear();
  cloud.createWechatPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'WECHAT_PURCHASE_CONFLICT',
    details: { reason: 'unresolved_purchase', purchase_id: 'same-plan-entrust' },
  });
  cloud.getWechatPurchase.mockResolvedValueOnce(existingSamePlan);
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'resume',
    purchase: existingSamePlan,
  });
  expect(cloud.cancelWechatPurchase).not.toHaveBeenCalled();

  // 409 unresolved_purchase: cross-plan cancels & retries cleanly
  cloud.createWechatPurchase
    .mockRejectedValueOnce({
      status: 409,
      code: 'WECHAT_PURCHASE_CONFLICT',
      details: { reason: 'unresolved_purchase', purchase_id: 'old-entrust' },
    })
    .mockResolvedValueOnce(entrustPurchase);
  cloud.getWechatPurchase.mockResolvedValueOnce({
    ...entrustPurchase,
    id: 'old-entrust',
    plan_id: 'pro',
    can_cancel: true,
  });
  cloud.cancelWechatPurchase.mockResolvedValueOnce({
    ...entrustPurchase,
    id: 'old-entrust',
    plan_id: 'pro',
    status: 'failed',
    ended: true,
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'opened',
    purchase: entrustPurchase,
  });
  expect(cloud.cancelWechatPurchase).toHaveBeenCalledWith('old-entrust');
});
