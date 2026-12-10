import type { ComponentProps } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  getNativeStoreBilling,
  type StoreEntitlementRecord,
  type StorePurchaseResult,
} from '../../../../../modules/store-billing';
import { storeMethods, storeMocks, storeState } from '../__fixtures__/storeBillingFixtures';
import { resolveCloudBillingResolution } from '../billingChannel';
import { createCloudBillingCheckoutAdapter } from '../billingCheckoutAdapter';
import { CloudStoreBillingBridge } from '../CloudStoreBillingBridge';
import { resetStoreBillingRuntimeState } from '../storeBillingClient';

jest.mock('../../../../../modules/store-billing', () => ({ getNativeStoreBilling: jest.fn() }));
jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({ cloud: mockStores.cloud }),
}));

const defaults = {
  isEnterprise: false,
  isSignedIn: true,
  accountId: 'account',
  storeChannel: 'app_store',
} as const;
let mockStores: ReturnType<typeof storeMocks>;
let renderer: ReactTestRenderer;
const appStateListeners = new Set<(state: AppStateStatus) => void>();

beforeEach(() => {
  resetStoreBillingRuntimeState();
  mockStores = storeMocks();
  jest.mocked(getNativeStoreBilling).mockReset().mockReturnValue(mockStores.native);
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    appStateListeners.add(listener);
    return { remove: () => appStateListeners.delete(listener) };
  });
});

afterEach(() => {
  act(() => renderer.unmount());
  jest.restoreAllMocks();
});

async function mount(overrides: Partial<ComponentProps<typeof CloudStoreBillingBridge>> = {}) {
  await act(async () => {
    renderer = create(<CloudStoreBillingBridge {...defaults} {...overrides} />);
  });
}

function foreground() {
  for (const listener of appStateListeners) {
    listener('background');
    listener('active');
  }
}

test('reconciles unfinished transactions at startup and on foreground without App Store sync', async () => {
  const { cloud, native, record } = mockStores;
  native.getCurrentEntitlements.mockResolvedValue([record, record]);
  cloud.verifyStorePurchase.mockResolvedValue({
    plan_id: 'plus',
    status: 'pending',
    expires_at: undefined,
  });
  await mount();
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(1);
  expect(cloud.verifyStorePurchase).toHaveBeenCalledWith({
    provider: 'app_store',
    purchaseReference: record.purchaseReference,
    intent: 'restore',
  });
  await act(async () => foreground());
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(2);
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(2);
  expect(native.syncAppStore).not.toHaveBeenCalled();
  expect(native.finishTransaction).not.toHaveBeenCalled();
  expect(cloud.associateStoreAccount).not.toHaveBeenCalled();
});

test('coalesces active transitions during a reconciliation and handles purchase updates', async () => {
  const { cloud, native, record } = mockStores;
  const query = Promise.withResolvers<StoreEntitlementRecord[]>();
  native.getCurrentEntitlements.mockReturnValueOnce(query.promise);
  await mount();
  const receive = native.addListener.mock.calls[0][1];
  await act(async () => {
    foreground();
    foreground();
    receive({ ...record, state: 'pending' });
    receive({ ...record, provider: 'google_play' });
    receive(record);
    receive(record);
  });
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(1);
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(1);
  expect(native.finishTransaction).toHaveBeenCalledWith(record.purchaseReference);
  await act(async () => query.resolve([]));
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(2);
});

test('attempts a finished transaction rejected by Cloud at most once per account', async () => {
  const { cloud, native, record } = mockStores;
  const finished = { ...record, isUnfinished: false };
  native.getCurrentEntitlements.mockResolvedValue([finished]);
  cloud.verifyStorePurchase.mockRejectedValue(
    Object.assign(new Error('Cloud could not verify purchase'), {
      code: 'STORE_PURCHASE_NOT_VERIFIED',
    }),
  );
  await mount();
  await act(async () => {
    foreground();
    native.addListener.mock.calls[0][1](finished);
  });
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(1);
  expect(native.finishTransaction).not.toHaveBeenCalled();

  cloud.getState.mockReturnValue(storeState('other'));
  await act(async () => {
    renderer.update(<CloudStoreBillingBridge {...defaults} accountId="other" />);
  });
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(2);
  expect(native.addListener.mock.results[0].value.remove).toHaveBeenCalledTimes(1);
});

