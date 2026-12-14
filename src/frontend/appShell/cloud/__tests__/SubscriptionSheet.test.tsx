import { BottomSheet } from '@cherrystudio/ui/components';
import { createInstance } from 'i18next';
import type { ComponentProps, ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { AppState, type AppStateStatus, Platform, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import en from '@/frontend/i18n/locales/en-us.json';
import zh from '@/frontend/i18n/locales/zh-cn.json';
import {
  openAlipayAppUrl,
  openExternalUrl,
  openSystemBrowserUrl,
} from '@/frontend/utils/openExternalUrl';
import {
  CloudAlipayPurchaseSchema,
  CloudAlipayQuoteSchema,
  CloudModelSchema,
  type CloudState,
  type CloudStoreProvider,
  CloudWechatPurchaseSchema,
  CloudWechatQuoteSchema,
} from '@/shared/contracts/cloud';

import { getNativeStoreBilling, type StoreProductInfo } from '../../../../../modules/store-billing';
import { getNativeWechatPay, type NativeWechatPay } from '../../../../../modules/wechat-pay';
import { storeMethods, storeMocks, storeState } from '../__fixtures__/storeBillingFixtures';
import { CloudSubscriptionSheetHost } from '../CloudSubscriptionSheetHost';
import type { CloudPlanSummary, CloudSubscriptionSummary } from '../cloudSubscriptionSummary';
import { resetStoreBillingRuntimeState } from '../storeBillingClient';
import { SubscriptionSheet } from '../SubscriptionSheet';
import * as subscriptionSheetStore from '../subscriptionSheetStore';

const {
  clearSubscriptionLoginReturn,
  closeSubscriptionSheet,
  getSubscriptionSheetState,
  openSubscriptionSheet,
} = subscriptionSheetStore;

const mockRouterPush = jest.fn();
const mockRouterSetParams = jest.fn();
let mockPathname = '/settings';
let mockGlobalSearchParams: Record<string, string | string[] | undefined> = {};
let mockSegments: string[] = ['settings'];

const mockHapticsSuccess = jest.fn();

jest.mock('../../../../../modules/store-billing', () => ({ getNativeStoreBilling: jest.fn() }));
jest.mock('../../../../../modules/wechat-pay', () => ({ getNativeWechatPay: jest.fn() }));
jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: {
    error: jest.fn(),
    light: jest.fn(),
    medium: jest.fn(),
    selection: jest.fn(),
    success: (...args: unknown[]) => mockHapticsSuccess(...args),
    trigger: jest.fn(),
    warning: jest.fn(),
  },
}));
jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: () => '#111111',
}));
jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({ cloud: mockStore.cloud, state: mockSnapshot }),
}));
jest.mock('@/frontend/appShell/account', () => ({
  ...jest.requireActual('@/frontend/appShell/account/accountRoute'),
  useAccount: () => ({ state: mockAccount }),
}));
jest.mock('@/frontend/appShell/privacy', () =>
  jest.requireActual('@/frontend/appShell/privacy/privacyPolicy'),
);
jest.mock('@/frontend/utils/openExternalUrl', () => ({
  openAlipayAppUrl: jest.fn(),
  openExternalUrl: jest.fn(),
  openSystemBrowserUrl: jest.fn(),
}));
jest.mock('expo-router', () => ({
  useGlobalSearchParams: () => mockGlobalSearchParams,
  usePathname: () => mockPathname,
  useRouter: () => ({ push: mockRouterPush, setParams: mockRouterSetParams }),
  useSegments: () => mockSegments,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}));
jest.mock('@cherrystudio/app-icons/icons/check', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/chevron-left', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/lock', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/refresh-cw', () => () => null);
jest.mock('@/frontend/appShell/branding', () => ({ getAppLogo: () => undefined }));
jest.mock('@/frontend/components/Avatar', () => ({ ModelAvatar: () => null }));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const ContentState = {
    Loading: (props: object) => createElement('ContentStateLoading', props),
    Error: (props: object) => createElement('ContentStateError', props),
    Empty: (props: object) => createElement('ContentStateEmpty', props),
    Icon: (props: object) => createElement('ContentStateIcon', props),
  };
  return {
    BottomSheet: ({
      children,
      footer,
      headerAction,
      open,
      testID,
    }: {
      children: ReactNode;
      footer?: ReactNode;
      headerAction?: ReactNode;
      open: boolean;
      testID?: string;
    }) => (open ? createElement('Sheet', { testID }, headerAction, children, footer) : null),
    Button: Object.assign(
      ({ children, ...props }: { children: ReactNode }) => createElement('Button', props, children),
      { Label: ({ children }: { children: ReactNode }) => children },
    ),
    ContentState,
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
const signedIn = {
  isSignedIn: true,
  isEnterprise: false,
  isBusy: false,
  needsSignIn: false,
  isRestoringSession: false,
  isRestoringCommunitySession: false,
};
let mockAccount = signedIn;
const defaults = {
  open: true,
  onClose: jest.fn(),
  request: null,
  summary: freeSummary,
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
  clearSubscriptionLoginReturn();
  mockAccount = signedIn;
  mockPathname = '/settings';
  mockGlobalSearchParams = {};
  mockSegments = ['settings'];
  mockRouterPush.mockReset();
  mockRouterSetParams.mockReset();
  mockHapticsSuccess.mockReset();
  jest.mocked(getNativeWechatPay).mockReset().mockReturnValue(null);
  jest.mocked(openExternalUrl).mockReset();
  jest.restoreAllMocks();
});

function flattenText(children: unknown): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(flattenText).join('');
  if (children && typeof children === 'object' && 'props' in children) {
    return flattenText((children as { props?: { children?: unknown } }).props?.children);
  }
  return '';
}

function allTextStrings(root: ReactTestRenderer['root']): string[] {
  return root.findAllByType(Text).map(({ props }) => flattenText(props.children));
}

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

test('shows the localized cloud.billing.subscribeWeb button without an external-link icon', () => {
  const onPrimaryAction = jest.fn();
  const root = renderSheet({
    summary: { ...freeSummary, availablePaidPlans: [plusPlan], featuredAvailablePlan: plusPlan },
    actionProps: {
      primaryCtaLabel: i18n.t('cloud.billing.subscribeWeb'),
      onPrimaryAction,
    },
  });
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });

  expect(primary.props.children).toBe(en['cloud.billing.subscribeWeb']);
  expect(primary.props.icon).toBeUndefined();
  act(() => primary.props.onPress());
  expect(onPrimaryAction).toHaveBeenCalledWith(plusPlan);
});

test('updates the billing action presentation when the selected plan changes', () => {
  const root = renderSheet({
    summary: { ...freeSummary, availablePaidPlans: [plusPlan, proPlan] },
    actionProps: (plan) =>
      plan?.subscription_price?.currency === 'CNY'
        ? { primaryCtaLabel: i18n.t('cloud.billing.subscribeWeb') }
        : {},
  });
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  const proTab = root.findByProps({ accessibilityLabel: 'Cherry Pro', accessibilityRole: 'tab' });

  expect(primary.props.children).toBe('Upgrade to Cherry Plus');
  expect(primary.props.icon).toBeUndefined();

  act(() => proTab.props.onPress());

  expect(primary.props.children).toBe(en['cloud.billing.subscribeWeb']);
  expect(primary.props.icon).toBeUndefined();
});

test('shows the active plan and merges footnote with privacy policy hyperlink', () => {
  const onPrimaryAction = jest.fn();
  const summary = {
    ...freeSummary,
    isSubscribed: true,
    activePlan: plusPlan,
    activeExpiresAt: '2027-01-15T12:00:00Z',
  };
  const root = renderSheet({
    summary,
    actionProps: {
      legalFootnote: i18n.t('cloud.billing.managePlatformNote'),
      onPrimaryAction,
      onRestore: jest.fn(),
    },
  });
  const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(
    Date.parse(summary.activeExpiresAt),
  );
  expect(allTextStrings(root)).toEqual(
    expect.arrayContaining([
      `Active · Expires ${date}`,
      en['cloud.sheet.currentPlan'],
      '$9.99/mo',
      `${en['cloud.billing.managePlatformNote']} · ${en['cloud.sheet.privacyPolicy']}`,
    ]),
  );
  expect(root.findAllByProps({ testID: 'subscription-sheet-restore' })).toHaveLength(0);

  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe('Manage subscription');
  act(() => primary.props.onPress());
  expect(onPrimaryAction).toHaveBeenCalledWith(plusPlan);
});

