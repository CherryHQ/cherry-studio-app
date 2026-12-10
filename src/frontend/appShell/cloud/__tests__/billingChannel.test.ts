import type { CloudBillingMethods, CloudBillingMethodsState } from '@/shared/contracts/cloud';

import {
  cloudBillingMethodLabelKey,
  cloudBillingMethodSurface,
  resolveCloudBillingResolution,
} from '../billingChannel';

const alipayWeb = {
  provider: 'alipay',
  method: 'alipay_web',
  available_for_session: true,
  checkout_surface: 'web',
  available_on: ['web', 'desktop'],
};
const alipayApp = { provider: 'alipay', method: 'alipay_app', available_for_session: true };
const stripe = { provider: 'stripe', method: 'stripe_web', available_for_session: true };
const play = { provider: 'google_play', method: 'google_play', available_for_session: true };
const store = { provider: 'app_store', method: 'app_store', available_for_session: true };

function ready(overrides: Partial<CloudBillingMethods> = {}): CloudBillingMethodsState {
  return {
    phase: 'ready',
    data: {
      client_platform: 'android',
      distribution_channel: 'production-apk',
      region: 'cn',
      channel_status: 'recognized',
      new_purchase_available: true,
      payment_methods: [alipayWeb],
      ...overrides,
    },
  };
}

const apk = { platform: 'android', distributionChannel: 'production-apk' } as const;

test.each(['production-apk', 'production-domestic-stores'] as const)(
  'uses the server-selected web method for %s when available for the session',
  (distributionChannel) => {
    const pkg = { platform: 'android', distributionChannel };
    expect(
      resolveCloudBillingResolution({
        ...pkg,
        billingState: ready({ distribution_channel: distributionChannel }),
      }),
    ).toMatchObject({
      canPurchase: true,
      primaryMethod: 'alipay_web',
      primarySurface: 'web',
      region: 'cn',
      channelStatus: 'recognized',
      distributionChannel,
    });
    expect(
      resolveCloudBillingResolution({
        ...pkg,
        billingState: ready({
          region: 'global',
          distribution_channel: distributionChannel,
          payment_methods: [stripe],
        }),
      }),
    ).toMatchObject({
      canPurchase: true,
      primaryMethod: 'stripe_web',
      primarySurface: 'web',
      region: 'global',
    });
  },
);

test('prioritizes Alipay Web over Alipay App when both are eligible and implemented', () => {
  const billingState = ready({ payment_methods: [stripe, alipayApp, alipayWeb] });
  expect(
    resolveCloudBillingResolution({
      ...apk,
      billingState,
      implementedMethods: ['stripe_web', 'alipay_app', 'alipay_web'],
    }),
  ).toMatchObject({
    primaryMethod: 'alipay_web',
    secondaryMethods: ['stripe_web', 'alipay_app'],
  });
  expect(
    resolveCloudBillingResolution({
      ...apk,
      billingState: ready({ payment_methods: [alipayApp] }),
    }),
  ).toMatchObject({
    canPurchase: false,
    unavailableReason: 'method_not_implemented',
    packageMethod: 'alipay_app',
  });
});

test.each([
  {
    platform: 'android',
    distributionChannel: 'production-google-play',
    storeChannel: 'google_play',
    manageUrl: 'https://play.google.com/store/account/subscriptions',
  },
  {
    platform: 'ios',
    distributionChannel: 'production-ios',
    storeChannel: 'app_store',
    manageUrl: 'https://apps.apple.com/account/subscriptions',
  },
] as const)(
  'restricts $distributionChannel to its own store and keeps management and restore',
  ({ platform, distributionChannel, storeChannel, manageUrl }) => {
    const pkg = { platform, distributionChannel };
    const payment_methods = [alipayWeb, alipayApp, stripe, play, store];
    const implementedMethods = [
      'alipay_web',
      'alipay_app',
      'stripe_web',
      'app_store',
      'google_play',
    ] as const;
    expect(
      resolveCloudBillingResolution({
        ...pkg,
        billingState: ready({
          client_platform: platform,
          distribution_channel: distributionChannel,
          payment_methods,
        }),
        implementedMethods,
      }),
    ).toMatchObject({
      canPurchase: true,
      primaryMethod: storeChannel,
      primarySurface: 'native',
      secondaryMethods: [],
      supportsRestore: true,
      storeChannel,
      manageUrl,
    });
    expect(
      resolveCloudBillingResolution({
        ...pkg,
        billingState: ready({
          client_platform: platform,
          distribution_channel: distributionChannel,
          payment_methods,
        }),
      }),
    ).toMatchObject({
      canPurchase: false,
      unavailableReason: 'method_not_implemented',
      packageMethod: storeChannel,
      supportsRestore: true,
      manageUrl,
    });
    expect(
      resolveCloudBillingResolution({
        ...pkg,
        billingState: ready({
          client_platform: platform,
          distribution_channel: distributionChannel,
          payment_methods,
          new_purchase_available: false,
        }),
        implementedMethods,
      }),
    ).toMatchObject({
      canPurchase: false,
      primaryMethod: undefined,
      unavailableReason: 'purchase_disabled',
      supportsRestore: true,
      storeChannel,
      manageUrl,
    });
  },
);

test.each([
  [undefined, 'loading'],
  [{ phase: 'loading' }, 'loading'],
  [{ phase: 'unsupported' }, 'unsupported'],
  [{ phase: 'error' }, 'error'],
  [ready({ channel_status: 'legacy' }), 'legacy_session'],
  [ready({ channel_status: 'platform_mismatch' }), 'invalid_channel'],
  [ready({ channel_status: 'unrecognized' }), 'invalid_channel'],
  [ready({ distribution_channel: 'production-domestic-stores' }), 'invalid_channel'],
  [ready({ distribution_channel: null }), 'invalid_channel'],
  [ready({ client_platform: 'ios' }), 'invalid_channel'],
  [ready({ new_purchase_available: false }), 'purchase_disabled'],
  [
    ready({ payment_methods: [{ ...alipayWeb, available_for_session: false }] }),
    'region_unavailable',
  ],
  [ready({ payment_methods: [{ ...alipayWeb, method: 'future_method' }] }), 'region_unavailable'],
] as const)(
  'keeps new purchases closed and reports %s as %s',
  (billingState, unavailableReason) => {
    expect(resolveCloudBillingResolution({ ...apk, billingState })).toMatchObject({
      canPurchase: false,
      primaryMethod: undefined,
      unavailableReason,
    });
  },
);

test.each([
  { platform: 'android', distributionChannel: null },
  { platform: 'android', distributionChannel: 'production-ios' },
  { platform: 'ios', distributionChannel: 'production-apk' },
  { platform: 'web', distributionChannel: 'production-apk' },
] as const)('never guesses a channel for $platform with $distributionChannel', (pkg) => {
  expect(resolveCloudBillingResolution({ ...pkg, billingState: ready() })).toMatchObject({
    distributionChannel: null,
    canPurchase: false,
    unavailableReason: 'invalid_channel',
    supportsRestore: false,
    manageUrl: undefined,
  });
});

test('distinguishes the web and native Alipay surfaces while keeping the same label', () => {
  expect(cloudBillingMethodLabelKey('alipay_app')).toBe(cloudBillingMethodLabelKey('alipay_web'));
  expect(cloudBillingMethodSurface('alipay_app')).toBe('native');
  expect(cloudBillingMethodSurface('alipay_web')).toBe('web');
});
