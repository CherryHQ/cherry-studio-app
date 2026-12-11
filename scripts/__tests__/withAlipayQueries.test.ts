import type { AndroidConfig } from 'expo/config-plugins';

type Manifest = AndroidConfig.Manifest.AndroidManifest;
type NativeConfig = { androidManifest: Manifest };

jest.mock('expo/config-plugins', () => ({
  withAndroidManifest: (
    config: NativeConfig,
    action: (mod: { modResults: Manifest }) => unknown,
  ) => {
    action({ modResults: config.androidManifest });
    return config;
  },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo config plugins are CommonJS.
const withAlipayQueries = require('../withAlipayQueries') as (config: NativeConfig) => NativeConfig;

const alipayIntent = {
  action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
  data: [{ $: { 'android:scheme': 'alipays' } }],
};

function manifest(queries: Manifest['manifest']['queries'] = []): NativeConfig {
  return {
    androidManifest: {
      manifest: { $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' }, queries },
    },
  };
}

test('declares scheme-only package visibility exactly once', () => {
  const config = withAlipayQueries(withAlipayQueries(manifest()));
  expect(config.androidManifest.manifest.queries).toEqual([{ intent: [alipayIntent] }]);
});

test('preserves all unrelated queries, including a different action for alipays', () => {
  const unrelated = {
    package: [{ $: { 'android:name': 'com.example.other' } }],
    intent: [
      { ...alipayIntent, action: [{ $: { 'android:name': 'android.intent.action.SEND' } }] },
      { ...alipayIntent, data: [{ $: { 'android:scheme': 'uuremote' } }] },
    ],
  };
  const config = withAlipayQueries(withAlipayQueries(manifest([unrelated])));
  expect(config.androidManifest.manifest.queries).toEqual([unrelated, { intent: [alipayIntent] }]);
});

test.each([
  alipayIntent,
  { ...alipayIntent, data: [{ $: { 'android:scheme': 'alipays', 'android:host': 'pay' } }] },
])('reuses an existing Alipay VIEW query %#', (intent) => {
  const existing = { intent: [intent] };
  expect(withAlipayQueries(manifest([existing])).androidManifest.manifest.queries).toEqual([
    existing,
  ]);
});