test('shows restore and legal links for unsubscribed store sheets', () => {
  const onRestore = jest.fn();
  const root = renderSheet({
    actionProps: {
      storeChannel: 'app_store',
      priceOverrideLabel: '$9.99/mo',
      legalFootnote: i18n.t('cloud.billing.managePlatformNote'),
      onRestore,
    },
  });
  const restore = root.findByProps({ testID: 'subscription-sheet-restore' });
  act(() => restore.props.onPress());
  expect(onRestore).toHaveBeenCalledTimes(1);

  const privacyLink = root.findByProps({
    accessibilityRole: 'link',
    children: en['cloud.sheet.privacyPolicy'],
  });
  act(() => privacyLink.props.onPress());
  expect(openExternalUrl).toHaveBeenCalledWith(
    'https://cherryai.com.cn/docs/en/about/privacypolicy/',
  );

  const termsLink = root.findByProps({
    accessibilityRole: 'link',
    children: en['cloud.sheet.termsOfUse'],
  });
  act(() => termsLink.props.onPress());
  expect(openExternalUrl).toHaveBeenCalledWith(
    'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/',
  );
});

test('shows the web management footnote without an external icon for an active APK subscription', () => {
  const root = renderSheet({
    summary: { ...freeSummary, isSubscribed: true, activePlan: plusPlan },
    actionProps: {
      legalFootnote: i18n.t('cloud.billing.manageWebNote'),
    },
  });

  expect(allTextStrings(root)).toContain(
    `${en['cloud.billing.manageWebNote']} · ${en['cloud.sheet.privacyPolicy']}`,
  );
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.icon).toBeUndefined();
  expect(root.findAllByProps({ testID: 'subscription-sheet-restore' })).toHaveLength(0);
});

