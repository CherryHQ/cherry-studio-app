import { createInstance } from 'i18next';
import type { ComponentProps, ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { AppState, type AppStateStatus, Platform, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import en from '@/frontend/i18n/locales/en-us.json';
import zh from '@/frontend/i18n/locales/zh-cn.json';
import { openAlipayAppUrl, openSystemBrowserUrl } from '@/frontend/utils/openExternalUrl';
import {
  CloudAlipayPurchaseSchema,
  CloudAlipayQuoteSchema,
  CloudModelSchema,
  type CloudState,
  type CloudStoreProvider,
} from '@/shared/contracts/cloud';

import { getNativeStoreBilling, type StoreProductInfo } from '../../../../../modules/store-billing';
import { storeMethods, storeMocks, storeState } from '../__fixtures__/storeBillingFixtures';
import {
  readPendingAlipayPurchase,
  resetAlipayPendingPurchaseStoreForTests,
  writePendingAlipayPurchase,
} from '../alipayPendingPurchaseStore';
import { CloudSubscriptionSheetHost } from '../CloudSubscriptionSheetHost';
import type { CloudPlanSummary, CloudSubscriptionSummary } from '../cloudSubscriptionSummary';
import { resetStoreBillingRuntimeState } from '../storeBillingClient';
import { SubscriptionSheet } from '../SubscriptionSheet';
import * as subscriptionSheetStore from '../subscriptionSheetStore';

const { closeSubscriptionSheet, getSubscriptionSheetState, openSubscriptionSheet } =
  subscriptionSheetStore;

jest.mock('../../../../../modules/store-billing', () => ({ getNativeStoreBilling: jest.fn() }));
jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({ cloud: mockStore.cloud, state: mockSnapshot }),
}));
jest.mock('@/frontend/appShell/account', () => ({
  useAccount: () => ({ state: signedIn }),
}));
jest.mock('@/frontend/utils/openExternalUrl', () => ({
  openAlipayAppUrl: jest.fn(),
  openExternalUrl: jest.fn(),
  openSystemBrowserUrl: jest.fn(),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@cherrystudio/app-icons/icons/check', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/external-link', () => () => null);
jest.mock('@/frontend/appShell/branding', () => ({ getAppLogo: () => undefined }));
jest.mock('@/frontend/components/Avatar', () => ({ ModelAvatar: () => null }));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    BottomSheet: ({
      children,
      footer,
      headerAction,
      open,
    }: {
      children: ReactNode;
      footer: ReactNode;
      headerAction?: ReactNode;
      open: boolean;
    }) => (open ? createElement('Sheet', null, headerAction, children, footer) : null),
    Button: Object.assign(
      ({ children, ...props }: { children: ReactNode }) => createElement('Button', props, children),
      { Label: ({ children }: { children: ReactNode }) => children },
    ),
    Image: () => null,
    SelectionIndicator: () => null,
    useToast: () => ({ toast: { show: mockShowToast } }),
  };
});

const i18n = createInstance();
const plusPlan: CloudPlanSummary = {
  id: 'plus',
  display_name: 'Cherry Plus',
  is_free: false,
  subscription_price: {
    product_name: 'Cherry Plus',
    currency: 'USD',
    interval: 'month',
    unit_amount: 999,
  },
};
const proPlan: CloudPlanSummary = {
  ...plusPlan,
  id: 'pro',
  display_name: 'Cherry Pro',
  subscription_price: {
    product_name: 'Cherry Pro',
    currency: 'CNY',
    interval: 'month',
    unit_amount: 1999,
  },
};
const freeSummary: CloudSubscriptionSummary = {
  isEligible: true,
  isSubscribed: false,
  availablePaidPlans: [plusPlan],
  featuredAvailablePlan: plusPlan,
  activeQuotaWindows: [],
  includedModels: [
    CloudModelSchema.parse({ id: 'model-a', display_name: 'Model Alpha' }),
    CloudModelSchema.parse({ id: 'model-b', display_name: 'Model Beta' }),
  ],
  freeModels: [],
};
const signedIn = { isSignedIn: true, isEnterprise: false, isBusy: false };
const defaults = {
  open: true,
  onClose: jest.fn(),
  request: null,
  summary: freeSummary,
  account: signedIn,
};

let renderer: ReactTestRenderer;
let mockStore: ReturnType<typeof storeMocks>;
let mockSnapshot: CloudState;
const mockShowToast = jest.fn();

beforeAll(async () => {
  await i18n.init({
    lng: 'en-US',
    keySeparator: false,
    resources: { 'en-US': { translation: en }, 'zh-CN': { translation: zh } },
  });
});

afterEach(() => {
  act(() => renderer.unmount());
  closeSubscriptionSheet();
  resetAlipayPendingPurchaseStoreForTests();
  jest.restoreAllMocks();
});

function sheet(overrides: Partial<ComponentProps<typeof SubscriptionSheet>>) {
  return (
    <I18nextProvider i18n={i18n}>
      <SubscriptionSheet {...defaults} {...overrides} />
    </I18nextProvider>
  );
}

function renderSheet(overrides: Partial<ComponentProps<typeof SubscriptionSheet>> = {}) {
  act(() => {
    renderer = create(sheet(overrides));
  });
  return renderer.root;
}

test('shows live plan details and submits that plan through the default pill button', () => {
  const onPrimaryAction = jest.fn();
  const root = renderSheet({ actionProps: { onPrimaryAction } });
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });

  expect(primary.props).toMatchObject({
    children: 'Upgrade to Cherry Plus',
    shape: 'pill',
    size: 'lg',
    variant: 'default',
  });
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toEqual(
    expect.arrayContaining(['Monthly', '$9.99/mo', 'Model Alpha', 'Model Beta']),
  );

  act(() => primary.props.onPress());
  expect(onPrimaryAction).toHaveBeenCalledWith(plusPlan);
});

test('names the locked model in the contextual subtitle', () => {
  const root = renderSheet({ request: { source: 'usage', modelName: 'Model Beta' } });

  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
    'Unlock premium cloud models like Model Beta.',
  );
});

