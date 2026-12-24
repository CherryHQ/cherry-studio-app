import { Offer } from '@cherrystudio/ui/components';
import { createInstance } from 'i18next';
import { type ComponentProps, type ReactNode, useLayoutEffect, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { AppState, type AppStateStatus, Platform, ScrollView, Text, View } from 'react-native';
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
  type CloudDefaultModelSwitch,
  type CloudState,
  type CloudStoreProvider,
  CloudWechatPurchaseSchema,
  CloudWechatQuoteSchema,
} from '@/shared/contracts/cloud';

import { getNativeStoreBilling, type StoreProductInfo } from '../../../../../modules/store-billing';
import { getNativeWechatPay, type NativeWechatPay } from '../../../../../modules/wechat-pay';
import { storeMethods, storeMocks, storeState } from '../__fixtures__/storeBillingFixtures';
import { CloudSubscriptionRoute } from '../CloudSubscriptionRoute';
import { CloudSubscriptionSheetHost } from '../CloudSubscriptionSheetHost';
import type { CloudPlanSummary, CloudSubscriptionSummary } from '../cloudSubscriptionSummary';
import { clearPersistedDomesticReturn } from '../domesticReturnTracker';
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
const mockRouterReplace = jest.fn();
const mockRouterDismissTo = jest.fn();
const mockRouterBack = jest.fn();
const mockCanGoBack = jest.fn();
const mockAccountSignIn = jest.fn<Promise<boolean>, []>(() => Promise.resolve(true));
const mockRememberAccountReturnTo = jest.fn();
const mockReportAccountError = jest.fn();
const mockRouter = {
  back: mockRouterBack,
  canGoBack: mockCanGoBack,
  dismissTo: mockRouterDismissTo,
  push: mockRouterPush,
  replace: mockRouterReplace,
  setParams: mockRouterSetParams,
};
let mockBeforeRemove: (() => void) | undefined;
const mockNavigation = {
  addListener: jest.fn((_event: string, listener: () => void) => {
    mockBeforeRemove = listener;
    return () => {
      mockBeforeRemove = undefined;
    };
  }),
  isFocused: () => mockPathname === '/subscription',
};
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
jest.mock('uniwind', () => ({ useCSSVariable: (tokens: string[]) => tokens.map(() => '#111111') }));
jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({ cloud: mockStore.cloud, state: mockSnapshot }),
}));
jest.mock('@/frontend/appShell/account', () => ({
  ...jest.requireActual('@/frontend/appShell/account/accountRoute'),
  rememberAccountReturnTo: (...args: unknown[]) => mockRememberAccountReturnTo(...args),
  useAccount: () => ({
    account: {
      signIn: () => mockAccountSignIn(),
      getState: () => mockAccount,
    },
    state: mockAccount,
  }),
  useAccountErrorReporter: () => mockReportAccountError,
}));
jest.mock('@/frontend/utils/openExternalUrl', () => ({
  openAlipayAppUrl: jest.fn(),
  openExternalUrl: jest.fn(),
  openSystemBrowserUrl: jest.fn(),
}));
jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void) =>
    jest.requireActual('react').useEffect(callback, [callback]),
  useGlobalSearchParams: () => mockGlobalSearchParams,
  useLocalSearchParams: () => mockGlobalSearchParams,
  useNavigation: () => mockNavigation,
  usePathname: () => mockPathname,
  useRouter: () => mockRouter,
  useSegments: () => mockSegments,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}));
jest.mock('@cherrystudio/app-icons/icons/x', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/check', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/chevron-left', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/lock', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/refresh-cw', () => () => null);
jest.mock('@/frontend/components/Avatar', () => ({ ModelAvatar: () => null }));
jest.mock('../subscriptionH5Config', () => ({
  ...jest.requireActual('../subscriptionH5Config'),
  resolveSubscriptionH5Url: jest.fn(() => undefined),
}));
jest.mock('@test/cherry-ui/bottom-sheet', () =>
  jest.requireActual('@test/cherry-ui').forward('BottomSheet'),
);
jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));
jest.mock('@test/cherry-ui/image', () => jest.requireActual('@test/cherry-ui').forward('Image'));
jest.mock('@test/cherry-ui/selection-indicator', () =>
  jest.requireActual('@test/cherry-ui').forward('SelectionIndicator'),
);
jest.mock('@test/cherry-ui/spinner', () =>
  jest.requireActual('@test/cherry-ui').forward('Spinner'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement, useLayoutEffect: useMockLayoutEffect } = jest.requireActual('react');
  const { Text: NativeText } = jest.requireActual('react-native');
  const ContentState = {
    Loading: (props: object) => createElement('ContentStateLoading', props),
    Error: (props: object) => createElement('ContentStateError', props),
    Empty: (props: object) => createElement('ContentStateEmpty', props),
    Icon: (props: object) => createElement('ContentStateIcon', props),
  };
  return {
    Offer: jest.requireActual('@cherrystudio/ui/components').Offer,
    Usage: jest.requireActual('@cherrystudio/ui/components').Usage,
    Tabs: jest.requireActual('@cherrystudio/ui/components').Tabs,
    Order: jest.requireActual('@cherrystudio/ui/components').Order,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    BottomSheet: ({
      children,
      closeAction,
      footer,
      onClose,
      onClosed,
      onDismissStart,
      open,
      testID,
      title,
    }: {
      children: ReactNode;
      closeAction?: { accessibilityLabel: string };
      footer?: ReactNode;
      onClose: () => void;
      onClosed?: () => void;
      onDismissStart?: () => void;
      open: boolean;
      testID?: string;
      title?: string;
    }) => {
      useMockLayoutEffect(() => {
        if (!open && !mockDeferBottomSheetClose) {
          onClosed?.();
        }
      }, [onClosed, open]);
      if (!open && !mockDeferBottomSheetClose) return null;
      return createElement(
        'BottomSheet',
        { closeAction, onClose, onClosed, onDismissStart, open, testID, title },
        title ? createElement(NativeText, { accessibilityRole: 'header' }, title) : null,
        children,
        footer,
      );
    },
    Button: Object.assign(
      ({ children, ...props }: { children: ReactNode }) => createElement('Button', props, children),
      { Label: ({ children }: { children: ReactNode }) => children },
    ),
    ContentState,
    Image: () => null,
    SelectionIndicator: () => null,
    Spinner: (props: object) => createElement('Spinner', props),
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
  includedModels: [],
  planAllowanceGroups: [
    {
      kind: 'CNY',
      scale: 60_000_000,
      hasRollingWindow: false,
      models: [
        {
          id: 'model-a',
          displayName: 'Model Alpha',
          catalogModel: CloudModelSchema.parse({ id: 'model-a' }),
          allowance: {
            allocation_id: 'money',
            measurement_kind: 'money',
            currency: 'CNY',
            limit_units: 1_000_000,
            display_limit_units: 60_000_000,
          },
          displayUnits: 60_000_000,
          ratio: 1,
        },
        { id: 'model-b', displayName: 'Model Beta' },
      ],
    },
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
  onClose: jest.fn(),
  request: null,
  summary: freeSummary,
};

let renderer: ReactTestRenderer;
let mockStore: ReturnType<typeof storeMocks>;
let mockSnapshot: CloudState;
const mockShowToast = jest.fn();
let mockDeferBottomSheetClose = false;

beforeAll(async () => {
  await i18n.init({
    lng: 'en-US',
    interpolation: { escapeValue: false },
    keySeparator: false,
    resources: { 'en-US': { translation: en }, 'zh-CN': { translation: zh } },
  });
});

beforeEach(() => {
  clearPersistedDomesticReturn();
  mockCanGoBack.mockReturnValue(true);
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
  mockRouterReplace.mockReset();
  mockRouterDismissTo.mockReset();
  mockRouterBack.mockReset();
  mockCanGoBack.mockReset();
  mockAccountSignIn.mockReset();
  mockAccountSignIn.mockResolvedValue(true);
  mockRememberAccountReturnTo.mockReset();
  mockReportAccountError.mockReset();
  mockNavigation.addListener.mockClear();
  mockRouterSetParams.mockReset();
  mockHapticsSuccess.mockReset();
  jest.mocked(getNativeWechatPay).mockReset().mockReturnValue(null);
  mockDeferBottomSheetClose = false;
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

function flattenRenderedNode(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flattenRenderedNode).join('');
  if (node && typeof node === 'object' && 'children' in node) {
    return flattenRenderedNode((node as { children?: unknown }).children);
  }
  return '';
}

function acceptAgreement(root: ReactTestRenderer['root']) {
  const checkbox = root.findByProps({ testID: 'subscription-agreement-toggle' });
  if (!checkbox.props.accessibilityState.checked) act(() => checkbox.props.onPress());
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
    children: 'Subscribe · $9.99/mo',
    shape: 'pill',
    size: 'lg',
    variant: 'default',
  });
  const texts = root.findAllByType(Text).map(({ props }) => props.children);
  expect(texts).toEqual(
    expect.arrayContaining([
      'Cherry Plus',
      en['cloud.sheet.modelColumn'],
      en['cloud.sheet.monthlyUsageLimits'],
      'Model Alpha',
      'Model Beta',
      'Up to ¥60',
      en['cloud.usage.sharedQuota'],
    ]),
  );
  expect(flattenRenderedNode(renderer.toJSON())).toContain(
    'These are the equivalent limits when using only the corresponding model for the entire month, not separate allowances for each model (billed at official rates, view).',
  );
  const headers = root.findAllByProps({ accessibilityRole: 'header' });
  expect(headers.map(({ props }) => flattenText(props.children))).toEqual(
    expect.arrayContaining([en['cloud.subscription'], 'Cherry Plus']),
  );
  expect(texts.filter((item) => item === 'Cherry Plus')).toHaveLength(1);
  expect(texts).not.toContain('$9.99/mo');
  expect(texts).toContain(en['cloud.subscription']);
  expect(texts).not.toContain(en['cloud.sheet.monthlyUsageColumn']);

  expect(primary.props.disabled).toBe(true);
  act(() => primary.props.onPress());
  expect(onPrimaryAction).not.toHaveBeenCalled();
  acceptAgreement(root);
  expect(primary.props.disabled).toBe(false);
  act(() => primary.props.onPress());
  expect(onPrimaryAction).toHaveBeenCalledWith(plusPlan);
});