test.each(['cooldown expiry', 'live update', 'account change'] as const)(
  'retries a rejected unfinished transaction after %s',
  async (trigger) => {
    const { cloud, native, record } = mockStores;
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    native.getCurrentEntitlements.mockResolvedValue([record]);
    cloud.verifyStorePurchase.mockRejectedValueOnce(
      Object.assign(new Error('Cloud could not verify purchase'), {
        code: 'STORE_PURCHASE_NOT_VERIFIED',
      }),
    );

    await mount();
    clock.mockReturnValue(now + 5 * 60_000 - 1);
    await act(async () => foreground());
    expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(2);
    expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(1);
    expect(native.finishTransaction).not.toHaveBeenCalled();

    if (trigger === 'live update') {
      await act(async () => native.addListener.mock.calls[0][1](record));
    } else if (trigger === 'cooldown expiry') {
      clock.mockReturnValue(now + 5 * 60_000);
      await act(async () => foreground());
    } else {
      cloud.getState.mockReturnValue(storeState('other'));
      await act(async () => {
        renderer.update(<CloudStoreBillingBridge {...defaults} accountId="other" />);
      });
    }
    expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(2);
    expect(native.finishTransaction).toHaveBeenCalledWith(record.purchaseReference);
  },
);

test('retries a finished transaction on foreground after a transient verification error', async () => {
  const { cloud, native, record } = mockStores;
  const finished = { ...record, isUnfinished: false };
  native.getCurrentEntitlements.mockResolvedValue([finished]);
  cloud.verifyStorePurchase
    .mockRejectedValueOnce(
      Object.assign(new Error('Service unavailable'), {
        status: 503,
        code: 'CLOUD_SERVICE_UNAVAILABLE',
      }),
    )
    .mockResolvedValueOnce({ plan_id: 'plus', status: 'active', expires_at: undefined });

  await mount();
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(1);
  expect(native.finishTransaction).not.toHaveBeenCalled();

  await act(async () => foreground());
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(2);
  expect(native.finishTransaction).toHaveBeenCalledWith(record.purchaseReference);
});

test('throttles foreground queries with a paid entitlement while keeping startup and live updates', async () => {
  const { cloud, native, record } = mockStores;
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const state = storeState();
  cloud.getState.mockReturnValue({
    ...state,
    account: {
      ...state.account!,
      entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
    },
  });
  native.getCurrentEntitlements.mockResolvedValue([{ ...record, isUnfinished: false }]);
  await mount();
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(1);
  expect(cloud.verifyStorePurchase).not.toHaveBeenCalled();

  clock.mockReturnValue(now + 59_999);
  await act(async () => foreground());
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(1);
  await act(async () => native.addListener.mock.calls[0][1](record));
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(1);
  expect(native.finishTransaction).toHaveBeenCalledWith(record.purchaseReference);

  clock.mockReturnValue(now + 60_000);
  native.getCurrentEntitlements.mockResolvedValueOnce([record]);
  await act(async () => foreground());
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(2);
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(2);
  await act(async () => foreground());
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(2);

  cloud.getState.mockReturnValue(state);
  await act(async () => foreground());
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(3);
});

test('ignores the old entitlement query after switching accounts', async () => {
  const { cloud, native, record } = mockStores;
  const query = Promise.withResolvers<StoreEntitlementRecord[]>();
  native.getCurrentEntitlements.mockReturnValueOnce(query.promise);
  await mount();
  act(() => foreground());
  cloud.getState.mockReturnValue(storeState('other'));
  await act(async () => {
    renderer.update(<CloudStoreBillingBridge {...defaults} accountId="other" />);
    query.resolve([record]);
  });
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(2);
  expect(cloud.verifyStorePurchase).not.toHaveBeenCalled();
});

test.each([
  { isEnterprise: true },
  { isSignedIn: false },
  { accountId: undefined },
  { storeChannel: undefined },
])('does not activate native billing with %j', async (overrides) => {
  await mount(overrides);
  expect(getNativeStoreBilling).not.toHaveBeenCalled();
  expect(mockStores.native.getCurrentEntitlements).not.toHaveBeenCalled();
  expect(mockStores.native.addListener).not.toHaveBeenCalled();
});