test('starts with the requested plan and switches the price and action to the selected plan', () => {
  const onPrimaryAction = jest.fn();
  const summary = { ...freeSummary, availablePaidPlans: [plusPlan, proPlan] };
  const root = renderSheet({
    actionProps: { onPrimaryAction },
    request: { source: 'usage', planId: 'pro' },
    summary,
  });
  const plusTab = root.findByProps({ accessibilityLabel: 'Cherry Plus', accessibilityRole: 'tab' });
  const proTab = root.findByProps({ accessibilityLabel: 'Cherry Pro', accessibilityRole: 'tab' });

  expect(proTab.props.accessibilityState.selected).toBe(true);
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain('CN¥19.99/mo');
  act(() => plusTab.props.onPress());
  expect(plusTab.props.accessibilityState.selected).toBe(true);
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain('$9.99/mo');

  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  act(() => primary.props.onPress());
  expect(onPrimaryAction).toHaveBeenCalledWith(plusPlan);
});

test.each([
  ['cloud.billing.subscribeAlipay', proPlan],
  ['cloud.billing.subscribeWeb', plusPlan],
] as const)('shows the localized %s button with an external-link icon', (labelKey, plan) => {
  const onPrimaryAction = jest.fn();
  const root = renderSheet({
    summary: { ...freeSummary, availablePaidPlans: [plan], featuredAvailablePlan: plan },
    actionProps: { primaryCtaLabel: i18n.t(labelKey), showExternalIcon: true, onPrimaryAction },
  });
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });

  expect(primary.props.children).toBe(en[labelKey]);
  expect(primary.props.icon.type).toBe(
    jest.requireMock('@cherrystudio/app-icons/icons/external-link'),
  );
  act(() => primary.props.onPress());
  expect(onPrimaryAction).toHaveBeenCalledWith(plan);
});

test('updates the billing action presentation when the selected plan changes', () => {
  const root = renderSheet({
    summary: { ...freeSummary, availablePaidPlans: [plusPlan, proPlan] },
    actionProps: (plan) =>
      plan?.subscription_price?.currency === 'CNY'
        ? { primaryCtaLabel: i18n.t('cloud.billing.subscribeAlipay'), showExternalIcon: true }
        : {},
  });
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  const proTab = root.findByProps({ accessibilityLabel: 'Cherry Pro', accessibilityRole: 'tab' });

  expect(primary.props.children).toBe('Upgrade to Cherry Plus');
  expect(primary.props.icon).toBeUndefined();

  act(() => proTab.props.onPress());

  expect(primary.props.children).toBe(en['cloud.billing.subscribeAlipay']);
  expect(primary.props.icon).toBeDefined();
});

test('shows the active plan and enables restore when the billing channel supplies it', () => {
  const onPrimaryAction = jest.fn();
  const onRestore = jest.fn();
  const summary = {
    ...freeSummary,
    isSubscribed: true,
    activePlan: plusPlan,
    activeExpiresAt: '2027-01-15T12:00:00Z',
  };
  const actionProps = {
    channelSummaryLabel: i18n.t('cloud.billing.channelAppStore'),
    legalFootnote: i18n.t('cloud.billing.managePlatformNote'),
    onPrimaryAction,
    onRestore,
  };
  const root = renderSheet({ summary, actionProps });
  const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(
    Date.parse(summary.activeExpiresAt),
  );
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toEqual(
    expect.arrayContaining([
      `Active · Expires ${date}`,
      en['cloud.billing.channelAppStore'],
      '$9.99/mo',
      en['cloud.billing.managePlatformNote'],
    ]),
  );
  expect(root.findAllByProps({ testID: 'subscription-sheet-restore' })).toHaveLength(0);

  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe('Manage subscription');
  act(() => primary.props.onPress());
  expect(onPrimaryAction).toHaveBeenCalledWith(plusPlan);

  act(() =>
    renderer.update(sheet({ summary, actionProps: { ...actionProps, showRestore: true } })),
  );
  const restore = root.findByProps({ testID: 'subscription-sheet-restore' });
  expect(restore.props.variant).toBe('ghost');
  act(() => restore.props.onPress());
  expect(onRestore).toHaveBeenCalledTimes(1);
});

test('shows the web billing channel and web management footnote for an active subscription', () => {
  const root = renderSheet({
    summary: { ...freeSummary, isSubscribed: true, activePlan: plusPlan },
    actionProps: {
      channelSummaryLabel: i18n.t('cloud.billing.channelWeb'),
      legalFootnote: i18n.t('cloud.billing.manageWebNote'),
      showExternalIcon: true,
    },
  });

  expect(root.findAllByType(Text).map(({ props }) => props.children)).toEqual(
    expect.arrayContaining([en['cloud.billing.channelWeb'], en['cloud.billing.manageWebNote']]),
  );
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.icon).toBeDefined();
  expect(root.findAllByProps({ testID: 'subscription-sheet-restore' })).toHaveLength(0);
});

test('gives signed-out users the sign-in action', () => {
  const onSignIn = jest.fn();
  const root = renderSheet({
    account: { ...signedIn, isSignedIn: false },
    actionProps: { showRestore: true, onRestore: jest.fn() },
    onSignIn,
  });
  const signIn = root.findByProps({ testID: 'subscription-sheet-signin' });

  expect(signIn.props).toMatchObject({ children: en['account.login.signIn'], variant: 'default' });
  expect(root.findAllByProps({ testID: 'subscription-sheet-primary-cta' })).toHaveLength(0);
  expect(root.findAllByProps({ testID: 'subscription-sheet-restore' })).toHaveLength(0);
  act(() => signIn.props.onPress());
  expect(onSignIn).toHaveBeenCalledTimes(1);
});

test('disables checkout, hides the external icon and announces the availability notice', () => {
  const onPrimaryAction = jest.fn();
  const unavailableNotice = en['cloud.billing.verifyingMethods'];
  const root = renderSheet({
    actionProps: {
      isPrimaryDisabled: true,
      showExternalIcon: true,
      unavailableNotice,
      onPrimaryAction,
    },
  });
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.disabled).toBe(true);
  expect(primary.props.icon).toBeUndefined();
  expect(
    root
      .findAllByType(Text)
      .some(
        ({ props }) =>
          props.children === unavailableNotice && props.accessibilityLiveRegion === 'polite',
      ),
  ).toBe(true);
  act(() => primary.props.onPress());
  expect(onPrimaryAction).not.toHaveBeenCalled();
});