test('disables checkout and announces the availability notice', () => {
  const onPrimaryAction = jest.fn();
  const unavailableNotice = en['cloud.billing.verifyingMethods'];
  const root = renderSheet({
    actionProps: {
      isPrimaryDisabled: true,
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

test('renders a store-supplied price and dynamic metadata without hardcoded marketing copy', () => {
  const storePlan = { ...plusPlan, subscription_price: undefined };
  const root = renderSheet({
    summary: { ...freeSummary, availablePaidPlans: [storePlan], featuredAvailablePlan: storePlan },
    actionProps: {
      priceOverrideLabel: '€8.49/mo',
      storeIntervalLabel: 'Monthly',
      storeDescription: 'Play Console description',
    },
  });
  const text = root.findAllByType(Text).map(({ props }) => props.children);
  expect(text).toEqual(
    expect.arrayContaining([
      'Monthly',
      'Play Console description',
      '€8.49/mo',
      'Model Alpha',
      'Model Beta',
    ]),
  );
  expect(text).not.toContain('Pricing unavailable');
  expect(text).not.toContain('Higher cloud quotas');
  expect(text).not.toContain('Key benefits');
});

test('shows the subscribed plan without a management button when its link is unavailable', () => {
  const root = renderSheet({
    summary: { ...freeSummary, isSubscribed: true, activePlan: plusPlan },
    actionProps: {
      isPrimaryDisabled: true,
    },
  });
  expect(root.findAllByProps({ testID: 'subscription-sheet-primary-cta' })).toHaveLength(0);
  expect(allTextStrings(root)).toContain(en['cloud.sheet.currentPlan']);
});

test('renders Option A inline/stacked badge, subtitle priority, plain-text highlights, and hides marketing copy when subscribed', () => {
  const shortBadgePlan: CloudPlanSummary = {
    ...plusPlan,
    models: [{ id: 'model-alpha' }],
    display: {
      badge: 'Recommended',
      subtitle: 'For everyday use',
      highlights: ['Line 1', 'Line 2', 'Plain <b>HTML</b> literal', 'Line 4', 'Line 5', 'Line 6'],
      localizations: {
        en: { badge: 'Popular' },
      },
    },
  };
  const root = renderSheet({
    summary: {
      ...freeSummary,
      availablePaidPlans: [shortBadgePlan],
      featuredAvailablePlan: shortBadgePlan,
    },
  });
  expect(root.findByProps({ testID: 'subscription-sheet-inline-badge' }).props.children).toBe(
    'Popular',
  );
  expect(root.findAllByProps({ testID: 'subscription-sheet-stacked-badge' })).toHaveLength(0);
  const text = allTextStrings(root);
  expect(text).toEqual(
    expect.arrayContaining(['For everyday use', 'Line 1', 'Plain <b>HTML</b> literal', 'Line 6']),
  );

  const lockedModelRoot = renderSheet({
    request: { source: 'usage', modelName: 'Model Alpha', modelId: 'model-alpha' },
    summary: {
      ...freeSummary,
      availablePaidPlans: [shortBadgePlan],
      featuredAvailablePlan: shortBadgePlan,
    },
  });
  const lockedText = allTextStrings(lockedModelRoot);
  expect(lockedText).toContain('Unlock premium cloud models like Model Alpha.');
  expect(lockedText).not.toContain('For everyday use');

  act(() =>
    renderer.update(
      sheet({
        request: { source: 'usage', modelName: 'Model Beta', modelId: 'model-beta' },
        summary: {
          ...freeSummary,
          availablePaidPlans: [shortBadgePlan],
          featuredAvailablePlan: shortBadgePlan,
        },
      }),
    ),
  );
  expect(allTextStrings(lockedModelRoot)).toContain('For everyday use');
  expect(allTextStrings(lockedModelRoot)).not.toContain(
    'Unlock premium cloud models like Model Beta.',
  );

  const longBadgePlan: CloudPlanSummary = {
    ...plusPlan,
    display: { badge: 'Very long badge label over ten' },
  };
  const longRoot = renderSheet({
    summary: {
      ...freeSummary,
      availablePaidPlans: [longBadgePlan],
      featuredAvailablePlan: longBadgePlan,
    },
  });
  expect(longRoot.findAllByProps({ testID: 'subscription-sheet-inline-badge' })).toHaveLength(0);
  expect(longRoot.findByProps({ testID: 'subscription-sheet-stacked-badge' }).props.children).toBe(
    'Very long badge label over ten',
  );

  const subscribedRoot = renderSheet({
    summary: {
      ...freeSummary,
      isSubscribed: true,
      activePlan: shortBadgePlan,
      availablePaidPlans: [shortBadgePlan],
      featuredAvailablePlan: shortBadgePlan,
    },
  });
  expect(subscribedRoot.findAllByProps({ testID: 'subscription-sheet-inline-badge' })).toHaveLength(
    0,
  );
  expect(allTextStrings(subscribedRoot)).not.toContain('For everyday use');
  expect(allTextStrings(subscribedRoot)).not.toContain('Line 1');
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

test('mounts the sheet only for an open request and keeps it mounted until dismissal settles', async () => {
  setupHost();
  closeSubscriptionSheet();
  simulateAppReturn();
  const root = await renderHost();
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);
  const listenerRegistrations = jest.mocked(AppState.addEventListener).mock.calls.length;

  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(root.findByType(SubscriptionSheet).props.open).toBe(true);

  act(closeSubscriptionSheet);
  expect(root.findByType(SubscriptionSheet).props.open).toBe(false);
  act(() => root.findByType(BottomSheet).props.onClosed());
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);
  expect(AppState.addEventListener).toHaveBeenCalledTimes(listenerRegistrations);
});

test('retains loaded store prices across dismissal and refetches for a different account', async () => {
  setupHost();
  mockStore.native.getProducts.mockResolvedValueOnce([localPrice]);
  const root = await renderHost();
  expect(allTextStrings(root)).toContain(localPrice.displayPrice);

  act(closeSubscriptionSheet);
  act(() => root.findByType(BottomSheet).props.onClosed());
  await act(async () => openSubscriptionSheet({ source: 'usage' }));
  expect(allTextStrings(root)).toContain(localPrice.displayPrice);
  expect(mockStore.native.getProducts).toHaveBeenCalledTimes(1);

  mockSnapshot = { ...mockSnapshot, account: storeState('other').account };
  await act(async () => {
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <CloudSubscriptionSheetHost />
      </I18nextProvider>,
    );
  });
  expect(mockStore.native.getProducts).toHaveBeenCalledTimes(2);
  expect(allTextStrings(root)).not.toContain(localPrice.displayPrice);
});

test.each(['incomplete', 'stale'] as const)(
  'keeps %s cached store prices visible while refreshing on reopen',
  async (cacheState) => {
    setupHost();
    const clock = jest.spyOn(Date, 'now');
    const now = Date.now();
    clock.mockReturnValue(now);
    const billing = mockSnapshot.billing;
    if (cacheState === 'incomplete' && billing?.phase === 'ready') {
      mockSnapshot = {
        ...mockSnapshot,
        billing: {
          ...billing,
          data: {
            ...billing.data,
            payment_methods: billing.data.payment_methods.map((method) => ({
              ...method,
              products: [...(method.products ?? []), { plan_id: 'pro', product_id: 'store-pro' }],
            })),
          },
        },
      };
    }
    const prices = Promise.withResolvers<StoreProductInfo[]>();
    mockStore.native.getProducts
      .mockResolvedValueOnce([localPrice])
      .mockReturnValueOnce(prices.promise);
    const root = await renderHost();
    expect(allTextStrings(root)).toContain(localPrice.displayPrice);

    act(closeSubscriptionSheet);
    act(() => root.findByType(BottomSheet).props.onClosed());
    if (cacheState === 'stale') clock.mockReturnValue(now + 60_000);
    await act(async () => openSubscriptionSheet({ source: 'usage' }));
    expect(mockStore.native.getProducts).toHaveBeenCalledTimes(2);
    expect(allTextStrings(root)).toContain(localPrice.displayPrice);
    expect(allTextStrings(root)).not.toContain(en['cloud.billing.loadingStoreProducts']);

    await act(async () => prices.resolve([{ ...localPrice, displayPrice: '9,49 €' }]));
    expect(allTextStrings(root)).toContain('9,49 €');
    expect(mockStore.native.getProducts).toHaveBeenCalledTimes(2);
  },
);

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

test.each(['retry button', 'foreground'] as const)(
  're-queries products after a failed store product request through %s',
  async (trigger) => {
    setupHost();
    const returnToApp = simulateAppReturn();
    mockStore.native.getProducts
      .mockRejectedValueOnce(new Error('Store unavailable'))
      .mockResolvedValueOnce([localPrice]);
    const root = await renderHost();
    const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
    expect(primary.props).toMatchObject({ children: en['common.retry'], disabled: false });
    expect(allTextStrings(root)).toContain(en['cloud.billing.errorServiceUnavailable']);

    await act(async () => {
      if (trigger === 'foreground') returnToApp();
      else primary.props.onPress();
    });
    expect(mockStore.native.getProducts).toHaveBeenCalledTimes(2);
    expect(mockStore.native.purchase).not.toHaveBeenCalled();
    expect(primary.props).toMatchObject({ children: 'Upgrade to Cherry Plus', disabled: false });
    expect(allTextStrings(root)).toContain(localPrice.displayPrice);
  },
);

test('refreshes Play billing availability on foreground while the sheet is closed', async () => {
  setupHost('google_play');
  closeSubscriptionSheet();
  const returnToApp = simulateAppReturn();
  await renderHost();
  expect(mockStore.cloud.refreshBillingMethods).not.toHaveBeenCalled();

  await act(async () => returnToApp());
  expect(mockStore.cloud.refreshBillingMethods).toHaveBeenCalledWith('if-stale');
  expect(mockStore.native.getProducts).not.toHaveBeenCalled();
});

test('explains why a disabled account cannot purchase', async () => {
  setupHost();
  mockSnapshot = { ...mockSnapshot, phase: 'error', accountIssue: 'account_disabled' };
  const root = await renderHost();
  expect(allTextStrings(root)).toContain(en['cloud.accountDisabled']);
  expect(allTextStrings(root)).not.toContain(en['cloud.billing.purchasesDisabled']);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.disabled).toBe(true);
});

test('discards a store price that resolves after the sheet closes', async () => {
  setupHost();
  const previousPrices = Promise.withResolvers<StoreProductInfo[]>();
  mockStore.native.getProducts.mockReturnValueOnce(previousPrices.promise);
  const root = await renderHost();
  act(closeSubscriptionSheet);
  act(() => root.findByType(BottomSheet).props.onClosed());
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

test('uses the mapped Play base plan and dynamic store metadata when multiple offers share a product ID', async () => {
  setupHost('google_play');
  mockStore.native.getProducts.mockResolvedValueOnce([
    { ...localPrice, basePlanId: 'yearly', offerToken: 'yearly-offer', displayPrice: '99,90 €' },
    {
      ...localPrice,
      basePlanId: 'monthly',
      offerToken: 'monthly-offer',
      billingPeriod: 'P1M',
      description: 'Play Store monthly tier',
    },
  ]);
  const root = await renderHost();
  const labels = root.findAllByType(Text).map(({ props }) => props.children);
  expect(labels).toEqual(
    expect.arrayContaining(['8,49 €/mo', 'Monthly', 'Play Store monthly tier']),
  );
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

test('uses unified native SubscriptionSheet + StoreKit 2 purchase on iOS and keeps showManageSubscriptions', async () => {
  setupHost('app_store');
  const showManageSubscriptions = jest.fn(async () => {});
  mockStore.native.getProducts.mockResolvedValueOnce([
    { ...localPrice, billingPeriod: 'P1M', displayPrice: '¥19.90' },
  ]);
  Object.assign(mockStore.native, { showManageSubscriptions });

  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe('Upgrade to Cherry Plus');
  expect(allTextStrings(root)).toEqual(
    expect.arrayContaining([
      'Monthly',
      '¥19.90/mo',
      en['cloud.sheet.restorePurchases'],
      en['cloud.sheet.privacyPolicy'],
      en['cloud.sheet.termsOfUse'],
    ]),
  );

  await act(async () => primary.props.onPress());
  expect(mockStore.native.purchase).toHaveBeenCalledWith(
    expect.objectContaining({ productId: 'store-plus' }),
  );
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });

  mockShowToast.mockClear();
  act(() => closeSubscriptionSheet());
  mockSnapshot = {
    ...mockSnapshot,
    account: {
      ...mockSnapshot.account!,
      entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
    },
  };
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(showManageSubscriptions).toHaveBeenCalledTimes(1);
  expect(getSubscriptionSheetState().open).toBe(false);
});

test('updates in place after an iOS purchase without auto-opening Manage Subscriptions until reopened', async () => {
  setupHost('app_store');
  const showManageSubscriptions = jest.fn(async () => {});
  mockStore.native.getProducts.mockResolvedValueOnce([
    { ...localPrice, billingPeriod: 'P1M', displayPrice: '¥19.90' },
  ]);
  Object.assign(mockStore.native, { showManageSubscriptions });
  mockStore.cloud.verifyStorePurchase.mockImplementationOnce(async () => {
    mockSnapshot = {
      ...mockSnapshot,
      account: {
        ...mockSnapshot.account!,
        entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
      },
    };
    return { plan_id: 'plus', status: 'active', expires_at: undefined };
  });

  const root = await renderHost();
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () => {
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <CloudSubscriptionSheetHost />
      </I18nextProvider>,
    );
  });

  expect(showManageSubscriptions).not.toHaveBeenCalled();
  expect(openSystemBrowserUrl).not.toHaveBeenCalled();
  expect(getSubscriptionSheetState().open).toBe(true);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    en['cloud.sheet.manageSubscription'],
  );

  act(closeSubscriptionSheet);
  act(() => root.findByType(BottomSheet).props.onClosed());
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(showManageSubscriptions).toHaveBeenCalledTimes(1);
  expect(getSubscriptionSheetState().open).toBe(false);
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);
});

test('redirects signed-out users directly to /login and auto-resumes once after sign-in', async () => {
  setupHost('google_play');
  mockAccount = { ...signedIn, isSignedIn: false };
  mockSnapshot = { ...mockSnapshot, phase: 'signed_out', account: null };

  const root = await renderHost();
  expect(getSubscriptionSheetState().open).toBe(false);
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);
  expect(mockRouterPush).toHaveBeenCalledTimes(1);
  const pushed = mockRouterPush.mock.calls[0][0] as {
    pathname: string;
    params: { returnTo: string; cancelTo: string };
  };
  expect(pushed.pathname).toBe('/login');
  expect(pushed.params.cancelTo).toBe('/settings');
  const token = new URLSearchParams(pushed.params.returnTo.split('?')[1]).get('subscriptionReturn');
  expect(token).toBeTruthy();

  // Simulate moving to /login then returning signed in with token.
  mockPathname = '/login';
  await act(async () => {
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <CloudSubscriptionSheetHost />
      </I18nextProvider>,
    );
  });
  mockAccount = signedIn;
  mockPathname = '/settings';
  mockGlobalSearchParams = { subscriptionReturn: token! };
  mockSnapshot = { ...storeState(), phase: 'ready', plans: mockSnapshot.plans };
  await act(async () => {
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <CloudSubscriptionSheetHost />
      </I18nextProvider>,
    );
  });

  expect(getSubscriptionSheetState()).toEqual({ open: true, request: { source: 'settings' } });
  expect(mockRouterSetParams).toHaveBeenCalledWith({ subscriptionReturn: undefined });
});