test('only the agreement checkbox can enable or revoke subscription consent', () => {
  const root = renderSheet({ actionProps: { onPrimaryAction: jest.fn() } });
  const checkbox = root.findByProps({ testID: 'subscription-agreement-toggle' });
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });

  expect(checkbox.props).toMatchObject({
    accessibilityRole: 'checkbox',
    accessibilityLabel:
      'I have read and agree to the Subscription Service Agreement (including auto-renewal rules).',
    accessibilityState: { checked: false },
  });
  expect(checkbox.findAllByProps({ accessibilityRole: 'link' })).toHaveLength(0);
  act(() => checkbox.props.onPress());
  expect(primary.props.disabled).toBe(false);
  act(() => checkbox.props.onPress());
  expect(checkbox.props.accessibilityState.checked).toBe(false);
  expect(primary.props.disabled).toBe(true);
});

test('shows a rolling request window and a bar scaled to the request group', () => {
  const root = renderSheet({
    summary: {
      ...freeSummary,
      planAllowanceGroups: [
        {
          kind: 'requests',
          hasRollingWindow: true,
          scale: 1_200,
          models: [
            {
              id: 'rolling',
              displayName: 'Rolling model',
              allowance: {
                allocation_id: 'requests',
                measurement_kind: 'requests',
                limit_units: 600,
                window_type: 'rolling',
                duration_seconds: 604_800,
              },
              displayUnits: 600,
              ratio: 0.5,
            },
            {
              id: 'monthly',
              displayName: 'Monthly model',
              allowance: {
                allocation_id: 'requests',
                measurement_kind: 'requests',
                limit_units: 1_200,
              },
              displayUnits: 1_200,
              ratio: 1,
            },
          ],
        },
      ],
    },
  });
  expect(allTextStrings(root)).toEqual(
    expect.arrayContaining([
      en['cloud.sheet.singleModelUsageLimits'],
      'Rolling 7-day limit',
      '600 requests',
      en['cloud.sheet.monthlyRequestsColumn'],
      '1,200 requests',
    ]),
  );
  expect(flattenRenderedNode(renderer.toJSON())).toContain(
    'These are equivalents for using only one model in the rolling window. Shared amounts cannot be added together, and shorter limits may still apply (billed at official rates, view).',
  );
  expect(
    root
      .findAllByProps({ className: 'h-full rounded-full bg-brand' })
      .some(({ props }) => props.style?.width === '50%'),
  ).toBe(true);
});

test('highlights the highest allowance amount in brand red when tiers differ', () => {
  const moneyAllowance = freeSummary.planAllowanceGroups[0].models[0].allowance!;
  const root = renderSheet({
    summary: {
      ...freeSummary,
      planAllowanceGroups: [
        {
          kind: 'CNY',
          scale: 60_000_000,
          hasRollingWindow: false,
          models: [
            {
              id: 'top-model',
              displayName: 'Top Model',
              allowance: moneyAllowance,
              displayUnits: 60_000_000,
              ratio: 1,
            },
            {
              id: 'base-model',
              displayName: 'Base Model',
              allowance: { ...moneyAllowance, display_limit_units: 30_000_000 },
              displayUnits: 30_000_000,
              ratio: 0.5,
            },
          ],
        },
      ],
    },
  });
  const topAmount = root.findAllByType(Text).find(({ props }) => props.children === 'Up to ¥60')!;
  const baseAmount = root.findAllByType(Text).find(({ props }) => props.children === 'Up to ¥30')!;
  expect(topAmount.props.className).toContain('text-brand');
  expect(baseAmount.props.className).toContain('text-muted-foreground');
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

  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(proTab.props.accessibilityState.selected).toBe(true);
  expect(primary.props.children).toBe('Subscribe · CN¥19.99/mo');
  act(() => plusTab.props.onPress());
  expect(plusTab.props.accessibilityState.selected).toBe(true);
  expect(primary.props.children).toBe('Subscribe · $9.99/mo');

  acceptAgreement(root);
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
  acceptAgreement(root);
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

  expect(primary.props.children).toBe('Subscribe · $9.99/mo');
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
      plusPlan.display_name,
      '$9.99/mo',
      `${en['cloud.billing.managePlatformNote']} · ${en['cloud.sheet.subscriptionServiceAgreement']}`,
    ]),
  );
  expect(root.findAllByProps({ testID: 'subscription-sheet-restore' })).toHaveLength(0);

  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe('Manage subscription');
  expect(root.findAllByProps({ testID: 'subscription-agreement-toggle' })).toHaveLength(0);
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

  const links = root.findAllByType(Text).filter(({ props }) => props.accessibilityRole === 'link');
  const agreementLink = links.find(
    ({ props }) =>
      flattenText(props.children) ===
      'Subscription Service Agreement (including auto-renewal rules)',
  )!;
  act(() => agreementLink.props.onPress());
  expect(openExternalUrl).toHaveBeenCalledWith(
    'https://cherryai.com.cn/legal/cherrystudio/subscription-terms',
  );
  expect(
    root.findByProps({ testID: 'subscription-agreement-toggle' }).props.accessibilityState.checked,
  ).toBe(false);
});

test('shows the web management footnote without an external icon for an active APK subscription', () => {
  const root = renderSheet({
    summary: { ...freeSummary, isSubscribed: true, activePlan: plusPlan },
    actionProps: {
      legalFootnote: i18n.t('cloud.billing.manageWebNote'),
      onPrimaryAction: jest.fn(),
    },
  });

  expect(allTextStrings(root)).toContain(
    `${en['cloud.billing.manageWebNote']} · ${en['cloud.sheet.subscriptionServiceAgreement']}`,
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
      storeDescription: 'Play Console description',
    },
  });
  const text = root.findAllByType(Text).map(({ props }) => props.children);
  expect(text).toEqual(
    expect.arrayContaining(['Play Console description', 'Model Alpha', 'Model Beta']),
  );
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    'Subscribe · €8.49/mo',
  );
  expect(text).not.toContain('€8.49/mo');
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
  expect(allTextStrings(root)).toContain(plusPlan.display_name);
});

test('renders localized badges and plain-text highlights with a contextual subtitle or active status', () => {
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
  expect(allTextStrings(root)).toContain('Popular');
  const text = allTextStrings(root);
  expect(text).toEqual(expect.arrayContaining(['Line 1', 'Plain <b>HTML</b> literal', 'Line 6']));
  expect(text).not.toContain('For everyday use');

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
  expect(allTextStrings(lockedModelRoot)).not.toContain('For everyday use');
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
  expect(allTextStrings(longRoot)).toContain('Very long badge label over ten');

  const subscribedRoot = renderSheet({
    summary: {
      ...freeSummary,
      isSubscribed: true,
      activePlan: shortBadgePlan,
      availablePaidPlans: [shortBadgePlan],
      featuredAvailablePlan: shortBadgePlan,
    },
  });
  expect(allTextStrings(subscribedRoot)).toContain(en['cloud.sheet.activeStatus']);
  expect(allTextStrings(subscribedRoot)).not.toContain('For everyday use');
  expect(allTextStrings(subscribedRoot)).toContain('Line 1');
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

function SubscriptionHost() {
  const [, setRevision] = useState(0);
  useLayoutEffect(() => {
    let previousPath = mockPathname;
    const moveTo = (pathname: string) => {
      if (mockPathname === '/subscription') mockBeforeRemove?.();
      mockPathname = pathname;
      setRevision((revision) => revision + 1);
    };
    mockRouterPush.mockImplementation((href) => {
      if (href !== '/subscription') return;
      previousPath = mockPathname;
      moveTo('/subscription');
    });
    mockRouterBack.mockImplementation(() => moveTo(previousPath));
    mockRouterReplace.mockImplementation((href) =>
      moveTo(typeof href === 'string' ? href : href.pathname),
    );
  }, []);

  return (
    <>
      <CloudSubscriptionSheetHost />
      {mockPathname === '/subscription' ? <CloudSubscriptionRoute /> : null}
    </>
  );
}

async function renderHost() {
  await act(async () => {
    renderer = create(
      <I18nextProvider i18n={i18n}>
        <SubscriptionHost />
      </I18nextProvider>,
    );
  });
  return renderer.root;
}

test('shows one non-blocking toast when activation switches the default model', async () => {
  setupHost();
  closeSubscriptionSheet();
  let notify: ((model: CloudDefaultModelSwitch) => void) | undefined;
  const subscribeDefaultModelSwitch = (listener: typeof notify) => {
    notify = listener;
    return () => {
      notify = undefined;
    };
  };
  Object.assign(mockStore.cloud, { subscribeDefaultModelSwitch });
  const root = await renderHost();
  expect(mockShowToast).not.toHaveBeenCalled();
  act(() => notify?.({ modelId: 'paid', modelName: 'Plus Model' }));
  expect(mockShowToast).toHaveBeenCalledTimes(1);
  expect(mockShowToast).toHaveBeenCalledWith({ label: 'Switched default model to Plus Model' });
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);
});

test('pushes the subscription route once and clears the request when leaving it', async () => {
  setupHost();
  closeSubscriptionSheet();
  simulateAppReturn();
  const root = await renderHost();
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);
  const listenerRegistrations = jest.mocked(AppState.addEventListener).mock.calls.length;

  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(mockRouterPush).toHaveBeenCalledTimes(1);
  expect(mockRouterPush).toHaveBeenCalledWith('/subscription');
  expect(root.findByType(SubscriptionSheet)).toBeTruthy();
  acceptAgreement(root);
  await act(async () => openSubscriptionSheet({ source: 'usage' }));
  expect(mockRouterPush).toHaveBeenCalledTimes(1);
  expect(
    root.findAllByProps({ testID: 'subscription-agreement-toggle' })[0].props.accessibilityState
      .checked,
  ).toBe(false);

  act(() => mockRouterBack());
  expect(getSubscriptionSheetState().open).toBe(false);
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);
  expect(AppState.addEventListener).toHaveBeenCalledTimes(listenerRegistrations);
});