test('renders a store-supplied price even without a web price', () => {
  const storePlan = { ...plusPlan, subscription_price: undefined };
  const root = renderSheet({
    summary: { ...freeSummary, availablePaidPlans: [storePlan], featuredAvailablePlan: storePlan },
    actionProps: { priceOverrideLabel: '€8.49 / month' },
  });
  const text = root.findAllByType(Text).map(({ props }) => props.children);
  expect(text).toContain('€8.49 / month');
  expect(text).not.toContain(en['cloud.sheet.pricingUnavailable']);
});

test('shows the subscribed plan without a management button when its link is unavailable', () => {
  const root = renderSheet({
    summary: { ...freeSummary, isSubscribed: true, activePlan: plusPlan },
    actionProps: {
      channelSummaryLabel: en['cloud.billing.channelAlipay'],
      isPrimaryDisabled: true,
    },
  });
  expect(root.findAllByProps({ testID: 'subscription-sheet-primary-cta' })).toHaveLength(0);
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain('Alipay');
});

const localPrice: StoreProductInfo = { productId: 'store-plus', displayPrice: '8,49 €' };

function setupHost(provider: CloudStoreProvider = 'app_store') {
  const apple = provider === 'app_store';
  jest.replaceProperty(Platform, 'OS', apple ? 'ios' : 'android');
  resetStoreBillingRuntimeState();
  mockShowToast.mockClear();
  mockStore = storeMocks(provider);
  mockSnapshot = {
    ...storeState(),
    distributionChannel: apple ? 'production-ios' : 'production-google-play',
    billing: storeMethods(provider),
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [{ ...plusPlan, purchase_available: false }],
      entitlements: [],
    },
  };
  mockStore.cloud.getState.mockImplementation(() => mockSnapshot);
  jest.mocked(getNativeStoreBilling).mockReturnValue(mockStore.native);
  openSubscriptionSheet({ source: 'settings' });
}

async function renderHost() {
  await act(async () => {
    renderer = create(
      <I18nextProvider i18n={i18n}>
        <CloudSubscriptionSheetHost />
      </I18nextProvider>,
    );
  });
  return renderer.root;
}

test('loads localized store pricing and allows a plan with web purchasing disabled', async () => {
  setupHost();
  const prices = Promise.withResolvers<StoreProductInfo[]>();
  mockStore.native.getProducts.mockReturnValueOnce(prices.promise);
  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.disabled).toBe(true);
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
    en['cloud.billing.loadingStoreProducts'],
  );
  await act(async () => prices.resolve([localPrice]));
  expect(mockStore.native.getProducts).toHaveBeenCalledWith([{ productId: 'store-plus' }]);
  expect(primary.props).toMatchObject({ disabled: false, children: 'Upgrade to Cherry Plus' });
  expect(primary.props.icon).toBeUndefined();
  const labels = root.findAllByType(Text).map(({ props }) => props.children);
  expect(labels).toContain('8,49 €');
  expect(labels).not.toContain('$9.99/mo');

  await act(async () => primary.props.onPress());
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });
});

test('disables purchasing when the store product is unavailable', async () => {
  setupHost();
  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.disabled).toBe(true);
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
    en['cloud.billing.storeProductUnavailable'],
  );
  act(() => primary.props.onPress());
  expect(mockStore.native.purchase).not.toHaveBeenCalled();
});

test('discards a store price that resolves after the sheet closes', async () => {
  setupHost();
  const previousPrices = Promise.withResolvers<StoreProductInfo[]>();
  mockStore.native.getProducts.mockReturnValueOnce(previousPrices.promise);
  const root = await renderHost();
  act(() => closeSubscriptionSheet());
  await act(async () => previousPrices.resolve([localPrice]));
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(mockStore.native.getProducts).toHaveBeenCalledTimes(2);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.disabled).toBe(true);
  expect(root.findAllByType(Text).map(({ props }) => props.children)).not.toContain(
    localPrice.displayPrice,
  );
});

test.each([
  ['cancelled', undefined],
  ['pending', { label: en['cloud.billing.purchasePending'] }],
  ['unverified', { label: en['cloud.billing.errorPurchaseNotVerified'], variant: 'danger' }],
] as const)(
  'shows the expected feedback for a store purchase that is %s',
  async (status, toast) => {
    setupHost();
    mockStore.native.getProducts.mockResolvedValueOnce([localPrice]);
    mockStore.native.purchase.mockResolvedValueOnce({
      status,
      provider: 'app_store',
      productId: 'store-plus',
    });
    const root = await renderHost();
    const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
    await act(async () => primary.props.onPress());
    if (toast) expect(mockShowToast).toHaveBeenCalledWith(toast);
    else expect(mockShowToast).not.toHaveBeenCalled();
  },
);

test('uses the mapped Play base plan when multiple offers share a product ID', async () => {
  setupHost('google_play');
  mockStore.native.getProducts.mockResolvedValueOnce([
    { ...localPrice, basePlanId: 'yearly', offerToken: 'yearly-offer', displayPrice: '99,90 €' },
    { ...localPrice, basePlanId: 'monthly', offerToken: 'monthly-offer' },
  ]);
  const root = await renderHost();
  const labels = root.findAllByType(Text).map(({ props }) => props.children);
  expect(labels).toContain(localPrice.displayPrice);
  expect(labels).not.toContain('99,90 €');
  expect(mockStore.native.getProducts).toHaveBeenCalledWith([
    { productId: 'store-plus', basePlanId: 'monthly' },
  ]);

  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(mockStore.native.purchase).toHaveBeenCalledWith(
    expect.objectContaining({
      productId: 'store-plus',
      basePlanId: 'monthly',
      offerToken: 'monthly-offer',
    }),
  );
  expect(mockStore.native.finishTransaction).not.toHaveBeenCalled();
});

const alipayScope = { apiOrigin: 'https://cloud.example', accountId: 'account', planId: 'plus' };
const alipayProScope = { ...alipayScope, planId: 'pro' };
const alipayQuote = CloudAlipayQuoteSchema.parse({
  first_cycle_amount_fen: 4905,
  recurring_amount_fen: 6950,
  quote_version: 'first',
  offer_type: 'introductory',
  agreement_documents: {
    service_terms_url: 'https://cloud.example/service',
    renewal_terms_url: 'https://cloud.example/renewal',
  },
});
const alipayPurchase = CloudAlipayPurchaseSchema.parse({
  purchase_id: 'purchase',
  status: 'awaiting_payment',
  alipay_launch_link: 'alipays://pay?a=%2f',
  link_status: 'available',
  can_cancel: true,
});

