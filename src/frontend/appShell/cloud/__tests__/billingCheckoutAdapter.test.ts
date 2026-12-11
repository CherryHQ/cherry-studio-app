import { openSystemBrowserUrl } from '@/frontend/utils/openExternalUrl';
import type { CloudAccount, CloudState, CloudStoreProvider } from '@/shared/contracts/cloud';

import { storeMethods, storeMocks, storeState } from '../__fixtures__/storeBillingFixtures';
import { resolveCloudBillingResolution } from '../billingChannel';
import { createCloudBillingCheckoutAdapter } from '../billingCheckoutAdapter';
import { resetStoreBillingRuntimeState } from '../storeBillingClient';

jest.mock('@/frontend/utils/openExternalUrl', () => ({ openSystemBrowserUrl: jest.fn() }));
const systemBrowser = jest.mocked(openSystemBrowserUrl);
const checkoutUrl = 'https://pay.example.com/start?app_checkout=fixture%2fb+value#return';
const storeUrl = 'https://apps.apple.com/account/subscriptions';
const freeAccount: CloudAccount = {
  account: { id: 'account', status: 'active' },
  device: { id: 'device' },
  entitlements: [],
  measured_at: '2026-01-01T00:00:00Z',
  quota_pools: [],
};
const freeState: CloudState = {
  phase: 'ready',
  isRefreshing: false,
  account: freeAccount,
  models: [],
  plans: null,
};

function setup() {
  const cloud = {
    getState: jest.fn(() => freeState),
    refresh: jest.fn(async (_mode?: string) => {}),
    refreshProvider: jest.fn(async () => {}),
    refreshBillingMethods: jest.fn(async (_mode?: string) => {}),
    createWebCheckout: jest.fn(async (_planId?: string) => ({
      url: checkoutUrl,
      provider: 'alipay',
    })),
  };
  const markReturnPending = jest.fn();
  const clearReturnPending = jest.fn();
  const adapter = createCloudBillingCheckoutAdapter({
    cloud,
    markReturnPending,
    clearReturnPending,
  });
  return { adapter, cloud, markReturnPending, clearReturnPending };
}

beforeEach(() => {
  resetStoreBillingRuntimeState();
  systemBrowser.mockReset().mockResolvedValue(undefined);
});

test.each(['alipay_web', 'stripe_web'])(
  'dispatches %s and opens the exact checkout URL after arming the return',
  async (method) => {
    const { adapter, cloud, markReturnPending } = setup();
    cloud.createWebCheckout.mockImplementationOnce(async () => {
      expect(markReturnPending).not.toHaveBeenCalled();
      return { url: checkoutUrl, provider: method };
    });
    systemBrowser.mockImplementationOnce(async () => {
      expect(markReturnPending).toHaveBeenCalledTimes(1);
    });
    const resolution = resolveCloudBillingResolution({
      platform: 'android',
      distributionChannel: 'production-apk',
      billingState: {
        phase: 'ready',
        data: {
          region: 'global',
          client_platform: 'android',
          distribution_channel: 'production-apk',
          channel_status: 'recognized',
          new_purchase_available: true,
          payment_methods: [{ method, provider: method, available_for_session: true }],
        },
      },
    });
    await expect(adapter.startPurchase({ planId: 'plus', resolution })).resolves.toEqual({
      status: 'opened_external',
    });
    expect(cloud.createWebCheckout).toHaveBeenCalledWith('plus');
    expect(systemBrowser).toHaveBeenCalledWith(checkoutUrl);
  },
);

test.each([
  Object.assign(new Error('Checkout error'), {
    name: 'HttpError',
    status: 404,
    code: 'PAYMENT_METHOD_UNAVAILABLE',
    requestId: 'req-1',
  }),
  Object.assign(new Error('Checkout error'), {
    name: 'CloudGatewayRequestError',
    statusCode: 429,
    code: 'RATE_LIMITED',
    gatewayRequestId: 'req-1',
  }),
])('returns structured diagnostics from %p without opening a browser', async (error) => {
  const { adapter, cloud, markReturnPending } = setup();
  cloud.createWebCheckout.mockRejectedValueOnce(error);
  await expect(adapter.startWebCheckout({})).resolves.toEqual({
    status: 'failed',
    error,
    code: error.code,
    requestId: 'req-1',
  });
  expect(markReturnPending).not.toHaveBeenCalled();
  expect(systemBrowser).not.toHaveBeenCalled();
});

