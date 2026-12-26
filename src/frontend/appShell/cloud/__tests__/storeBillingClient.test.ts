import { installLogWriter, type LogRecord } from '@/shared/core/logger/LoggerService';

import { getNativeStoreBilling } from '../../../../../modules/store-billing';
import { getNativeWechatPay } from '../../../../../modules/wechat-pay';
import { storeMocks, storeState } from '../__fixtures__/storeBillingFixtures';
import {
  getImplementedBillingMethods,
  isNativeStoreBillingAvailable,
  isNativeWechatPayAvailable,
  resetStoreBillingForOtherAccounts,
  resetStoreBillingRuntimeState,
  verifyAndFinishStoreTransaction,
} from '../storeBillingClient';

jest.mock('../../../../../modules/store-billing', () => ({ getNativeStoreBilling: jest.fn() }));
jest.mock('../../../../../modules/wechat-pay', () => ({ getNativeWechatPay: jest.fn() }));

beforeEach(() => {
  resetStoreBillingRuntimeState();
  jest.mocked(getNativeStoreBilling).mockReturnValue(null);
  jest.mocked(getNativeWechatPay).mockReturnValue(null);
});

test('only enables the corresponding store on a supported native binary', () => {
  expect(isNativeStoreBillingAvailable('ios')).toBe(false);
  expect(isNativeWechatPayAvailable('android')).toBe(false);
  expect(getImplementedBillingMethods('android')).toEqual([
    'alipay_web',
    'stripe_web',
    'alipay_app',
  ]);
  jest.mocked(getNativeStoreBilling).mockReturnValue(storeMocks().native);
  jest
    .mocked(getNativeWechatPay)
    .mockReturnValue({ apiVersion: 1, isWechatInstalled: jest.fn(), launchMiniProgram: jest.fn() });
  expect(isNativeWechatPayAvailable('android')).toBe(true);
  expect(isNativeWechatPayAvailable('ios')).toBe(false);
  expect(getImplementedBillingMethods('ios')).toEqual(['alipay_web', 'stripe_web', 'app_store']);
  expect(getImplementedBillingMethods('android')).toEqual([
    'alipay_web',
    'stripe_web',
    'alipay_app',
    'wechat_app',
    'google_play',
  ]);
  expect(getImplementedBillingMethods('web')).toEqual(['alipay_web', 'stripe_web']);
});

test('coalesces verification and finishes one transaction for simultaneous purchase and restore', async () => {
  const { cloud, native, record } = storeMocks();
  const input = {
    cloud,
    native,
    provider: record.provider,
    purchaseReference: record.purchaseReference,
    expectedAccountId: 'account',
  };
  const purchase = verifyAndFinishStoreTransaction({ ...input, intent: 'purchase' });
  const restore = verifyAndFinishStoreTransaction({ ...input, intent: 'restore' });
  expect(restore).toBe(purchase);
  await expect(purchase).resolves.toMatchObject({ status: 'active' });
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(1);
  expect(native.finishTransaction).toHaveBeenCalledTimes(1);
  expect(native.finishTransaction).toHaveBeenCalledWith(record.purchaseReference);
});

test.each(['before', 'during'])(
  'cancels when the account changes %s verification',
  async (when) => {
    const { cloud, native, record } = storeMocks();
    if (when === 'before') cloud.getState.mockReturnValue(storeState('other'));
    cloud.verifyStorePurchase.mockImplementationOnce(async () => {
      cloud.getState.mockReturnValue(storeState('other'));
      return { plan_id: 'plus', status: 'active', expires_at: undefined };
    });
    await expect(
      verifyAndFinishStoreTransaction({
        cloud,
        native,
        provider: record.provider,
        purchaseReference: record.purchaseReference,
        intent: 'purchase',
        expectedAccountId: 'account',
      }),
    ).resolves.toBeNull();
    expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(when === 'before' ? 0 : 1);
    expect(native.finishTransaction).not.toHaveBeenCalled();
  },
);

test('isolates in-flight verifications across account switches via resetStoreBillingForOtherAccounts', async () => {
  const { cloud, native, record } = storeMocks();
  const started = Promise.withResolvers<void>();
  const firstVerify = Promise.withResolvers<{
    plan_id: string;
    status: string;
    expires_at: string | undefined;
  }>();
  cloud.verifyStorePurchase
    .mockImplementationOnce(() => {
      started.resolve();
      return firstVerify.promise;
    })
    .mockResolvedValueOnce({ plan_id: 'plus', status: 'active', expires_at: undefined });

  const firstAttempt = verifyAndFinishStoreTransaction({
    cloud,
    native,
    provider: record.provider,
    purchaseReference: record.purchaseReference,
    intent: 'purchase',
    expectedAccountId: 'account',
  });
  await started.promise;

  resetStoreBillingForOtherAccounts('other');
  cloud.getState.mockReturnValue(storeState('other'));
  const secondAttempt = verifyAndFinishStoreTransaction({
    cloud,
    native,
    provider: record.provider,
    purchaseReference: record.purchaseReference,
    intent: 'purchase',
    expectedAccountId: 'other',
  });
  expect(secondAttempt).not.toBe(firstAttempt);
  await expect(secondAttempt).resolves.toMatchObject({ status: 'active' });

  firstVerify.resolve({ plan_id: 'plus', status: 'active', expires_at: undefined });
  await expect(firstAttempt).resolves.toBeNull();
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(2);
  expect(native.finishTransaction).toHaveBeenCalledTimes(1);
});