function simulateAppReturn() {
  const listeners = new Set<(status: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, callback) => {
    listeners.add(callback);
    return {
      remove: () => {
        listeners.delete(callback);
      },
    };
  });
  return () => {
    for (const callback of listeners) callback('background');
    for (const callback of listeners) callback('active');
  };
}

function setupAlipayHost({ web = false, withPro = false } = {}) {
  setupHost('google_play');
  jest.mocked(openAlipayAppUrl).mockReset().mockResolvedValue('opened');
  jest.mocked(openSystemBrowserUrl).mockReset().mockResolvedValue(undefined);
  jest.mocked(getNativeStoreBilling).mockReturnValue(null);
  mockSnapshot = {
    ...mockSnapshot,
    apiOrigin: alipayScope.apiOrigin,
    distributionChannel: 'production-apk',
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: withPro ? [plusPlan, proPlan] : [plusPlan],
      entitlements: [],
    },
    billing: {
      phase: 'ready',
      data: {
        client_platform: 'android',
        distribution_channel: 'production-apk',
        region: 'cn',
        channel_status: 'recognized',
        new_purchase_available: true,
        payment_methods: [
          { method: 'alipay_app', provider: 'alipay', available_for_session: true },
          ...(web
            ? [{ method: 'alipay_web', provider: 'alipay', available_for_session: true }]
            : []),
        ],
      },
    },
  };
  const endpoints = {
    getAlipayQuote: jest.fn().mockResolvedValue(alipayQuote),
    createAlipayPurchase: jest.fn().mockResolvedValue(alipayPurchase),
    getAlipayPurchase: jest.fn().mockResolvedValue(alipayPurchase),
    checkAlipayPurchase: jest.fn().mockResolvedValue({ ...alipayPurchase, status: 'closed' }),
    refreshAlipayPurchase: jest.fn().mockResolvedValue(alipayPurchase),
    cancelAlipayPurchase: jest.fn().mockResolvedValue({ ...alipayPurchase, status: 'closed' }),
  };
  Object.assign(mockStore.cloud, endpoints);
  return endpoints;
}

function findButton(root: ReactTestRenderer['root'], label: string) {
  return root.findAll(
    (node) => node.props.children === label && typeof node.props.onPress === 'function',
  )[0];
}

test('keeps web Alipay primary and opens the plan quote from the secondary app action', async () => {
  const cloud = setupAlipayHost({ web: true });
  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  const secondary = root.findByProps({ testID: 'subscription-sheet-secondary-cta' });
  expect(primary.props.children).toBe(en['cloud.billing.subscribeAlipay']);
  expect(secondary.props.children).toBe(en['cloud.billing.channelAlipayApp']);

  await act(async () => secondary.props.onPress());
  expect(root.findAllByProps({ testID: 'subscription-sheet-primary-cta' })).toHaveLength(0);
  expect(cloud.getAlipayQuote).toHaveBeenCalledWith(
    'plus',
    expect.stringMatching(/^[a-f\d-]{36}$/),
  );
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toEqual(
    expect.arrayContaining(['First billing cycle: ¥49.05', 'Renewal: ¥69.50']),
  );
  const consent = root.findAllByProps({ testID: 'alipay-checkout-consent' })[0];
  const confirm = root.findByProps({ testID: 'alipay-checkout-confirm' });
  expect(confirm.props.disabled).toBe(true);
  await act(async () => consent.props.onPress());
  expect(confirm.props.disabled).toBe(false);
  await act(async () => {
    confirm.props.onPress();
    confirm.props.onPress();
  });
  expect(cloud.createAlipayPurchase).toHaveBeenCalledTimes(1);
  expect(openAlipayAppUrl).toHaveBeenCalledWith(alipayPurchase.alipay_launch_link);
  expect(readPendingAlipayPurchase(alipayScope)?.purchaseId).toBe('purchase');
});

test('makes app Alipay primary and requests fresh consent on quote expiry', async () => {
  const cloud = setupAlipayHost();
  cloud.getAlipayQuote.mockResolvedValueOnce(alipayQuote).mockResolvedValueOnce({
    ...alipayQuote,
    quote_version: 'second',
    first_cycle_amount_fen: 5900,
  });
  cloud.createAlipayPurchase.mockRejectedValueOnce({ status: 409, code: 'ALIPAY_QUOTE_EXPIRED' });
  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe(en['cloud.billing.channelAlipayApp']);
  expect(root.findAllByProps({ testID: 'subscription-sheet-secondary-cta' })).toHaveLength(0);
  await act(async () => primary.props.onPress());
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  expect(root.findByProps({ testID: 'alipay-checkout-confirm' }).props.disabled).toBe(true);
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
    'First billing cycle: ¥59',
  );
  expect(cloud.getAlipayQuote.mock.calls[1]).toEqual(cloud.getAlipayQuote.mock.calls[0]);
  expect(openAlipayAppUrl).not.toHaveBeenCalled();
});

test('checks a conflicting Plus order after opening it from a Pro quote', async () => {
  const cloud = setupAlipayHost({ withPro: true });
  const returnToApp = simulateAppReturn();
  openSubscriptionSheet({ source: 'settings', planId: 'pro' });
  cloud.getAlipayQuote.mockRejectedValueOnce({
    status: 409,
    code: 'ALIPAY_PURCHASE_CONFLICT',
    details: { purchase_id: 'purchase' },
  });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({ ...alipayPurchase, plan_id: 'plus' });
  const root = await renderHost();
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase']]);
  expect(cloud.getAlipayPurchase).not.toHaveBeenCalled();
  expect(cloud.createAlipayPurchase).not.toHaveBeenCalled();
  expect(root.findByProps({ testID: 'alipay-checkout-open' }).props.disabled).toBe(false);
  expect(root.findByProps({ testID: 'alipay-checkout-check' }).props.disabled).toBe(false);
  expect(readPendingAlipayPurchase(alipayScope)).toMatchObject({
    purchaseId: 'purchase',
    planId: 'plus',
  });
  expect(readPendingAlipayPurchase(alipayProScope)).toBeUndefined();

  await act(async () => root.findByProps({ testID: 'alipay-checkout-open' }).props.onPress());
  expect(cloud.getAlipayPurchase).toHaveBeenCalledWith('purchase');
  expect(openAlipayAppUrl).toHaveBeenCalledWith(alipayPurchase.alipay_launch_link);
  await act(async () => returnToApp());
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase'], ['purchase']]);
  expect(readPendingAlipayPurchase(alipayScope)).toBeUndefined();
});

