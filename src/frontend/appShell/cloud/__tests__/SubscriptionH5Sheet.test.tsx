import { createInstance } from 'i18next';
import { type ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import en from '@/frontend/i18n/locales/en-us.json';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import type { CloudPlanSummary, CloudSubscriptionSummary } from '../cloudSubscriptionSummary';
import { SUBSCRIPTION_H5_BOOTSTRAP_SCRIPT } from '../subscriptionH5Bridge';
import { SubscriptionH5Sheet } from '../SubscriptionH5Sheet';

const mockInjectJavaScript = jest.fn();
const mockLoggerWarn = jest.fn();

jest.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      warn: (...args: unknown[]) => mockLoggerWarn(...args),
    }),
  },
}));
jest.mock('@/frontend/utils/openExternalUrl', () => ({
  openExternalUrl: jest.fn(),
}));
jest.mock('@/frontend/components/Avatar', () => ({ ModelAvatar: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 34, left: 0 }),
}));
jest.mock('@cherrystudio/ui/layout', () => {
  const { createElement } = jest.requireActual('react');
  return {
    ContentStack: ({ children, ...props }: { children: ReactNode }) =>
      createElement('ContentStack', props, children),
    Inline: ({ children, ...props }: { children: ReactNode }) =>
      createElement('Inline', props, children),
    PageContainer: ({ children, ...props }: { children: ReactNode }) =>
      createElement('PageContainer', props, children),
    StateRegion: ({ children, ...props }: { children: ReactNode }) =>
      createElement('StateRegion', props, children),
    avatarMetrics: { offer: 20 },
    useEmbeddedViewport: () => ({
      theme: 'light' as const,
      containerDimensions: { width: 393, height: 852 },
      onLayout: jest.fn(),
    }),
  };
});
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement, useImperativeHandle } = jest.requireActual('react');
  return {
    WebSurface: ({ ref, ...props }: { ref?: unknown; [key: string]: unknown }) => {
      useImperativeHandle(ref, () => ({
        injectJavaScript: mockInjectJavaScript,
      }));
      return createElement('MockWebSurface', props);
    },
    ContentState: {
      Loading: (props: object) => createElement('MockLoading', props),
    },
    Order: {
      Sheet: ({ children, ...props }: { children: ReactNode }) =>
        createElement('MockOrderSheet', props, children),
    },
    Offer: jest.requireActual('@cherrystudio/ui/components').Offer,
    Tabs: jest.requireActual('@cherrystudio/ui/components').Tabs,
    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    Button: Object.assign(
      ({ children, ...props }: { children: ReactNode }) => createElement('Button', props, children),
      { Label: ({ children }: { children: ReactNode }) => children },
    ),
    Usage: jest.requireActual('@cherrystudio/ui/components').Usage,
    Image: () => null,
    SelectionIndicator: () => null,
    Spinner: (props: object) => createElement('Spinner', props),
  };
});

const i18n = createInstance();
const plusPlan: CloudPlanSummary = {
  id: 'plus',
  display_name: 'Cherry Plus',
  is_free: false,
  subscription_price: {
    product_name: 'Cherry Plus',
    currency: 'CNY',
    interval: 'month',
    unit_amount: 1990,
  },
};
const proPlan: CloudPlanSummary = {
  id: 'pro',
  display_name: 'Cherry Pro',
  is_free: false,
  subscription_price: {
    product_name: 'Cherry Pro',
    currency: 'CNY',
    interval: 'month',
    unit_amount: 4990,
  },
};
const baseSummary: CloudSubscriptionSummary = {
  isEligible: true,
  isSubscribed: false,
  availablePaidPlans: [plusPlan, proPlan],
  featuredAvailablePlan: plusPlan,
  activeQuotaWindows: [],
  includedModels: [],
  planAllowanceGroups: [],
  freeModels: [],
};

let renderer: ReactTestRenderer;

beforeAll(async () => {
  await i18n.init({
    lng: 'en-US',
    interpolation: { escapeValue: false },
    keySeparator: false,
    resources: { 'en-US': { translation: en } },
  });
});

beforeEach(() => {
  jest.useFakeTimers();
  mockInjectJavaScript.mockReset();
  mockLoggerWarn.mockReset();
  jest.mocked(openExternalUrl).mockReset();
});

afterEach(() => {
  act(() => renderer?.unmount());
  jest.useRealTimers();
});

function renderH5(overrides: Partial<Parameters<typeof SubscriptionH5Sheet>[0]> = {}) {
  const onClose = jest.fn();
  const onSelectPlan = jest.fn();
  act(() => {
    renderer = create(
      <I18nextProvider i18n={i18n}>
        <SubscriptionH5Sheet
          h5Url="https://cloud.example/app/subscription"
          isSignedIn
          onClose={onClose}
          onSelectPlan={onSelectPlan}
          request={{ source: 'settings' }}
          summary={baseSummary}
          {...overrides}
        />
      </I18nextProvider>,
    );
  });
  return { root: renderer.root, onClose, onSelectPlan };
}

function post(root: ReactTestRenderer['root'], payload: object) {
  const webView = root.findByType('MockWebSurface' as never);
  act(() => {
    webView.props.onMessage({ nativeEvent: { data: JSON.stringify(payload) } });
  });
}

