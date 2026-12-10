import type {
  CloudBillingMethodsState,
  CloudState,
  CloudStoreProvider,
  CloudStorePurchase,
  CloudStorePurchaseInput,
} from '@/shared/contracts/cloud';

import type {
  StoreEntitlementRecord,
  StoreProductInfo,
  StoreProductQueryItem,
  StorePurchaseInput,
  StorePurchaseResult,
} from '../../../../../modules/store-billing';

export function storeState(accountId = 'account'): CloudState {
  return {
    phase: 'ready',
    isRefreshing: false,
    account: {
      account: { id: accountId, status: 'active' },
      device: { id: 'device' },
      entitlements: [],
      measured_at: '2026-01-01T00:00:00Z',
      quota_pools: [],
    },
    models: [],
    plans: null,
  };
}

export function storeMethods(
  provider: CloudStoreProvider,
  enabled = true,
): CloudBillingMethodsState {
  const apple = provider === 'app_store';
  return {
    phase: 'ready',
    data: {
      client_platform: apple ? 'ios' : 'android',
      distribution_channel: apple ? 'production-ios' : 'production-google-play',
      region: 'global',
      channel_status: 'recognized',
      new_purchase_available: enabled,
      payment_methods: [
        {
          method: provider,
          provider,
          available_for_session: enabled,
          products: [
            {
              plan_id: 'plus',
              product_id: 'store-plus',
              ...(apple ? {} : { base_plan_id: 'monthly' }),
            },
          ],
        },
      ],
    },
  };
}

export function storeMocks(provider: CloudStoreProvider = 'app_store') {
  const record: StoreEntitlementRecord = {
    provider,
    productId: 'store-plus',
    purchaseReference: provider === 'app_store' ? '123456789' : 'play-reference',
    state: 'purchased',
    isUnfinished: true,
  };
  const native = {
    apiVersion: 1,
    getProducts: jest.fn(
      async (_items: readonly StoreProductQueryItem[]): Promise<StoreProductInfo[]> => [],
    ),
    purchase: jest.fn(
      async (_input: StorePurchaseInput): Promise<StorePurchaseResult> => ({
        status: 'purchased',
        provider,
        productId: record.productId,
        purchaseReference: record.purchaseReference,
      }),
    ),
    finishTransaction: jest.fn(async (_id: string) => true),
    syncAppStore: jest.fn(async () => {}),
    getCurrentEntitlements: jest.fn(async (): Promise<StoreEntitlementRecord[]> => []),
    addListener: jest.fn(
      (_event: 'purchaseUpdate', _listener: (value: StoreEntitlementRecord) => void) => ({
        remove: jest.fn(),
      }),
    ),
  };
  const cloud = {
    getState: jest.fn(() => storeState()),
    associateStoreAccount: jest.fn(async (_provider: CloudStoreProvider) => ({
      account_token: '12345678-1234-1234-1234-123456789abc',
    })),
    verifyStorePurchase: jest.fn(
      async (_input: CloudStorePurchaseInput): Promise<CloudStorePurchase> => ({
        plan_id: 'plus',
        status: 'active',
        expires_at: undefined,
      }),
    ),
    refresh: jest.fn(async () => {}),
    refreshProvider: jest.fn(async () => {}),
    refreshBillingMethods: jest.fn(async () => {}),
  };
  return { cloud, native, record };
}