function createStoreAdapter(mocks: ReturnType<typeof storeMocks>) {
  const billingState = storeMethods('app_store');
  mocks.cloud.getState.mockReturnValue({ ...storeState(), billing: billingState });
  const resolution = resolveCloudBillingResolution({
    platform: 'ios',
    distributionChannel: 'production-ios',
    billingState,
    implementedMethods: ['app_store'],
  });
  const adapter = createCloudBillingCheckoutAdapter({
    cloud: mocks.cloud,
    nativeBilling: mocks.native,
  });
  return () => adapter.startPurchase({ planId: 'plus', resolution, billingState });
}

test('defers foreground reconciliation and purchaseUpdate during an active store purchase so verify sends intent purchase', async () => {
  const { cloud, native, record } = mockStores;
  const purchaseGate = Promise.withResolvers<StorePurchaseResult>();
  native.purchase.mockReturnValueOnce(purchaseGate.promise);
  const startBuy = createStoreAdapter(mockStores);
  const unrelatedRecord: StoreEntitlementRecord = {
    ...record,
    purchaseReference: 'other-tx',
  };

  await mount();
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(1);
  native.getCurrentEntitlements.mockResolvedValue([record, unrelatedRecord]);

  let purchasePromise!: ReturnType<typeof startBuy>;
  await act(async () => {
    purchasePromise = startBuy();
    await Promise.resolve();
  });

  // Simulate iOS StoreKit payment sheet dismiss (AppState active) and Transaction.updates
  // firing before native.purchase resolves.
  await act(async () => {
    foreground();
    native.addListener.mock.calls[0][1](record);
    native.addListener.mock.calls[0][1](unrelatedRecord);
  });
  expect(cloud.verifyStorePurchase).not.toHaveBeenCalled();
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(1);

  await act(async () => {
    purchaseGate.resolve({
      status: 'purchased',
      provider: 'app_store',
      productId: record.productId,
      purchaseReference: record.purchaseReference,
    });
    await expect(purchasePromise).resolves.toEqual({ status: 'purchased_active' });
  });

  expect(cloud.verifyStorePurchase).toHaveBeenCalledWith({
    provider: 'app_store',
    purchaseReference: record.purchaseReference,
    intent: 'purchase',
  });
  expect(cloud.verifyStorePurchase).toHaveBeenCalledWith({
    provider: 'app_store',
    purchaseReference: unrelatedRecord.purchaseReference,
    intent: 'restore',
  });
  expect(
    cloud.verifyStorePurchase.mock.calls.filter(
      ([arg]) => arg.purchaseReference === record.purchaseReference,
    ),
  ).toEqual([
    [
      {
        provider: 'app_store',
        purchaseReference: record.purchaseReference,
        intent: 'purchase',
      },
    ],
  ]);
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(2);
});

test('runs deferred foreground reconciliation immediately when an active store purchase is cancelled', async () => {
  const { cloud, native, record } = mockStores;
  const purchaseGate = Promise.withResolvers<StorePurchaseResult>();
  native.purchase.mockReturnValueOnce(purchaseGate.promise);
  const startBuy = createStoreAdapter(mockStores);

  await mount();
  native.getCurrentEntitlements.mockResolvedValue([record]);

  let purchasePromise!: ReturnType<typeof startBuy>;
  await act(async () => {
    purchasePromise = startBuy();
    await Promise.resolve();
  });

  await act(async () => {
    foreground();
  });
  expect(cloud.verifyStorePurchase).not.toHaveBeenCalled();
  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(1);

  await act(async () => {
    purchaseGate.resolve({ status: 'cancelled', provider: 'app_store' });
    await expect(purchasePromise).resolves.toEqual({ status: 'cancelled' });
  });

  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(2);
  expect(cloud.verifyStorePurchase).toHaveBeenCalledWith({
    provider: 'app_store',
    purchaseReference: record.purchaseReference,
    intent: 'restore',
  });
});

