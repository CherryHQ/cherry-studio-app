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
    {
      $: {
        'android:name': 'com.cherryai.cherrystudio_app.wxapi.WXEntryActivity',
        'android:exported': 'true',
        'android:launchMode': 'singleTop',
        'android:taskAffinity': 'com.cherryai.cherrystudio_app',
        'android:theme': '@android:style/Theme.Translucent.NoTitleBar',
      },
    },
  ]);
});

test.each(['com.cherryai.cherrystudio_app', 'com.cherryai.cherrystudio_app.dev'])(
  'generates WXPayEntryActivity.kt and WXEntryActivity.kt under the dynamic Android package %s',
  async (packageName) => {
    const config = createConfig(packageName, tmpRoot);
    await withWechatPay(config);

    const wxapiDir = path.join(tmpRoot, 'app/src/main/java', ...packageName.split('.'), 'wxapi');
    const paySource = await fs.readFile(path.join(wxapiDir, 'WXPayEntryActivity.kt'), 'utf8');
    expect(paySource).toContain(`package ${packageName}.wxapi`);
    expect(paySource).toContain('WechatPayBridge.handleEntryIntent(this, intent)');
    expect(paySource).toContain('class WXPayEntryActivity : Activity()');

    const entrySource = await fs.readFile(path.join(wxapiDir, 'WXEntryActivity.kt'), 'utf8');
    expect(entrySource).toContain(`package ${packageName}.wxapi`);
    expect(entrySource).toContain('class WXEntryActivity : Activity()');
    expect(entrySource).toContain('finish()');
  },
);