test('clears the return when the system browser rejects the launch', async () => {
  const { adapter, clearReturnPending } = setup();
  const error = new Error('No browser');
  systemBrowser.mockRejectedValueOnce(error);
  await expect(adapter.startWebCheckout({})).resolves.toEqual({ status: 'failed', error });
  expect(clearReturnPending).toHaveBeenCalledTimes(1);
});

test('marks the return pending before opening subscription management', async () => {
  const { adapter, markReturnPending } = setup();
  systemBrowser.mockImplementationOnce(async () => {
    expect(markReturnPending).toHaveBeenCalledTimes(1);
  });
  await expect(adapter.openManageSubscription({ manageUrl: storeUrl })).resolves.toEqual({
    status: 'opened_external',
  });
  expect(systemBrowser).toHaveBeenCalledWith(storeUrl);
});

test('does not arm a return when management has no URL', async () => {
  const { adapter, markReturnPending } = setup();
  await expect(adapter.openManageSubscription({})).resolves.toEqual({ status: 'not_configured' });
  expect(markReturnPending).not.toHaveBeenCalled();
  expect(systemBrowser).not.toHaveBeenCalled();
});

test('reports the active purchase only after refreshing the provider and billing methods', async () => {
  const { adapter, cloud } = setup();
  cloud.refreshProvider.mockImplementationOnce(async () => {
    await Promise.resolve();
    cloud.getState.mockReturnValue({
      ...freeState,
      account: {
        ...freeAccount,
        entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
      },
    });
  });
  await expect(adapter.restorePurchases()).resolves.toEqual({ status: 'synced_active' });
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);
  expect(cloud.refreshBillingMethods).toHaveBeenCalledWith('manual');
});

test('falls back to manual account refresh for a partial Cloud mock', async () => {
  const { cloud } = setup();
  const adapter = createCloudBillingCheckoutAdapter({
    cloud: { getState: cloud.getState, refresh: cloud.refresh },
  });
  await expect(adapter.restorePurchases()).resolves.toEqual({ status: 'no_active_entitlement' });
  expect(cloud.refresh).toHaveBeenCalledWith('manual');
  await expect(adapter.startWebCheckout({})).resolves.toEqual({ status: 'not_configured' });
});

test('reports a refresh error without checking the previous snapshot', async () => {
  const { adapter, cloud } = setup();
  const error = new Error('Could not refresh');
  cloud.refreshProvider.mockRejectedValueOnce(error);
  await expect(adapter.restorePurchases()).resolves.toEqual({ status: 'failed', error });
  expect(cloud.getState).not.toHaveBeenCalled();
});

test('does not dispatch a native or unavailable resolution to web checkout', async () => {
  const { adapter, cloud } = setup();
  const resolution = resolveCloudBillingResolution({
    platform: 'ios',
    distributionChannel: 'production-ios',
    implementedMethods: ['app_store'],
    billingState: {
      phase: 'ready',
      data: {
        region: 'cn',
        client_platform: 'ios',
        distribution_channel: 'production-ios',
        channel_status: 'recognized',
        new_purchase_available: true,
        payment_methods: [
          { method: 'app_store', provider: 'app_store', available_for_session: true },
        ],
      },
    },
  });
  expect(resolution.canPurchase).toBe(true);
  for (const choice of [
    resolution,
    { ...resolution, canPurchase: false, primaryMethod: 'stripe_web' as const },
  ]) {
    await expect(adapter.startPurchase({ planId: 'plus', resolution: choice })).resolves.toEqual({
      status: 'not_configured',
    });
  }
  expect(cloud.createWebCheckout).not.toHaveBeenCalled();
  expect(systemBrowser).not.toHaveBeenCalled();
});

