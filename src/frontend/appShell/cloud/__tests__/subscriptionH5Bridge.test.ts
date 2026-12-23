import { createInstance } from 'i18next';

import en from '@/frontend/i18n/locales/en-us.json';

import type { CloudSubscriptionSummary } from '../cloudSubscriptionSummary';
import {
  buildSubscriptionH5State,
  createSubscriptionH5DispatchScript,
  parseSubscriptionH5Command,
  resolveSubscriptionH5PrimaryActionMode,
  SUBSCRIPTION_H5_BRIDGE_VERSION,
} from '../subscriptionH5Bridge';
import {
  buildDefaultSubscriptionH5Url,
  DEFAULT_SUBSCRIPTION_H5_PATH,
  isAllowedSubscriptionH5Url,
  isSameSubscriptionH5Origin,
  resolveSubscriptionH5Url,
} from '../subscriptionH5Config';

const i18n = createInstance();

beforeAll(async () => {
  await i18n.init({
    lng: 'en-US',
    interpolation: { escapeValue: false },
    keySeparator: false,
    resources: { 'en-US': { translation: en } },
  });
});

describe('subscriptionH5Config', () => {
  test('enforces same-origin HTTPS against trustedOrigin and allows dev LAN hosts when opted in', () => {
    const trustedOrigin = 'https://cloud.example';
    expect(
      isAllowedSubscriptionH5Url('https://cloud.example/app/subscription', { trustedOrigin }),
    ).toBe(true);
    expect(
      isAllowedSubscriptionH5Url('https://other.example/app/subscription', { trustedOrigin }),
    ).toBe(false);
    expect(
      isAllowedSubscriptionH5Url('http://cloud.example/app/subscription', { trustedOrigin }),
    ).toBe(false);
    expect(
      isAllowedSubscriptionH5Url('https://user:pass@cloud.example/subscription', { trustedOrigin }),
    ).toBe(false);
    expect(isAllowedSubscriptionH5Url('https://cloud.example/app/subscription')).toBe(true);
    expect(isAllowedSubscriptionH5Url('http://127.0.0.1:5173/', { allowDevHosts: false })).toBe(
      false,
    );
    expect(isAllowedSubscriptionH5Url('http://127.0.0.1:5173/', { allowDevHosts: true })).toBe(
      true,
    );
    expect(
      isAllowedSubscriptionH5Url('http://192.168.1.24:3000/sub', { allowDevHosts: true }),
    ).toBe(true);
    expect(isAllowedSubscriptionH5Url('http://example.com/sub', { allowDevHosts: true })).toBe(
      false,
    );
  });

  test('always returns undefined for subscribed users and prefers valid dev override', () => {
    expect(
      resolveSubscriptionH5Url({
        serverUrl: 'https://cloud.example/app/subscription',
        trustedOrigin: 'https://cloud.example',
        devOverrideUrl: 'http://127.0.0.1:5173/',
        isSubscribed: true,
      }),
    ).toBeUndefined();

    expect(
      resolveSubscriptionH5Url({
        serverUrl: 'https://cloud.example/app/subscription',
        trustedOrigin: 'https://cloud.example',
        devOverrideUrl: 'http://127.0.0.1:5173/',
        isSubscribed: false,
      }),
    ).toBe('http://127.0.0.1:5173/');

    expect(
      resolveSubscriptionH5Url({
        serverUrl: 'https://cloud.example/app/subscription?v=2',
        trustedOrigin: 'https://cloud.example',
        isSubscribed: false,
      }),
    ).toBe('https://cloud.example/app/subscription?v=2');

    expect(
      resolveSubscriptionH5Url({
        serverUrl: 'https://untrusted.example/sub',
        trustedOrigin: 'https://cloud.example',
        isSubscribed: false,
      }),
    ).toBeUndefined();
  });

  test('derives default subscription H5 URL from valid HTTPS trustedOrigin when serverUrl is omitted', () => {
    expect(DEFAULT_SUBSCRIPTION_H5_PATH).toBe('/app/subscription');
    expect(buildDefaultSubscriptionH5Url('https://cloud.example')).toBe(
      'https://cloud.example/app/subscription',
    );
    expect(buildDefaultSubscriptionH5Url('https://cloud.example/')).toBe(
      'https://cloud.example/app/subscription',
    );
    expect(buildDefaultSubscriptionH5Url(undefined)).toBeUndefined();
    expect(buildDefaultSubscriptionH5Url('http://cloud.example')).toBeUndefined();
    expect(buildDefaultSubscriptionH5Url('https://user:pass@cloud.example')).toBeUndefined();

    expect(
      resolveSubscriptionH5Url({
        trustedOrigin: 'https://cloud.example',
        isSubscribed: false,
      }),
    ).toBe('https://cloud.example/app/subscription');

    expect(
      resolveSubscriptionH5Url({
        serverUrl: '   ',
        trustedOrigin: 'https://cloud.example/',
        isSubscribed: false,
      }),
    ).toBe('https://cloud.example/app/subscription');

    expect(
      resolveSubscriptionH5Url({
        trustedOrigin: 'https://cloud.example',
        isSubscribed: true,
      }),
    ).toBeUndefined();

    expect(
      resolveSubscriptionH5Url({
        trustedOrigin: 'https://cloud.example',
        devOverrideUrl: 'http://127.0.0.1:5173/',
        isSubscribed: false,
      }),
    ).toBe('http://127.0.0.1:5173/');

    expect(
      resolveSubscriptionH5Url({
        isSubscribed: false,
      }),
    ).toBeUndefined();
  });

  test('checks same origin strictly except about:blank', () => {
    const allowed = 'https://cloud.example/app/subscription';
    expect(isSameSubscriptionH5Origin('about:blank', allowed)).toBe(true);
    expect(
      isSameSubscriptionH5Origin('https://cloud.example/app/subscription?step=2', allowed),
    ).toBe(true);
    expect(isSameSubscriptionH5Origin('https://evil.example', allowed)).toBe(false);
    expect(isSameSubscriptionH5Origin('not-a-url', allowed)).toBe(false);
  });
});

