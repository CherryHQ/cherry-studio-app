import { createInstance } from 'i18next';
import type { ComponentProps, ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { Platform, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import en from '@/frontend/i18n/locales/en-us.json';
import {
  CloudModelSchema,
  type CloudState,
  type CloudStoreProvider,
} from '@/shared/contracts/cloud';

import { getNativeStoreBilling, type StoreProductInfo } from '../../../../../modules/store-billing';
import { storeMethods, storeMocks, storeState } from '../__fixtures__/storeBillingFixtures';
import { CloudSubscriptionSheetHost } from '../CloudSubscriptionSheetHost';
import type { CloudPlanSummary, CloudSubscriptionSummary } from '../cloudSubscriptionSummary';
import { resetStoreBillingRuntimeState } from '../storeBillingClient';
import { SubscriptionSheet } from '../SubscriptionSheet';
import { closeSubscriptionSheet, openSubscriptionSheet } from '../subscriptionSheetStore';

jest.mock('../../../../../modules/store-billing', () => ({ getNativeStoreBilling: jest.fn() }));
jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({ cloud: mockStore.cloud, state: mockSnapshot }),
}));
jest.mock('@/frontend/appShell/account', () => ({
  useAccount: () => ({ state: signedIn }),
}));
jest.mock('@/frontend/utils/openExternalUrl', () => ({ openSystemBrowserUrl: jest.fn() }));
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
    resources: { 'en-US': { translation: en } },
  });
});

afterEach(() => {
  act(() => renderer.unmount());
  closeSubscriptionSheet();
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
