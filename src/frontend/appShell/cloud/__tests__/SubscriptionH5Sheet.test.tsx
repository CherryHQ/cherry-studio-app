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

type H5Props = Parameters<typeof SubscriptionH5Sheet>[0];

function renderH5(overrides: Partial<H5Props> = {}) {
  const onClose = jest.fn();
  const onSelectPlan = jest.fn();
  const props: H5Props = {
    h5Url: 'https://cloud.example/app/subscription',
    isSignedIn: true,
    onClose,
    onSelectPlan,
    request: { source: 'settings' },
    summary: baseSummary,
    ...overrides,
  };
  const sheet = (changes?: Partial<H5Props>) => (
    <I18nextProvider i18n={i18n}>
      <SubscriptionH5Sheet {...props} {...changes} />
    </I18nextProvider>
  );
  act(() => {
    renderer = create(sheet());
  });
  const update = (changes: Partial<H5Props>) => act(() => renderer.update(sheet(changes)));
  return { root: renderer.root, onClose, onSelectPlan, update };
}

function post(root: ReactTestRenderer['root'], payload: object, url?: string) {
  const webView = root.findByType('MockWebSurface' as never);
  act(() => {
    webView.props.onMessage({
      nativeEvent: { data: JSON.stringify(payload), url: url ?? webView.props.source.uri },
    });
  });
}