test('does not immediately fire a duplicate restore after purchase verification fails, while allowing later foreground recovery', async () => {
  const { cloud, native, record } = mockStores;
  const purchaseGate = Promise.withResolvers<StorePurchaseResult>();
  native.purchase.mockReturnValueOnce(purchaseGate.promise);
  cloud.verifyStorePurchase
    .mockRejectedValueOnce(
      Object.assign(new Error('Service unavailable'), {
        name: 'HttpError',
        status: 503,
        code: 'CLOUD_SERVICE_UNAVAILABLE',
      }),
    )
    .mockResolvedValueOnce({ plan_id: 'plus', status: 'active', expires_at: undefined });
  const startBuy = createStoreAdapter(mockStores);

  await mount();
  native.getCurrentEntitlements.mockResolvedValue([record]);

  let purchasePromise!: ReturnType<typeof startBuy>;
  await act(async () => {
    purchasePromise = startBuy();
    await Promise.resolve();
  });

  await act(async () => {
    foreground();
    native.addListener.mock.calls[0][1](record);
  });

  await act(async () => {
    purchaseGate.resolve({
      status: 'purchased',
      provider: 'app_store',
      productId: record.productId,
      purchaseReference: record.purchaseReference,
    });
    await expect(purchasePromise).resolves.toMatchObject({
      status: 'failed',
      code: 'CLOUD_SERVICE_UNAVAILABLE',
    });
  });

  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(1);
  expect(cloud.verifyStorePurchase).toHaveBeenCalledWith({
    provider: 'app_store',
    purchaseReference: record.purchaseReference,
    intent: 'purchase',
  });

  await act(async () => {
    foreground();
  });
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(2);
  expect(cloud.verifyStorePurchase).toHaveBeenNthCalledWith(2, {
    provider: 'app_store',
    purchaseReference: record.purchaseReference,
    intent: 'purchase',
  });
});

test('does not consume the 60s cooldown when a foreground reconcile is interrupted by an active purchase', async () => {
  const { cloud, native, record } = mockStores;
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);

  const startupGate = Promise.withResolvers<StoreEntitlementRecord[]>();
  const interruptedForegroundGate = Promise.withResolvers<StoreEntitlementRecord[]>();
  const purchaseGate = Promise.withResolvers<StorePurchaseResult>();
  const otherRecord: StoreEntitlementRecord = {
    ...record,
    purchaseReference: 'other-tx',
  };

  native.getCurrentEntitlements
    .mockReturnValueOnce(startupGate.promise)
    .mockReturnValueOnce(interruptedForegroundGate.promise)
    .mockResolvedValueOnce([record, otherRecord]);
  native.purchase.mockReturnValueOnce(purchaseGate.promise);

  await mount();
  await act(async () => {
    startupGate.resolve([]);
  });

  // Trigger a foreground reconcile after the initial cooldown whose getCurrentEntitlements
  // is still in flight when an active store purchase starts and grants an active entitlement.
  clock.mockReturnValue(now + 60_000);
  await act(async () => {
    foreground();
  });
  const startBuy = createStoreAdapter(mockStores);
  let purchasePromise!: ReturnType<typeof startBuy>;
  await act(async () => {
    purchasePromise = startBuy();
    await Promise.resolve();
  });

  await act(async () => {
    interruptedForegroundGate.resolve([otherRecord]);
  });
  expect(cloud.verifyStorePurchase).not.toHaveBeenCalled();

  const activeState = {
    ...storeState(),
    account: {
      ...storeState().account!,
      entitlements: [{ plan_id: 'plus', is_free: false, status: 'active' as const, model_ids: [] }],
    },
  };
  cloud.verifyStorePurchase.mockImplementationOnce(async () => {
    cloud.getState.mockReturnValue(activeState);
    return { plan_id: 'plus', status: 'active', expires_at: undefined };
  });

  await act(async () => {
    purchaseGate.resolve({
      status: 'purchased',
      provider: 'app_store',
      productId: record.productId,
      purchaseReference: record.purchaseReference,
    });
    await expect(purchasePromise).resolves.toEqual({ status: 'purchased_active' });
  });

  expect(native.getCurrentEntitlements).toHaveBeenCalledTimes(3);
  expect(cloud.verifyStorePurchase).toHaveBeenCalledTimes(2);
  expect(cloud.verifyStorePurchase).toHaveBeenNthCalledWith(1, {
    provider: 'app_store',
    purchaseReference: record.purchaseReference,
    intent: 'purchase',
  });
  expect(cloud.verifyStorePurchase).toHaveBeenNthCalledWith(2, {
    provider: 'app_store',
    purchaseReference: otherRecord.purchaseReference,
    intent: 'restore',
  });
});