describe('subscriptionH5Bridge', () => {
  test('parses valid commands and rejects malformed or unknown payloads', () => {
    expect(parseSubscriptionH5Command('{"type":"ready"}')).toEqual({ type: 'ready' });
    expect(parseSubscriptionH5Command('{"type":"select_plan","planId":"plus"}')).toEqual({
      type: 'select_plan',
      planId: 'plus',
    });
    expect(
      parseSubscriptionH5Command('{"type":"subscribe","planId":"plus","agreed":true}'),
    ).toEqual({
      type: 'subscribe',
      planId: 'plus',
      agreed: true,
    });
    expect(parseSubscriptionH5Command('{"type":"open_legal_link","kind":"quota_details"}')).toEqual(
      {
        type: 'open_legal_link',
        kind: 'quota_details',
      },
    );
    expect(
      parseSubscriptionH5Command('{"type":"open_url","url":"https://evil.com"}'),
    ).toBeUndefined();
    expect(parseSubscriptionH5Command('{"type":"subscribe"}')).toBeUndefined();
    expect(parseSubscriptionH5Command('not-json')).toBeUndefined();
  });

  test('resolves primary action mode across sign-in, retry, manage, disabled, and subscribe', () => {
    expect(
      resolveSubscriptionH5PrimaryActionMode({
        isSubscribed: false,
        actionProps: { requiresSignIn: true },
      }),
    ).toBe('sign_in');
    expect(
      resolveSubscriptionH5PrimaryActionMode({
        isSubscribed: false,
        actionProps: { canRetryStoreProducts: true },
      }),
    ).toBe('retry_store');
    expect(resolveSubscriptionH5PrimaryActionMode({ isSubscribed: true })).toBe('manage');
    expect(
      resolveSubscriptionH5PrimaryActionMode({
        isSubscribed: false,
        actionProps: { isPrimaryDisabled: true, onPrimaryAction: jest.fn() },
      }),
    ).toBe('disabled');
    expect(
      resolveSubscriptionH5PrimaryActionMode({
        isSubscribed: false,
        actionProps: { onPrimaryAction: jest.fn() },
      }),
    ).toBe('subscribe');
  });

  test('builds state snapshot with store pricing override and escapes dispatch script safely', () => {
    const plusPlan = {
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
    const proPlan = {
      id: 'pro',
      display_name: 'Cherry Pro',
      is_free: false,
      purchase_available: false,
    };
    const summary: CloudSubscriptionSummary = {
      isEligible: true,
      isSubscribed: false,
      availablePaidPlans: [plusPlan, proPlan],
      featuredAvailablePlan: plusPlan,
      activeQuotaWindows: [],
      includedModels: [],
      planAllowanceGroups: [],
      freeModels: [],
    };
    const state = buildSubscriptionH5State({
      summary,
      selectedPlan: plusPlan,
      request: { source: 'usage', modelName: 'Model <X>', agreed: true },
      actionProps: {
        region: 'global',
        storeChannel: 'app_store',
        priceOverrideLabel: '$8.99/mo',
        offerBadge: 'Intro offer',
        storeDescription: 'Store description',
        onPrimaryAction: jest.fn(),
        onRestore: jest.fn(),
      },
      language: 'en-US',
      t: i18n.t,
      theme: 'dark',
      platform: 'ios',
      safeArea: { top: 59, right: 0, bottom: 34, left: 0 },
      isSignedIn: true,
      storePriceByPlanId: {
        pro: { priceLabel: '$19.99/mo', description: 'Pro description' },
      },
    });

    expect(state).toMatchObject({
      version: SUBSCRIPTION_H5_BRIDGE_VERSION,
      theme: 'dark',
      platform: 'ios',
      region: 'global',
      isSignedIn: true,
      initialAgreed: true,
      requiresAgreement: true,
      supportsRestore: true,
      supportsWebCheckout: false,
      primaryActionMode: 'subscribe',
      contextualModelName: 'Model <X>',
      plans: [
        {
          id: 'plus',
          displayName: 'Cherry Plus',
          priceLabel: '$8.99/mo',
          offerBadge: 'Intro offer',
          storeDescription: 'Store description',
          canPurchase: true,
        },
        {
          id: 'pro',
          displayName: 'Cherry Pro',
          priceLabel: '$19.99/mo',
          storeDescription: 'Pro description',
          canPurchase: false,
        },
      ],
    });

    const script = createSubscriptionH5DispatchScript(state);
    expect(script).toContain('\\u003cX\\u003e');
    expect(script).not.toContain('<X>');
  });

  test('keeps selected plan purchasable when resuming a pending order', () => {
    const unavailablePlan = {
      id: 'plus',
      display_name: 'Cherry Plus',
      is_free: false,
      purchase_available: false,
    };
    const otherUnavailablePlan = {
      id: 'pro',
      display_name: 'Cherry Pro',
      is_free: false,
      purchase_available: false,
    };
    const summary: CloudSubscriptionSummary = {
      isEligible: true,
      isSubscribed: false,
      availablePaidPlans: [unavailablePlan, otherUnavailablePlan],
      featuredAvailablePlan: unavailablePlan,
      activeQuotaWindows: [],
      includedModels: [],
      planAllowanceGroups: [],
      freeModels: [],
    };
    const state = buildSubscriptionH5State({
      summary,
      selectedPlan: unavailablePlan,
      request: { source: 'settings' },
      actionProps: {
        region: 'cn',
        canResumePendingOrder: true,
        onPrimaryAction: jest.fn(),
      },
      language: 'zh-CN',
      t: i18n.t,
      theme: 'light',
      platform: 'android',
      safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
      isSignedIn: true,
    });

    expect(state.primaryActionMode).toBe('subscribe');
    expect(state.canResumePendingOrder).toBe(true);
    expect(state.plans.map((p) => ({ id: p.id, canPurchase: p.canPurchase }))).toEqual([
      { id: 'plus', canPurchase: true },
      { id: 'pro', canPurchase: false },
    ]);
  });
});
