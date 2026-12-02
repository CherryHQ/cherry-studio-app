import { openSystemBrowserUrl } from '@/frontend/utils/openExternalUrl';
import type { CloudAccount, CloudState } from '@/shared/contracts/cloud';

import { resolveCloudBillingResolution } from '../billingChannel';
import { createCloudBillingCheckoutAdapter } from '../billingCheckoutAdapter';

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

beforeEach(() => systemBrowser.mockReset().mockResolvedValue(undefined));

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