test('replaces a direct entry without an active request when there is no back history', async () => {
  setupHost();
  closeSubscriptionSheet();
  mockCanGoBack.mockReturnValue(false);
  mockPathname = '/subscription';
  await renderHost();
  expect(mockRouterReplace).toHaveBeenCalledWith('/');
  expect(getSubscriptionSheetState().open).toBe(false);
});

async function updateHost() {
  await act(async () =>
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <SubscriptionHost />
      </I18nextProvider>,
    ),
  );
}

test('switches an open page to guest preview on sign-out without auto-opening login', async () => {
  setupHost();
  const root = await renderHost();
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(1);

  mockAccount = { ...signedIn, isSignedIn: false };
  mockSnapshot = { ...mockSnapshot, phase: 'signed_out', guestCatalog: 'ready', account: null };
  await updateHost();

  expect(getSubscriptionSheetState().open).toBe(true);
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(1);
  expect(mockRouterBack).not.toHaveBeenCalled();
  expect(mockRouterPush).toHaveBeenCalledTimes(1);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    'Subscribe to Cherry Plus',
  );
});

test('loads localized App Store prices while signed out without flashing backend pricing', async () => {
  setupHost('app_store');
  mockAccount = { ...signedIn, isSignedIn: false };
  mockSnapshot = {
    ...mockSnapshot,
    phase: 'signed_out',
    guestCatalog: 'ready',
    account: null,
    billing: undefined,
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [
        {
          ...plusPlan,
          app_store_product_ids: ['plus.month', 'plus.fallback'],
        },
        {
          ...proPlan,
          app_store_product_ids: ['pro.month'],
        },
      ],
      entitlements: [],
    },
  };
  const prices = Promise.withResolvers<StoreProductInfo[]>();
  mockStore.native.getProducts.mockReturnValueOnce(prices.promise);

  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.loading).toBe(true);
  expect(primary.props.disabled).toBe(true);
  expect(primary.props.children).toBe('Subscribe to Cherry Plus');
  expect(allTextStrings(root)).not.toContain('$9.99/mo');
  expect(mockStore.native.getProducts).toHaveBeenCalledWith([
    { productId: 'plus.month' },
    { productId: 'plus.fallback' },
    { productId: 'pro.month' },
  ]);

  await act(async () =>
    prices.resolve([
      {
        productId: 'plus.month',
        displayPrice: '¥18',
        billingPeriod: 'P1M',
        description: 'Monthly Cherry Plus membership',
      },
      {
        productId: 'pro.month',
        displayPrice: '¥68',
        billingPeriod: 'P1M',
      },
    ]),
  );

  expect(primary.props).toMatchObject({
    loading: false,
    disabled: false,
    children: 'Subscribe · ¥18/mo',
  });
  expect(allTextStrings(root)).toContain('Monthly Cherry Plus membership');
  expect(root.findAllByProps({ testID: 'subscription-agreement-toggle' })).toHaveLength(0);

  // Reopening while signed out reuses the cached guest StoreKit prices within TTL.
  act(closeSubscriptionSheet);
  await act(async () => openSubscriptionSheet({ source: 'usage' }));
  expect(mockStore.native.getProducts).toHaveBeenCalledTimes(1);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    'Subscribe · ¥18/mo',
  );

  // Clicking primary starts in-place system sign-in without leaving /subscription, then switches to account mappings.
  mockRouterPush.mockClear();
  mockStore.native.getProducts.mockResolvedValueOnce([
    { productId: 'store-plus', displayPrice: '8,49 €', billingPeriod: 'P1M' },
  ]);
  await act(async () => {
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress();
  });
  expect(mockAccountSignIn).toHaveBeenCalledTimes(1);
  expect(mockRouterReplace).not.toHaveBeenCalled();
  expect(mockRouterPush).not.toHaveBeenCalled();
  expect(getSubscriptionSheetState().open).toBe(true);

  mockAccount = signedIn;
  mockSnapshot = {
    ...storeState(),
    distributionChannel: 'production-ios',
    billing: storeMethods('app_store'),
    phase: 'ready',
    plans: mockSnapshot.plans,
  };
  await updateHost();

  expect(mockStore.native.getProducts).toHaveBeenCalledTimes(2);
  expect(mockStore.native.getProducts).toHaveBeenLastCalledWith([{ productId: 'store-plus' }]);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    'Subscribe · 8,49 €/mo',
  );
});

test('omits backend price and retries on foreground when signed-out App Store query fails', async () => {
  setupHost('app_store');
  const returnToApp = simulateAppReturn();
  mockAccount = { ...signedIn, isSignedIn: false };
  mockSnapshot = {
    ...mockSnapshot,
    phase: 'signed_out',
    guestCatalog: 'ready',
    account: null,
    billing: undefined,
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [{ ...plusPlan, app_store_product_ids: ['plus.month'] }],
      entitlements: [],
    },
  };
  mockStore.native.getProducts
    .mockRejectedValueOnce(new Error('StoreKit unavailable'))
    .mockResolvedValueOnce([
      { productId: 'plus.month', displayPrice: '$7.99', billingPeriod: 'P1M' },
    ]);

  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props).toMatchObject({
    loading: false,
    disabled: false,
    children: 'Subscribe to Cherry Plus',
  });
  expect(allTextStrings(root)).not.toContain('$9.99/mo');

  await act(async () => returnToApp());
  expect(mockStore.native.getProducts).toHaveBeenCalledTimes(2);
  expect(primary.props.children).toBe('Subscribe · $7.99/mo');
});

test('shows loading when reopening signed-out App Store view after an empty response and retries on foreground', async () => {
  setupHost('app_store');
  const returnToApp = simulateAppReturn();
  mockAccount = { ...signedIn, isSignedIn: false };
  mockSnapshot = {
    ...mockSnapshot,
    phase: 'signed_out',
    guestCatalog: 'ready',
    account: null,
    billing: undefined,
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [{ ...plusPlan, app_store_product_ids: ['plus.month'] }],
      entitlements: [],
    },
  };
  const retryPrices = Promise.withResolvers<StoreProductInfo[]>();
  mockStore.native.getProducts.mockResolvedValueOnce([]).mockReturnValueOnce(retryPrices.promise);

  const root = await renderHost();
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props).toMatchObject({
    loading: false,
    disabled: false,
    children: 'Subscribe to Cherry Plus',
  });
  expect(allTextStrings(root)).not.toContain('$9.99/mo');

  // Returning to foreground retries even when the prior StoreKit query returned [].
  await act(async () => returnToApp());
  expect(mockStore.native.getProducts).toHaveBeenCalledTimes(2);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props).toMatchObject({
    loading: true,
    disabled: true,
  });

  await act(async () => retryPrices.resolve([]));
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props).toMatchObject({
    loading: false,
    disabled: false,
    children: 'Subscribe to Cherry Plus',
  });

  // Closing and reopening shows loading while re-querying instead of skipping loading on stale empty cache.
  const reopenPrices = Promise.withResolvers<StoreProductInfo[]>();
  mockStore.native.getProducts.mockReturnValueOnce(reopenPrices.promise);
  act(closeSubscriptionSheet);
  await act(async () => openSubscriptionSheet({ source: 'usage' }));
  expect(mockStore.native.getProducts).toHaveBeenCalledTimes(3);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props).toMatchObject({
    loading: true,
    disabled: true,
    children: 'Subscribe to Cherry Plus',
  });
  expect(allTextStrings(root)).not.toContain('$9.99/mo');

  await act(async () =>
    reopenPrices.resolve([{ productId: 'plus.month', displayPrice: '¥18', billingPeriod: 'P1M' }]),
  );
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props).toMatchObject({
    loading: false,
    disabled: false,
    children: 'Subscribe · ¥18/mo',
  });
});

test('retains loaded store prices across dismissal and refetches for a different account', async () => {
  setupHost();
  mockStore.native.getProducts.mockResolvedValueOnce([localPrice]);
  const root = await renderHost();
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    `Subscribe · ${localPrice.displayPrice}`,
  );

  act(closeSubscriptionSheet);
  await act(async () => openSubscriptionSheet({ source: 'usage' }));
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    `Subscribe · ${localPrice.displayPrice}`,
  );
  expect(mockStore.native.getProducts).toHaveBeenCalledTimes(1);

  mockSnapshot = { ...mockSnapshot, account: storeState('other').account };
  await updateHost();
  expect(mockStore.native.getProducts).toHaveBeenCalledTimes(2);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    'Subscribe to Cherry Plus',
  );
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
    expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
      `Subscribe · ${localPrice.displayPrice}`,
    );

    act(closeSubscriptionSheet);
    if (cacheState === 'stale') clock.mockReturnValue(now + 60_000);
    await act(async () => openSubscriptionSheet({ source: 'usage' }));
    expect(mockStore.native.getProducts).toHaveBeenCalledTimes(2);
    expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
      `Subscribe · ${localPrice.displayPrice}`,
    );
    expect(allTextStrings(root)).not.toContain(en['cloud.billing.loadingStoreProducts']);

    await act(async () => prices.resolve([{ ...localPrice, displayPrice: '9,49 €' }]));
    expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
      'Subscribe · 9,49 €',
    );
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
  expect(primary.props).toMatchObject({ disabled: true, children: 'Subscribe · 8,49 €' });
  acceptAgreement(root);
  expect(primary.props.disabled).toBe(false);
  expect(primary.props.icon).toBeUndefined();
  const labels = root.findAllByType(Text).map(({ props }) => props.children);
  expect(labels).not.toContain('8,49 €');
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
    expect(primary.props).toMatchObject({
      children: `Subscribe · ${localPrice.displayPrice}`,
      disabled: true,
    });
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
  await act(async () => previousPrices.resolve([localPrice]));
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(mockStore.native.getProducts).toHaveBeenCalledTimes(2);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.disabled).toBe(true);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    'Subscribe to Cherry Plus',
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
    acceptAgreement(root);
    await act(async () => primary.props.onPress());
    if (toast) expect(mockShowToast).toHaveBeenCalledWith(toast);
    else expect(mockShowToast).not.toHaveBeenCalled();
  },
);

