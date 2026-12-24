import type { CloudBillingMethods, CloudBillingMethodsState } from '@/shared/contracts/cloud';

import { getNativeStoreBilling } from '../../../../../modules/store-billing';
import { getNativeWechatPay } from '../../../../../modules/wechat-pay';
import { storeMocks } from '../__fixtures__/storeBillingFixtures';
import {
  canShowCloudUpgradeEntries,
  cloudBillingMethodSurface,
  findStoreProductMapping,
  getPublicAppStorePlanProducts,
  getStoreProductMappings,
  matchPublicAppStoreProducts,
  resolveCloudBillingResolution,
} from '../billingChannel';
import { getImplementedBillingMethods } from '../storeBillingClient';

jest.mock('../../../../../modules/store-billing', () => ({ getNativeStoreBilling: jest.fn() }));
jest.mock('../../../../../modules/wechat-pay', () => ({ getNativeWechatPay: jest.fn() }));

beforeEach(() => {
  jest.mocked(getNativeStoreBilling).mockReturnValue(null);
  jest.mocked(getNativeWechatPay).mockReturnValue(null);
});

const alipayWeb = {
  provider: 'alipay',
  method: 'alipay_web',
  available_for_session: true,
  checkout_surface: 'web',
  available_on: ['web', 'desktop'],
};
const alipayApp = { provider: 'alipay', method: 'alipay_app', available_for_session: true };
const wechatApp = { provider: 'wechat', method: 'wechat_app', available_for_session: true };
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