test('keeps custom schemes inside the navigation policy and ignores untrusted messages', () => {
  const { root, onClose } = renderH5();
  const webView = root.findByType('MockWebSurface' as never);
  expect(webView.props.originWhitelist).toEqual(['*']);
  for (const url of [
    'cherrystudio://settings',
    'alipays://pay',
    'intent://pay',
    'tel:123',
    'https://cloud.example.evil.test/pay',
    'blob:https://cloud.example/id',
  ]) {
    expect(webView.props.onShouldStartLoadWithRequest({ url })).toBe(false);
    post(root, { type: 'close' }, url);
  }
  post(root, { type: 'close' }, 'about:blank');
  post(root, { type: 'close' }, '');
  act(() => webView.props.onMessage({ nativeEvent: { data: '{"type":"close"}' } }));
  expect(onClose).not.toHaveBeenCalled();
  post(root, { type: 'close' }, 'https://cloud.example/another-path');
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('waits for the requested plan and its billing actions and submits only once', () => {
  const plusAction = jest.fn();
  const proAction = jest.fn();
  const { root, update, onSelectPlan } = renderH5({
    selectedPlanId: 'plus',
    actionProps: { onPrimaryAction: plusAction },
  });
  post(root, { type: 'subscribe', planId: 'unknown', agreed: true });
  expect(onSelectPlan).not.toHaveBeenCalled();
  post(root, { type: 'subscribe', planId: 'pro', agreed: true });
  expect(onSelectPlan).toHaveBeenCalledWith('pro');
  expect(plusAction).not.toHaveBeenCalled();
  update({
    selectedPlanId: 'pro',
    actionProps: { onPrimaryAction: proAction, isBillingLoading: true },
  });
  expect(proAction).not.toHaveBeenCalled();
  update({ selectedPlanId: 'pro', actionProps: { onPrimaryAction: proAction } });
  update({ selectedPlanId: 'pro', actionProps: { onPrimaryAction: proAction } });
  expect(proAction).toHaveBeenCalledTimes(1);
  expect(proAction).toHaveBeenCalledWith(proPlan);
});

test.each([
  { isPrimaryDisabled: true, agreed: true },
  { isPrimaryDisabled: false, agreed: false },
])('does not replay a blocked plan change (%o)', ({ isPrimaryDisabled, agreed }) => {
  const onPrimaryAction = jest.fn();
  const { root, update, onSelectPlan } = renderH5({
    actionProps: (plan) => ({
      onPrimaryAction,
      canResumePendingOrder: plan?.id === 'plus',
      isPrimaryDisabled: plan?.id === 'pro' && isPrimaryDisabled,
    }),
  });
  post(root, { type: 'subscribe', planId: 'pro', agreed });
  expect(onSelectPlan).toHaveBeenCalledWith('pro');
  update({ actionProps: { onPrimaryAction, canResumePendingOrder: true } });
  expect(onPrimaryAction).not.toHaveBeenCalled();
});

test.each(['select_plan', 'sign_in', 'close'])('cancels pending subscribe on %s', (type) => {
  const onPrimaryAction = jest.fn();
  const { root, update } = renderH5({
    selectedPlanId: 'plus',
    actionProps: { onPrimaryAction },
  });
  post(root, { type: 'subscribe', planId: 'pro', agreed: true });
  post(root, type === 'select_plan' ? { type, planId: 'plus' } : { type });
  update({ selectedPlanId: 'pro' });
  expect(onPrimaryAction).not.toHaveBeenCalled();
});

test.each(['request', 'url', 'checkout'])('drops pending subscribe on a new %s', (change) => {
  const onPrimaryAction = jest.fn();
  const { root, update } = renderH5({
    selectedPlanId: 'plus',
    actionProps: { onPrimaryAction },
  });
  post(root, { type: 'subscribe', planId: 'pro', agreed: true });
  if (change === 'checkout') {
    update({
      actionProps: {
        onPrimaryAction,
        checkoutPanel: { title: 'Alipay', onDismiss: jest.fn(), body: null },
      },
    });
    update({ selectedPlanId: 'pro' });
    act(() => root.findByType('MockOrderSheet' as never).props.onClosed());
  } else {
    update({
      selectedPlanId: 'pro',
      ...(change === 'request'
        ? { request: { source: 'settings' as const } }
        : { h5Url: 'https://cloud.example/another-page' }),
    });
  }
  expect(onPrimaryAction).not.toHaveBeenCalled();
});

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
  const { root, onSelectPlan, update } = renderH5({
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
  update({
    actionProps: { canRetryStoreProducts: true, onPrimaryAction: onRetry },
    isSignedIn: true,
    request: { source: 'settings' },
  });
  post(root, { type: 'retry_store' });
  expect(onRetry).toHaveBeenCalledTimes(1);

  const onManage = jest.fn();
  update({
    actionProps: { onPrimaryAction: onManage },
    isSignedIn: true,
    justSubscribed: true,
    adoptedModelName: 'Auto',
    request: { source: 'settings' },
    summary: { ...baseSummary, isSubscribed: true, activePlan: plusPlan },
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

test('forwards select_payment_method for available options, ignores invalid/blocked ones, and cancels pending subscribe', () => {
  const onSelectPaymentMethod = jest.fn();
  const onPrimaryAction = jest.fn();
  const paymentMethods = [
    { id: 'alipay_app' as const, label: 'Alipay' },
    { id: 'wechat_app' as const, label: 'WeChat Pay' },
  ];
  const { root, update } = renderH5({
    selectedPlanId: 'plus',
    actionProps: {
      paymentMethods,
      selectedPaymentMethod: 'alipay_app',
      onSelectPaymentMethod,
      onPrimaryAction,
    },
  });

  // Ignores unavailable payment method
  post(root, { type: 'select_payment_method', paymentMethod: 'apple_pay' });
  expect(onSelectPaymentMethod).not.toHaveBeenCalled();

  // Forwards valid payment method
  post(root, { type: 'select_payment_method', paymentMethod: 'wechat_app' });
  expect(onSelectPaymentMethod).toHaveBeenCalledWith('wechat_app');

  // Pending subscribe is cancelled by select_payment_method
  post(root, { type: 'subscribe', planId: 'pro', paymentMethod: 'wechat_app', agreed: true });
  onSelectPaymentMethod.mockClear();
  post(root, { type: 'select_payment_method', paymentMethod: 'alipay_app' });
  expect(onSelectPaymentMethod).toHaveBeenCalledWith('alipay_app');
  update({
    selectedPlanId: 'pro',
    actionProps: {
      paymentMethods,
      selectedPaymentMethod: 'wechat_app',
      onSelectPaymentMethod,
      onPrimaryAction,
    },
  });
  expect(onPrimaryAction).not.toHaveBeenCalled();

  // Ignored while checkout panel is presented
  onSelectPaymentMethod.mockClear();
  update({
    actionProps: {
      paymentMethods,
      selectedPaymentMethod: 'alipay_app',
      onSelectPaymentMethod,
      onPrimaryAction,
      checkoutPanel: { title: 'Alipay', onDismiss: jest.fn(), body: null },
    },
  });
  post(root, { type: 'select_payment_method', paymentMethod: 'wechat_app' });
  expect(onSelectPaymentMethod).not.toHaveBeenCalled();
});

test('handles select_payment_method ignored when method is not offered by host', () => {
  const onSelectPaymentMethod = jest.fn();
  const { root } = renderH5({
    selectedPlanId: 'plus',
    actionProps: {
      paymentMethods: [{ id: 'alipay_app', label: 'Alipay' }],
      selectedPaymentMethod: 'alipay_app',
      onSelectPaymentMethod,
      onPrimaryAction: jest.fn(),
    },
  });
  post(root, { type: 'select_payment_method', paymentMethod: 'wechat_app' });
  expect(onSelectPaymentMethod).not.toHaveBeenCalled();
});

test('waits for requested plan and paymentMethod before submitting subscribe once', () => {
  const onSelectPaymentMethod = jest.fn();
  const alipayAction = jest.fn();
  const wechatAction = jest.fn();
  const paymentMethods = [
    { id: 'alipay_app' as const, label: 'Alipay' },
    { id: 'wechat_app' as const, label: 'WeChat Pay' },
  ];
  const { root, update, onSelectPlan } = renderH5({
    selectedPlanId: 'plus',
    actionProps: {
      paymentMethods,
      selectedPaymentMethod: 'alipay_app',
      onSelectPaymentMethod,
      onPrimaryAction: alipayAction,
    },
  });

  // Requests both a plan change and a payment method change
  post(root, { type: 'subscribe', planId: 'pro', paymentMethod: 'wechat_app', agreed: true });
  expect(onSelectPlan).toHaveBeenCalledWith('pro');
  expect(onSelectPaymentMethod).toHaveBeenCalledWith('wechat_app');
  expect(alipayAction).not.toHaveBeenCalled();

  // Only plan updated so far: keep waiting for payment method
  update({
    selectedPlanId: 'pro',
    actionProps: {
      paymentMethods,
      selectedPaymentMethod: 'alipay_app',
      onSelectPaymentMethod,
      onPrimaryAction: alipayAction,
    },
  });
  expect(alipayAction).not.toHaveBeenCalled();

  // Payment method updated: fire exactly once
  update({
    selectedPlanId: 'pro',
    actionProps: {
      paymentMethods,
      selectedPaymentMethod: 'wechat_app',
      onSelectPaymentMethod,
      onPrimaryAction: wechatAction,
    },
  });
  update({
    selectedPlanId: 'pro',
    actionProps: {
      paymentMethods,
      selectedPaymentMethod: 'wechat_app',
      onSelectPaymentMethod,
      onPrimaryAction: wechatAction,
    },
  });
  expect(wechatAction).toHaveBeenCalledTimes(1);
  expect(wechatAction).toHaveBeenCalledWith(proPlan);
});

test('rejects unavailable paymentMethod on subscribe and enforces agreement after method switch', () => {
  const onSelectPaymentMethod = jest.fn();
  const onPrimaryAction = jest.fn();
  const paymentMethods = [
    { id: 'alipay_app' as const, label: 'Alipay' },
    { id: 'wechat_app' as const, label: 'WeChat Pay' },
  ];
  const { root, update } = renderH5({
    selectedPlanId: 'plus',
    actionProps: {
      paymentMethods: [{ id: 'alipay_app', label: 'Alipay' }],
      selectedPaymentMethod: 'alipay_app',
      onSelectPaymentMethod,
      onPrimaryAction,
    },
  });

  post(root, { type: 'subscribe', planId: 'plus', paymentMethod: 'wechat_app', agreed: true });
  expect(onSelectPaymentMethod).not.toHaveBeenCalled();
  expect(onPrimaryAction).not.toHaveBeenCalled();

  // Single available method already selected submits directly
  post(root, { type: 'subscribe', planId: 'plus', paymentMethod: 'alipay_app', agreed: true });
  expect(onPrimaryAction).toHaveBeenCalledTimes(1);
  expect(onPrimaryAction).toHaveBeenCalledWith(plusPlan);
  onPrimaryAction.mockClear();

  // Switching from resume order (no agreement needed) to a channel requiring agreement blocks agreed: false
  update({
    actionProps: {
      paymentMethods,
      selectedPaymentMethod: 'alipay_app',
      canResumePendingOrder: true,
      onSelectPaymentMethod,
      onPrimaryAction,
    },
  });
  post(root, { type: 'subscribe', planId: 'plus', paymentMethod: 'wechat_app', agreed: false });
  expect(onSelectPaymentMethod).toHaveBeenCalledWith('wechat_app');
  update({
    actionProps: {
      paymentMethods,
      selectedPaymentMethod: 'wechat_app',
      canResumePendingOrder: false,
      onSelectPaymentMethod,
      onPrimaryAction,
    },
  });
  expect(onPrimaryAction).not.toHaveBeenCalled();
});