test('re-sign-in returns to the current route and restores the subscription request', async () => {
  setupHost();
  mockPathname = '/settings/usage';
  mockSegments = ['settings', 'usage'];
  mockSnapshot = { ...mockSnapshot, phase: 'error', accountIssue: 'reauth_required' };
  const request = { source: 'usage', planId: 'plus', modelId: 'target' } as const;
  openSubscriptionSheet(request);
  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe(en['account.login.reSignIn']);
  act(() => primary.props.onPress());
  expect(getSubscriptionSheetState().open).toBe(false);

  const pushed = mockRouterPush.mock.calls[0][0] as {
    pathname: string;
    params: { cancelTo: string; purpose: string; returnTo: string };
  };
  expect(pushed).toMatchObject({
    pathname: '/login',
    params: { purpose: 'sign-in', cancelTo: '/settings/usage' },
  });
  const [path, query] = pushed.params.returnTo.split('?');
  expect(path).toBe('/settings/usage');
  const token = new URLSearchParams(query).get('subscriptionReturn');
  expect(token).toBeTruthy();
  mockGlobalSearchParams = { subscriptionReturn: token! };
  mockSnapshot = { ...mockSnapshot, phase: 'ready', accountIssue: undefined };
  await act(async () =>
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <CloudSubscriptionSheetHost />
      </I18nextProvider>,
    ),
  );
  expect(getSubscriptionSheetState()).toEqual({ open: true, request });
});

test('clears pending subscription login return when signed-out user cancels /login', async () => {
  setupHost('google_play');
  mockAccount = { ...signedIn, isSignedIn: false };
  mockSnapshot = { ...mockSnapshot, phase: 'signed_out', account: null };

  await renderHost();
  const pushed = mockRouterPush.mock.calls[0][0] as { params: { returnTo: string } };
  const token = new URLSearchParams(pushed.params.returnTo.split('?')[1]).get('subscriptionReturn');

  mockPathname = '/login';
  await act(async () => {
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <CloudSubscriptionSheetHost />
      </I18nextProvider>,
    );
  });
  mockPathname = '/settings';
  await act(async () => {
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <CloudSubscriptionSheetHost />
      </I18nextProvider>,
    );
  });

  mockAccount = signedIn;
  mockGlobalSearchParams = { subscriptionReturn: token! };
  mockSnapshot = { ...storeState(), phase: 'ready', plans: mockSnapshot.plans };
  await act(async () => {
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <CloudSubscriptionSheetHost />
      </I18nextProvider>,
    );
  });

  expect(getSubscriptionSheetState().open).toBe(false);
});

test('navigates to /settings/usage when auto-resuming from settings for an already-subscribed account', async () => {
  setupHost('google_play');
  mockAccount = { ...signedIn, isSignedIn: false };
  mockSnapshot = { ...mockSnapshot, phase: 'signed_out', account: null };

  await renderHost();
  const pushed = mockRouterPush.mock.calls[0][0] as { params: { returnTo: string } };
  const token = new URLSearchParams(pushed.params.returnTo.split('?')[1]).get('subscriptionReturn');
  mockRouterPush.mockClear();

  mockAccount = signedIn;
  mockGlobalSearchParams = { subscriptionReturn: token! };
  mockSnapshot = {
    ...storeState(),
    phase: 'ready',
    account: {
      ...storeState().account!,
      entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
    },
    plans: mockSnapshot.plans,
  };
  await act(async () => {
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <CloudSubscriptionSheetHost />
      </I18nextProvider>,
    );
  });

  expect(mockRouterPush).toHaveBeenCalledWith('/settings/usage');
  expect(getSubscriptionSheetState().open).toBe(false);
});

const alipayOrigin = 'https://cloud.example';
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

function simulateAppLifecycle() {
  const listeners = new Set<(status: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, callback) => {
    listeners.add(callback);
    return {
      remove: () => {
        listeners.delete(callback);
      },
    };
  });
  return {
    emit(status: AppStateStatus) {
      for (const callback of listeners) callback(status);
    },
    returnToApp() {
      for (const callback of listeners) callback('background');
      for (const callback of listeners) callback('active');
    },
  };
}

function simulateAppReturn() {
  return simulateAppLifecycle().returnToApp;
}

function setupAlipayHost({ web = false, withPro = false } = {}) {
  setupHost('google_play');
  jest.mocked(openAlipayAppUrl).mockReset().mockResolvedValue('opened');
  jest.mocked(openSystemBrowserUrl).mockReset().mockResolvedValue(undefined);
  jest.mocked(getNativeStoreBilling).mockReturnValue(null);
  mockSnapshot = {
    ...mockSnapshot,
    apiOrigin: alipayOrigin,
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
    checkAlipayPurchase: jest.fn().mockResolvedValue(alipayPurchase),
    refreshAlipayPurchase: jest.fn().mockResolvedValue(alipayPurchase),
    cancelAlipayPurchase: jest.fn().mockResolvedValue({ ...alipayPurchase, status: 'closed' }),
  };
  Object.assign(mockStore.cloud, endpoints);
  return endpoints;
}

test('prioritizes native Alipay app checkout on APK and opens system browser from subtle web link', async () => {
  setupAlipayHost({ web: true });
  const returnToApp = simulateAppReturn();
  const checkoutUrl = 'https://cloud.example/checkout?session=1';
  const createWebCheckout = jest.fn(async () => ({ url: checkoutUrl, provider: 'alipay_web' }));
  Object.assign(mockStore.cloud, { createWebCheckout });

  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe('Upgrade to Cherry Plus');
  expect(primary.props.icon).toBeUndefined();
  expect(createWebCheckout).not.toHaveBeenCalled();

  const webLink = root.findByProps({ testID: 'subscription-sheet-secondary-cta' });
  expect(webLink.props.accessibilityRole).toBe('link');
  expect(webLink.findAllByType(Text)).toHaveLength(1);
  expect(webLink.children).toHaveLength(1);
  await act(async () => webLink.props.onPress());
  expect(createWebCheckout).toHaveBeenCalledWith('plus');
  expect(openSystemBrowserUrl).toHaveBeenCalledWith(checkoutUrl);

  await act(async () => returnToApp());
  expect(mockStore.cloud.refreshProvider).toHaveBeenCalledTimes(1);
});

test('does not duplicate secondary web link when APK primary method is web-only', async () => {
  setupAlipayHost({ web: true });
  mockSnapshot = {
    ...mockSnapshot,
    billing: {
      phase: 'ready',
      data: {
        client_platform: 'android',
        distribution_channel: 'production-apk',
        region: 'global',
        channel_status: 'recognized',
        new_purchase_available: true,
        payment_methods: [
          { method: 'stripe_web', provider: 'stripe', available_for_session: true },
        ],
      },
    },
  };
  Object.assign(mockStore.cloud, {
    createWebCheckout: jest.fn(async () => ({
      url: 'https://cloud.example/checkout',
      provider: 'stripe_web',
    })),
  });

  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.icon).toBeUndefined();
  expect(root.findAllByProps({ testID: 'subscription-sheet-secondary-cta' })).toHaveLength(0);
});

test('shows structured rate-limit toast when external web checkout fails on APK', async () => {
  setupAlipayHost({ web: true });
  const createWebCheckout = jest
    .fn()
    .mockRejectedValueOnce(
      Object.assign(new Error('Rate limited'), { name: 'HttpError', code: 'RATE_LIMITED' }),
    );
  Object.assign(mockStore.cloud, { createWebCheckout });

  const root = await renderHost();
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-secondary-cta' }).props.onPress(),
  );
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.errorRateLimited'],
    variant: 'danger',
  });
});