test('binds the Play purchase to the plan that supplied its offer token', async () => {
  setupHost('google_play');
  mockStore.native.getProducts.mockResolvedValueOnce([
    { ...localPrice, basePlanId: 'monthly', offerToken: 'plus-offer' },
  ]);
  const root = await renderHost();
  const { actionProps, selectedPlanId } = root.findByType(SubscriptionSheet).props;
  expect(selectedPlanId).toBe('plus');
  await act(async () => {
    actionProps.onPrimaryAction(proPlan);
  });
  expect(mockStore.native.purchase).toHaveBeenCalledWith(
    expect.objectContaining({ productId: 'store-plus', offerToken: 'plus-offer' }),
  );
});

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
  expect(labels).toContain('Play Store monthly tier');
  expect(labels).not.toContain('99,90 €');
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    'Subscribe · 8,49 €/mo',
  );
  expect(mockStore.native.getProducts).toHaveBeenCalledWith([
    { productId: 'store-plus', basePlanId: 'monthly' },
  ]);

  acceptAgreement(root);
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
  expect(primary.props.children).toBe('Subscribe · ¥19.90/mo');
  expect(allTextStrings(root)).toEqual(
    expect.arrayContaining([
      en['cloud.sheet.restorePurchases'],
      'Subscription Service Agreement (including auto-renewal rules)',
    ]),
  );

  acceptAgreement(root);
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
  expect(mockRouterPush).toHaveBeenCalledTimes(1);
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
  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await updateHost();

  expect(showManageSubscriptions).not.toHaveBeenCalled();
  expect(openSystemBrowserUrl).not.toHaveBeenCalled();
  expect(getSubscriptionSheetState().open).toBe(true);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    en['cloud.sheet.manageSubscription'],
  );

  act(closeSubscriptionSheet);
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(showManageSubscriptions).toHaveBeenCalledTimes(1);
  expect(getSubscriptionSheetState().open).toBe(false);
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);
});

test('opens /subscription directly while signed out, signs in in place, and waits for billing sync', async () => {
  setupHost('google_play');
  mockAccount = { ...signedIn, isSignedIn: false };
  mockSnapshot = {
    ...mockSnapshot,
    phase: 'signed_out',
    guestCatalog: 'ready',
    account: null,
  };

  const root = await renderHost();
  expect(getSubscriptionSheetState()).toEqual({ open: true, request: { source: 'settings' } });
  expect(mockRouterPush).toHaveBeenCalledWith('/subscription');
  expect(root.findByType(SubscriptionSheet)).toBeTruthy();

  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe('Subscribe · $9.99/mo');
  expect(primary.props.disabled).toBe(false);
  expect(root.findAllByProps({ testID: 'subscription-agreement-toggle' })).toHaveLength(0);

  mockRouterPush.mockClear();
  mockStore.native.getProducts.mockResolvedValue([
    {
      productId: 'store-plus',
      basePlanId: 'monthly',
      displayPrice: '$9.99',
      billingPeriod: 'P1M',
    },
  ]);
  await act(async () => {
    primary.props.onPress();
  });

  expect(mockAccountSignIn).toHaveBeenCalledTimes(1);
  expect(mockRouterReplace).not.toHaveBeenCalled();
  expect(mockRouterPush).not.toHaveBeenCalled();
  expect(mockRememberAccountReturnTo).toHaveBeenCalledWith(
    expect.stringMatching(/^\/subscription\?subscriptionReturn=/),
  );
  expect(getSubscriptionSheetState().open).toBe(true);

  // While billing is still idle after sign-in, Google Play must keep the sheet open and loading.
  mockAccount = signedIn;
  mockSnapshot = {
    ...storeState(),
    distributionChannel: 'production-google-play',
    billing: { phase: 'idle' },
    phase: 'ready',
    plans: mockSnapshot.plans,
  };
  await updateHost();
  expect(getSubscriptionSheetState().open).toBe(true);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.loading).toBe(true);

  // Once billing & plans settle, syncing finishes and agreement is shown for purchase.
  mockSnapshot = {
    ...mockSnapshot,
    billing: storeMethods('google_play'),
  };
  await updateHost();
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.loading).toBe(false);
  expect(root.findByProps({ testID: 'subscription-agreement-toggle' })).toBeTruthy();
});

test('re-sign-in runs in place without leaving /subscription', async () => {
  setupHost();
  mockSnapshot = { ...mockSnapshot, phase: 'error', accountIssue: 'reauth_required' };
  const request = { source: 'usage', planId: 'plus', modelId: 'target' } as const;
  openSubscriptionSheet(request);
  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe(en['account.login.reSignIn']);
  await act(async () => {
    primary.props.onPress();
  });
  expect(mockAccountSignIn).toHaveBeenCalledTimes(1);
  expect(mockRouterReplace).not.toHaveBeenCalled();
  expect(getSubscriptionSheetState()).toEqual({ open: true, request });

  mockSnapshot = { ...mockSnapshot, phase: 'ready', accountIssue: undefined };
  await updateHost();
  expect(getSubscriptionSheetState()).toEqual({ open: true, request });
});

test('keeps /subscription mounted with the selected plan when sign-in is cancelled', async () => {
  setupHost('google_play');
  mockAccount = { ...signedIn, isSignedIn: false };
  mockAccountSignIn.mockResolvedValueOnce(false);
  mockSnapshot = { ...mockSnapshot, phase: 'signed_out', guestCatalog: 'ready', account: null };
  openSubscriptionSheet({ source: 'settings', planId: 'pro' });

  const root = await renderHost();
  await act(async () => {
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress();
  });

  expect(mockAccountSignIn).toHaveBeenCalledTimes(1);
  expect(getSubscriptionSheetState()).toEqual({
    open: true,
    request: { source: 'settings', planId: 'pro' },
  });
});

test('recovers /subscription after Android cold-start callback even when billing is still idle', async () => {
  setupHost('google_play');
  mockAccount = { ...signedIn, isSignedIn: false };
  mockSnapshot = {
    ...mockSnapshot,
    phase: 'signed_out',
    guestCatalog: 'ready',
    account: null,
  };
  const returnHref = subscriptionSheetStore.rememberSubscriptionLoginReturn('/subscription', {
    source: 'model_picker',
    planId: 'pro',
  });
  const token = new URLSearchParams(returnHref.split('?')[1]).get('subscriptionReturn')!;
  closeSubscriptionSheet();

  mockAccount = signedIn;
  mockPathname = '/subscription';
  mockGlobalSearchParams = { subscriptionReturn: token };
  mockSnapshot = {
    ...storeState(),
    distributionChannel: 'production-google-play',
    billing: { phase: 'idle' },
    phase: 'ready',
    plans: mockSnapshot.plans,
  };

  await renderHost();

  expect(mockRouterBack).not.toHaveBeenCalled();
  expect(mockRouterSetParams).toHaveBeenCalledWith({ subscriptionReturn: undefined });
  expect(getSubscriptionSheetState()).toEqual({
    open: true,
    request: { source: 'model_picker', planId: 'pro' },
  });
});