test('does not coalesce an active purchase onto an in-flight restore verification', async () => {
  const { cloud, native, record } = storeMocks();
  const restoreStarted = Promise.withResolvers<void>();
  const restoreGate = Promise.withResolvers<{
    plan_id: string;
    status: string;
    expires_at: string | undefined;
  }>();
  cloud.verifyStorePurchase
    .mockImplementationOnce(() => {
      restoreStarted.resolve();
      return restoreGate.promise;
    })
    .mockResolvedValueOnce({ plan_id: 'plus', status: 'active', expires_at: undefined });

  const input = {
    cloud,
    native,
    provider: record.provider,
    purchaseReference: record.purchaseReference,
    expectedAccountId: 'account',
  };
  const restore = verifyAndFinishStoreTransaction({ ...input, intent: 'restore' });
  await restoreStarted.promise;

  const purchase = verifyAndFinishStoreTransaction({ ...input, intent: 'purchase' });
  expect(purchase).not.toBe(restore);

  await expect(purchase).resolves.toMatchObject({ status: 'active' });
  restoreGate.resolve({ plan_id: 'plus', status: 'active', expires_at: undefined });
  await expect(restore).resolves.toBeNull();

  expect(cloud.verifyStorePurchase).toHaveBeenNthCalledWith(1, {
    provider: record.provider,
    purchaseReference: record.purchaseReference,
    intent: 'restore',
  });
  expect(cloud.verifyStorePurchase).toHaveBeenNthCalledWith(2, {
    provider: record.provider,
    purchaseReference: record.purchaseReference,
    intent: 'purchase',
  });
  expect(native.finishTransaction).toHaveBeenCalledTimes(1);
  expect(native.finishTransaction).toHaveBeenCalledWith(record.purchaseReference);
});

test('preserves purchase intent across bridge restore recovery after a transient failure or pending verification', async () => {
  const { cloud, native, record } = storeMocks();
  cloud.verifyStorePurchase
    .mockRejectedValueOnce(new Error('Network unavailable'))
    .mockResolvedValueOnce({ plan_id: 'plus', status: 'pending', expires_at: undefined })
    .mockResolvedValueOnce({ plan_id: 'plus', status: 'active', expires_at: undefined })
    .mockResolvedValueOnce({ plan_id: 'plus', status: 'active', expires_at: undefined });

  const input = {
    cloud,
    native,
    provider: record.provider,
    purchaseReference: record.purchaseReference,
    expectedAccountId: 'account',
  };

  await expect(verifyAndFinishStoreTransaction({ ...input, intent: 'purchase' })).rejects.toThrow(
    'Network unavailable',
  );
  await expect(
    verifyAndFinishStoreTransaction({ ...input, intent: 'restore' }),
  ).resolves.toMatchObject({ status: 'pending' });
  await expect(
    verifyAndFinishStoreTransaction({ ...input, intent: 'restore' }),
  ).resolves.toMatchObject({ status: 'active' });
  await expect(
    verifyAndFinishStoreTransaction({ ...input, intent: 'restore' }),
  ).resolves.toMatchObject({ status: 'active' });

  expect(cloud.verifyStorePurchase.mock.calls.map(([call]) => call.intent)).toEqual([
    'purchase',
    'purchase',
    'purchase',
    'restore',
  ]);
  expect(native.finishTransaction).toHaveBeenCalledTimes(2);
});

test('logs store transaction finish failures without leaking purchase references', async () => {
  const logs: LogRecord[] = [];
  const dispose = installLogWriter((record: LogRecord) => {
    logs.push(record);
  });
  try {
    const { cloud, native, record } = storeMocks();
    native.finishTransaction.mockRejectedValueOnce(
      Object.assign(new Error('StoreKit finish failed'), {
        code: 'E_FINISH_FAILED',
      }),
    );
    await expect(
      verifyAndFinishStoreTransaction({
        cloud,
        native,
        provider: 'app_store',
        purchaseReference: record.purchaseReference,
        intent: 'purchase',
        expectedAccountId: 'account',
      }),
    ).resolves.toMatchObject({ status: 'active' });
    expect(logs).toEqual([
      expect.objectContaining({
        level: 'warn',
        module: 'CloudBilling',
        message: 'Store transaction finish failed',
        error: expect.objectContaining({ code: 'E_FINISH_FAILED' }),
        data: [
          expect.objectContaining({
            operation: 'cloud.billing.finish',
            providerId: 'app_store',
          }),
        ],
      }),
    ]);
    expect(JSON.stringify(logs)).not.toContain(record.purchaseReference);
  } finally {
    dispose();
  }
});