test('makes app Alipay primary, omits web link inside quote form, and requests fresh consent on quote expiry', async () => {
  const cloud = setupAlipayHost({ web: true });
  Object.assign(mockStore.cloud, {
    createWebCheckout: jest.fn(),
  });
  cloud.getAlipayQuote.mockResolvedValueOnce(alipayQuote).mockResolvedValueOnce({
    ...alipayQuote,
    quote_version: 'second',
    first_cycle_amount_fen: 5900,
  });
  cloud.createAlipayPurchase.mockRejectedValueOnce({ status: 409, code: 'ALIPAY_QUOTE_EXPIRED' });
  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe('Upgrade to Cherry Plus');
  await act(async () => primary.props.onPress());
  expect(root.findAllByProps({ testID: 'subscription-sheet-secondary-cta' })).toHaveLength(0);
  expect(allTextStrings(root)).not.toContain(en['cloud.billing.subscribeWeb']);
  expect(root.findByProps({ testID: 'alipay-checkout-confirm' }).props.disabled).toBe(true);
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  expect(root.findByProps({ testID: 'alipay-checkout-confirm' }).props.disabled).toBe(true);
  expect(allTextStrings(root)).toEqual(
    expect.arrayContaining([en['cloud.alipay.firstCycleLabel'], '¥59']),
  );
  expect(cloud.getAlipayQuote.mock.calls[1]).toEqual(cloud.getAlipayQuote.mock.calls[0]);
  expect(openAlipayAppUrl).not.toHaveBeenCalled();
});

test('enters awaiting-return panel after launching Alipay, checks purchase on genuine return, and transitions straight to active manage view', async () => {
  const cloud = setupAlipayHost({ web: true });
  const appLifecycle = simulateAppLifecycle();
  cloud.checkAlipayPurchase.mockImplementationOnce(async () => {
    mockSnapshot = {
      ...mockSnapshot,
      account: {
        ...mockSnapshot.account!,
        entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
      },
    };
    return { ...alipayPurchase, status: 'paid' };
  });
  const root = await renderHost();

  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());

  expect(openAlipayAppUrl).toHaveBeenCalledWith(alipayPurchase.alipay_launch_link);
  expect(root.findAllByProps({ testID: 'alipay-checkout-confirm' })).toHaveLength(0);
  expect(root.findByProps({ testID: 'alipay-checkout-awaiting-status' })).toBeDefined();
  expect(allTextStrings(root)).toContain(en['cloud.alipay.waitingForPayment']);
  expect(root.findByProps({ testID: 'alipay-checkout-check-status' }).props.children).toBe(
    en['cloud.alipay.checkPaymentNow'],
  );
  expect(mockShowToast).not.toHaveBeenCalled();

  // Premature active event before leaving the app must not consume the pending return.
  await act(async () => appLifecycle.emit('active'));
  expect(cloud.checkAlipayPurchase).not.toHaveBeenCalled();

  // Genuine background -> active return triggers checkAlipayPurchase and updates into active manage state.
  await act(async () => appLifecycle.returnToApp());
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledWith(alipayPurchase.purchase_id);
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });
  expect(mockHapticsSuccess).toHaveBeenCalledTimes(1);
  expect(root.findAllByProps({ testID: 'alipay-checkout-awaiting-status' })).toHaveLength(0);
  expect(allTextStrings(root)).toContain(en['cloud.sheet.activeStatus']);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    en['cloud.sheet.manageSubscription'],
  );
});

test('keeps single in-flight check across sheet dismissal or back navigation and settles on return before launch resolves', async () => {
  const cloud = setupAlipayHost({ web: true });
  const appLifecycle = simulateAppLifecycle();
  const root = await renderHost();

  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );

  // Fast Android background -> active before openAlipayAppUrl resolves still starts checking without dropping state.
  const slowLaunch = Promise.withResolvers<'opened'>();
  jest.mocked(openAlipayAppUrl).mockReturnValueOnce(slowLaunch.promise);
  const pendingFastCheck = Promise.withResolvers<typeof alipayPurchase>();
  cloud.checkAlipayPurchase.mockReturnValueOnce(pendingFastCheck.promise);

  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  await act(async () => appLifecycle.returnToApp());
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledTimes(1);
  expect(allTextStrings(root)).toContain(en['cloud.alipay.checkingPayment']);

  await act(async () => slowLaunch.resolve('opened'));
  expect(allTextStrings(root)).toContain(en['cloud.alipay.checkingPayment']);

  // Pressing Back mid-check hides the panel without cancelling or duplicating the single HTTP check.
  await act(async () => root.findByProps({ testID: 'alipay-checkout-back' }).props.onPress());
  expect(root.findAllByProps({ testID: 'alipay-checkout-awaiting-status' })).toHaveLength(0);
  await act(async () => {
    mockSnapshot = {
      ...mockSnapshot,
      account: {
        ...mockSnapshot.account!,
        entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
      },
    };
    pendingFastCheck.resolve({ ...alipayPurchase, status: 'paid' });
  });
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledTimes(1);
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });
  expect(mockHapticsSuccess).toHaveBeenCalledTimes(1);
});

test('supports manual return check, reopening Alipay, and single-request background completion if dismissed', async () => {
  const cloud = setupAlipayHost({ web: true });
  const returnToApp = simulateAppReturn();
  const root = await renderHost();

  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());

  // Tapping reopen resumes the pending Alipay order and keeps the awaiting panel ready.
  await act(async () => root.findByProps({ testID: 'alipay-checkout-reopen' }).props.onPress());
  expect(openAlipayAppUrl).toHaveBeenCalledTimes(2);
  expect(root.findByProps({ testID: 'alipay-checkout-awaiting-status' })).toBeDefined();

  // Tapping "I've paid, check status" enters checking state and keeps the exact same single request if dismissed mid-check.
  const pendingCheck = Promise.withResolvers<typeof alipayPurchase>();
  cloud.checkAlipayPurchase.mockReturnValueOnce(pendingCheck.promise);
  await act(async () =>
    root.findByProps({ testID: 'alipay-checkout-check-status' }).props.onPress(),
  );
  expect(allTextStrings(root)).toContain(en['cloud.alipay.checkingPayment']);
  expect(root.findByProps({ testID: 'alipay-checkout-check-status' }).props.disabled).toBe(true);
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledTimes(1);

  await act(async () => root.findByType(BottomSheet).props.onClose());
  act(() => root.findByType(BottomSheet).props.onClosed());
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledTimes(1);

  await act(async () => {
    mockSnapshot = {
      ...mockSnapshot,
      account: {
        ...mockSnapshot.account!,
        entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
      },
    };
    pendingCheck.resolve({ ...alipayPurchase, status: 'paid' });
  });

  expect(cloud.checkAlipayPurchase).toHaveBeenCalledTimes(1);
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });
  expect(mockHapticsSuccess).toHaveBeenCalledTimes(1);

  // Closing before returning from Alipay still checks on genuine foreground return.
  mockShowToast.mockReset();
  mockHapticsSuccess.mockReset();
  mockSnapshot = {
    ...mockSnapshot,
    account: {
      ...mockSnapshot.account!,
      entitlements: [],
    },
  };
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());

  await act(async () => root.findByType(BottomSheet).props.onClose());
  act(() => root.findByType(BottomSheet).props.onClosed());

  cloud.checkAlipayPurchase.mockImplementationOnce(async () => {
    mockSnapshot = {
      ...mockSnapshot,
      account: {
        ...mockSnapshot.account!,
        entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
      },
    };
    return { ...alipayPurchase, status: 'paid' };
  });
  await act(async () => returnToApp());
  expect(cloud.checkAlipayPurchase).toHaveBeenLastCalledWith(alipayPurchase.purchase_id);
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });
  expect(mockHapticsSuccess).toHaveBeenCalledTimes(1);
});