test('does not auto-open manage when cold-start sign-in lands on an already-subscribed account', async () => {
  setupHost('google_play');
  const returnHref = subscriptionSheetStore.rememberSubscriptionLoginReturn('/subscription', {
    source: 'settings',
  });
  const token = new URLSearchParams(returnHref.split('?')[1]).get('subscriptionReturn')!;
  closeSubscriptionSheet();

  mockAccount = signedIn;
  mockPathname = '/subscription';
  mockGlobalSearchParams = { subscriptionReturn: token };
  mockSnapshot = {
    ...storeState(),
    phase: 'ready',
    account: {
      ...storeState().account!,
      entitlements: [{ plan_id: 'plus', is_free: false, status: 'active', model_ids: [] }],
    },
    plans: mockSnapshot.plans,
  };

  await renderHost();
  expect(getSubscriptionSheetState().open).toBe(true);
  expect(mockRouterPush).not.toHaveBeenCalledWith('/settings/usage');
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
  expect(primary.props.children).toBe('Subscribe · $9.99/mo');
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
  expect(primary.props.children).toBe('Subscribe · $9.99/mo');
  expect(root.findByProps({ testID: 'subscription-page-close' })).toBeDefined();
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  acceptAgreement(root);
  await act(async () => primary.props.onPress());
  const checkoutSheet = root.findByProps({ testID: 'alipay-checkout-sheet' });
  expect(checkoutSheet.findByType('BottomSheet').props).toMatchObject({
    open: true,
    title: en['cloud.billing.channelAlipayApp'],
    closeAction: { accessibilityLabel: en['common.close'] },
  });
  expect(checkoutSheet.findAllByProps({ testID: 'alipay-checkout-back' })).toHaveLength(0);
  expect(checkoutSheet.findAllByProps({ testID: 'subscription-sheet-secondary-cta' })).toHaveLength(
    0,
  );
  expect(allTextStrings(checkoutSheet)).not.toContain(en['cloud.billing.subscribeWeb']);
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

  acceptAgreement(root);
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

  acceptAgreement(root);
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

  // Dismissing the Alipay sheet mid-check hides the sheet without cancelling or duplicating the single HTTP check.
  await act(async () => root.findByProps({ testID: 'alipay-checkout-sheet' }).props.onClose());
  expect(root.findAllByProps({ testID: 'alipay-checkout-awaiting-status' })).toHaveLength(0);
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  expect(root.findByProps({ testID: 'subscription-page-close' })).toBeDefined();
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

  acceptAgreement(root);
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

  // Dismiss the covering checkout sheet first (Offer is inert underneath), then close the page.
  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onDismissStart(),
  );
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  await act(async () => root.findByProps({ testID: 'subscription-page-close' }).props.onPress());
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
  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());

  // Dismiss the covering checkout sheet first (Offer is inert underneath), then close the page.
  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onDismissStart(),
  );
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  await act(async () => root.findByProps({ testID: 'subscription-page-close' }).props.onPress());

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

    acceptAgreement(root);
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

  acceptAgreement(root);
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
  acceptAgreement(root);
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

  acceptAgreement(root);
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

  await act(async () => root.findByProps({ testID: 'alipay-checkout-sheet' }).props.onClose());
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
  acceptAgreement(root);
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

  acceptAgreement(root);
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

  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledWith('unknown-recoverable');
  expect(root.findByProps({ testID: 'alipay-checkout-confirm' }).props.disabled).toBe(true);

  await act(async () => root.findByProps({ testID: 'alipay-checkout-sheet' }).props.onClose());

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

  acceptAgreement(root);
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

    acceptAgreement(root);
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
      expect(primary.props.children).toBe('Subscribe · $9.99/mo');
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

  acceptAgreement(root);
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

  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(allTextStrings(root)).toContain(en['cloud.alipay.loadingQuote']);

  // Dismiss the checkout sheet while quoting -> aborts and returns to normal sheet cleanly.
  await act(async () => root.findByProps({ testID: 'alipay-checkout-sheet' }).props.onClose());
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.disabled).toBe(false);
  await act(async () => pendingQuote.resolve(alipayQuote));
  expect(root.findAllByProps({ testID: 'alipay-checkout-confirm' })).toHaveLength(0);

  // Start quoting again, close the sheet while loading, and reopen: normal sheet appears cleanly.
  const secondQuote = Promise.withResolvers<typeof alipayQuote>();
  cloud.getAlipayQuote.mockReturnValueOnce(secondQuote.promise);
  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(allTextStrings(root)).toContain(en['cloud.alipay.loadingQuote']);
  await act(async () => closeSubscriptionSheet());
  await act(async () => secondQuote.resolve(alipayQuote));

  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(root.findAllByProps({ testID: 'alipay-checkout-confirm' })).toHaveLength(0);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    'Subscribe · $9.99/mo',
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

test('closes and suppresses unsubscribed upgrade sheets on unpurchasable APK builds', async () => {
  setupAlipayHost();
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
  const root = await renderHost();
  expect(getSubscriptionSheetState().open).toBe(false);
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);
});

test.each([
  {
    name: 'CNY',
    currency: 'CNY' as const,
    expectedUrl: 'https://cherryai.com.cn/subscription#plus-rates-title',
  },
  {
    name: 'USD',
    currency: 'USD' as const,
    expectedUrl: 'https://cherryai.com/subscription/usage',
  },
])(
  'renders quota calculation details link for $name plan and opens $expectedUrl',
  async ({ currency, expectedUrl }) => {
    jest.mocked(openExternalUrl).mockClear();
    const root = renderSheet({
      summary: {
        ...freeSummary,
        planAllowanceGroups: [
          {
            kind: currency,
            scale: 30_000_000,
            hasRollingWindow: currency === 'USD',
            models: [
              {
                id: 'model-a',
                displayName: 'Model Alpha',
                allowance: {
                  allocation_id: 'pool-a',
                  measurement_kind: 'money',
                  currency,
                  limit_units: 30_000_000,
                  display_limit_units: 30_000_000,
                  ...(currency === 'USD'
                    ? { window_type: 'rolling' as const, duration_seconds: 30 * 86_400 }
                    : {}),
                },
                displayUnits: 30_000_000,
                ratio: 1,
              },
            ],
          },
        ],
      },
    });
    const link = root.findByProps({ testID: 'subscription-quota-details-link' });
    await act(async () => link.props.onPress());
    expect(jest.mocked(openExternalUrl)).toHaveBeenCalledWith(expectedUrl);
  },
);

test('opens the global subscription service agreement when resolved to the global site', () => {
  jest.mocked(openExternalUrl).mockClear();
  const root = renderSheet({
    actionProps: {
      region: 'global',
      storeChannel: 'app_store',
      priceOverrideLabel: '$9.99/mo',
      onPrimaryAction: jest.fn(),
    },
  });

  const links = root.findAllByType(Text).filter(({ props }) => props.accessibilityRole === 'link');
  const agreementLink = links.find(
    ({ props }) =>
      flattenText(props.children) ===
      'Subscription Service Agreement (including auto-renewal rules)',
  )!;
  act(() => agreementLink.props.onPress());
  expect(openExternalUrl).toHaveBeenCalledWith(
    'https://cherryai.com/legal/flash/subscription-terms',
  );
});

test('aborts in-flight Alipay purchase launch immediately when checkout sheet dismissal starts before settlement', async () => {
  mockDeferBottomSheetClose = true;
  const cloud = setupAlipayHost({ web: true });
  const pendingPurchase = Promise.withResolvers<typeof alipayPurchase>();
  cloud.createAlipayPurchase.mockReturnValueOnce(pendingPurchase.promise);
  const root = await renderHost();

  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());

  const bottomSheet = root
    .findByProps({ testID: 'alipay-checkout-sheet' })
    .findByType('BottomSheet');
  expect(bottomSheet.props.open).toBe(true);

  // User starts closing while createAlipayPurchase is still in flight; onSettle/onClosed has not fired yet.
  await act(async () => bottomSheet.props.onDismissStart());
  const closingSheet = root
    .findByProps({ testID: 'alipay-checkout-sheet' })
    .findByType('BottomSheet');
  expect(closingSheet.props.open).toBe(false);

  // Even if createAlipayPurchase resolves before the sheet finishes its exit animation, Alipay must never open.
  await act(async () => pendingPurchase.resolve(alipayPurchase));
  expect(openAlipayAppUrl).not.toHaveBeenCalled();

  await act(async () => closingSheet.props.onClosed());
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
});

test('marks underlying Offer inert while checkout sheet is open and closing, and restores interactivity after onClosed', async () => {
  mockDeferBottomSheetClose = true;
  setupAlipayHost({ web: true });
  const root = await renderHost();

  const offerRootView = () => root.findByType(Offer).findAllByType(View)[0];
  expect(offerRootView().props).toMatchObject({
    accessibilityElementsHidden: false,
    importantForAccessibility: 'auto',
    pointerEvents: 'auto',
  });

  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(offerRootView().props).toMatchObject({
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants',
    pointerEvents: 'none',
  });

  // Dismissal started -> Offer stays inert until the exit animation settles via onClosed.
  const bottomSheet = root
    .findByProps({ testID: 'alipay-checkout-sheet' })
    .findByType('BottomSheet');
  await act(async () => bottomSheet.props.onDismissStart());
  expect(
    root.findByProps({ testID: 'alipay-checkout-sheet' }).findByType('BottomSheet').props.open,
  ).toBe(false);
  expect(offerRootView().props).toMatchObject({
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants',
    pointerEvents: 'none',
  });

  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onClosed(),
  );
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  expect(offerRootView().props).toMatchObject({
    accessibilityElementsHidden: false,
    importantForAccessibility: 'auto',
    pointerEvents: 'auto',
  });
});

test('animates checkout sheet closed on programmatic outcomes, handles same-tick settlement, and clears immediately on reauth_required', async () => {
  mockDeferBottomSheetClose = true;
  setupAlipayHost({ web: true });
  jest.mocked(openAlipayAppUrl).mockResolvedValueOnce('unavailable');
  const root = await renderHost();
  const offerRootView = () => root.findByType(Offer).findAllByType(View)[0];

  // 1. Programmatic close (Alipay unavailable) keeps the sheet mounted with open=false until onClosed.
  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());

  const closingSheet = root
    .findByProps({ testID: 'alipay-checkout-sheet' })
    .findByType('BottomSheet');
  expect(closingSheet.props.open).toBe(false);
  expect(allTextStrings(closingSheet)).toContain(en['cloud.billing.channelAlipayApp']);
  expect(offerRootView().props.pointerEvents).toBe('none');

  await act(async () => closingSheet.props.onClosed());
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  expect(offerRootView().props.pointerEvents).toBe('auto');

  // 2. Same-tick gesture dismissal + settlement never strands the closing sheet or inert state.
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  const fastSheet = root.findByProps({ testID: 'alipay-checkout-sheet' }).findByType('BottomSheet');
  await act(async () => {
    fastSheet.props.onDismissStart();
    fastSheet.props.onClose();
    fastSheet.props.onClosed();
  });
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  expect(offerRootView().props.pointerEvents).toBe('auto');

  // 3. reauth_required immediately drops retained order content and restores Offer interactivity.
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(
    root.findByProps({ testID: 'alipay-checkout-sheet' }).findByType('BottomSheet').props.open,
  ).toBe(true);
  mockSnapshot = { ...mockSnapshot, accountIssue: 'reauth_required' };
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  expect(offerRootView().props).toMatchObject({
    accessibilityElementsHidden: false,
    importantForAccessibility: 'auto',
    pointerEvents: 'auto',
  });
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    en['account.login.reSignIn'],
  );
});

