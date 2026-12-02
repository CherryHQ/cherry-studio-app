import type { CloudAccount, CloudState } from '@/shared/contracts/cloud';

import { resolveCloudBillingCapability } from '../billingChannel';
import { createCloudBillingCheckoutAdapter } from '../billingCheckoutAdapter';

const nativeCapability = resolveCloudBillingCapability({ platform: 'ios' });
const webCapability = resolveCloudBillingCapability({ platform: 'web' });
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
    refresh: jest.fn(async () => {}),
  };
  const markReturnPending = jest.fn();
  const openUrl = jest.fn(async (_url: string) => {});
  const adapter = createCloudBillingCheckoutAdapter({ cloud, markReturnPending, openUrl });
  return { adapter, cloud, markReturnPending, openUrl };
}

test('marks the return pending before opening the subscription management URL', async () => {
  const { adapter, markReturnPending, openUrl } = setup();
  openUrl.mockImplementation(async () => {
    expect(markReturnPending).toHaveBeenCalledTimes(1);
  });

  await expect(adapter.openManageSubscription({ capability: nativeCapability })).resolves.toEqual({
    status: 'opened_external',
  });
  expect(openUrl).toHaveBeenCalledWith('https://apps.apple.com/account/subscriptions');
});

test('does not open or arm a return when management has no configured URL', async () => {
  const { adapter, markReturnPending, openUrl } = setup();

  await expect(adapter.openManageSubscription({ capability: webCapability })).resolves.toEqual({
    status: 'not_configured',
  });
  expect(markReturnPending).not.toHaveBeenCalled();
  expect(openUrl).not.toHaveBeenCalled();
});

test('reports an error opening subscription management', async () => {
  const { adapter, openUrl } = setup();
  const error = new Error('Could not open the URL');
  openUrl.mockRejectedValueOnce(error);

  await expect(adapter.openManageSubscription({ capability: nativeCapability })).resolves.toEqual({
    status: 'failed',
    error,
  });
});

test('reports an active purchase from the snapshot published by the manual refresh', async () => {
  const { adapter, cloud } = setup();
  cloud.refresh.mockImplementationOnce(async () => {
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
  expect(cloud.refresh).toHaveBeenCalledWith('manual');
});

test('reports no active purchase when the refreshed account has no paid entitlement', async () => {
  const { adapter, cloud } = setup();

  await expect(adapter.restorePurchases()).resolves.toEqual({ status: 'no_active_entitlement' });
  expect(cloud.refresh).toHaveBeenCalledWith('manual');
});

test('reports a refresh error without checking the previous snapshot', async () => {
  const { adapter, cloud } = setup();
  const error = new Error('Could not refresh');
  cloud.refresh.mockRejectedValueOnce(error);

  await expect(adapter.restorePurchases()).resolves.toEqual({ status: 'failed', error });
  expect(cloud.getState).not.toHaveBeenCalled();
});

test.each([nativeCapability, webCapability])(
  'leaves checkout unconfigured for $channel',
  async (capability) => {
    const { adapter, cloud, openUrl } = setup();

    await expect(adapter.startPurchase({ planId: 'plus', capability })).resolves.toEqual({
      status: 'not_configured',
    });
    expect(cloud.refresh).not.toHaveBeenCalled();
    expect(openUrl).not.toHaveBeenCalled();
  },
);