test.each([
  { entitlementActive: true, reason: 'active_subscription' },
  { entitlementActive: false, reason: 'active_subscription' },
  { entitlementActive: false, reason: 'entitlement_active' },
])(
  'waits for the account refresh after $reason (paid entitlement: $entitlementActive)',
  async ({ entitlementActive, reason }) => {
    const cloud = setupAlipayHost();
    cloud.getAlipayQuote.mockRejectedValueOnce({
      status: 409,
      code: 'ALIPAY_PURCHASE_CONFLICT',
      details: { reason },
    });
    const refresh = Promise.withResolvers<void>();
    mockStore.cloud.refreshProvider.mockReturnValueOnce(refresh.promise);
    const root = await renderHost();
    await act(async () =>
      root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
    );
    expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
      en['cloud.alipay.loadingQuote'],
    );
    await act(async () => {
      if (entitlementActive) {
        mockSnapshot = {
          ...mockSnapshot,
          account: {
            ...mockSnapshot.account!,
            entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
          },
        };
      }
      refresh.resolve();
    });
    const labels = root.findAllByType(Text).map(({ props }) => props.children);
    expect(labels).not.toContain(en['cloud.billing.purchaseSuccess']);
    if (entitlementActive) {
      expect(labels).not.toContain(en['cloud.alipay.subscriptionAlreadyActive']);
      expect(labels).not.toContain(en['cloud.alipay.subscriptionActiveOrConfirming']);
      expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
        en['cloud.sheet.manageSubscription'],
      );
    } else {
      const key =
        reason === 'entitlement_active'
          ? 'cloud.alipay.subscriptionAlreadyActive'
          : 'cloud.alipay.subscriptionActiveOrConfirming';
      expect(labels).toContain(en[key]);
      const openAccount = root.findAll(
        (node) =>
          node.props.children === en['cloud.alipay.openAccountCenter'] &&
          typeof node.props.onPress === 'function',
      )[0];
      await act(async () => openAccount.props.onPress());
      expect(openSystemBrowserUrl).toHaveBeenCalledWith(`${alipayScope.apiOrigin}/account`);
    }
  },
);

test.each([
  { status: 'awaiting_payment', label: en['cloud.alipay.awaitingPayment'] },
  { status: 'exception', label: en['cloud.alipay.orderException'] },
])('quotes and submits Pro independently of a $status Plus order', async ({ status, label }) => {
  const cloud = setupAlipayHost({ withPro: true });
  writePendingAlipayPurchase(alipayScope, { purchaseId: 'purchase', updatedAt: 1 });
  cloud.checkAlipayPurchase.mockResolvedValue({ ...alipayPurchase, status, plan_id: 'plus' });
  cloud.createAlipayPurchase.mockResolvedValue({
    ...alipayPurchase,
    purchase_id: 'pro-order',
    plan_id: 'pro',
  });
  const root = await renderHost();
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(label);

  await act(async () =>
    root
      .findByProps({ accessibilityLabel: 'Cherry Pro', accessibilityRole: 'tab' })
      .props.onPress(),
  );
  expect(root.findAllByType(Text).map(({ props }) => props.children)).not.toContain(label);
  const upgrade = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(upgrade.props.disabled).toBe(false);
  await act(async () => upgrade.props.onPress());
  expect(cloud.getAlipayQuote).toHaveBeenCalledWith('pro', expect.any(String));
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  expect(cloud.createAlipayPurchase).toHaveBeenCalledWith(
    expect.objectContaining({ planId: 'pro' }),
  );
  expect(readPendingAlipayPurchase(alipayProScope)?.purchaseId).toBe('pro-order');
  expect(readPendingAlipayPurchase(alipayScope)?.purchaseId).toBe('purchase');
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase']]);

  await act(async () =>
    root
      .findByProps({ accessibilityLabel: 'Cherry Plus', accessibilityRole: 'tab' })
      .props.onPress(),
  );
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(label);
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase'], ['purchase']]);
  expect(root.findByProps({ testID: 'alipay-checkout-check' }).props.disabled).toBe(false);
});

test('opens directly to Pro without recovering a pending Plus order', async () => {
  const cloud = setupAlipayHost({ withPro: true });
  writePendingAlipayPurchase(alipayScope, { purchaseId: 'purchase', updatedAt: 1 });
  openSubscriptionSheet({ source: 'settings', planId: 'pro' });
  const root = await renderHost();

  expect(cloud.checkAlipayPurchase).not.toHaveBeenCalled();
  const pro = root.findByProps({ accessibilityLabel: 'Cherry Pro', accessibilityRole: 'tab' });
  expect(pro.props.accessibilityState.selected).toBe(true);
  const upgrade = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(upgrade.props.disabled).toBe(false);
  await act(async () => upgrade.props.onPress());
  expect(cloud.getAlipayQuote).toHaveBeenCalledWith('pro', expect.any(String));
  expect(readPendingAlipayPurchase(alipayScope)?.purchaseId).toBe('purchase');
});

test('keeps the Plus order when switching tabs interrupts its status lookup', async () => {
  const cloud = setupAlipayHost({ withPro: true });
  writePendingAlipayPurchase(alipayScope, { purchaseId: 'purchase', updatedAt: 1 });
  const plusLookup = Promise.withResolvers<typeof alipayPurchase>();
  cloud.checkAlipayPurchase.mockReturnValueOnce(plusLookup.promise);
  const root = await renderHost();
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase']]);

  await act(async () =>
    root
      .findByProps({ accessibilityLabel: 'Cherry Pro', accessibilityRole: 'tab' })
      .props.onPress(),
  );
  await act(async () => plusLookup.resolve({ ...alipayPurchase, status: 'paid' }));
  expect(readPendingAlipayPurchase(alipayScope)?.purchaseId).toBe('purchase');
  expect(mockStore.cloud.refreshProvider).not.toHaveBeenCalled();
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.disabled).toBe(false);
});

