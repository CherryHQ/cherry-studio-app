import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { AndroidConfig } from 'expo/config-plugins';

type Manifest = AndroidConfig.Manifest.AndroidManifest;
type NativeConfig = {
  android?: { package?: string };
  androidManifest: Manifest;
  platformProjectRoot: string;
};

jest.mock('expo/config-plugins', () => {
  const actual = jest.requireActual('expo/config-plugins');
  return {
    AndroidConfig: actual.AndroidConfig,
    withAndroidManifest: (
      config: NativeConfig,
      action: (mod: { modResults: Manifest }) => unknown,
    ) => {
      action({ modResults: config.androidManifest });
      return config;
    },
    withDangerousMod: (
      config: NativeConfig,
      [platform, action]: [
        string,
        (mod: NativeConfig & { modRequest: { platformProjectRoot: string } }) => Promise<unknown>,
      ],
    ) => {
      if (platform !== 'android') return config;
      return action({
        ...config,
        modRequest: { platformProjectRoot: config.platformProjectRoot },
      });
    },
  };
});

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo config plugins are CommonJS.
const withWechatPay = require('../withWechatPay') as (
  config: NativeConfig,
) => Promise<NativeConfig>;

function createConfig(
  packageName: string,
  platformProjectRoot: string,
  queries: Manifest['manifest']['queries'] = [],
  activities: NonNullable<Manifest['manifest']['application']>[number]['activity'] = [],
): NativeConfig {
  return {
    android: { package: packageName },
    platformProjectRoot,
    androidManifest: {
      manifest: {
        $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
        queries,
        application: [{ $: { 'android:name': '.MainApplication' }, activity: activities }],
      },
    },
  };
}

let tmpRoot: string;

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'with-wechat-pay-'));
});

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true });
});

test('declares com.tencent.mm query and WXPayEntryActivity idempotently while preserving unrelated entries', async () => {
  const unrelatedQuery = { package: [{ $: { 'android:name': 'com.example.other' } }] };
  const unrelatedActivity = {
    $: { 'android:name': '.MainActivity', 'android:exported': 'true' as const },
  };
  const initial = createConfig(
    'com.cherryai.cherrystudio_app',
    tmpRoot,
    [unrelatedQuery],
    [unrelatedActivity],
  );

  const first = await withWechatPay(initial);
  const second = await withWechatPay(first);

  expect(second.androidManifest.manifest.queries).toEqual([
    unrelatedQuery,
    { package: [{ $: { 'android:name': 'com.tencent.mm' } }] },
  ]);
  expect(second.androidManifest.manifest.application?.[0]?.activity).toEqual([
    unrelatedActivity,
    {
      $: {
        'android:name': 'com.cherryai.cherrystudio_app.wxapi.WXPayEntryActivity',
        'android:exported': 'true',
        'android:launchMode': 'singleTop',
        'android:taskAffinity': 'com.cherryai.cherrystudio_app',
        'android:theme': '@android:style/Theme.Translucent.NoTitleBar',
      },
    },
  ]);
});

test.each(['com.cherryai.cherrystudio_app', 'com.cherryai.cherrystudio_app.dev'])(
  'generates WXPayEntryActivity.kt under the dynamic Android package %s',
  async (packageName) => {
    const config = createConfig(packageName, tmpRoot);
    await withWechatPay(config);

    const expectedFile = path.join(
      tmpRoot,
      'app/src/main/java',
      ...packageName.split('.'),
      'wxapi/WXPayEntryActivity.kt',
    );
    const source = await fs.readFile(expectedFile, 'utf8');
    expect(source).toContain(`package ${packageName}.wxapi`);
    expect(source).toContain('WechatPayBridge.handleEntryIntent(this, intent)');
    expect(source).toContain('class WXPayEntryActivity : Activity()');
  },
);
