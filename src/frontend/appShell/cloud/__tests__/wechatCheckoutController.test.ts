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

const appEntrust = {
  appid: 'wx-secret-appid',
  pre_entrustweb_id: 'secret-entrust-id',
  miniprogram_username: 'gh_1234567890ab',
  miniprogram_path: 'pages/index/index?sign_scene=app&pre_entrustweb_id=secret-entrust-id',
  miniprogram_type: 0,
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
  status: 'awaiting_sign',
  trade_type: 'APP_ENTRUST',
  signed: false,
  can_cancel: true,
  can_refresh: true,
  app_entrust: appEntrust,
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
    cancelAlipayPurchase: jest.fn().mockResolvedValue({ purchase_id: 'ali-1', status: 'closed' }),
    refresh: jest.fn().mockResolvedValue(undefined),
    refreshProvider: jest.fn().mockResolvedValue(undefined),
  };
  const nativeWechatPay: NativeWechatPay = {
    apiVersion: 1,
    isWechatInstalled: jest.fn().mockResolvedValue(true),
    launchMiniProgram: jest.fn().mockImplementation(async () => {
      events.push('launchMiniProgram');
      return { status: 'opened' as const };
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
  expect(hasValidWechatAgreements({ ...quote, agreement_url: undefined })).toBe(false);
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

test('loads quote, submits APP_ENTRUST purchase, and launches WeChat Mini Program after marking pending', async () => {
  const { controller, cloud, events, nativeWechatPay, markReturnPending, clearReturnPending } =
    setup();

  await expect(controller.loadQuote('plus')).resolves.toMatchObject({
    status: 'quote',
    quote,
    flowId: flowId.toLowerCase(),
  });

  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'opened',
    purchase,
  });
  expect(cloud.createWechatPurchase).toHaveBeenCalledWith({
    planId: 'plus',
    revision: 3,
    amountFen: 4990,
    quoteVersion: 'wx-version-v1',
    offerType: 'introductory',
    agreementUrl: 'https://example.test/legal/wechat-auto-renew',
  });
  expect(nativeWechatPay.launchMiniProgram).toHaveBeenCalledWith({
    appId: appEntrust.appid,
    userName: appEntrust.miniprogram_username,
    path: appEntrust.miniprogram_path,
    miniprogramType: 0,
  });
  expect(events).toEqual(['markReturnPending', 'launchMiniProgram']);
  expect(markReturnPending).toHaveBeenCalledWith(purchase);
  expect(clearReturnPending).not.toHaveBeenCalled();
});

test('handles mini program not_installed, failed, precheck not_installed, and unavailable SDK states', async () => {
  const { controller, cloud, nativeWechatPay, clearReturnPending } = setup();

  jest.mocked(nativeWechatPay.launchMiniProgram).mockResolvedValueOnce({ status: 'not_installed' });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'wechat_not_installed',
  });
  expect(clearReturnPending).toHaveBeenCalledWith('pending-token');

  clearReturnPending.mockClear();
  jest.mocked(nativeWechatPay.launchMiniProgram).mockResolvedValueOnce({ status: 'failed' });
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

test('handles quote expiry, 202 polling, resume refresh, return verification, cancel, and 409 conflicts', async () => {
  const { controller, cloud, nativeWechatPay, sleep } = setup();
  cloud.createWechatPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'WECHAT_QUOTE_EXPIRED',
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'quote_expired',
  });

  cloud.getWechatQuote.mockRejectedValueOnce({
    status: 409,
    code: 'WECHAT_PURCHASE_CONFLICT',
  });
  await expect(controller.loadQuote('plus')).resolves.toEqual({
    status: 'outcome',
    result: { status: 'failed', code: 'WECHAT_PURCHASE_CONFLICT' },
  });

  // 202 Accepted awaiting_sign without app_entrust polls until app_entrust arrives
  const withoutEntrust = { ...purchase, app_entrust: undefined };
  cloud.createWechatPurchase.mockResolvedValueOnce({ ...withoutEntrust, can_refresh: false });
  cloud.getWechatPurchase.mockResolvedValueOnce(purchase);
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'opened',
    purchase,
  });
  expect(sleep).toHaveBeenCalledTimes(1);

  // resumePurchaseById refreshes when app_entrust is absent and can_refresh is true
  cloud.getWechatPurchase.mockResolvedValueOnce(withoutEntrust);
  cloud.refreshWechatPurchase.mockResolvedValueOnce(purchase);
  await expect(
    controller.resumePurchaseById({ planId: 'plus', purchaseId: purchase.id }),
  ).resolves.toEqual({ status: 'opened', purchase });
  expect(cloud.refreshWechatPurchase).toHaveBeenCalledWith(purchase.id);
  expect(nativeWechatPay.launchMiniProgram).toHaveBeenCalled();

  // Unsigned awaiting_sign returns immediately after POST /check without polling GET
  sleep.mockClear();
  cloud.checkWechatPurchase.mockClear();
  cloud.getWechatPurchase.mockClear();
  cloud.refreshProvider.mockClear();
  cloud.checkWechatPurchase.mockResolvedValueOnce(withoutEntrust);
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: purchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'awaiting_payment', purchase: withoutEntrust });
  expect(cloud.checkWechatPurchase).toHaveBeenCalledTimes(1);
  expect(cloud.getWechatPurchase).not.toHaveBeenCalled();
  expect(sleep).not.toHaveBeenCalled();
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);

  // Signed awaiting_sign polls GET until paid
  sleep.mockClear();
  cloud.checkWechatPurchase.mockClear();
  cloud.getWechatPurchase.mockClear();
  cloud.refreshProvider.mockClear();
  cloud.checkWechatPurchase.mockResolvedValueOnce({ ...withoutEntrust, signed: true });
  cloud.getWechatPurchase.mockResolvedValueOnce({
    ...withoutEntrust,
    signed: true,
    status: 'paid',
  });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: purchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'paid' });
  expect(cloud.checkWechatPurchase).toHaveBeenCalledTimes(1);
  expect(cloud.getWechatPurchase).toHaveBeenCalledTimes(1);
  expect(sleep).toHaveBeenCalledTimes(1);
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);

  // Terminal outcomes: closed (failed + ended), review, revoked
  cloud.checkWechatPurchase.mockResolvedValueOnce({
    ...withoutEntrust,
    status: 'failed',
    ended: true,
    failure_code: 'ORDER_CLOSED',
  });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: purchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'closed', code: 'ORDER_CLOSED' });

  cloud.checkWechatPurchase.mockResolvedValueOnce({
    ...withoutEntrust,
    status: 'review',
    failure_code: 'MANUAL_REVIEW',
  });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: purchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'review', code: 'MANUAL_REVIEW' });

  cloud.refreshProvider.mockClear();
  cloud.checkWechatPurchase.mockResolvedValueOnce({
    ...withoutEntrust,
    status: 'revoked',
    failure_code: 'REFUNDED',
  });
  await expect(
    controller.checkPurchaseOnReturn({ purchaseId: purchase.id, planId: 'plus' }),
  ).resolves.toEqual({ status: 'revoked', code: 'REFUNDED' });
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);

  // cancelPendingPurchase handles 200 closed, 202 polling, and 409 NOT_CANCELLABLE
  cloud.cancelWechatPurchase.mockResolvedValueOnce({ ...purchase, status: 'failed', ended: true });
  await expect(controller.cancelPendingPurchase({ purchaseId: purchase.id })).resolves.toEqual({
    status: 'cancelled',
  });

  cloud.cancelWechatPurchase.mockResolvedValueOnce({ ...purchase, status: 'awaiting_sign' });
  cloud.getWechatPurchase.mockResolvedValueOnce({ ...purchase, status: 'failed', ended: true });
  await expect(controller.cancelPendingPurchase({ purchaseId: purchase.id })).resolves.toEqual({
    status: 'cancelled',
  });

  cloud.cancelWechatPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'WECHAT_PURCHASE_NOT_CANCELLABLE',
  });
  cloud.checkWechatPurchase.mockResolvedValueOnce({
    ...withoutEntrust,
    signed: true,
    status: 'pending',
  });
  await expect(
    controller.cancelPendingPurchase({ purchaseId: purchase.id }),
  ).resolves.toMatchObject({ status: 'checking' });

  // 409 unresolved_purchase: same-plan returns resume without cancelling
  const existingSamePlan = { ...purchase, id: 'same-plan-entrust', plan_id: 'plus' };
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

  // resumePurchaseById refreshes even when GET still contains app_entrust (H2 freshness rule)
  cloud.refreshWechatPurchase.mockClear();
  cloud.getWechatPurchase.mockResolvedValueOnce(purchase);
  cloud.refreshWechatPurchase.mockResolvedValueOnce(purchase);
  await expect(
    controller.resumePurchaseById({ planId: 'plus', purchaseId: purchase.id }),
  ).resolves.toEqual({ status: 'opened', purchase });
  expect(cloud.refreshWechatPurchase).toHaveBeenCalledWith(purchase.id);

  // /refresh returning 409 NOT_REFRESHABLE where reread is signed=true transitions to checkImmediately (M3)
  cloud.getWechatPurchase.mockResolvedValueOnce(purchase);
  cloud.refreshWechatPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'WECHAT_PURCHASE_NOT_REFRESHABLE',
  });
  const signedOrder = { ...withoutEntrust, signed: true };
  cloud.checkWechatPurchase.mockResolvedValueOnce(signedOrder);
  await expect(
    controller.resumePurchaseById({ planId: 'plus', purchaseId: purchase.id }),
  ).resolves.toEqual({ status: 'opened', purchase: signedOrder, checkImmediately: true });

  // debit failure (status: 'failed', ended: false, can_cancel: true) is NOT closed on 409 conflict (M2)
  cloud.createWechatPurchase
    .mockRejectedValueOnce({
      status: 409,
      code: 'WECHAT_PURCHASE_CONFLICT',
      details: { reason: 'unresolved_purchase', purchase_id: 'debit-failed' },
    })
    .mockResolvedValueOnce(purchase);
  cloud.getWechatPurchase.mockResolvedValueOnce({
    ...purchase,
    id: 'debit-failed',
    plan_id: 'pro',
    status: 'failed',
    ended: false,
    can_cancel: true,
    app_entrust: undefined,
  });
  cloud.cancelWechatPurchase.mockResolvedValueOnce({
    ...purchase,
    id: 'debit-failed',
    plan_id: 'pro',
    status: 'failed',
    ended: true,
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'opened',
    purchase,
  });
  expect(cloud.cancelWechatPurchase).toHaveBeenCalledWith('debit-failed');

  // /cancel returning { status: 'failed', ended: false } polls GET until ended: true (M2)
  cloud.cancelWechatPurchase.mockResolvedValueOnce({ ...purchase, status: 'failed', ended: false });
  cloud.getWechatPurchase.mockResolvedValueOnce({ ...purchase, status: 'failed', ended: true });
  await expect(controller.cancelPendingPurchase({ purchaseId: purchase.id })).resolves.toEqual({
    status: 'cancelled',
  });

  // cross-channel 409 error.pending_purchase cancels Alipay and retries WeChat quote (H1)
  cloud.getWechatQuote
    .mockRejectedValueOnce({
      status: 409,
      code: 'WECHAT_PURCHASE_CONFLICT',
      details: {
        reason: 'alipay_subscription',
        pending_purchase: { id: 'ali-1', method: 'alipay_app' },
      },
    })
    .mockResolvedValueOnce(quote);
  await expect(controller.loadQuote('plus')).resolves.toMatchObject({ status: 'quote', quote });
  expect(cloud.cancelAlipayPurchase).toHaveBeenCalledWith('ali-1');

  // 409 unresolved_purchase: cross-plan cancels & retries cleanly
  cloud.createWechatPurchase
    .mockRejectedValueOnce({
      status: 409,
      code: 'WECHAT_PURCHASE_CONFLICT',
      details: { reason: 'unresolved_purchase', purchase_id: 'old-entrust' },
    })
    .mockResolvedValueOnce(purchase);
  cloud.getWechatPurchase.mockResolvedValueOnce({ ...purchase, id: 'old-entrust', plan_id: 'pro' });
  cloud.cancelWechatPurchase.mockResolvedValueOnce({
    ...purchase,
    id: 'old-entrust',
    plan_id: 'pro',
    status: 'failed',
    ended: true,
  });
  await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
    status: 'opened',
    purchase,
  });
  expect(cloud.cancelWechatPurchase).toHaveBeenCalledWith('old-entrust');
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
    'app_entrust',
    appEntrust.appid,
    appEntrust.pre_entrustweb_id,
    appEntrust.miniprogram_path,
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
      ...(terminalStatus === 'failed' && { ended: true }),
      app_entrust: undefined,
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

test('redacts entrust signing secrets from failure diagnostic logs', async () => {
  const logs: LogRecord[] = [];
  const uninstall = installLogWriter((record) => logs.push(record));
  try {
    const { controller, nativeWechatPay } = setup();
    jest.mocked(nativeWechatPay.launchMiniProgram).mockResolvedValueOnce({ status: 'failed' });
    await expect(controller.submitPurchase(submitParams)).resolves.toEqual({
      status: 'failed',
      code: 'WECHAT_LAUNCH_FAILED',
    });

    const serialized = JSON.stringify(logs);
    expect(serialized).toContain('WECHAT_LAUNCH_FAILED');
    for (const secret of [
      appEntrust.appid,
      appEntrust.pre_entrustweb_id,
      appEntrust.miniprogram_path,
      purchase.id,
    ]) {
      expect(serialized).not.toContain(secret);
    }
  } finally {
    uninstall();
  }
});