function setupStore(provider: CloudStoreProvider = 'app_store', enabled = true) {
  const { native, cloud, record } = storeMocks(provider);
  const billingState = storeMethods(provider, enabled);
  cloud.getState.mockReturnValue({ ...storeState(), billing: billingState });
  const resolution = resolveCloudBillingResolution({
    platform: provider === 'app_store' ? 'ios' : 'android',
    distributionChannel: provider === 'app_store' ? 'production-ios' : 'production-google-play',
    billingState,
    implementedMethods: [provider],
  });
  const adapter = createCloudBillingCheckoutAdapter({ cloud, nativeBilling: native });
  const buy = (planId = 'plus') =>
    adapter.startPurchase({
      planId,
      resolution,
      billingState,
      storeProduct:
        provider === 'google_play'
          ? {
              productId: 'store-plus',
              basePlanId: 'monthly',
              displayPrice: '€8.49',
              offerToken: 'offer',
            }
          : undefined,
    });
  return { adapter, buy, cloud, native, record };
}

test('associates, purchases, verifies, then finishes an App Store transaction', async () => {
  const { buy, cloud, native, record } = setupStore();
  const steps: string[] = [];
  cloud.associateStoreAccount.mockImplementationOnce(async () => {
    steps.push('associate');
    return { account_token: 'associated-account' };
  });
  native.purchase.mockImplementationOnce(async () => {
    steps.push('purchase');
    return { ...record, status: 'purchased' };
  });
  cloud.verifyStorePurchase.mockImplementationOnce(async () => {
    steps.push('verify');
    return { plan_id: 'plus', status: 'active', expires_at: undefined };
  });
  native.finishTransaction.mockImplementationOnce(async () => {
    steps.push('finish');
    return true;
  });
  await expect(buy()).resolves.toEqual({ status: 'purchased_active' });
  expect(steps).toEqual(['associate', 'purchase', 'verify', 'finish']);
  expect(cloud.associateStoreAccount).toHaveBeenCalledWith('app_store');
  expect(native.purchase).toHaveBeenCalledWith({
    productId: 'store-plus',
    accountToken: 'associated-account',
  });
  expect(cloud.verifyStorePurchase).toHaveBeenCalledWith({
    provider: 'app_store',
    purchaseReference: record.purchaseReference,
    intent: 'purchase',
  });
  expect(native.finishTransaction).toHaveBeenCalledWith(record.purchaseReference);
  expect(systemBrowser).not.toHaveBeenCalled();
});

test.each([
  [422, 'STORE_PURCHASE_NOT_VERIFIED'],
  [503, 'CLOUD_SERVICE_UNAVAILABLE'],
  [401, 'REAUTH_REQUIRED'],
  [429, 'RATE_LIMITED'],
  [408, 'REQUEST_TIMEOUT'],
  [0, 'NETWORK_ERROR'],
])(
  'allows a fresh store purchase attempt after verification HTTP %s (%s)',
  async (status, code) => {
    const { buy, cloud, native, record } = setupStore();
    const error = Object.assign(new Error('Verification failed'), {
      name: 'HttpError',
      status,
      code,
    });
    cloud.verifyStorePurchase.mockRejectedValueOnce(error);
    await expect(buy()).resolves.toMatchObject({ status: 'failed', code });
    expect(native.finishTransaction).not.toHaveBeenCalled();

    await expect(buy()).resolves.toEqual({ status: 'purchased_active' });
    expect(cloud.associateStoreAccount).toHaveBeenCalledTimes(2);
    expect(native.purchase).toHaveBeenCalledTimes(2);
    const request = {
      provider: 'app_store',
      purchaseReference: record.purchaseReference,
      intent: 'purchase',
    };
    expect(cloud.verifyStorePurchase.mock.calls).toEqual([[request], [request]]);
    expect(native.finishTransaction).toHaveBeenCalledTimes(1);
  },
);

test.each([
  new Error('Verification failed'),
  Object.assign(new Error('Unexpected Cloud error'), { name: 'HttpError', code: 'UNKNOWN_ERROR' }),
])('reports unclassified post-purchase failure as a verification failure: %s', async (error) => {
  const { buy, cloud, native } = setupStore();
  cloud.verifyStorePurchase.mockRejectedValueOnce(error);
  await expect(buy()).resolves.toMatchObject({
    status: 'failed',
    code: 'STORE_PURCHASE_NOT_VERIFIED',
  });
  expect(native.finishTransaction).not.toHaveBeenCalled();
});