test('can refresh a closed order when Cloud marks its link refreshable', async () => {
  const cloud = setupAlipayHost();
  writePendingAlipayPurchase(alipayScope, { purchaseId: 'purchase', updatedAt: 1 });
  cloud.checkAlipayPurchase.mockResolvedValue({
    ...alipayPurchase,
    status: 'closed',
    reason: 'channel_terminal_unpaid',
    can_refresh: true,
    support_required: true,
  });
  const root = await renderHost();
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toEqual(
    expect.arrayContaining([
      en['cloud.alipay.linkExpired'],
      'Give support this order ID: purchase',
    ]),
  );
  expect(readPendingAlipayPurchase(alipayScope)?.purchaseId).toBe('purchase');
  expect(root.findByProps({ testID: 'alipay-checkout-check' }).props.disabled).toBe(false);
  const refresh = findButton(root, en['cloud.alipay.refreshLink']);
  expect(refresh.props.disabled).toBe(false);
  await act(async () => refresh.props.onPress());
  expect(cloud.refreshAlipayPurchase).toHaveBeenCalledWith('purchase');
  expect(openAlipayAppUrl).toHaveBeenCalledWith(alipayPurchase.alipay_launch_link);
});

test('hands off contact verification to the same origin and checks the order on return', async () => {
  const cloud = setupAlipayHost();
  const returnToApp = simulateAppReturn();
  cloud.createAlipayPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'ALIPAY_CONTACT_REQUIRED',
    details: { purchase_id: 'purchase' },
  });
  const root = await renderHost();
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
    en['cloud.alipay.contactRequired'],
  );
  const openAccount = root.findAll(
    (node) =>
      node.props.children === en['cloud.alipay.openAccountCenter'] &&
      typeof node.props.onPress === 'function',
  )[0];
  await act(async () => openAccount.props.onPress());
  expect(openSystemBrowserUrl).toHaveBeenCalledWith(`${alipayScope.apiOrigin}/account`);
  cloud.checkAlipayPurchase.mockResolvedValueOnce({ ...alipayPurchase, status: 'paid' });
  await act(async () => returnToApp());
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase']]);
  expect(readPendingAlipayPurchase(alipayScope)).toBeUndefined();
  expect(openAlipayAppUrl).not.toHaveBeenCalled();
});

test('restores pending orders on mount even after new purchases close and shows the support ID', async () => {
  const cloud = setupAlipayHost();
  mockSnapshot = { ...mockSnapshot, billing: { phase: 'unsupported' } };
  writePendingAlipayPurchase(alipayScope, { purchaseId: 'purchase', updatedAt: 1 });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...alipayPurchase,
    status: 'exception',
    support_required: true,
    can_refresh: true,
  });
  const root = await renderHost();
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['purchase']]);
  expect(cloud.createAlipayPurchase).not.toHaveBeenCalled();
  expect(openAlipayAppUrl).not.toHaveBeenCalled();
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toEqual(
    expect.arrayContaining([
      en['cloud.alipay.orderException'],
      'Give support this order ID: purchase',
    ]),
  );
  expect(root.findByProps({ testID: 'alipay-checkout-check' }).props.disabled).toBe(false);
  for (const key of ['refreshLink', 'cancelOrder', 'openAccountCenter'] as const) {
    const control = root.findAll(
      (node) =>
        node.props.children === en[`cloud.alipay.${key}`] &&
        typeof node.props.onPress === 'function',
    )[0];
    expect(control.props.disabled).toBe(false);
  }
  expect(readPendingAlipayPurchase(alipayScope)?.purchaseId).toBe('purchase');
});

test('switches recovery scope when the same account moves to another API origin', async () => {
  const cloud = setupAlipayHost();
  const newScope = { ...alipayScope, apiOrigin: 'https://other-cloud.example' };
  writePendingAlipayPurchase(alipayScope, { purchaseId: 'old-order', updatedAt: 1 });
  writePendingAlipayPurchase(newScope, { purchaseId: 'new-order', updatedAt: 2 });
  const oldCheck = Promise.withResolvers<ReturnType<typeof CloudAlipayPurchaseSchema.parse>>();
  cloud.checkAlipayPurchase.mockReturnValueOnce(oldCheck.promise).mockResolvedValueOnce({
    ...alipayPurchase,
    purchase_id: 'new-order',
    status: 'exception',
    support_required: true,
  });
  const root = await renderHost();
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['old-order']]);
  mockSnapshot = { ...mockSnapshot, apiOrigin: newScope.apiOrigin };
  await act(async () => {
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <CloudSubscriptionSheetHost />
      </I18nextProvider>,
    );
  });
  await act(async () =>
    oldCheck.resolve({ ...alipayPurchase, purchase_id: 'old-order', status: 'paid' }),
  );
  expect(cloud.checkAlipayPurchase.mock.calls).toEqual([['old-order'], ['new-order']]);
  expect(readPendingAlipayPurchase(alipayScope)?.purchaseId).toBe('old-order');
  expect(readPendingAlipayPurchase(newScope)?.purchaseId).toBe('new-order');
  expect(cloud.getAlipayPurchase).not.toHaveBeenCalled();
  expect(openAlipayAppUrl).not.toHaveBeenCalled();
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
    'Give support this order ID: new-order',
  );
});