test('immediately clears closing checkout snapshot when signed out, switched to another account, or switched to another origin under the same request', async () => {
  mockDeferBottomSheetClose = true;
  setupAlipayHost({ web: true });
  const root = await renderHost();
  const offerRootView = () => root.findByType(Offer).findAllByType(View)[0];

  async function openQuote() {
    acceptAgreement(root);
    await act(async () =>
      root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
    );
    expect(
      root.findByProps({ testID: 'alipay-checkout-sheet' }).findByType('BottomSheet').props.open,
    ).toBe(true);
    expect(offerRootView().props.pointerEvents).toBe('none');
  }

  const rerenderHost = () =>
    act(async () =>
      renderer.update(
        <I18nextProvider i18n={i18n}>
          <SubscriptionHost />
        </I18nextProvider>,
      ),
    );

  // 1. Signing out under the same request drops the sheet immediately (guest branch does not set requiresSignIn).
  await openQuote();
  mockAccount = { ...signedIn, isSignedIn: false };
  await rerenderHost();
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  expect(offerRootView().props.pointerEvents).toBe('auto');

  // 2. Switching accounts under the same request drops the previous account's checkout snapshot immediately.
  mockAccount = signedIn;
  await rerenderHost();
  await openQuote();
  mockSnapshot = {
    ...mockSnapshot,
    account: {
      ...mockSnapshot.account!,
      account: { ...mockSnapshot.account!.account, id: 'acc-2' },
    },
  };
  await rerenderHost();
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  expect(offerRootView().props.pointerEvents).toBe('auto');

  // 3. Switching apiOrigin under the same request also drops the checkout snapshot immediately.
  await openQuote();
  mockSnapshot = { ...mockSnapshot, apiOrigin: 'https://cloud-alt.cherryai.com.cn' };
  await rerenderHost();
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  expect(offerRootView().props.pointerEvents).toBe('auto');
});

test('supports function-form actionProps with fresh checkoutPanel objects and invokes onDismiss at most once per close', () => {
  mockDeferBottomSheetClose = true;
  const onDismiss = jest.fn();
  let checkoutVisible = true;
  const buildActionProps = (plan: CloudPlanSummary | undefined) => ({
    checkoutScopeKey: 'scope-1',
    checkoutPanel: checkoutVisible
      ? {
          title: 'Alipay',
          onDismiss: () => {
            onDismiss();
            checkoutVisible = false;
          },
          body: <Text>{plan?.display_name}</Text>,
        }
      : undefined,
  });

  const root = renderSheet({ actionProps: buildActionProps });
  const bottomSheet = root
    .findByProps({ testID: 'alipay-checkout-sheet' })
    .findByType('BottomSheet');
  expect(bottomSheet.props.open).toBe(true);
  expect(allTextStrings(bottomSheet)).toContain('Cherry Plus');

  // Same-tick onDismissStart + onClose + onClosed invokes onDismiss once and settles cleanly.
  act(() => {
    bottomSheet.props.onDismissStart();
    bottomSheet.props.onClose();
    bottomSheet.props.onClosed();
  });
  expect(onDismiss).toHaveBeenCalledTimes(1);

  act(() => renderer.update(sheet({ actionProps: (plan) => buildActionProps(plan) })));
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
});

test('preserves pending return tracking when checkout sheet is dismissed while openAlipayAppUrl is still in flight, and cleans up if launch is unavailable', async () => {
  const cloud = setupAlipayHost({ web: true });
  const returnToApp = simulateAppReturn();
  const pendingLaunch = Promise.withResolvers<'opened' | 'unavailable'>();
  jest.mocked(openAlipayAppUrl).mockReturnValueOnce(pendingLaunch.promise);
  const root = await renderHost();

  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  expect(openAlipayAppUrl).toHaveBeenCalledTimes(1);

  // Dismiss checkout sheet BEFORE openAlipayAppUrl resolves.
  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onDismissStart(),
  );
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);

  // Alipay launches successfully afterwards -> return tracker remains intact for genuine foreground return.
  await act(async () => pendingLaunch.resolve('opened'));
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
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledWith(alipayPurchase.purchase_id);
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });

  // If openAlipayAppUrl resolves 'unavailable' after dismissal, tracker is cleared and toast is shown.
  mockShowToast.mockReset();
  cloud.checkAlipayPurchase.mockClear();
  mockSnapshot = {
    ...mockSnapshot,
    account: { ...mockSnapshot.account!, entitlements: [] },
  };
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  const unavailableLaunch = Promise.withResolvers<'opened' | 'unavailable'>();
  jest.mocked(openAlipayAppUrl).mockReturnValueOnce(unavailableLaunch.promise);
  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onDismissStart(),
  );
  await act(async () => unavailableLaunch.resolve('unavailable'));
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.alipay.appUnavailable'],
    variant: 'danger',
  });
  await act(async () => returnToApp());
  expect(cloud.checkAlipayPurchase).not.toHaveBeenCalled();

  // If openAlipayAppUrl rejects after dismissal, show failure toast, clear tracker, and never reopen the quote sheet.
  mockShowToast.mockReset();
  const rejectedLaunch = Promise.withResolvers<'opened' | 'unavailable'>();
  jest.mocked(openAlipayAppUrl).mockReturnValueOnce(rejectedLaunch.promise);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onDismissStart(),
  );
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  await act(async () => rejectedLaunch.reject(new Error('Could not launch Alipay')));
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.checkoutFailed'],
    variant: 'danger',
  });
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
  await act(async () => returnToApp());
  expect(cloud.checkAlipayPurchase).not.toHaveBeenCalled();
});

test('cancels in-flight reopen lookup when checkout sheet is dismissed while keeping original waiting return tracked', async () => {
  const cloud = setupAlipayHost({ web: true });
  const returnToApp = simulateAppReturn();
  const root = await renderHost();

  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  expect(openAlipayAppUrl).toHaveBeenCalledTimes(1);

  // Start reopening Alipay, then dismiss BEFORE getAlipayPurchase resolves.
  const pendingLookup = Promise.withResolvers<typeof alipayPurchase>();
  cloud.getAlipayPurchase.mockReturnValueOnce(pendingLookup.promise);
  await act(async () => root.findByProps({ testID: 'alipay-checkout-reopen' }).props.onPress());
  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onDismissStart(),
  );
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);

  // Resolving the aborted reopen lookup must NOT relaunch Alipay or reopen the sheet.
  await act(async () => pendingLookup.resolve(alipayPurchase));
  expect(openAlipayAppUrl).toHaveBeenCalledTimes(1);
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);

  // Genuine foreground return still checks the original waiting order.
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
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledWith(alipayPurchase.purchase_id);
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });
});

test('marks primary subscribe CTA busy and blocks hidden quote starts while background Alipay return check is running', async () => {
  const cloud = setupAlipayHost({ web: true });
  const root = await renderHost();

  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  expect(cloud.getAlipayQuote).toHaveBeenCalledTimes(1);

  const pendingCheck = Promise.withResolvers<typeof alipayPurchase>();
  cloud.checkAlipayPurchase.mockReturnValueOnce(pendingCheck.promise);
  await act(async () =>
    root.findByProps({ testID: 'alipay-checkout-check-status' }).props.onPress(),
  );
  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onDismissStart(),
  );
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);

  // While background check is running, Subscribe shows busy/disabled and does not start an invisible quote.
  const primaryWhileChecking = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primaryWhileChecking.props).toMatchObject({ disabled: true, loading: true });
  await act(async () => primaryWhileChecking.props.onPress());
  expect(cloud.getAlipayQuote).toHaveBeenCalledTimes(1);

  // Once the background check finishes without payment, Subscribe is enabled again and opens a fresh quote cleanly.
  await act(async () => pendingCheck.resolve({ ...alipayPurchase, status: 'closed' }));
  const primaryAfterCheck = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primaryAfterCheck.props).toMatchObject({ disabled: false, loading: false });
  await act(async () => primaryAfterCheck.props.onPress());
  expect(cloud.getAlipayQuote).toHaveBeenCalledTimes(2);
  expect(
    root.findByProps({ testID: 'alipay-checkout-sheet' }).findByType('BottomSheet').props.open,
  ).toBe(true);
});

test('rejects stale checkout footer callbacks once dismissal starts and while exit snapshot is closing', async () => {
  mockDeferBottomSheetClose = true;
  const cloud = setupAlipayHost({ web: true });
  const root = await renderHost();

  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  const confirmButton = root.findByProps({ testID: 'alipay-checkout-confirm' });
  const bottomSheet = root
    .findByProps({ testID: 'alipay-checkout-sheet' })
    .findByType('BottomSheet');

  // Simulate holding Confirm down, triggering dismissal, and releasing on the same tick & during exit.
  await act(async () => {
    bottomSheet.props.onDismissStart();
    confirmButton.props.onPress();
  });
  expect(cloud.createAlipayPurchase).not.toHaveBeenCalled();
  expect(openAlipayAppUrl).not.toHaveBeenCalled();

  const closingConfirm = root.findByProps({ testID: 'alipay-checkout-confirm' });
  await act(async () => closingConfirm.props.onPress());
  expect(cloud.createAlipayPurchase).not.toHaveBeenCalled();

  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onClosed(),
  );
  expect(root.findAllByProps({ testID: 'alipay-checkout-sheet' })).toHaveLength(0);
});