test.each(['expired', 'suspended', 'revoked'])(
  'finishes Cloud-handled %s transactions without granting access',
  async (status) => {
    const { buy, cloud, native, record } = setupStore();
    cloud.verifyStorePurchase.mockResolvedValueOnce({
      plan_id: 'plus',
      status,
      expires_at: undefined,
    });
    await expect(buy()).resolves.toEqual({ status: 'unverified' });
    expect(native.finishTransaction).toHaveBeenCalledWith(record.purchaseReference);
  },
);

test('leaves a Cloud-pending transaction unfinished without locking future purchase attempts', async () => {
  const { buy, cloud, native } = setupStore();
  cloud.verifyStorePurchase.mockResolvedValueOnce({
    plan_id: 'plus',
    status: 'pending',
    expires_at: undefined,
  });
  await expect(buy()).resolves.toEqual({ status: 'pending' });
  expect(native.finishTransaction).not.toHaveBeenCalled();
  await expect(buy()).resolves.toEqual({ status: 'purchased_active' });
  expect(native.purchase).toHaveBeenCalledTimes(2);
});

test.each(['associate', 'purchase'])('aborts when the account changes during %s', async (step) => {
  const { buy, cloud, native, record } = setupStore();
  if (step === 'associate') {
    cloud.associateStoreAccount.mockImplementationOnce(async () => {
      cloud.getState.mockReturnValue(storeState('other'));
      return { account_token: 'associated-account' };
    });
  } else {
    native.purchase.mockImplementationOnce(async () => {
      cloud.getState.mockReturnValue(storeState('other'));
      return { ...record, status: 'purchased' };
    });
  }
  await expect(buy()).resolves.toEqual({ status: 'cancelled' });
  expect(native.purchase).toHaveBeenCalledTimes(step === 'associate' ? 0 : 1);
  expect(cloud.verifyStorePurchase).not.toHaveBeenCalled();
  expect(native.finishTransaction).not.toHaveBeenCalled();
});

test.each(['cancelled', 'pending', 'unverified'] as const)(
  'handles the native App Store %s result without locking retries',
  async (status) => {
    const { buy, cloud, native, record } = setupStore();
    native.purchase.mockResolvedValueOnce({
      provider: record.provider,
      productId: record.productId,
      status,
    });
    await expect(buy()).resolves.toEqual({ status });
    expect(cloud.verifyStorePurchase).not.toHaveBeenCalled();
    expect(native.finishTransaction).not.toHaveBeenCalled();
    await expect(buy()).resolves.toEqual({ status: 'purchased_active' });
    expect(native.purchase).toHaveBeenCalledTimes(2);
  },
);

test('does not open a store purchase panel without an explicit product mapping', async () => {
  const { buy, cloud, native } = setupStore('google_play');
  await expect(buy('missing')).resolves.toEqual({ status: 'product_unavailable' });
  expect(cloud.associateStoreAccount).not.toHaveBeenCalled();
  expect(native.purchase).not.toHaveBeenCalled();
});

test('restores an App Store entitlement while new purchases are disabled', async () => {
  const { adapter, cloud, native, record } = setupStore('app_store', false);
  native.getCurrentEntitlements.mockImplementationOnce(async () => {
    expect(native.syncAppStore).toHaveBeenCalledTimes(1);
    return [record];
  });
  await expect(adapter.restorePurchases({ storeChannel: 'app_store' })).resolves.toEqual({
    status: 'synced_active',
  });
  expect(cloud.associateStoreAccount).not.toHaveBeenCalled();
  expect(native.purchase).not.toHaveBeenCalled();
  expect(cloud.verifyStorePurchase).toHaveBeenCalledWith({
    provider: 'app_store',
    purchaseReference: record.purchaseReference,
    intent: 'restore',
  });
  expect(native.finishTransaction).toHaveBeenCalledWith(record.purchaseReference);
});