test('completes ready handshake, dispatches state, enforces agreement, and handles bridge commands', () => {
  const onPrimaryAction = jest.fn();
  const onRestore = jest.fn();
  const onWebCheckout = jest.fn();
  const { root, onClose, onSelectPlan } = renderH5({
    actionProps: {
      region: 'cn',
      onPrimaryAction,
      onRestore,
      onWebCheckout,
    },
  });

  expect(root.findByProps({ testID: 'subscription-h5-loading' })).toBeTruthy();

  post(root, { type: 'ready' });
  expect(root.findAllByProps({ testID: 'subscription-h5-loading' })).toHaveLength(0);
  expect(mockInjectJavaScript).toHaveBeenCalledTimes(1);

  post(root, { type: 'ready' });
  expect(mockInjectJavaScript).toHaveBeenCalledTimes(2);

  const webView = root.findByType('MockWebSurface' as never);
  expect(webView.props.injectedJavaScriptBeforeContentLoaded).toBe(
    SUBSCRIPTION_H5_BOOTSTRAP_SCRIPT,
  );
  expect(webView.props.injectedJavaScript).toBe(SUBSCRIPTION_H5_BOOTSTRAP_SCRIPT);
  expect(webView.props.javaScriptCanOpenWindowsAutomatically).toBe(false);
  expect(
    webView.props.onShouldStartLoadWithRequest({
      url: 'https://cloud.example/app/subscription?tab=pro',
    }),
  ).toBe(true);
  expect(webView.props.onShouldStartLoadWithRequest({ url: 'https://evil.example.com/pay' })).toBe(
    false,
  );

  post(root, { type: 'select_plan', planId: 'pro' });
  expect(onSelectPlan).toHaveBeenCalledWith('pro');

  // Unagreed subscribe must be blocked natively
  post(root, { type: 'subscribe', planId: 'pro', agreed: false });
  expect(onPrimaryAction).not.toHaveBeenCalled();

  post(root, { type: 'subscribe', planId: 'pro', agreed: true });
  expect(onPrimaryAction).toHaveBeenCalledWith(proPlan);

  post(root, { type: 'restore' });
  expect(onRestore).toHaveBeenCalledTimes(1);

  post(root, { type: 'open_web_checkout' });
  expect(onWebCheckout).toHaveBeenCalledTimes(1);

  post(root, { type: 'open_legal_link', kind: 'terms' });
  expect(openExternalUrl).toHaveBeenCalledWith(
    'https://cherryai.com.cn/legal/cherrystudio/subscription-terms',
  );

  post(root, { type: 'close' });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('routes sign_in, retry_store, manage, and start_chat commands with selected plan preservation', () => {
  const onSignIn = jest.fn();
  const onStartChat = jest.fn();
  const { root, onSelectPlan } = renderH5({
    isSignedIn: false,
    actionProps: { onPrimaryAction: onSignIn },
    onStartChat,
  });

  post(root, { type: 'subscribe', planId: 'pro', agreed: true });
  expect(onSignIn).not.toHaveBeenCalled();

  post(root, { type: 'sign_in', planId: 'pro' });
  expect(onSelectPlan).toHaveBeenCalledWith('pro');
  expect(onSignIn).toHaveBeenCalledWith(proPlan);

  post(root, { type: 'start_chat' });
  expect(onStartChat).toHaveBeenCalledTimes(1);

  const onRetry = jest.fn();
  act(() => {
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <SubscriptionH5Sheet
          actionProps={{ canRetryStoreProducts: true, onPrimaryAction: onRetry }}
          h5Url="https://cloud.example/app/subscription"
          isSignedIn
          onClose={jest.fn()}
          request={{ source: 'settings' }}
          summary={baseSummary}
        />
      </I18nextProvider>,
    );
  });
  post(root, { type: 'retry_store' });
  expect(onRetry).toHaveBeenCalledTimes(1);

  const onManage = jest.fn();
  act(() => {
    renderer.update(
      <I18nextProvider i18n={i18n}>
        <SubscriptionH5Sheet
          actionProps={{ onPrimaryAction: onManage }}
          h5Url="https://cloud.example/app/subscription"
          isSignedIn
          justSubscribed
          adoptedModelName="Auto"
          onClose={jest.fn()}
          request={{ source: 'settings' }}
          summary={{ ...baseSummary, isSubscribed: true, activePlan: plusPlan }}
        />
      </I18nextProvider>,
    );
  });
  post(root, { type: 'manage' });
  expect(onManage).toHaveBeenCalledTimes(1);
});

test('falls back to native SubscriptionSheet on ready timeout', () => {
  const { root } = renderH5({ readyTimeoutMs: 500 });
  expect(root.findByType('MockWebSurface' as never)).toBeTruthy();

  act(() => {
    jest.advanceTimersByTime(500);
  });
  expect(root.findAllByType('MockWebSurface' as never)).toHaveLength(0);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' })).toBeTruthy();
  expect(mockLoggerWarn).toHaveBeenCalled();
});

test('falls back to native SubscriptionSheet on HTTP error and renders Alipay Order.Sheet overlay', () => {
  const { root } = renderH5({
    actionProps: {
      checkoutPanel: {
        title: 'Alipay',
        onDismiss: jest.fn(),
        body: <Text>Alipay Quote Body</Text>,
      },
    },
  });
  expect(root.findByProps({ testID: 'alipay-checkout-sheet' })).toBeTruthy();

  const webView = root.findByType('MockWebSurface' as never);
  act(() => {
    webView.props.onHttpError({ nativeEvent: { statusCode: 502 } });
  });
  expect(root.findAllByType('MockWebSurface' as never)).toHaveLength(0);
  expect(root.findByProps({ testID: 'subscription-sheet-primary-cta' })).toBeTruthy();
});
