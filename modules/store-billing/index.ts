import { requireOptionalNativeModule } from 'expo';

export type StoreBillingProvider = 'app_store' | 'google_play';
export type StoreProductQueryItem = Readonly<{ productId: string; basePlanId?: string }>;
export type StoreProductInfo = Readonly<{
  productId: string;
  basePlanId?: string;
  displayPrice: string;
  currencyCode?: string;
  offerToken?: string;
  displayName?: string;
  description?: string;
  billingPeriod?: string;
}>;
export type StorePurchaseInput = Readonly<{
  productId: string;
  basePlanId?: string;
  offerToken?: string;
  accountToken: string;
}>;
export type StorePurchaseResult =
  | Readonly<{
      status: 'purchased';
      provider: StoreBillingProvider;
      productId: string;
      purchaseReference: string;
    }>
  | Readonly<{ status: 'pending'; provider: StoreBillingProvider; productId: string }>
  | Readonly<{ status: 'cancelled'; provider: StoreBillingProvider }>
  | Readonly<{ status: 'unverified'; provider: StoreBillingProvider; productId?: string }>;

export type StoreEntitlementRecord = Readonly<{
  provider: StoreBillingProvider;
  productId: string;
  purchaseReference: string;
  state: 'purchased' | 'pending' | 'unverified';
  isUnfinished: boolean;
  appAccountToken?: string;
}>;

export type NativeStoreBilling = {
  readonly apiVersion: number;
  getProducts(items: readonly StoreProductQueryItem[]): Promise<StoreProductInfo[]>;
  purchase(input: StorePurchaseInput): Promise<StorePurchaseResult>;
  finishTransaction(transactionId: string): Promise<boolean>;
  getCurrentEntitlements(): Promise<StoreEntitlementRecord[]>;
  syncAppStore(): Promise<void>;
  showManageSubscriptions?: () => Promise<void>;
  addListener(
    event: 'purchaseUpdate',
    listener: (event: StoreEntitlementRecord) => void,
  ): { remove(): void };
};

export function getNativeStoreBilling(): NativeStoreBilling | null {
  const native = requireOptionalNativeModule<NativeStoreBilling>('StoreBilling');
  return native &&
    native.apiVersion === 1 &&
    typeof native.getProducts === 'function' &&
    typeof native.purchase === 'function' &&
    typeof native.finishTransaction === 'function' &&
    typeof native.getCurrentEntitlements === 'function' &&
    typeof native.syncAppStore === 'function' &&
    typeof native.addListener === 'function'
    ? native
    : null;
}