test('restore reports pending store records without verifying them', async () => {
  const { adapter, cloud, native, record } = setupStore('google_play');
  native.getCurrentEntitlements.mockResolvedValueOnce([{ ...record, state: 'pending' }]);
  await expect(adapter.restorePurchases({ storeChannel: 'google_play' })).resolves.toEqual({
    status: 'pending',
  });
  expect(cloud.verifyStorePurchase).not.toHaveBeenCalled();
  expect(native.syncAppStore).not.toHaveBeenCalled();
});

test('passes the Play mapping, offer and associated account, then verifies the purchase token', async () => {
  const { buy, cloud, native, record } = setupStore('google_play');
  await expect(buy()).resolves.toEqual({ status: 'purchased_active' });
  expect(native.purchase).toHaveBeenCalledWith({
    productId: 'store-plus',
    basePlanId: 'monthly',
    offerToken: 'offer',
    accountToken: '12345678-1234-1234-1234-123456789abc',
  });
  expect(cloud.verifyStorePurchase).toHaveBeenCalledWith({
    provider: 'google_play',
    purchaseReference: record.purchaseReference,
    intent: 'purchase',
  });
  expect(native.finishTransaction).not.toHaveBeenCalled();
});

test('recovers an already-owned Play purchase without reopening billing or acknowledging on the client', async () => {
  const { buy, cloud, native, record } = setupStore('google_play');
  native.purchase.mockRejectedValueOnce(
    Object.assign(new Error('Owned'), { code: 'ERR_ITEM_ALREADY_OWNED' }),
  );
  native.getCurrentEntitlements.mockResolvedValueOnce([record]);
  await expect(buy()).resolves.toEqual({ status: 'synced_active' });
  expect(cloud.verifyStorePurchase).toHaveBeenCalledWith({
    provider: 'google_play',
    purchaseReference: record.purchaseReference,
    intent: 'restore',
  });
  expect(cloud.associateStoreAccount).toHaveBeenCalledTimes(1);
  expect(native.purchase).toHaveBeenCalledTimes(1);
  expect(native.finishTransaction).not.toHaveBeenCalled();
  expect(native.syncAppStore).not.toHaveBeenCalled();
});

test('does not lock subsequent store purchase attempts after a native pending result', async () => {
  const { buy, native, record } = setupStore();
  native.purchase.mockResolvedValueOnce({
    provider: record.provider,
    productId: record.productId,
    status: 'pending',
  });
  await expect(buy()).resolves.toEqual({ status: 'pending' });
  await expect(buy()).resolves.toEqual({ status: 'purchased_active' });
  expect(native.purchase).toHaveBeenCalledTimes(2);
});

test('uses native App Store management sheet when available and falls back to manageUrl on failure', async () => {
  const showManageSubscriptions = jest.fn(async () => {});
  const cloud = {
    getState: jest.fn(() => freeState),
    refresh: jest.fn(async () => {}),
    refreshProvider: jest.fn(async () => {}),
    refreshBillingMethods: jest.fn(async () => {}),
    createWebCheckout: jest.fn(),
    associateStoreAccount: jest.fn(),
    verifyStorePurchase: jest.fn(),
  };
  const native = {
    ...storeMocks('app_store').native,
    showManageSubscriptions,
  };
  const markReturnPending = jest.fn();
  const clearReturnPending = jest.fn();
  const adapter = createCloudBillingCheckoutAdapter({
    cloud,
    nativeBilling: native,
    markReturnPending,
    clearReturnPending,
  });

  await expect(
    adapter.openManageSubscription({ manageUrl: storeUrl, storeChannel: 'app_store' }),
  ).resolves.toEqual({ status: 'opened_external' });
  expect(showManageSubscriptions).toHaveBeenCalledTimes(1);
  expect(cloud.refreshProvider).toHaveBeenCalledTimes(1);
  expect(systemBrowser).not.toHaveBeenCalled();

  showManageSubscriptions.mockRejectedValueOnce(new Error('Unavailable'));
  await expect(
    adapter.openManageSubscription({ manageUrl: storeUrl, storeChannel: 'app_store' }),
  ).resolves.toEqual({ status: 'opened_external' });
  expect(clearReturnPending).toHaveBeenCalledTimes(1);
  expect(systemBrowser).toHaveBeenCalledWith(storeUrl);
});