test('blocks keyboard focus and underlying Offer business actions while checkout sheet is open and closing', async () => {
  mockDeferBottomSheetClose = true;
  const cloud = setupAlipayHost({ web: true, withPro: true });
  const createWebCheckout = jest.fn();
  Object.assign(mockStore.cloud, { createWebCheckout });
  const root = await renderHost();

  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(cloud.getAlipayQuote).toHaveBeenCalledTimes(1);

  const assertUnderlyingBlocked = () => {
    const closeBtn = root.findByProps({ testID: 'subscription-page-close' });
    const primaryBtn = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
    const consentBtn = root.findByProps({ testID: 'subscription-agreement-toggle' });
    const webBtn = root.findByProps({ testID: 'subscription-sheet-secondary-cta' });
    const proTab = root.findByProps({ accessibilityLabel: 'Cherry Pro', accessibilityRole: 'tab' });

    expect(closeBtn.props).toMatchObject({ disabled: true, focusable: false, tabIndex: -1 });
    expect(primaryBtn.props).toMatchObject({ disabled: true, focusable: false, tabIndex: -1 });
    expect(consentBtn.props).toMatchObject({ disabled: true, focusable: false, tabIndex: -1 });
    expect(webBtn.props).toMatchObject({ disabled: true, focusable: false, tabIndex: -1 });
    expect(proTab.props).toMatchObject({ disabled: true, focusable: false, tabIndex: -1 });
    expect(root.findByType(Offer).findByType(ScrollView).props.scrollEnabled).toBe(false);

    act(() => {
      closeBtn.props.onPress();
      primaryBtn.props.onPress();
      consentBtn.props.onPress();
      webBtn.props.onPress();
      proTab.props.onPress();
    });
    expect(mockRouterBack).not.toHaveBeenCalled();
    expect(cloud.getAlipayQuote).toHaveBeenCalledTimes(1);
    expect(createWebCheckout).not.toHaveBeenCalled();
    expect(consentBtn.props.accessibilityState.checked).toBe(true);
    expect(allTextStrings(root)).toContain('Cherry Plus');
  };

  // Blocked while open.
  assertUnderlyingBlocked();

  // Still blocked while animating closed (between onDismissStart and onClosed).
  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onDismissStart(),
  );
  assertUnderlyingBlocked();

  // Restored once onClosed settles.
  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onClosed(),
  );
  expect(root.findByProps({ testID: 'subscription-page-close' }).props).toMatchObject({
    disabled: false,
    focusable: true,
    tabIndex: undefined,
  });
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props).toMatchObject({
    disabled: false,
    focusable: true,
    tabIndex: undefined,
  });
  expect(
    root.findByProps({ accessibilityLabel: 'Cherry Pro', accessibilityRole: 'tab' }).props,
  ).toMatchObject({
    disabled: false,
    focusable: true,
    tabIndex: undefined,
  });
  expect(root.findByType(Offer).findByType(ScrollView).props.scrollEnabled).toBe(true);
});

test('keeps in-flight openAlipayAppUrl return tracking intact if user closes the page or switches plans before launch resolves', async () => {
  const cloud = setupAlipayHost({ web: true, withPro: true });
  const returnToApp = simulateAppReturn();
  const root = await renderHost();

  // 1. Dismiss checkout sheet and immediately close the subscription page before openAlipayAppUrl resolves.
  const closePageLaunch = Promise.withResolvers<'opened'>();
  jest.mocked(openAlipayAppUrl).mockReturnValueOnce(closePageLaunch.promise);
  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onDismissStart(),
  );
  await act(async () => root.findByProps({ testID: 'subscription-page-close' }).props.onPress());
  expect(getSubscriptionSheetState().open).toBe(false);
  expect(root.findAllByType(SubscriptionSheet)).toHaveLength(0);

  await act(async () => closePageLaunch.resolve('opened'));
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
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledWith(alipayPurchase.purchase_id);
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });

  // 2. Dismiss checkout sheet and immediately switch plan tabs before openAlipayAppUrl resolves.
  mockShowToast.mockReset();
  cloud.checkAlipayPurchase.mockClear();
  mockSnapshot = {
    ...mockSnapshot,
    account: { ...mockSnapshot.account!, entitlements: [] },
  };
  await act(async () => openSubscriptionSheet({ source: 'settings' }));
  const switchPlanLaunch = Promise.withResolvers<'opened'>();
  jest.mocked(openAlipayAppUrl).mockReturnValueOnce(switchPlanLaunch.promise);
  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());
  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onDismissStart(),
  );
  await act(async () =>
    root
      .findByProps({ accessibilityLabel: 'Cherry Pro', accessibilityRole: 'tab' })
      .props.onPress(),
  );
  await act(async () => switchPlanLaunch.resolve('opened'));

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
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledWith(alipayPurchase.purchase_id);
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });
});

test('still refreshes cloud account after web checkout return even when a hidden waiting Alipay order exists', async () => {
  const cloud = setupAlipayHost({ web: true });
  const webCheckoutUrl = 'https://checkout.cherryai.com.cn/session/web-1';
  const createWebCheckout = jest.fn(async () => ({
    url: webCheckoutUrl,
    provider: 'alipay_web',
  }));
  Object.assign(mockStore.cloud, { createWebCheckout });
  const returnToApp = simulateAppReturn();
  const root = await renderHost();

  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'alipay-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'alipay-checkout-confirm' }).props.onPress());

  // Dismiss waiting Alipay sheet, then switch to web checkout instead.
  await act(async () =>
    root
      .findByProps({ testID: 'alipay-checkout-sheet' })
      .findByType('BottomSheet')
      .props.onDismissStart(),
  );
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-secondary-cta' }).props.onPress(),
  );
  expect(createWebCheckout).toHaveBeenCalledWith('plus');
  expect(openSystemBrowserUrl).toHaveBeenCalledWith(webCheckoutUrl);

  // Old Alipay order returns closed (does not refresh account), yet web checkout return still triggers refreshProvider.
  cloud.checkAlipayPurchase.mockResolvedValueOnce({ ...alipayPurchase, status: 'closed' });
  mockStore.cloud.refreshProvider.mockClear();
  await act(async () => returnToApp());
  expect(cloud.checkAlipayPurchase).toHaveBeenCalledWith(alipayPurchase.purchase_id);
  expect(mockStore.cloud.refreshProvider).toHaveBeenCalledTimes(1);
});

const cnIntroOffer = {
  currency: 'CNY',
  first_cycle_amount_fen: 990,
  recurring_amount_fen: 1990,
  discounted_cycles: 1,
  offer_version: '2026-12-cn-v1',
};

const pendingOrderUuid = '11111111-2222-4333-8444-555555555555';

test('shows intro offer badge, first-month CTA, and renewal footnote for Android CN alipay_app', async () => {
  const cloud = setupAlipayHost({ web: true });
  mockSnapshot = {
    ...mockSnapshot,
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [{ ...plusPlan, purchase_available: true, intro_offer: cnIntroOffer }],
      entitlements: [],
    },
  };

  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe('Subscribe · CN¥9.90 first month');
  expect(primary.props.disabled).toBe(true);
  expect(allTextStrings(root)).toEqual(
    expect.arrayContaining([en['cloud.sheet.limitedTimeOffer'], 'Then CN¥19.90/mo']),
  );

  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(cloud.getAlipayQuote).toHaveBeenCalledWith('plus', expect.any(String));
});

test('shows intro offer badge, first-month CTA, and renewal footnote for Android CN alipay_web', async () => {
  setupAlipayHost({ web: true });
  const createWebCheckout = jest.fn(async () => ({
    url: 'https://cloud.example/checkout',
    provider: 'alipay_web',
  }));
  Object.assign(mockStore.cloud, { createWebCheckout });
  mockSnapshot = {
    ...mockSnapshot,
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [{ ...plusPlan, purchase_available: true, intro_offer: cnIntroOffer }],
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
          { method: 'alipay_web', provider: 'alipay', available_for_session: true },
        ],
      },
    },
  };

  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe('Subscribe · CN¥9.90 first month');
  expect(allTextStrings(root)).toEqual(
    expect.arrayContaining([en['cloud.sheet.limitedTimeOffer'], 'Then CN¥19.90/mo']),
  );

  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(createWebCheckout).toHaveBeenCalledWith('plus');
  expect(openSystemBrowserUrl).toHaveBeenCalledWith('https://cloud.example/checkout');
});

test('shows resumeOrder CTA for pending_purchase_id on Android CN alipay_app via existing quote flow', async () => {
  const cloud = setupAlipayHost({ web: true });
  mockSnapshot = {
    ...mockSnapshot,
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [
        {
          ...plusPlan,
          purchase_available: false,
          intro_offer: cnIntroOffer,
          pending_purchase_id: pendingOrderUuid,
        },
      ],
      entitlements: [],
    },
  };

  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe(en['cloud.alipay.resumeOrder']);
  expect(primary.props.disabled).toBe(false);
  expect(root.findAllByProps({ testID: 'subscription-agreement-toggle' })).toHaveLength(0);
  expect(root.findAllByProps({ testID: 'subscription-sheet-secondary-cta' })).toHaveLength(0);
  expect(allTextStrings(root)).toContain(en['cloud.alipay.resumeNotice']);
  expect(allTextStrings(root)).not.toContain(en['cloud.sheet.limitedTimeOffer']);

  await act(async () => primary.props.onPress());
  expect(cloud.getAlipayQuote).toHaveBeenCalledWith('plus', expect.any(String));
});