test('prioritizes Alipay App over Alipay Web when both are eligible and implemented', () => {
  const billingState = ready({ payment_methods: [stripe, alipayWeb, alipayApp] });
  expect(
    resolveCloudBillingResolution({
      ...apk,
      billingState,
      implementedMethods: ['stripe_web', 'alipay_app', 'alipay_web'],
    }),
  ).toMatchObject({
    primaryMethod: 'alipay_app',
    primarySurface: 'native',
    secondaryMethods: ['stripe_web', 'alipay_web'],
  });
  expect(
    resolveCloudBillingResolution({
      ...apk,
      billingState: ready({ payment_methods: [alipayApp] }),
    }),
  ).toMatchObject({
    canPurchase: true,
    primaryMethod: 'alipay_app',
    primarySurface: 'native',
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

test('distinguishes the web and native Alipay surfaces', () => {
  expect(cloudBillingMethodSurface('alipay_app')).toBe('native');
  expect(cloudBillingMethodSurface('alipay_web')).toBe('web');
});

test('uses the native store by default only on its matching distribution', () => {
  jest.mocked(getNativeStoreBilling).mockReturnValue(storeMocks().native);
  expect(
    resolveCloudBillingResolution({
      platform: 'android',
      distributionChannel: 'production-google-play',
      billingState: ready({
        distribution_channel: 'production-google-play',
        payment_methods: [play, stripe],
      }),
    }),
  ).toMatchObject({ primaryMethod: 'google_play', primarySurface: 'native' });
  expect(
    resolveCloudBillingResolution({
      platform: 'android',
      distributionChannel: 'production-google-play',
      billingState: ready({
        distribution_channel: 'production-google-play',
        payment_methods: [stripe],
      }),
    }),
  ).toMatchObject({ canPurchase: false, primaryMethod: undefined });
});

test('uses only explicit store product IDs and requires a Google Play base plan', () => {
  const billingState = ready({
    payment_methods: [
      {
        ...alipayWeb,
        provider: 'google_play',
        products: [{ plan_id: 'web', product_id: 'wrong' }],
      },
      { ...store, products: [{ plan_id: 'plus', product_id: 'app-store-plus' }] },
      {
        ...play,
        products: [
          { plan_id: 'missing', product_id: 'play-plus' },
          { plan_id: 'blank', product_id: 'play-plus', base_plan_id: ' ' },
          { plan_id: 'plus', product_id: 'play-plus', base_plan_id: 'monthly' },
        ],
      },
    ],
  });

  expect(getStoreProductMappings(billingState, 'google_play')).toEqual([
    { plan_id: 'plus', product_id: 'play-plus', base_plan_id: 'monthly' },
  ]);
  expect(findStoreProductMapping(billingState, 'app_store', 'plus')).toEqual({
    plan_id: 'plus',
    product_id: 'app-store-plus',
  });
  expect(findStoreProductMapping(billingState, 'google_play', 'web')).toBeUndefined();
  expect(getStoreProductMappings({ phase: 'loading' }, 'app_store')).toEqual([]);
});

test('makes Alipay App available on Android independently of the store SDK', () => {
  expect(getImplementedBillingMethods('android')).toEqual([
    'alipay_web',
    'stripe_web',
    'alipay_app',
  ]);
  expect(getImplementedBillingMethods('ios')).not.toContain('alipay_app');
  jest.mocked(getNativeStoreBilling).mockReturnValue(storeMocks().native);
  expect(getImplementedBillingMethods('android')).toContain('google_play');
  expect(getImplementedBillingMethods('ios')).not.toContain('alipay_app');
});

test('does not start Alipay App checkout when the Cloud deployment is global', () => {
  expect(
    resolveCloudBillingResolution({
      ...apk,
      billingState: ready({ region: 'global', payment_methods: [alipayApp, stripe] }),
    }),
  ).toMatchObject({ primaryMethod: 'stripe_web', secondaryMethods: [] });
});

test('gates unsubscribed upgrade entries on any definitively unpurchasable channel', () => {
  jest.mocked(getNativeStoreBilling).mockReturnValue(storeMocks('google_play').native);
  const googlePlay = {
    platform: 'android',
    distributionChannel: 'production-google-play',
  } as const;
  const playProducts = [{ plan_id: 'plus', product_id: 'play-plus', base_plan_id: 'monthly' }];
  const ios = { platform: 'ios', distributionChannel: 'production-ios' } as const;
  const iosProducts = [{ plan_id: 'plus', product_id: 'app-store-plus' }];

  expect(canShowCloudUpgradeEntries({ ...googlePlay, billingState: undefined })).toBe(false);
  expect(canShowCloudUpgradeEntries({ ...googlePlay, billingState: { phase: 'idle' } })).toBe(
    false,
  );
  expect(canShowCloudUpgradeEntries({ ...googlePlay, billingState: { phase: 'loading' } })).toBe(
    false,
  );
  expect(canShowCloudUpgradeEntries({ ...googlePlay, billingState: { phase: 'error' } })).toBe(
    false,
  );
  expect(
    canShowCloudUpgradeEntries({ ...googlePlay, billingState: { phase: 'unsupported' } }),
  ).toBe(false);
  expect(
    canShowCloudUpgradeEntries({
      ...googlePlay,
      billingState: ready({
        distribution_channel: 'production-google-play',
        new_purchase_available: false,
        payment_methods: [{ ...play, products: playProducts }],
      }),
    }),
  ).toBe(false);
  expect(
    canShowCloudUpgradeEntries({
      ...googlePlay,
      billingState: ready({
        distribution_channel: 'production-google-play',
        payment_methods: [{ ...play, products: [] }],
      }),
    }),
  ).toBe(false);
  expect(
    canShowCloudUpgradeEntries({
      ...googlePlay,
      billingState: ready({
        distribution_channel: 'production-google-play',
        payment_methods: [{ ...play, products: [{ plan_id: 'plus', product_id: 'play-plus' }] }],
      }),
    }),
  ).toBe(false);
  expect(
    canShowCloudUpgradeEntries({
      ...googlePlay,
      billingState: ready({
        distribution_channel: 'production-google-play',
        payment_methods: [{ ...play, products: playProducts }],
      }),
    }),
  ).toBe(true);

  expect(canShowCloudUpgradeEntries({ ...ios, billingState: undefined })).toBe(true);
  expect(canShowCloudUpgradeEntries({ ...ios, billingState: { phase: 'loading' } })).toBe(true);
  expect(canShowCloudUpgradeEntries({ ...apk, billingState: undefined })).toBe(true);
  expect(canShowCloudUpgradeEntries({ ...apk, billingState: { phase: 'unsupported' } })).toBe(true);
  expect(
    canShowCloudUpgradeEntries({
      platform: 'android',
      distributionChannel: 'production-domestic-stores',
      billingState: undefined,
    }),
  ).toBe(true);
  expect(
    canShowCloudUpgradeEntries({
      platform: 'android',
      distributionChannel: undefined,
      billingState: undefined,
    }),
  ).toBe(true);

  expect(
    canShowCloudUpgradeEntries({
      ...apk,
      billingState: ready({ channel_status: 'legacy' }),
    }),
  ).toBe(true);
  expect(canShowCloudUpgradeEntries({ ...apk, billingState: ready() })).toBe(true);
  expect(
    canShowCloudUpgradeEntries({
      ...apk,
      billingState: ready({ new_purchase_available: false }),
    }),
  ).toBe(false);
  expect(
    canShowCloudUpgradeEntries({
      ...apk,
      billingState: ready({ payment_methods: [{ ...alipayWeb, available_for_session: false }] }),
    }),
  ).toBe(false);
  expect(
    canShowCloudUpgradeEntries({
      ...apk,
      billingState: ready({ channel_status: 'unrecognized' }),
    }),
  ).toBe(false);

  expect(
    canShowCloudUpgradeEntries({
      ...ios,
      billingState: ready({
        client_platform: 'ios',
        distribution_channel: 'production-ios',
        payment_methods: [{ ...store, products: iosProducts }],
      }),
      implementedMethods: ['app_store'],
    }),
  ).toBe(true);
  expect(
    canShowCloudUpgradeEntries({
      ...ios,
      billingState: ready({
        client_platform: 'ios',
        distribution_channel: 'production-ios',
        payment_methods: [{ ...store, products: [] }],
      }),
      implementedMethods: ['app_store'],
    }),
  ).toBe(false);
  expect(
    canShowCloudUpgradeEntries({
      ...ios,
      billingState: ready({
        client_platform: 'ios',
        distribution_channel: 'production-ios',
        payment_methods: [{ ...store, products: iosProducts }],
      }),
      implementedMethods: [],
    }),
  ).toBe(false);
});

test('extracts public App Store product candidates and matches the first store product per plan', () => {
  const planProducts = getPublicAppStorePlanProducts([
    { id: 'plus', app_store_product_ids: [' plus.month ', 'plus.month', 'plus.fallback', '  '] },
    { id: 'flash', app_store_product_ids: ['flash.month'] },
    { id: 'free', app_store_product_ids: undefined },
    { id: 'blank', app_store_product_ids: ['  '] },
  ]);
  expect(planProducts).toEqual([
    { plan_id: 'plus', product_ids: ['plus.month', 'plus.fallback'] },
    { plan_id: 'flash', product_ids: ['flash.month'] },
  ]);

  expect(
    matchPublicAppStoreProducts(planProducts, [
      { productId: 'plus.fallback', displayPrice: '$9.99' },
      { productId: 'plus.month', displayPrice: '¥18' },
      { productId: 'flash.month', displayPrice: '$7.99' },
    ]),
  ).toEqual({
    byPlanId: {
      plus: { productId: 'plus.month', displayPrice: '¥18' },
      flash: { productId: 'flash.month', displayPrice: '$7.99' },
    },
    complete: true,
  });

  expect(
    matchPublicAppStoreProducts(planProducts, [
      { productId: 'plus.fallback', displayPrice: '$9.99' },
    ]),
  ).toEqual({
    byPlanId: { plus: { productId: 'plus.fallback', displayPrice: '$9.99' } },
    complete: false,
  });
});

test('allows WeChat Pay only on Android non-Play cn channels when native WechatPay is present', () => {
  const nativeWechat = {
    apiVersion: 1,
    isWechatInstalled: jest.fn(),
    launchMiniProgram: jest.fn(),
  };
  jest.mocked(getNativeWechatPay).mockReturnValue(nativeWechat);

  for (const distributionChannel of ['production-apk', 'production-domestic-stores'] as const) {
    expect(
      resolveCloudBillingResolution({
        platform: 'android',
        distributionChannel,
        billingState: ready({
          distribution_channel: distributionChannel,
          payment_methods: [stripe, wechatApp, alipayApp],
        }),
      }),
    ).toMatchObject({
      canPurchase: true,
      primaryMethod: 'wechat_app',
      primarySurface: 'native',
      secondaryMethods: ['alipay_app', 'stripe_web'],
    });
  }

  expect(
    resolveCloudBillingResolution({
      ...apk,
      billingState: ready({ region: 'global', payment_methods: [wechatApp, stripe] }),
    }),
  ).toMatchObject({ primaryMethod: 'stripe_web', secondaryMethods: [] });

  expect(
    resolveCloudBillingResolution({
      platform: 'android',
      distributionChannel: 'production-google-play',
      billingState: ready({
        distribution_channel: 'production-google-play',
        payment_methods: [wechatApp],
      }),
    }),
  ).toMatchObject({ canPurchase: false, unavailableReason: 'region_unavailable' });

  expect(
    resolveCloudBillingResolution({
      platform: 'ios',
      distributionChannel: 'production-ios',
      billingState: ready({
        client_platform: 'ios',
        distribution_channel: 'production-ios',
        payment_methods: [wechatApp],
      }),
    }),
  ).toMatchObject({ canPurchase: false, unavailableReason: 'region_unavailable' });
  expect(cloudBillingMethodSurface('wechat_app')).toBe('native');
});
