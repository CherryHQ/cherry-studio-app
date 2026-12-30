import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ConfigContext } from 'expo/config';
import { zipSync } from 'fflate';

import configureApp from '../../app.config';
import appConfig from '../../app.json';
import { androidUpdatesMetadata, withEmbeddedUpdateBase } from '../release/androidUpdates';
import { otaUpdatesConfig } from '../release/otaConfig';
import { exportSchema, makeDraft } from '../release/otaExport';
import { externalOtaFile } from '../release/otaProject';

jest.mock('tsx/cjs', () => ({}));

const url = 'https://sample.account.workers.dev/v1/manifest';
const originalEnv = process.env;
const context = { config: appConfig.expo } as unknown as ConfigContext;

beforeEach(() => {
  process.env = { NODE_ENV: 'test', PROFILE: 'ota-integration', OTA_PUBLIC_MANIFEST_URL: url };
});

afterEach(() => {
  process.env = originalEnv;
});

test('the internal app trusts the manifest certificate and keeps normal cold launch behavior', () => {
  process.env.APK_UPDATES_ENABLED = 'true';
  process.env.DOMESTIC_STORES_ENABLED = 'true';
  const app = configureApp(context);
  expect(app.android?.package).toBe('com.cherryai.cherrystudio_app.ota');
  expect(app.scheme).toBe('cherrystudio-ota');
  expect(app.runtimeVersion).toEqual({ policy: 'fingerprint' });
  expect(app.updates).toEqual({
    url,
    enabled: true,
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 0,
    requestHeaders: { 'expo-channel-name': 'production-apk' },
    codeSigningCertificate: './certs/cherry-ota-integration.crt',
    codeSigningMetadata: { keyid: 'cherry-ota-v1', alg: 'rsa-v1_5-sha256' },
    enableBsdiffPatchSupport: true,
  });
  expect(Object.values(app.extra?.reporting.services)).not.toContain(true);
  expect(app.plugins).toContainEqual([
    './plugins/withAppUpdates',
    { apkUpdatesEnabled: false, domesticStoresEnabled: false },
  ]);
});