test('keeps existing order checkable when new_purchase_available becomes false or verification is pending, and prioritizes reauth', async () => {
  jest.useFakeTimers();
  try {
    const cloud = setupAlipayHost({ web: true });
    const appLifecycle = simulateAppLifecycle();
    const root = await renderHost();

    await act(async () =>
      root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
    );
    await act(async () =>
      root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
    );
    await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());

    // Simulate new_purchase_available becoming false while verification_pending is returned.
    mockSnapshot = {
      ...mockSnapshot,
      billing: {
        phase: 'ready',
        data: {
          client_platform: 'android',
          distribution_channel: 'production-apk',
          region: 'cn',
          channel_status: 'recognized',
          new_purchase_available: false,
          payment_methods: [],
        },
      },
    };
    cloud.checkAlipayPurchase.mockResolvedValue({
      ...alipayPurchase,
      recovery_pending: true,
    });

    await act(async () => {
      appLifecycle.returnToApp();
      await jest.advanceTimersByTimeAsync(10_000);
    });

    expect(mockShowToast).toHaveBeenCalledWith({ label: en['cloud.alipay.confirmingTimeout'] });
    expect(root.findByProps({ testID: 'alipay-checkout-check-status' }).props.disabled).toBe(false);
    expect(root.findAllByProps({ testID: 'alipay-checkout-reopen' })).toHaveLength(0);

    // If reauth_required occurs, re-sign-in CTA overrides any awaiting panel.
    mockSnapshot = { ...mockSnapshot, accountIssue: 'reauth_required' };
    await act(async () => openSubscriptionSheet({ source: 'settings' }));
    expect(root.findAllByProps({ testID: 'alipay-checkout-check-status' })).toHaveLength(0);
    expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
      en['account.login.reSignIn'],
    );
  } finally {
    jest.useRealTimers();
  }
});

test('returns to normal sheet with appUnavailable toast and no pending foreground refresh when Alipay cannot open', async () => {
  setupAlipayHost({ web: true });
  const returnToApp = simulateAppReturn();
  jest.mocked(openAlipayAppUrl).mockResolvedValueOnce('unavailable');
  const root = await renderHost();

  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());

  expect(root.findAllByProps({ testID: 'alipay-checkout-confirm' })).toHaveLength(0);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.disabled).toBe(false);
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.alipay.appUnavailable'],
    variant: 'danger',
  });

  await act(async () => returnToApp());
  expect(mockStore.cloud.refreshProvider).not.toHaveBeenCalled();
  expect(mockStore.cloud.refreshBillingMethods).not.toHaveBeenCalledWith('manual');
});

test.each([
  { code: 'ALIPAY_LAUNCH_FAILED', label: en['cloud.billing.checkoutFailed'] },
  { code: 'NETWORK_ERROR', label: en['cloud.billing.errorNetwork'] },
  { code: 'REQUEST_TIMEOUT', label: en['cloud.billing.errorTimeout'] },
])('shows specific Alipay checkout feedback for $code', async ({ code, label }) => {
  const cloud = setupAlipayHost();
  const returnToApp = simulateAppReturn();
  if (code === 'ALIPAY_LAUNCH_FAILED') {
    jest.mocked(openAlipayAppUrl).mockRejectedValueOnce(new Error('Could not launch Alipay'));
  } else {
    cloud.createAlipayPurchase.mockRejectedValueOnce({ code });
  }
  const root = await renderHost();
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  act(() => root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress());
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  expect(mockShowToast).toHaveBeenCalledWith({ label, variant: 'danger' });
  expect(root.findByProps({ testID: 'alipay-checkout-confirm' }).props.disabled).toBe(false);
  await act(async () => returnToApp());
  expect(mockStore.cloud.refreshProvider).not.toHaveBeenCalled();
});

test('handles 409 ALIPAY_PURCHASE_CONFLICT safely across quote consent, same-plan submit, and cross-plan cancel', async () => {
  const cloud = setupAlipayHost({ withPro: true });
  const root = await renderHost();

  // Quote-stage 409 cancels old unsent order and loads fresh quote (never opens Alipay before consent).
  cloud.getAlipayQuote
    .mockRejectedValueOnce({
      status: 409,
      code: 'ALIPAY_PURCHASE_CONFLICT',
      details: { purchase_id: 'stale-plus' },
    })
    .mockResolvedValueOnce(alipayQuote);
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...alipayPurchase,
    purchase_id: 'stale-plus',
    plan_id: 'plus',
    status: 'reserved',
    alipay_launch_link: undefined,
    link_status: undefined,
    can_cancel: true,
  });

  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(cloud.cancelAlipayPurchase).toHaveBeenCalledWith('stale-plus');
  expect(openAlipayAppUrl).not.toHaveBeenCalled();
  expect(root.findByProps({ testID: 'alipay-checkout-confirm' }).props.disabled).toBe(true);

  // The existing order has its own terms and needs separate confirmation.
  cloud.createAlipayPurchase.mockRejectedValueOnce({
    status: 409,
    code: 'ALIPAY_PURCHASE_CONFLICT',
    details: { purchase_id: 'expired-plus' },
  });
  const pending = {
    ...alipayPurchase,
    purchase_id: 'expired-plus',
    plan_id: 'plus',
    first_cycle_amount_fen: 2500,
    recurring_amount_fen: 4000,
    link_status: 'expired',
    can_refresh: true,
  };
  cloud.getAlipayPurchase.mockResolvedValueOnce(pending).mockResolvedValueOnce(pending);
  cloud.refreshAlipayPurchase.mockResolvedValueOnce({
    ...alipayPurchase,
    purchase_id: 'refreshed-plus',
    plan_id: 'plus',
    alipay_launch_link: 'alipays://pay?refreshed=1',
  });

  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  expect(allTextStrings(root)).toEqual(
    expect.arrayContaining([en['cloud.alipay.resumeNotice'], '¥25', '¥40']),
  );
  expect(cloud.refreshAlipayPurchase).not.toHaveBeenCalled();
  expect(openAlipayAppUrl).not.toHaveBeenCalled();

  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  expect(cloud.getAlipayPurchase.mock.calls.slice(-2)).toEqual([
    ['expired-plus'],
    ['expired-plus'],
  ]);
  expect(cloud.refreshAlipayPurchase).toHaveBeenCalledWith('expired-plus');
  expect(openAlipayAppUrl).toHaveBeenCalledWith('alipays://pay?refreshed=1');
  expect(root.findByProps({ testID: 'alipay-checkout-awaiting-status' })).toBeDefined();

  await act(async () => root.findByProps({ testID: 'alipay-checkout-back' }).props.onPress());
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.disabled).toBe(false);

  // Cross-plan conflict when switching to Pro: cancels Plus order and loads Pro quote.
  cloud.getAlipayQuote
    .mockRejectedValueOnce({
      status: 409,
      code: 'ALIPAY_PURCHASE_CONFLICT',
      details: { purchase_id: 'plus-order' },
    })
    .mockResolvedValueOnce({ ...alipayQuote, plan_id: 'pro', first_cycle_amount_fen: 9900 });
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...alipayPurchase,
    purchase_id: 'plus-order',
    plan_id: 'plus',
    status: 'awaiting_customer',
    alipay_launch_link: undefined,
    link_status: undefined,
    can_cancel: true,
  });

  await act(async () =>
    root
      .findByProps({ accessibilityLabel: 'Cherry Pro', accessibilityRole: 'tab' })
      .props.onPress(),
  );
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(cloud.cancelAlipayPurchase).toHaveBeenCalledWith('plus-order');
  expect(openAlipayAppUrl).toHaveBeenCalledTimes(1);
  expect(allTextStrings(root)).toContain('¥99');
});

test('resumes same-plan awaiting_payment order with confirmation and refreshes expired launch links on tap', async () => {
  const cloud = setupAlipayHost();
  const root = await renderHost();

  cloud.getAlipayQuote.mockRejectedValueOnce({
    status: 409,
    code: 'ALIPAY_PURCHASE_CONFLICT',
    details: { purchase_id: 'pending-plus' },
  });
  const pending = {
    ...alipayPurchase,
    purchase_id: 'pending-plus',
    plan_id: 'plus',
    status: 'awaiting_payment',
    first_cycle_amount_fen: 1990,
    recurring_amount_fen: 1990,
    alipay_launch_link: undefined,
    link_status: 'expired',
    can_refresh: true,
    can_cancel: false,
  };
  cloud.getAlipayPurchase.mockResolvedValueOnce(pending).mockResolvedValueOnce(pending);
  cloud.refreshAlipayPurchase.mockResolvedValueOnce({
    ...alipayPurchase,
    purchase_id: 'refreshed-resume',
    plan_id: 'plus',
    alipay_launch_link: 'alipays://pay?resumed=1',
  });

  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(cloud.cancelAlipayPurchase).not.toHaveBeenCalled();
  expect(openAlipayAppUrl).not.toHaveBeenCalled();
  expect(allTextStrings(root)).toEqual(
    expect.arrayContaining([en['cloud.alipay.resumeNotice'], '¥19.90']),
  );
  const confirm = root.findByProps({ testID: 'alipay-checkout-confirm' });
  expect(confirm.props.disabled).toBe(false);

  await act(async () => confirm.props.onPress());
  expect(cloud.refreshAlipayPurchase).toHaveBeenCalledWith('pending-plus');
  expect(openAlipayAppUrl).toHaveBeenCalledWith('alipays://pay?resumed=1');
});