test('allows pending_purchase_id resume on Android CN alipay_web even when purchase_available is false', async () => {
  setupAlipayHost({ web: true });
  const createWebCheckout = jest.fn(async () => ({
    url: 'https://cloud.example/resume-web',
    provider: 'alipay_web',
  }));
  Object.assign(mockStore.cloud, { createWebCheckout });
  mockSnapshot = {
    ...mockSnapshot,
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [
        {
          ...plusPlan,
          purchase_available: false,
          pending_purchase_id: pendingOrderUuid,
        },
      ],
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
          { method: 'alipay_web', provider: 'alipay', available_for_session: true },
        ],
      },
    },
  };

  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe(en['cloud.alipay.resumeOrder']);
  expect(primary.props.disabled).toBe(false);
  expect(root.findAllByProps({ testID: 'subscription-agreement-toggle' })).toHaveLength(0);
  expect(allTextStrings(root)).not.toContain(en['cloud.alipay.resumeNotice']);
  expect(allTextStrings(root)).not.toContain(en['cloud.billing.planUnavailable']);

  await act(async () => primary.props.onPress());
  expect(createWebCheckout).toHaveBeenCalledWith('plus');
  expect(openSystemBrowserUrl).toHaveBeenCalledWith('https://cloud.example/resume-web');
});

test('falls back to unavailable state on Android CN alipay_web when purchase_available is false without pending order', async () => {
  setupAlipayHost();
  mockSnapshot = {
    ...mockSnapshot,
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [{ ...plusPlan, purchase_available: false, intro_offer: cnIntroOffer }],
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
          { method: 'alipay_web', provider: 'alipay', available_for_session: true },
        ],
      },
    },
  };

  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe('Subscribe · $9.99/mo');
  expect(primary.props.disabled).toBe(true);
  expect(allTextStrings(root)).toContain(en['cloud.billing.planUnavailable']);
  expect(allTextStrings(root)).not.toContain(en['cloud.sheet.limitedTimeOffer']);
});

test.each([
  { name: 'App Store', provider: 'app_store' as const },
  { name: 'Google Play', provider: 'google_play' as const },
])('ignores intro_offer and pending_purchase_id on $name store channels', async ({ provider }) => {
  setupHost(provider);
  mockStore.native.getProducts.mockResolvedValueOnce([localPrice]);
  mockSnapshot = {
    ...mockSnapshot,
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [
        {
          ...plusPlan,
          purchase_available: true,
          intro_offer: cnIntroOffer,
          pending_purchase_id: pendingOrderUuid,
        },
      ],
      entitlements: [],
    },
  };

  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe('Subscribe · 8,49 €');
  expect(root.findByProps({ testID: 'subscription-agreement-toggle' })).toBeTruthy();
  expect(allTextStrings(root)).not.toContain(en['cloud.sheet.limitedTimeOffer']);
  expect(allTextStrings(root)).not.toContain(en['cloud.alipay.resumeOrder']);
});

const wechatQuote = CloudWechatQuoteSchema.parse({
  revision: 3,
  plan_id: 'plus',
  plan_name: 'Cherry Plus',
  amount_fen: 4990,
  first_cycle_amount_fen: 4990,
  recurring_amount_fen: 7900,
  quote_version: 'wx-quote-1',
  offer_type: 'introductory',
  agreement_url: 'https://cloud.example/legal/wechat-auto-renew',
});

const wechatPurchase = CloudWechatPurchaseSchema.parse({
  id: 'wx-purchase-1',
  plan_id: 'plus',
  plan_name: 'Cherry Plus',
  amount_fen: 4990,
  first_cycle_amount_fen: 4990,
  recurring_amount_fen: 7900,
  offer_type: 'introductory',
  quote_version: 'wx-quote-1',
  agreement_url: 'https://cloud.example/legal/wechat-auto-renew',
  status: 'pending',
  trade_type: 'APP',
  app_pay: {
    appid: 'wx123',
    partnerid: 'mch456',
    prepayid: 'prepay789',
    package: 'Sign=WXPay',
    noncestr: 'nonce123',
    timestamp: '1734150000',
    sign: 'sign123',
  },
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
  expect(alipayOption.props.accessibilityState.selected).toBe(true);
  expect(wechatOption.props.accessibilityState.selected).toBe(false);

  act(() => wechatOption.props.onPress());
  expect(
    root.findByProps({ testID: 'subscription-payment-method-wechat_app' }).props.accessibilityState
      .selected,
  ).toBe(true);

  acceptAgreement(root);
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

test('triggers server-side WeChat verification even when SDK returns cancelled', async () => {
  const { checkWechatPurchase, nativeWechatPay } = setupWechatHost({ withAlipay: false });
  jest.mocked(nativeWechatPay.pay).mockResolvedValueOnce({ status: 'cancelled' });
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
  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  await act(async () =>
    root.findAllByProps({ testID: 'wechat-checkout-consent' })[0].props.onPress(),
  );
  await act(async () => root.findByProps({ testID: 'wechat-checkout-confirm' }).props.onPress());

  expect(checkWechatPurchase).toHaveBeenCalledWith('wx-purchase-1');
  expect(mockShowToast).toHaveBeenCalledWith({
    label: en['cloud.billing.purchaseSuccess'],
    variant: 'success',
  });
});

test('preserves Alipay web pending_purchase_id resume when wechat_app and alipay_web coexist', async () => {
  setupWechatHost({ withAlipay: false });
  const createWebCheckout = jest.fn(async () => ({
    url: 'https://cloud.example/resume-web',
    provider: 'alipay_web',
  }));
  Object.assign(mockStore.cloud, { createWebCheckout });
  mockSnapshot = {
    ...mockSnapshot,
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [
        {
          ...plusPlan,
          purchase_available: false,
          pending_purchase_id: pendingOrderUuid,
        },
      ],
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
          { method: 'wechat_app', provider: 'wechat', available_for_session: true },
          { method: 'alipay_web', provider: 'alipay', available_for_session: true },
        ],
      },
    },
  };

  const root = await renderHost();
  const primary = root.findByProps({ testID: 'subscription-sheet-primary-cta' });
  expect(primary.props.children).toBe(en['cloud.alipay.resumeOrder']);
  expect(primary.props.disabled).toBe(false);
  expect(root.findAllByProps({ testID: 'subscription-payment-method-selector' })).toHaveLength(0);

  await act(async () => primary.props.onPress());
  expect(createWebCheckout).toHaveBeenCalledWith('plus');
  expect(openSystemBrowserUrl).toHaveBeenCalledWith('https://cloud.example/resume-web');
});

test('resumes pending wechat_app entrust order and cancels before switching to alipay_app', async () => {
  const entrust = {
    appid: 'wxb1a6c820ef28b26b',
    pre_entrustweb_id: 'pre-1',
    miniprogram_username: 'gh_1234567890ab',
    miniprogram_path: 'pages/index/index?pre_entrustweb_id=pre-1',
    miniprogram_type: 0,
  };
  const entrustPurchase = CloudWechatPurchaseSchema.parse({
    id: pendingOrderUuid,
    plan_id: 'plus',
    status: 'awaiting_sign',
    trade_type: 'APP_ENTRUST',
    signed: false,
    can_cancel: true,
    can_refresh: true,
    app_entrust: entrust,
  });
  const launchMiniProgram = jest.fn().mockResolvedValue({ status: 'opened' as const });
  const refreshWechatPurchase = jest.fn().mockResolvedValue(entrustPurchase);
  const cancelWechatPurchase = jest
    .fn()
    .mockResolvedValue({ ...entrustPurchase, status: 'failed', ended: true });
  const host = setupWechatHost({ withAlipay: true });
  host.nativeWechatPay.launchMiniProgram = launchMiniProgram;
  host.getWechatPurchase.mockResolvedValue({ ...entrustPurchase, app_entrust: undefined });
  Object.assign(mockStore.cloud, { refreshWechatPurchase, cancelWechatPurchase });
  mockSnapshot = {
    ...mockSnapshot,
    plans: {
      measured_at: '2026-01-01T00:00:00Z',
      available_plans: [
        {
          ...plusPlan,
          purchase_available: false,
          pending_purchase: { id: pendingOrderUuid, method: 'wechat_app' },
        },
      ],
      entitlements: [],
    },
  };

  const root = await renderHost();
  const wechatOption = root.findByProps({ testID: 'subscription-payment-method-wechat_app' });
  const alipayOption = root.findByProps({ testID: 'subscription-payment-method-alipay_app' });
  expect(wechatOption.props.accessibilityState.selected).toBe(true);
  expect(alipayOption.props.accessibilityState.selected).toBe(false);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.children).toBe(
    en['cloud.alipay.resumeOrder'],
  );

  // Resume on WeChat refreshes expired app_entrust and launches mini program
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(refreshWechatPurchase).toHaveBeenCalledWith(pendingOrderUuid);
  expect(launchMiniProgram).toHaveBeenCalledWith({
    appId: entrust.appid,
    userName: entrust.miniprogram_username,
    path: entrust.miniprogram_path,
    miniprogramType: 0,
  });

  // Dismiss awaiting panel, switch to Alipay, and verify WeChat order is cancelled before getAlipayQuote
  await act(async () => root.findByProps({ testID: 'alipay-checkout-sheet' }).props.onClose());
  act(() => root.findByProps({ testID: 'subscription-payment-method-alipay_app' }).props.onPress());
  acceptAgreement(root);
  await act(async () =>
    root.findByProps({ testID: 'subscription-sheet-primary-cta' }).props.onPress(),
  );
  expect(cancelWechatPurchase).toHaveBeenCalledWith(pendingOrderUuid);
  expect(host.getAlipayQuote).toHaveBeenCalledWith('plus', expect.any(String));
});

test('omits payment switcher when only WeChat Pay is available', async () => {
  const { getWechatQuote } = setupWechatHost({ withAlipay: false });
  const root = await renderHost();

  expect(root.findAllByProps({ testID: 'subscription-payment-method-selector' })).toHaveLength(0);
  acceptAgreement(root);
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