test('keeps integration credentials and server scripts outside the app checkout', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ota-config-'));
  try {
    process.env.OTA_INTEGRATION_DIR = '.';
    expect(() => externalOtaFile('OTA_INTEGRATION_DIR', 'app.json')).toThrow('absolute');
    process.env.OTA_INTEGRATION_DIR = process.cwd();
    expect(() => externalOtaFile('OTA_INTEGRATION_DIR', 'app.json')).toThrow('outside');
    process.env.OTA_SERVER_DIR = dir;
    symlinkSync(join(process.cwd(), 'app.json'), join(dir, 'linked'));
    expect(() => externalOtaFile('OTA_SERVER_DIR', 'linked')).toThrow('outside');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each(['development', 'preview', 'production', 'production-test', 'production-google-play'])(
  'the local URL cannot redirect %s',
  (profile) => {
    process.env.PROFILE = profile.startsWith('production') ? 'production' : profile;
    process.env.EAS_BUILD_PROFILE = profile;
    const app = configureApp(context);
    expect(app.updates?.url).toBe(appConfig.expo.updates.url);
    expect(app.android?.package).not.toMatch(/\.ota$/);
    process.env.PROFILE = 'ota-integration';
    expect(() => configureApp(context)).toThrow('isolated Android profile');
  },
);

test.each([
  undefined,
  'http://a.workers.dev/v1/manifest',
  'https://example.org/v1/manifest',
  url + '?token=x',
  url.replace('sample', 'user:auth@sample'),
  url + '/assets',
])('reject invalid local endpoint %s', (input) => {
  expect(() => otaUpdatesConfig(input)).toThrow('OTA_PUBLIC_MANIFEST_URL');
});

test('read the packaged signing metadata and multi-line PEM from aapt2', () => {
  const fields = androidUpdatesMetadata(String.raw`
    E: meta-data (line=1)
      A: android:name(0x01010003)="expo.modules.updates.CODE_SIGNING_METADATA"
      A: android:value(0x01010024)="{\"keyid\":\"cherry-ota-v1\"}" (Raw: "{}")
    E: meta-data (line=2)
      A: android:name="expo.modules.updates.CODE_SIGNING_CERTIFICATE"
      A: android:value="first
          second\nthird" (Raw: "first\nsecond\nthird")
    E: activity
  `);
  expect(fields.get('CODE_SIGNING_METADATA')).toBe('{"keyid":"cherry-ota-v1"}');
  expect(fields.get('CODE_SIGNING_CERTIFICATE')).toBe('first\nsecond\nthird');
});

describe('first update from the embedded Android bundle', () => {
  const id = 'aaaaaaaa-1234-4321-8888-000000000001';
  const bytes = new Uint8Array([0xc6, 0x1f, 0, 0xff, 0x0a, 0x20]);
  const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
  let dir: string;
  let apk: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ota-embedded-'));
    apk = join(dir, 'internal.apk');
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function fixture(bundle: Uint8Array) {
    const archive = zipSync({
      'assets/index.android.bundle': bundle,
      'assets/other.bin': new Uint8Array([1, 2, 3]),
    });
    writeFileSync(apk, archive);
    return { localBuildId: digest(archive), embeddedUpdateId: id };
  }

  test('provides exact binary bytes to the publisher and removes the temporary base', async () => {
    const path = await withEmbeddedUpdateBase(apk, fixture(bytes), async (base) => {
      expect(base).toMatchObject({ updateId: id, sha256Hex: digest(bytes), size: bytes.length });
      expect(readFileSync(base.path)).toEqual(Buffer.from(bytes));
      return base.path;
    });
    expect(existsSync(path)).toBe(false);
  });

  test('does not publish an empty base or a replacement APK under the original ID', async () => {
    const publish = jest.fn();
    await expect(withEmbeddedUpdateBase(apk, fixture(new Uint8Array()), publish)).rejects.toThrow(
      'Empty embedded',
    );
    const native = fixture(bytes);
    fixture(new Uint8Array([1]));
    await expect(withEmbeddedUpdateBase(apk, native, publish)).rejects.toThrow('changed');
    expect(publish).not.toHaveBeenCalled();
  });

  test('removes the base if the upload fails', async () => {
    let path = '';
    await expect(
      withEmbeddedUpdateBase(apk, fixture(bytes), async (base) => {
        path = base.path;
        throw new Error('upload failed');
      }),
    ).rejects.toThrow('upload failed');
    expect(existsSync(path)).toBe(false);
  });
});

test('the upload descriptor contains only Metro assets and detects changed or unsafe inputs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ota-fixture-'));
  try {
    const asset = 'assets/' + 'a'.repeat(32);
    const bundle = '_expo/static/js/android/index-123.hbc';
    const meta = (ext: string) =>
      writeFileSync(
        join(dir, 'metadata.json'),
        JSON.stringify({
          version: 0,
          bundler: 'metro',
          fileMetadata: { android: { bundle, assets: [{ path: asset, ext }] } },
        }),
      );
    mkdirSync(join(dir, 'assets'));
    mkdirSync(join(dir, '_expo/static/js/android'), { recursive: true });
    writeFileSync(join(dir, bundle), 'bundle');
    writeFileSync(join(dir, asset), 'image');
    meta('png');
    const app = configureApp(context);
    const exported = exportSchema.parse({
      channel: 'production-apk',
      platform: 'android',
      commitSha: 'b'.repeat(40),
      runtimeVersion: 'c'.repeat(40),
      expoClient: { ...app, sdkVersion: '58.0.0' },
    });
    const draft = () => makeDraft(dir, exported, 'Integration smoke test');
    expect(draft).toThrow();
    writeFileSync(join(dir, bundle + '.map'), 'private');
    const data = draft();
    expect(draft()).toEqual(data);
    expect(data.assets).toEqual([
      { path: asset, key: 'a'.repeat(32), contentType: 'image/png', fileExtension: '.png' },
    ]);
    expect(JSON.stringify(data)).not.toContain('.map');
    expect(data.expoClient).not.toHaveProperty('plugins');
    expect(data.expoClient.extra.eas).not.toHaveProperty('build');
    writeFileSync(join(dir, bundle), 'changed');
    expect(draft().idempotencyKey).not.toBe(data.idempotencyKey);
    meta('map');
    expect(draft).toThrow('private');
    meta('png');
    rmSync(join(dir, asset));
    symlinkSync(join(dir, bundle + '.map'), join(dir, asset));
    expect(draft).toThrow('Invalid Expo export file');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