test('recovers create_unknown conflict via checkAlipayPurchase or shows pendingOrderConflict when stuck', async () => {
  const cloud = setupAlipayHost();
  const root = await renderHost();

  // create_unknown recovering to closed reloads fresh quote.
  cloud.getAlipayQuote
    .mockRejectedValueOnce({
      status: 409,
      code: 'ALIPAY_PURCHASE_CONFLICT',
      details: { purchase_id: 'unknown-recoverable' },
    })
    .mockResolvedValueOnce(alipayQuote);
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...alipayPurchase,
    purchase_id: 'unknown-recoverable',
    plan_id: 'plus',
    status: 'create_unknown',
    alipay_launch_link: undefined,
    can_cancel: false,
  });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...alipayPurchase,
    purchase_id: 'unknown-recoverable',
    plan_id: 'plus',
    status: 'closed',
    alipay_launch_link: undefined,
    can_cancel: false,
  });

  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledWith('unknown-recoverable');
  expect(root.findByProps({ testID: 'alipay-checkout-confirm' }).props.disabled).toBe(true);

  await act(async () => root.findByProps({ testID: 'alipay-checkout-back' }).props.onPress());

  // Unrecoverable create_unknown shows pendingOrderConflict instead of generic checkoutFailed.
  cloud.getAlipayQuote.mockRejectedValueOnce({
    status: 409,
    code: 'ALIPAY_PURCHASE_CONFLICT',
    details: { purchase_id: 'unknown-stuck' },
  });
  cloud.getAlipayPurchase.mockResolvedValueOnce({
    ...alipayPurchase,
    purchase_id: 'unknown-stuck',
    plan_id: 'plus',
    status: 'create_unknown',
    alipay_launch_link: undefined,
    can_cancel: false,
  });
  cloud.checkAlipayPurchase.mockResolvedValueOnce({
    ...alipayPurchase,
    purchase_id: 'unknown-stuck',
    plan_id: 'plus',
    status: 'create_unknown',
    support_required: true,
    alipay_launch_link: undefined,
    can_cancel: false,
  });

  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.alipay.pendingOrderConflict'],
    variant: 'danger',
  });
  expect(mockShowToast).not.toHaveBeenCalledWith(
    expect.objectContaining({ label: en['cloud.billing.checkoutFailed'] }),
  );
});

test.each([
  { entitlementActive: true, reason: 'active_subscription' },
  { entitlementActive: false, reason: 'active_subscription' },
  { entitlementActive: false, reason: 'payment_verification_pending' },
])(
  'refreshes account on active conflict $reason without web-account-center panel (entitlementActive: $entitlementActive)',
  async ({ entitlementActive, reason }) => {
    const cloud = setupAlipayHost();
    const verificationPending = reason === 'payment_verification_pending';
    cloud.getAlipayQuote.mockRejectedValueOnce({
      status: 409,
      code: 'ALIPAY_PURCHASE_CONFLICT',
      details: verificationPending ? { purchase_id: alipayPurchase.purchase_id } : { reason },
    });
    if (verificationPending) {
      cloud.getAlipayPurchase.mockResolvedValueOnce({ ...alipayPurchase, recovery_pending: true });
    }
    const refresh = Promise.withResolvers<void>();
    mockStore.cloud.refreshProvider.mockReturnValueOnce(refresh.promise);
    const root = await renderHost();

    await act(async () =>
      root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
    );
    expect(allTextStrings(root)).toContain(en['cloud.alipay.loadingQuote']);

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

    expect(mockStore.cloud.refreshProvider).toHaveBeenCalledTimes(1);
    const labels = allTextStrings(root);
    expect(labels).not.toContain(en['cloud.billing.channelAlipayApp']);
    expect(labels).not.toContain('Open account center');
    expect(labels).not.toContain(
      'This account already has an active subscription. Check your account center for details.',
    );
    expect(labels).not.toContain(
      'This account already has an active subscription or a purchase still being confirmed. Check your account center for the latest status.',
    );
    const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
    if (entitlementActive) {
      expect(mockShowToast).toHaveBeenCalledWith({
        label: en['cloud.billing.restoredActive'],
        variant: 'success',
      });
      expect(primary.props.children).toBe(en['cloud.sheet.manageSubscription']);
      await act(async () => primary.props.onPress());
      expect(openSystemBrowserUrl).toHaveBeenCalledWith(`${alipayOrigin}/account`);
    } else {
      expect(mockShowToast).toHaveBeenCalledWith(
        reason === 'payment_verification_pending'
          ? { label: en['cloud.alipay.confirmingTimeout'] }
          : { label: en['cloud.billing.restoreFailed'], variant: 'danger' },
      );
      expect(primary.props.children).toBe('Upgrade to Cherry Plus');
    }
  },
);

test('clears quote view and shows purchaseSuccess toast on synchronous paid purchase response', async () => {
  const cloud = setupAlipayHost();
  cloud.createAlipayPurchase.mockImplementationOnce(async () => {
    mockSnapshot = {
      ...mockSnapshot,
      account: {
        ...mockSnapshot.account!,
        entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
      },
    };
    return { ...alipayPurchase, status: 'paid' };
  });
  const root = await renderHost();

  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());

  expect(openAlipayAppUrl).not.toHaveBeenCalled();
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });
  expect(allTextStrings(root)).not.toContain(en['cloud.billing.channelAlipayApp']);
  expect(allTextStrings(root)).not.toContain('Open account center');
  expect(openSystemBrowserUrl).not.toHaveBeenCalled();
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    en['cloud.sheet.manageSubscription'],
  );

  // Reopening once already subscribed jumps straight to the web account center without showing the drawer.
  act(closeSubscriptionSheet);
  act(() => root.findByType(BottomSheet).props.onClosed());
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(openSystemBrowserUrl).toHaveBeenCalledWith(`${alipayOrigin}/account`);
  expect(getSubscriptionSheetState().open).toBe(false);
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);
});

test('aborts in-flight quote requests on back or close and leaves no sticky state on reopen', async () => {
  const cloud = setupAlipayHost();
  const pendingQuote = Promise.withResolvers<typeof alipayQuote>();
  cloud.getAlipayQuote.mockReturnValueOnce(pendingQuote.promise);
  const root = await renderHost();

  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(allTextStrings(root)).toContain(en['cloud.alipay.loadingQuote']);

  // Tap back while quoting -> aborts and returns to normal sheet cleanly.
  await act(async () => root.findByProps({ testID: 'alipay-checkout-back' }).props.onPress());
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.disabled).toBe(false);
  await act(async () => pendingQuote.resolve(alipayQuote));
  expect(root.findAllByProps({ testID: 'alipay-checkout-confirm' })).toHaveLength(0);

  // Start quoting again, close the sheet while loading, and reopen: normal sheet appears cleanly.
  const secondQuote = Promise.withResolvers<typeof alipayQuote>();
  cloud.getAlipayQuote.mockReturnValueOnce(secondQuote.promise);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(allTextStrings(root)).toContain(en['cloud.alipay.loadingQuote']);
  await act(async () => closeSubscriptionSheet());
  await act(async () => secondQuote.resolve(alipayQuote));

  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(root.findAllByProps({ testID: 'alipay-checkout-confirm' })).toHaveLength(0);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    'Upgrade to Cherry Plus',
  );
});

test('opens the web account center directly in the system browser for subscribed APK builds without rendering the sheet', async () => {
  setupAlipayHost({ web: true });
  jest.mocked(openSystemBrowserUrl).mockReset().mockResolvedValue(undefined);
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
  expect(jest.mocked(openSystemBrowserUrl).mock.calls).toEqual([[`${alipayOrigin}/account`]]);
  expect(getSubscriptionSheetState().open).toBe(false);
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);

  // When re-sign-in is required, keep showing the sheet prompt instead of jumping away.
  mockSnapshot = { ...mockSnapshot, accountIssue: 'reauth_required' };
  jest.mocked(openSystemBrowserUrl).mockClear();
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(openSystemBrowserUrl).not.toHaveBeenCalled();
  expect(getSubscriptionSheetState().open).toBe(true);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    en['account.login.reSignIn'],
  );
});