test.each(['session', 'rate-limited', 'missing'] as const)(
  'opens only a signed checkout session from Continue on web (%s)',
  async (result) => {
    const cloud = setupAlipayHost({ web: true });
    const sessionUrl = `${alipayScope.apiOrigin}/checkout?app_checkout=fixture%2f+&x=1&x=2`;
    const createWebCheckout = jest.fn().mockResolvedValue({ url: sessionUrl, provider: 'alipay' });
    if (result === 'rate-limited') {
      createWebCheckout.mockRejectedValueOnce({ status: 429, code: 'RATE_LIMITED' });
    }
    if (result !== 'missing') Object.assign(mockStore.cloud, { createWebCheckout });
    cloud.createAlipayPurchase.mockResolvedValueOnce({
      ...alipayPurchase,
      alipay_launch_link: undefined,
    });
    const root = await renderHost();
    await act(async () =>
      root.findByProps({ testID: 'subscription-sheet-secondary-cta' }).props.onPress(),
    );
    await act(async () =>
      root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
    );
    await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
    await act(async () => findButton(root, en['cloud.alipay.continueOnWeb']).props.onPress());
    if (result !== 'session') {
      expect(openSystemBrowserUrl).not.toHaveBeenCalled();
      expect(readPendingAlipayPurchase(alipayScope)?.purchaseId).toBe('purchase');
      const error =
        en[
          result === 'rate-limited'
            ? 'cloud.billing.errorRateLimited'
            : 'cloud.billing.checkoutFailed'
        ];
      expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(error);
      const retry = findButton(root, en['cloud.alipay.continueOnWeb']);
      const account = findButton(root, en['cloud.alipay.openAccountCenter']);
      expect(retry.props.disabled).toBe(false);
      expect(account.props.disabled).toBe(false);
      await act(async () => account.props.onPress());
      expect(jest.mocked(openSystemBrowserUrl).mock.calls).toEqual([
        [`${alipayScope.apiOrigin}/account`],
      ]);

      Object.assign(mockStore.cloud, { createWebCheckout });
      jest.mocked(openSystemBrowserUrl).mockClear();
      await act(async () => retry.props.onPress());
      expect(root.findAllByType(Text).map(({ props }) => props.children)).not.toContain(error);
    }
    expect(createWebCheckout).toHaveBeenLastCalledWith('plus');
    expect(jest.mocked(openSystemBrowserUrl).mock.calls).toEqual([[sessionUrl]]);
    expect(openAlipayAppUrl).not.toHaveBeenCalled();
    expect(cloud.createAlipayPurchase).toHaveBeenCalledTimes(1);
    expect(readPendingAlipayPurchase(alipayScope)?.purchaseId).toBe('purchase');
  },
);

test.each(['app', 'web'] as const)(
  'lets manual check replace an in-flight foreground poll after %s checkout',
  async (surface) => {
    jest.useFakeTimers();
    try {
      const isWeb = surface === 'web';
      const cloud = setupAlipayHost({ web: isWeb });
      if (isWeb) {
        Object.assign(mockStore.cloud, {
          createWebCheckout: jest.fn().mockResolvedValue({
            url: `${alipayScope.apiOrigin}/checkout?app_checkout=fixture`,
            provider: 'alipay',
          }),
        });
      }
      const returnToApp = simulateAppReturn();
      const payable = isWeb ? { ...alipayPurchase, alipay_launch_link: undefined } : alipayPurchase;
      writePendingAlipayPurchase(alipayScope, {
        purchaseId: 'purchase',
        planId: 'plus',
        updatedAt: 1,
      });
      cloud.checkAlipayPurchase.mockResolvedValueOnce(payable).mockResolvedValueOnce(payable);
      const oldPoll = Promise.withResolvers<typeof alipayPurchase>();
      if (!isWeb) cloud.getAlipayPurchase.mockResolvedValueOnce(payable);
      cloud.getAlipayPurchase.mockReturnValueOnce(oldPoll.promise);
      const root = await renderHost();
      expect(cloud.getAlipayPurchase).not.toHaveBeenCalled();
      const externalButton = isWeb
        ? root.findAll(
            (node) =>
              node.props.children === en['cloud.alipay.continueOnWeb'] &&
              typeof node.props.onPress === 'function',
          )[0]
        : root.findByProps({ testID: 'alipay-checkout-open' });
      expect(externalButton.props.disabled).toBe(false);
      await act(async () => externalButton.props.onPress());
      await act(async () => returnToApp());
      expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
        en['cloud.alipay.confirming'],
      );
      const check = root.findByProps({ testID: 'alipay-checkout-check' });
      expect(check.props.disabled).toBe(false);
      if (!isWeb)
        expect(root.findByProps({ testID: 'alipay-checkout-open' }).props.disabled).toBe(false);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(2_000);
      });
      expect(cloud.getAlipayPurchase).toHaveBeenCalledTimes(isWeb ? 1 : 2);
      cloud.checkAlipayPurchase.mockResolvedValueOnce({ ...payable, status: 'exception' });
      await act(async () => check.props.onPress());
      await act(async () => oldPoll.resolve({ ...payable, status: 'paid' }));
      expect(cloud.checkAlipayPurchase.mock.calls).toEqual([
        ['purchase'],
        ['purchase'],
        ['purchase'],
      ]);
      expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
        en['cloud.alipay.orderException'],
      );
      expect(mockStore.cloud.refreshProvider).not.toHaveBeenCalled();
      expect(readPendingAlipayPurchase(alipayScope)?.purchaseId).toBe('purchase');
    } finally {
      jest.useRealTimers();
    }
  },
);

