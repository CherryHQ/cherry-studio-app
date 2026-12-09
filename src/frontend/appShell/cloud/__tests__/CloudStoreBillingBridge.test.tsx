import type { ComponentProps } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  getNativeStoreBilling,
  type StoreEntitlementRecord,
} from '../../../../../modules/store-billing';
import { storeMocks, storeState } from '../__fixtures__/storeBillingFixtures';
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
