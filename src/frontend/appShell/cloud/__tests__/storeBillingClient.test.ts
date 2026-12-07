import { getNativeStoreBilling } from '../../../../../modules/store-billing';
import { storeMocks, storeState } from '../__fixtures__/storeBillingFixtures';
import {
  clearPendingStoreVerification,
  clearPendingStoreVerificationsForOtherAccounts,
  getImplementedBillingMethods,
  getPendingStoreVerification,
  isNativeStoreBillingAvailable,
  rememberPendingStoreVerification,
  resetStoreBillingRuntimeState,
  verifyAndFinishStoreTransaction,
} from '../storeBillingClient';

jest.mock('../../../../../modules/store-billing', () => ({ getNativeStoreBilling: jest.fn() }));

beforeEach(() => {
  resetStoreBillingRuntimeState();
  jest.mocked(getNativeStoreBilling).mockReturnValue(null);
});

test('only enables the corresponding store on a supported native binary', () => {
  expect(isNativeStoreBillingAvailable('ios')).toBe(false);
  expect(getImplementedBillingMethods('android')).toEqual(['alipay_web', 'stripe_web']);
  jest.mocked(getNativeStoreBilling).mockReturnValue(storeMocks().native);
  expect(getImplementedBillingMethods('ios')).toEqual(['alipay_web', 'stripe_web', 'app_store']);
  expect(getImplementedBillingMethods('android')).toEqual([
    'alipay_web',
    'stripe_web',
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

test('isolates and clears pending references across plans, providers, and account changes', () => {
  const pending = {
    accountId: 'account',
    provider: 'app_store',
    planId: 'plus',
    purchaseReference: '123',
  } as const;
  rememberPendingStoreVerification(pending);
  expect(getPendingStoreVerification('account', 'google_play', 'plus')).toBeUndefined();
  expect(getPendingStoreVerification('account', 'app_store', 'pro')).toBeUndefined();
  expect(getPendingStoreVerification('account', 'app_store', 'plus')).toBe(pending);
  clearPendingStoreVerification('other', 'app_store', 'plus');
  expect(getPendingStoreVerification('account', 'app_store', 'plus')).toBe(pending);
  clearPendingStoreVerificationsForOtherAccounts('other');
  expect(getPendingStoreVerification('account', 'app_store', 'plus')).toBeUndefined();
});
