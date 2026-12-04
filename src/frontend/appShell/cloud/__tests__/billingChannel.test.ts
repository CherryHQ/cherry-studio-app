import { resolveCloudBillingCapability } from '../billingChannel';

test('uses App Store subscriptions on iOS even for CNY plans', () => {
  expect(resolveCloudBillingCapability({ platform: 'ios', currency: 'CNY' })).toEqual({
    channel: 'app_store',
    surface: 'native',
    supportsRestore: true,
    manageUrl: 'https://apps.apple.com/account/subscriptions',
  });
});

test.each(['USD', undefined])('uses Google Play on Android with currency %s', (currency) => {
  expect(resolveCloudBillingCapability({ platform: 'android', currency })).toEqual({
    channel: 'google_play',
    surface: 'native',
    supportsRestore: true,
    manageUrl: 'https://play.google.com/store/account/subscriptions',
  });
});

test.each(['CNY', 'cny', ' cny '])('uses Alipay on Android with currency %s', (currency) => {
  expect(resolveCloudBillingCapability({ platform: 'android', currency })).toEqual({
    channel: 'web_alipay',
    surface: 'web',
    supportsRestore: false,
  });
});

test.each(['web', 'windows'])('uses web Stripe on %s even for CNY plans', (platform) => {
  expect(resolveCloudBillingCapability({ platform, currency: 'CNY' })).toEqual({
    channel: 'web_stripe',
    surface: 'web',
    supportsRestore: false,
  });
});