test('cancels a reserved order during confirmation and ignores the interrupted status response', async () => {
  jest.useFakeTimers();
  try {
    const cloud = setupAlipayHost();
    writePendingAlipayPurchase(alipayScope, { purchaseId: 'purchase', updatedAt: 1 });
    cloud.checkAlipayPurchase.mockResolvedValue({
      ...alipayPurchase,
      status: 'reserved',
      can_cancel: true,
    });
    const poll = Promise.withResolvers<typeof alipayPurchase>();
    const cancel = Promise.withResolvers<typeof alipayPurchase>();
    cloud.getAlipayPurchase.mockReturnValueOnce(poll.promise);
    cloud.cancelAlipayPurchase.mockReturnValueOnce(cancel.promise);
    const root = await renderHost();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(cloud.getAlipayPurchase.mock.calls).toEqual([['purchase']]);
    expect(root.findByProps({ testID: 'alipay-checkout-check' }).props.disabled).toBe(true);

    const cancelOrder = findButton(root, en['cloud.alipay.cancelOrder']);
    expect(cancelOrder.props.disabled).toBe(false);
    await act(async () => {
      cancelOrder.props.onPress();
      cancelOrder.props.onPress();
    });
    expect(cloud.cancelAlipayPurchase.mock.calls).toEqual([['purchase']]);
    expect(findButton(root, en['cloud.alipay.cancelOrder'])).toBeUndefined();
    expect(root.findByProps({ testID: 'alipay-checkout-check' }).props.disabled).toBe(true);

    await act(async () => poll.resolve({ ...alipayPurchase, status: 'paid' }));
    expect(readPendingAlipayPurchase(alipayScope)?.purchaseId).toBe('purchase');
    expect(mockStore.cloud.refreshProvider).not.toHaveBeenCalled();
    await act(async () => cancel.resolve({ ...alipayPurchase, status: 'closed' }));
    expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
      en['cloud.alipay.orderClosed'],
    );
    expect(readPendingAlipayPurchase(alipayScope)).toBeUndefined();
    expect(cloud.getAlipayPurchase).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('locks back into confirming when a background poll sees recovery_pending', async () => {
  jest.useFakeTimers();
  try {
    const cloud = setupAlipayHost();
    const returnToApp = simulateAppReturn();
    writePendingAlipayPurchase(alipayScope, {
      purchaseId: 'purchase',
      planId: 'plus',
      updatedAt: 1,
    });
    const recoveryPoll = Promise.withResolvers<typeof alipayPurchase>();
    cloud.checkAlipayPurchase
      .mockResolvedValueOnce(alipayPurchase)
      .mockResolvedValueOnce(alipayPurchase);
    cloud.getAlipayPurchase
      .mockResolvedValueOnce(alipayPurchase)
      .mockResolvedValueOnce({ ...alipayPurchase, recovery_pending: true })
      .mockReturnValueOnce(recoveryPoll.promise);

    const root = await renderHost();
    await act(async () => root.findByProps({ testID: 'alipay-checkout-open' }).props.onPress());
    await act(async () => returnToApp());
    expect(root.findByProps({ testID: 'alipay-checkout-check' }).props.disabled).toBe(false);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
      en['cloud.alipay.confirming'],
    );
    expect(root.findAllByType(Text).map(({ props }) => props.children)).not.toContain(
      en['cloud.alipay.awaitingPayment'],
    );
    expect(root.findAllByProps({ testID: 'alipay-checkout-open' })).toHaveLength(0);
    expect(root.findByProps({ testID: 'alipay-checkout-check' }).props.disabled).toBe(true);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(4_000);
    });
    expect(cloud.getAlipayPurchase).toHaveBeenCalledTimes(3);

    const closeButton = root.findAll(
      (node) =>
        node.props.children === en['common.close'] && typeof node.props.onPress === 'function',
    )[0];
    act(() => closeButton.props.onPress());
    expect(getSubscriptionSheetState().open).toBe(false);

    await act(async () => recoveryPoll.resolve({ ...alipayPurchase, status: 'paid' }));
    expect(readPendingAlipayPurchase(alipayScope)).toBeUndefined();
    expect(mockStore.cloud.refreshProvider).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('aborts background polling on dismiss without flashing the default footer', async () => {
  jest.useFakeTimers();
  try {
    const cloud = setupAlipayHost();
    const returnToApp = simulateAppReturn();
    writePendingAlipayPurchase(alipayScope, {
      purchaseId: 'purchase',
      planId: 'plus',
      updatedAt: 1,
    });
    cloud.checkAlipayPurchase
      .mockResolvedValueOnce(alipayPurchase)
      .mockResolvedValueOnce(alipayPurchase);
    cloud.getAlipayPurchase.mockResolvedValue(alipayPurchase);

    const root = await renderHost();
    await act(async () => root.findByProps({ testID: 'alipay-checkout-open' }).props.onPress());
    await act(async () => returnToApp());
    expect(root.findAllByType(Text).map(({ props }) => props.children)).toEqual(
      expect.arrayContaining([en['cloud.alipay.awaitingPayment'], en['cloud.alipay.confirming']]),
    );

    const closeSpy = jest
      .spyOn(subscriptionSheetStore, 'closeSubscriptionSheet')
      .mockImplementationOnce(() => {});
    const closeButton = root.findAll(
      (node) =>
        node.props.children === en['common.close'] && typeof node.props.onPress === 'function',
    )[0];
    act(() => closeButton.props.onPress());

    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(root.findByProps({ testID: 'alipay-checkout-open' }).props.disabled).toBe(false);
    expect(root.findAllByProps({ testID: 'subscription-sheet-primary-cta' })).toHaveLength(0);
    expect(root.findAllByType(Text).map(({ props }) => props.children)).not.toContain(
      en['cloud.alipay.confirming'],
    );

    const callsAfterDismiss = cloud.getAlipayPurchase.mock.calls.length;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    expect(cloud.getAlipayPurchase).toHaveBeenCalledTimes(callsAfterDismiss);
    expect(readPendingAlipayPurchase(alipayScope)?.purchaseId).toBe('purchase');
  } finally {
    jest.useRealTimers();
  }
});

test('opens the web account center for subscribed APK builds even when new purchases are disabled', async () => {
  setupAlipayHost({ web: true });
  mockSnapshot = {
    ...mockSnapshot,
    account: {
      ...mockSnapshot.account!,
      entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
    },
    billing: {
      phase: 'ready',
      data: {
        client_platform: 'android',
        distribution_channel: 'production-apk',
        region: 'cn',
        channel_status: 'recognized',
        new_purchase_available: false,
        payment_methods: [
          { method: 'alipay_web', provider: 'alipay', available_for_session: false },
        ],
      },
    },
  };
  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.disabled).toBe(false);
  expect(primary.props.icon).toBeDefined();
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
    en['cloud.billing.manageWebNote'],
  );

  await act(async () => primary.props.onPress());
  expect(jest.mocked(openSystemBrowserUrl).mock.calls).toEqual([
    [`${alipayScope.apiOrigin}/account`],
  ]);
});

test('keeps Play subscription management on Google Play instead of falling back to the web center', async () => {
  setupHost('google_play');
  jest.mocked(openSystemBrowserUrl).mockReset().mockResolvedValue(undefined);
  mockSnapshot = {
    ...mockSnapshot,
    apiOrigin: alipayScope.apiOrigin,
    account: {
      ...mockSnapshot.account!,
      entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
    },
  };
  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.disabled).toBe(false);
  expect(primary.props.icon).toBeUndefined();
  expect(root.findAllByType(Text).map(({ props }) => props.children)).toContain(
    en['cloud.billing.managePlatformNote'],
  );

  await act(async () => primary.props.onPress());
  expect(jest.mocked(openSystemBrowserUrl).mock.calls).toEqual([
    ['https://play.google.com/store/account/subscriptions'],
  ]);
});