test('opens Play subscription management directly on Google Play without rendering the sheet or falling back to web', async () => {
  setupHost('google_play');
  jest.mocked(openSystemBrowserUrl).mockReset().mockResolvedValue(undefined);
  mockSnapshot = {
    ...mockSnapshot,
    apiOrigin: alipayOrigin,
    account: {
      ...mockSnapshot.account!,
      entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
    },
  };
  const root = await renderHost();
  expect(jest.mocked(openSystemBrowserUrl).mock.calls).toEqual([
    ['https://play.google.com/store/account/subscriptions'],
  ]);
  expect(getSubscriptionSheetState().open).toBe(false);
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);
});

test('closes and suppresses unsubscribed upgrade sheets on unpurchasable Google Play builds without redirecting to login', async () => {
  setupHost('google_play');
  jest.mocked(openSystemBrowserUrl).mockReset().mockResolvedValue(undefined);
  mockSnapshot = {
    ...mockSnapshot,
    billing: {
      phase: 'ready',
      data: {
        client_platform: 'android',
        distribution_channel: 'production-google-play',
        region: 'global',
        channel_status: 'recognized',
        new_purchase_available: false,
        payment_methods: [],
      },
    },
  };
  const root = await renderHost();
  expect(getSubscriptionSheetState().open).toBe(false);
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);

  mockAccount = { ...signedIn, isSignedIn: false };
  mockRouterPush.mockClear();
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(getSubscriptionSheetState().open).toBe(false);
  expect(mockRouterPush).not.toHaveBeenCalled();

  mockAccount = signedIn;
  mockSnapshot = {
    ...mockSnapshot,
    account: {
      ...mockSnapshot.account!,
      entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
    },
  };
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(jest.mocked(openSystemBrowserUrl).mock.calls).toEqual([
    ['https://play.google.com/store/account/subscriptions'],
  ]);
  expect(getSubscriptionSheetState().open).toBe(false);
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);
});

const wechatQuote = CloudWechatQuoteSchema.parse({
  first_cycle_amount_fen: 4990,
  recurring_amount_fen: 7900,
  quote_version: 'wx-quote-1',
  offer_type: 'introductory',
  agreement_documents: {
    service_terms_url: 'https://cloud.example/terms/service',
    renewal_terms_url: 'https://cloud.example/terms/renewal',
  },
  flow_id: 'c087cbbc-6d64-422b-9cf3-52089d3c1d0b',
});

const wechatPurchase = CloudWechatPurchaseSchema.parse({
  purchase_id: 'wx-purchase-1',
  plan_id: 'plus',
  first_cycle_amount_fen: 4990,
  recurring_amount_fen: 7900,
  status: 'awaiting_payment',
  params_status: 'available',
  wechat_pay_params: {
    app_id: 'wx123',
    partner_id: 'mch456',
    prepay_id: 'prepay789',
    package_value: 'Sign=WXPay',
    nonce_str: 'nonce123',
    timestamp: '1734150000',
    sign: 'sign123',
  },
  can_cancel: true,
});

function setupWechatHost({ withAlipay = false }: { withAlipay?: boolean } = {}) {
  const alipayEndpoints = setupAlipayHost({ web: false });
  const nativeWechatPay: jest.Mocked<NativeWechatPay> = {
    apiVersion: 1,
    isWechatInstalled: jest.fn().mockResolvedValue(true),
    pay: jest.fn().mockResolvedValue({ status: 'ok' }),
  };
  jest.mocked(getNativeWechatPay).mockReturnValue(nativeWechatPay);
  mockSnapshot = {
    ...mockSnapshot,
    billing: {
      phase: 'ready',
      data: {
        client_platform: 'android',
        distribution_channel: 'production-apk',
        region: 'cn',
        channel_status: 'recognized',
        new_purchase_available: true,
        payment_methods: [
          ...(withAlipay
            ? [{ method: 'alipay_app', provider: 'alipay', available_for_session: true }]
            : []),
          { method: 'wechat_app', provider: 'wechat', available_for_session: true },
        ],
      },
    },
  };
  const wechatEndpoints = {
    getWechatQuote: jest.fn().mockResolvedValue(wechatQuote),
    createWechatPurchase: jest.fn().mockResolvedValue(wechatPurchase),
    getWechatPurchase: jest.fn().mockResolvedValue(wechatPurchase),
    checkWechatPurchase: jest.fn().mockResolvedValue(wechatPurchase),
    refreshWechatPurchase: jest.fn().mockResolvedValue(wechatPurchase),
    cancelWechatPurchase: jest.fn().mockResolvedValue({ ...wechatPurchase, status: 'closed' }),
  };
  Object.assign(mockStore.cloud, wechatEndpoints);
  return { ...alipayEndpoints, ...wechatEndpoints, nativeWechatPay };
}

test('allows choosing between Alipay and WeChat Pay on Android APK and completes WeChat Pay verification', async () => {
  const { checkWechatPurchase, getAlipayQuote, getWechatQuote, nativeWechatPay } = setupWechatHost({
    withAlipay: true,
  });
  checkWechatPurchase.mockImplementationOnce(async () => {
    mockSnapshot = {
      ...mockSnapshot,
      account: {
        ...mockSnapshot.account!,
        entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
      },
    };
    return { ...wechatPurchase, status: 'paid' };
  });

  const root = await renderHost();
  const selector = root.findByProps({ testID: 'subscription-payment-method-selector' });
  expect(selector).toBeDefined();

  const alipayOption = root.findByProps({ testID: 'subscription-payment-method-alipay_app' });
  const wechatOption = root.findByProps({ testID: 'subscription-payment-method-wechat_app' });
  expect(alipayOption.props.accessibilityState.checked).toBe(true);
  expect(wechatOption.props.accessibilityState.checked).toBe(false);

  act(() => wechatOption.props.onPress());
  expect(
    root.findByProps({ testID: 'subscription-payment-method-wechat_app' }).props.accessibilityState
      .checked,
  ).toBe(true);

  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(getAlipayQuote).not.toHaveBeenCalled();
  expect(getWechatQuote).toHaveBeenCalledWith('plus', expect.any(String));
  expect(allTextStrings(root)).toContain(en['cloud.billing.channelWechatApp']);
  expect(root.findByProps({ testID: 'wechat-checkout-confirm' }).props.disabled).toBe(true);

  await act(async () =>
    root.findAllByProps({ testID: 'wechat-checkout-consent' })[0].props.onPress(),
  );
  expect(root.findByProps({ testID: 'wechat-checkout-confirm' }).props.disabled).toBe(false);

  await act(async () => root.findByProps({ testID: 'wechat-checkout-confirm' }).props.onPress());
  expect(nativeWechatPay.pay).toHaveBeenCalledWith({
    appId: 'wx123',
    partnerId: 'mch456',
    prepayId: 'prepay789',
    packageValue: 'Sign=WXPay',
    nonceStr: 'nonce123',
    timeStamp: '1734150000',
    sign: 'sign123',
  });
  expect(checkWechatPurchase).toHaveBeenCalledWith('wx-purchase-1');
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });
});

test('omits payment switcher when only WeChat Pay is available', async () => {
  const { getWechatQuote } = setupWechatHost({ withAlipay: false });
  const root = await renderHost();

  expect(root.findAllByProps({ testID: 'subscription-payment-method-selector' })).toHaveLength(0);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(getWechatQuote).toHaveBeenCalledTimes(1);
  expect(root.findByProps({ testID: 'wechat-checkout-confirm' })).toBeDefined();
});

test('suppresses WeChat Pay on Google Play even if the server lists wechat_app', async () => {
  setupHost('google_play');
  jest.mocked(getNativeWechatPay).mockReturnValue({
    apiVersion: 1,
    isWechatInstalled: jest.fn(),
    pay: jest.fn(),
  });
  mockSnapshot = {
    ...mockSnapshot,
    billing: {
      phase: 'ready',
      data: {
        client_platform: 'android',
        distribution_channel: 'production-google-play',
        region: 'cn',
        channel_status: 'recognized',
        new_purchase_available: true,
        payment_methods: [
          { method: 'wechat_app', provider: 'wechat', available_for_session: true },
        ],
      },
    },
  };
  const playRoot = await renderHost();
  expect(playRoot.findAllByProps({ testID: 'subscription-payment-method-selector' })).toHaveLength(
    0,
  );
  expect(playRoot.findAllByProps({ testID: 'wechat-checkout-confirm' })).toHaveLength(0);
});
