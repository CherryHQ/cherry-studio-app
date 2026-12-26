import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { ConfigContext } from 'expo/config';
import { parse as parseYaml } from 'yaml';

import configureApp from '../../app.config';
import appConfig from '../../app.json';
import {
  distributeGooglePlayInternal,
  distributeTestFlight,
  GOOGLE_PLAY_INTERNAL_RELEASE_STATUS,
  GOOGLE_PLAY_INTERNAL_TRACK,
  inspectBranchArtifact,
  validateConfigServiceOrigin,
} from '../distributeBranchTest';
import type { RunStoreCommand } from '../release/appStoreDirect';

jest.mock('tsx/cjs', () => ({}));

const REPO_ROOT = resolve(__dirname, '../..');
const tempDirs: string[] = [];

const { privateKey: TEST_PLAY_PRIVATE_KEY } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const { privateKey: TEST_ASC_PRIVATE_KEY } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cherry-branch-dist-test-'));
  tempDirs.push(dir);
  return dir;
}

function makeArtifactFile(
  filename: string,
  contents = 'synthetic-binary-bytes',
): {
  path: string;
  sha256: string;
  size: number;
} {
  const dir = makeTempDir();
  const filePath = join(dir, filename);
  const buffer = Buffer.from(contents);
  writeFileSync(filePath, buffer);
  return {
    path: filePath,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    size: buffer.length,
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('validateConfigServiceOrigin', () => {
  it('accepts bare HTTPS origins and trims trailing slashes', () => {
    expect(validateConfigServiceOrigin('https://config-staging.cherry-ai.com')).toBe(
      'https://config-staging.cherry-ai.com',
    );
    expect(validateConfigServiceOrigin('  https://config-staging.cherry-ai.com///  ')).toBe(
      'https://config-staging.cherry-ai.com',
    );
    expect(validateConfigServiceOrigin('https://config.example.test:8443/')).toBe(
      'https://config.example.test:8443',
    );
  });

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['https://config.example.test/v1', 'path must be empty'],
    ['http://config.example.test', 'protocol must be https:'],
    ['https://user:pass@config.example.test', 'credentials, query, and hash are not allowed'],
    ['https://config.example.test?foo=bar', 'credentials, query, and hash are not allowed'],
    ['https://config.example.test#frag', 'credentials, query, and hash are not allowed'],
    ['https://config.example.test extra', 'whitespace'],
    ['not-a-url', 'valid HTTPS URL'],
  ])('rejects invalid origin %j (%s)', (input, expectedMessage) => {
    expect(() => validateConfigServiceOrigin(input)).toThrow(expectedMessage);
  });
});

describe('inspectBranchArtifact', () => {
  it('inspects an Android APK and validates package name and versionCode', async () => {
    const artifact = makeArtifactFile('test.apk');
    const run: RunStoreCommand = jest.fn(async (command, args) => {
      if (command === 'unzip' && args[0] === '-tq') {
        return { stdout: 'No errors detected', stderr: '', exitCode: 0 };
      }
      if (command.endsWith('aapt2') && args[0] === 'dump') {
        return {
          stdout:
            "package: name='com.cherryai.cherrystudio_app' versionCode='415' versionName='0.7.0'\n",
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
    });

    const result = await inspectBranchArtifact({
      kind: 'android-apk',
      artifactPath: artifact.path,
      expectedPackage: 'com.cherryai.cherrystudio_app',
      env: {},
      run,
    });

    expect(result).toEqual({
      kind: 'android-apk',
      sha256: artifact.sha256,
      size: artifact.size,
      packageOrBundleId: 'com.cherryai.cherrystudio_app',
      appVersion: '0.7.0',
      nativeBuildVersion: '415',
      embeddedConfigOrigin: null,
      embeddedChannel: null,
    });

    await expect(
      inspectBranchArtifact({
        kind: 'android-apk',
        artifactPath: artifact.path,
        expectedPackage: 'com.cherryai.cherrystudio_app.preview',
        env: {},
        run,
      }),
    ).rejects.toThrow('APK package mismatch');
  });

  it('inspects an Android AAB and rejects REQUEST_INSTALL_PACKAGES', async () => {
    const artifact = makeArtifactFile('test.aab');
    const makeRun = (manifestXml: string): RunStoreCommand =>
      jest.fn(async (command, args) => {
        if (command === 'unzip' && args[0] === '-tq') {
          return { stdout: 'No errors detected', stderr: '', exitCode: 0 };
        }
        if (command === 'jarsigner') {
          return { stdout: 'jar verified.', stderr: '', exitCode: 0 };
        }
        if (command === 'bundletool' && args[0] === 'dump') {
          return { stdout: manifestXml, stderr: '', exitCode: 0 };
        }
        throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
      });

    const okResult = await inspectBranchArtifact({
      kind: 'android-aab',
      artifactPath: artifact.path,
      expectedPackage: 'com.cherryai.cherrystudio_app',
      env: {},
      run: makeRun(
        '<manifest package="com.cherryai.cherrystudio_app" android:versionCode="416" android:versionName="0.7.0"/>',
      ),
    });

    expect(okResult).toEqual({
      kind: 'android-aab',
      sha256: artifact.sha256,
      size: artifact.size,
      packageOrBundleId: 'com.cherryai.cherrystudio_app',
      appVersion: '0.7.0',
      nativeBuildVersion: '416',
      embeddedConfigOrigin: null,
      embeddedChannel: null,
    });

    await expect(
      inspectBranchArtifact({
        kind: 'android-aab',
        artifactPath: artifact.path,
        expectedPackage: 'com.cherryai.cherrystudio_app',
        env: {},
        run: makeRun(
          '<manifest package="com.cherryai.cherrystudio_app" android:versionCode="416"><uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES"/></manifest>',
        ),
      }),
    ).rejects.toThrow('REQUEST_INSTALL_PACKAGES');
  });

  it('inspects an iOS IPA and extracts bundle id, short version, and build number', async () => {
    const artifact = makeArtifactFile('test.ipa');
    const run: RunStoreCommand = jest.fn(async (command, args) => {
      if (command === 'unzip' && args[0] === '-tq') {
        return { stdout: 'No errors detected', stderr: '', exitCode: 0 };
      }
      if (command === 'unzip' && args[0] === '-Z1') {
        return { stdout: 'Payload/CherryStudio.app/Info.plist\n', stderr: '', exitCode: 0 };
      }
      if (command === 'unzip' && args[0] === '-q') {
        const destIndex = args.indexOf('-d');
        const destDir = args[destIndex + 1]!;
        writeFileSync(join(destDir, 'Info.plist'), 'binary-plist-placeholder');
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (command === 'plutil') {
        return {
          stdout: JSON.stringify({
            CFBundleIdentifier: 'com.cherryai.cherrystudio-app',
            CFBundleShortVersionString: '0.7.0',
            CFBundleVersion: '92',
          }),
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
    });

    const result = await inspectBranchArtifact({
      kind: 'ios-ipa',
      artifactPath: artifact.path,
      expectedBundleId: 'com.cherryai.cherrystudio-app',
      env: {},
      run,
    });

    expect(result).toEqual({
      kind: 'ios-ipa',
      sha256: artifact.sha256,
      size: artifact.size,
      packageOrBundleId: 'com.cherryai.cherrystudio-app',
      appVersion: '0.7.0',
      nativeBuildVersion: '92',
      embeddedConfigOrigin: null,
      embeddedChannel: null,
    });

    await expect(
      inspectBranchArtifact({
        kind: 'ios-ipa',
        artifactPath: artifact.path,
        expectedBundleId: 'com.cherryai.cherrystudio-app.preview',
        env: {},
        run,
      }),
    ).rejects.toThrow('IPA bundle identifier mismatch');
  });

  it('verifies embedded configServiceOrigin and channel across APK, AAB, and IPA', async () => {
    const apk = makeArtifactFile('staging.apk');
    const apkRun: RunStoreCommand = jest.fn(async (command, args) => {
      if (command === 'unzip' && args[0] === '-tq') {
        return { stdout: 'No errors detected', stderr: '', exitCode: 0 };
      }
      if (command.endsWith('aapt2') && args[0] === 'dump' && args[1] === 'badging') {
        return {
          stdout:
            "package: name='com.cherryai.cherrystudio_app' versionCode='500' versionName='0.7.0'\n",
          stderr: '',
          exitCode: 0,
        };
      }
      if (command === 'unzip' && args[0] === '-Z1') {
        return { stdout: 'AndroidManifest.xml\nassets/app.config\n', stderr: '', exitCode: 0 };
      }
      if (command === 'unzip' && args[0] === '-p' && args[2] === 'assets/app.config') {
        return {
          stdout: JSON.stringify({
            extra: { configServiceOrigin: 'https://config-staging.cherry-ai.com/' },
          }),
          stderr: '',
          exitCode: 0,
        };
      }
      if (command.endsWith('aapt2') && args[0] === 'dump' && args[1] === 'xmltree') {
        return {
          stdout: [
            '      E: meta-data (line=42)',
            '        A: http://schemas.android.com/apk/res/android:name(0x01010003)="expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY" (Raw: "expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY")',
            '        A: http://schemas.android.com/apk/res/android:value(0x01010024)="{"expo-channel-name":"test-apk"}" (Raw: "{"expo-channel-name":"test-apk"}")',
          ].join('\n'),
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected APK command: ${command} ${args.join(' ')}`);
    });

    await expect(
      inspectBranchArtifact({
        kind: 'android-apk',
        artifactPath: apk.path,
        expectedPackage: 'com.cherryai.cherrystudio_app',
        expectedConfigOrigin: 'https://config-staging.cherry-ai.com',
        expectedChannel: 'test-apk',
        env: {},
        run: apkRun,
      }),
    ).resolves.toMatchObject({
      embeddedConfigOrigin: 'https://config-staging.cherry-ai.com',
      embeddedChannel: 'test-apk',
    });

    await expect(
      inspectBranchArtifact({
        kind: 'android-apk',
        artifactPath: apk.path,
        expectedPackage: 'com.cherryai.cherrystudio_app',
        expectedConfigOrigin: 'https://config.cherry-ai.com',
        expectedChannel: 'test-apk',
        env: {},
        run: apkRun,
      }),
    ).rejects.toThrow('Embedded configServiceOrigin mismatch');

    const aab = makeArtifactFile('staging.aab');
    const aabRun: RunStoreCommand = jest.fn(async (command, args) => {
      if (command === 'unzip' && args[0] === '-tq') {
        return { stdout: 'No errors detected', stderr: '', exitCode: 0 };
      }
      if (command === 'jarsigner') {
        return { stdout: 'jar verified.', stderr: '', exitCode: 0 };
      }
      if (command === 'bundletool' && args[0] === 'dump') {
        return {
          stdout:
            '<manifest package="com.cherryai.cherrystudio_app" android:versionCode="501" android:versionName="0.7.0">' +
            '<application><meta-data android:name="expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY" ' +
            'android:value="{&quot;expo-channel-name&quot;:&quot;test-google-play&quot;}"/></application></manifest>',
          stderr: '',
          exitCode: 0,
        };
      }
      if (command === 'unzip' && args[0] === '-Z1') {
        return { stdout: 'base/assets/app.config\n', stderr: '', exitCode: 0 };
      }
      if (command === 'unzip' && args[0] === '-p' && args[2] === 'base/assets/app.config') {
        return {
          stdout: JSON.stringify({
            extra: { configServiceOrigin: 'https://config-staging.cherry-ai.com' },
          }),
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected AAB command: ${command} ${args.join(' ')}`);
    });

    await expect(
      inspectBranchArtifact({
        kind: 'android-aab',
        artifactPath: aab.path,
        expectedPackage: 'com.cherryai.cherrystudio_app',
        expectedConfigOrigin: 'https://config-staging.cherry-ai.com',
        expectedChannel: 'test-google-play',
        env: {},
        run: aabRun,
      }),
    ).resolves.toMatchObject({
      embeddedConfigOrigin: 'https://config-staging.cherry-ai.com',
      embeddedChannel: 'test-google-play',
    });

    await expect(
      inspectBranchArtifact({
        kind: 'android-aab',
        artifactPath: aab.path,
        expectedPackage: 'com.cherryai.cherrystudio_app',
        expectedConfigOrigin: 'https://config-staging.cherry-ai.com',
        expectedChannel: 'production-google-play',
        env: {},
        run: aabRun,
      }),
    ).rejects.toThrow('Embedded expo-channel-name mismatch');

    const ipa = makeArtifactFile('staging.ipa');
    const ipaRun: RunStoreCommand = jest.fn(async (command, args) => {
      if (command === 'unzip' && args[0] === '-tq') {
        return { stdout: 'No errors detected', stderr: '', exitCode: 0 };
      }
      if (command === 'unzip' && args[0] === '-Z1') {
        return {
          stdout: [
            'Payload/CherryStudio.app/Info.plist',
            'Payload/CherryStudio.app/EXConstants.bundle/app.config',
            'Payload/CherryStudio.app/Expo.plist',
          ].join('\n'),
          stderr: '',
          exitCode: 0,
        };
      }
      if (command === 'unzip' && args[0] === '-q') {
        const destIndex = args.indexOf('-d');
        const destDir = args[destIndex + 1]!;
        const entryName = args[4]!;
        const fileName = entryName.endsWith('Expo.plist') ? 'Expo.plist' : 'Info.plist';
        writeFileSync(join(destDir, fileName), 'plist-placeholder');
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (command === 'plutil' && args[4]?.endsWith('Info.plist')) {
        return {
          stdout: JSON.stringify({
            CFBundleIdentifier: 'com.cherryai.cherrystudio-app',
            CFBundleShortVersionString: '0.7.0',
            CFBundleVersion: '98',
          }),
          stderr: '',
          exitCode: 0,
        };
      }
      if (command === 'plutil' && args[4]?.endsWith('Expo.plist')) {
        return {
          stdout: JSON.stringify({
            EXUpdatesRequestHeaders: { 'expo-channel-name': 'test-ios' },
          }),
          stderr: '',
          exitCode: 0,
        };
      }
      if (
        command === 'unzip' &&
        args[0] === '-p' &&
        args[2] === 'Payload/CherryStudio.app/EXConstants.bundle/app.config'
      ) {
        return {
          stdout: JSON.stringify({
            extra: { configServiceOrigin: 'https://config-staging.cherry-ai.com' },
          }),
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected IPA command: ${command} ${args.join(' ')}`);
    });

    await expect(
      inspectBranchArtifact({
        kind: 'ios-ipa',
        artifactPath: ipa.path,
        expectedBundleId: 'com.cherryai.cherrystudio-app',
        expectedConfigOrigin: 'https://config-staging.cherry-ai.com',
        expectedChannel: 'test-ios',
        env: {},
        run: ipaRun,
      }),
    ).resolves.toMatchObject({
      embeddedConfigOrigin: 'https://config-staging.cherry-ai.com',
      embeddedChannel: 'test-ios',
    });

    await expect(
      inspectBranchArtifact({
        kind: 'ios-ipa',
        artifactPath: ipa.path,
        expectedBundleId: 'com.cherryai.cherrystudio-app',
        expectedConfigOrigin: 'https://config-staging.cherry-ai.com',
        expectedChannel: 'production-ios',
        env: {},
        run: ipaRun,
      }),
    ).rejects.toThrow('Embedded expo-channel-name mismatch');
  });
});

describe('distribution helpers', () => {
  it('uploads AAB to Google Play internal track with completed status', async () => {
    const artifact = makeArtifactFile('cherry-studio-android-test-google-play.aab');
    const saJson = JSON.stringify({
      type: 'service_account',
      client_email: 'test@example.iam.gserviceaccount.com',
      private_key: TEST_PLAY_PRIVATE_KEY,
      token_uri: 'https://oauth2.googleapis.com/token',
    });
    let trackPutBody: unknown;
    const requestedUrls: string[] = [];

    const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requestedUrls.push(`${method} ${url}`);
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'gp-token' }), { status: 200 });
      }
      if (method === 'POST' && url.endsWith('/edits')) {
        return new Response(JSON.stringify({ id: 'edit-1' }), { status: 200 });
      }
      if (method === 'GET' && url.endsWith('/bundles')) {
        return new Response(JSON.stringify({ bundles: [] }), { status: 200 });
      }
      if (method === 'GET' && url.endsWith(`/tracks/${GOOGLE_PLAY_INTERNAL_TRACK}`)) {
        return new Response(JSON.stringify({ track: GOOGLE_PLAY_INTERNAL_TRACK, releases: [] }), {
          status: 200,
        });
      }
      if (method === 'POST' && url.includes('uploadType=resumable')) {
        return new Response(null, {
          status: 200,
          headers: { Location: 'https://upload.example.test/aab-1' },
        });
      }
      if (method === 'PUT' && url === 'https://upload.example.test/aab-1') {
        return new Response(JSON.stringify({ versionCode: 500, sha256: artifact.sha256 }), {
          status: 200,
        });
      }
      if (method === 'PUT' && url.endsWith(`/tracks/${GOOGLE_PLAY_INTERNAL_TRACK}`)) {
        trackPutBody = JSON.parse(String(init?.body ?? '{}'));
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (method === 'POST' && url.includes(':commit')) {
        return new Response(JSON.stringify({ id: 'edit-1' }), { status: 200 });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const result = await distributeGooglePlayInternal({
      artifactPath: artifact.path,
      expectedSha256: artifact.sha256,
      nativeBuildVersion: '500',
      releaseName: '0.7.0 (abc1234)',
      env: { GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: saJson },
      fetchImpl,
      createFileBody: async () => Buffer.from('synthetic-binary-bytes'),
      sleep: async () => {},
    });

    expect(result).toMatchObject({
      action: 'uploaded',
      track: 'internal',
      releaseStatus: GOOGLE_PLAY_INTERNAL_RELEASE_STATUS,
      versionCode: 500,
    });
    expect(trackPutBody).toEqual({
      track: 'internal',
      releases: [{ name: '0.7.0 (abc1234)', versionCodes: ['500'], status: 'completed' }],
    });
    expect(requestedUrls.some((entry) => entry.includes('/tracks/production'))).toBe(false);
  });

  it('rejects missing GOOGLE_PLAY_SERVICE_ACCOUNT_JSON cleanly', async () => {
    const artifact = makeArtifactFile('cherry-studio-android-test-google-play.aab');
    await expect(
      distributeGooglePlayInternal({
        artifactPath: artifact.path,
        expectedSha256: artifact.sha256,
        nativeBuildVersion: '500',
        env: {},
      }),
    ).rejects.toThrow('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON');
  });

  it('uploads IPA directly to App Store Connect / TestFlight', async () => {
    const artifact = makeArtifactFile('cherry-studio-ios-testflight.ipa');
    const fetchImpl: typeof fetch = jest.fn(async () => {
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    });
    const run: RunStoreCommand = jest.fn(async () => ({
      stdout: JSON.stringify({ 'delivery-uuid': 'tf-delivery-1', 'build-status': 'Uploaded' }),
      stderr: '',
      exitCode: 0,
    }));

    const result = await distributeTestFlight({
      artifactPath: artifact.path,
      expectedSha256: artifact.sha256,
      appVersion: '0.7.0',
      nativeBuildVersion: '95',
      env: {
        ASC_API_KEY_ID: 'KEY1234567',
        ASC_API_ISSUER_ID: '11111111-2222-3333-4444-555555555555',
        ASC_API_KEY_P8: TEST_ASC_PRIVATE_KEY,
      },
      fetchImpl,
      run,
      sleep: async () => {},
    });

    expect(result).toMatchObject({
      action: 'uploaded',
      authMode: 'api-key',
      bundleId: 'com.cherryai.cherrystudio-app',
      bundleVersion: '95',
      deliveryId: 'tf-delivery-1',
    });
    expect(run).toHaveBeenCalledWith(
      'xcrun',
      expect.arrayContaining([
        'altool',
        '--upload-package',
        artifact.path,
        '--bundle-id',
        'com.cherryai.cherrystudio-app',
        '--bundle-short-version-string',
        '0.7.0',
        '--bundle-version',
        '95',
      ]),
      expect.any(Object),
    );
  });
});

describe('test build configuration and test-build.yml invariants', () => {
  it('defines production-test and production-test-google-play profiles with isolated channels and test EAS env', () => {
    const easConfig = JSON.parse(readFileSync(join(REPO_ROOT, 'eas.json'), 'utf8')) as {
      build: Record<
        string,
        {
          extends?: string;
          environment?: string;
          env?: Record<string, string>;
          android?: { channel?: string; env?: Record<string, string> };
          ios?: { channel?: string };
        }
      >;
    };

    expect(easConfig.build['production-test']).toEqual({
      extends: 'production',
      environment: 'test',
      env: { REPORTING_ENABLED: 'false' },
      android: {
        channel: 'test-apk',
        env: { APK_UPDATES_ENABLED: 'false' },
      },
      ios: {
        channel: 'test-ios',
      },
    });
    expect(easConfig.build['production-test-google-play']).toEqual({
      extends: 'production-google-play',
      environment: 'test',
      env: { REPORTING_ENABLED: 'false' },
      android: {
        channel: 'test-google-play',
        env: { APK_UPDATES_ENABLED: 'false' },
      },
      ios: {
        channel: 'test-ios',
      },
    });
  });

  it('gates Sentry, Observe, and Insights in app.config.ts via REPORTING_ENABLED while keeping production identity', () => {
    const originalEnv = process.env;
    const context = { config: appConfig.expo } as unknown as ConfigContext;
    try {
      process.env = { ...originalEnv, PROFILE: 'production' };
      delete process.env.REPORTING_ENABLED;
      delete process.env.EXPO_PUBLIC_STORYBOOK_ENABLED;

      const hasSentryPlugin = (plugins: NonNullable<ReturnType<typeof configureApp>['plugins']>) =>
        plugins.some(
          (entry) => (Array.isArray(entry) ? entry[0] : entry) === '@sentry/react-native/expo',
        );

      const prodDefault = configureApp(context);
      expect(hasSentryPlugin(prodDefault.plugins!)).toBe(true);
      expect(prodDefault.extra?.reporting).toEqual({
        environment: 'production',
        services: { sentry: true, observe: true, insights: true },
      });

      process.env.REPORTING_ENABLED = 'false';
      const prodTest = configureApp(context);
      expect(prodTest.ios?.bundleIdentifier).toBe('com.cherryai.cherrystudio-app');
      expect(prodTest.android?.package).toBe('com.cherryai.cherrystudio_app');
      expect(prodTest.scheme).toBe('cherrystudio');
      expect(hasSentryPlugin(prodTest.plugins!)).toBe(false);
      expect(prodTest.extra?.reporting).toEqual({
        environment: 'production',
        services: { sentry: false, observe: false, insights: false },
      });

      process.env.REPORTING_ENABLED = 'maybe';
      expect(() => configureApp(context)).toThrow('Invalid REPORTING_ENABLED');
    } finally {
      process.env = originalEnv;
    }
  });

  it.each([
    ['android-dev', 'android', 'apk', 'android-apk'],
    ['ios-dev', 'ios', 'ipa', 'ios-ipa'],
  ])(
    'keeps %s as a directly installable development artifact',
    (target, platform, extension, inspectKind) => {
      const workflow = parseYaml(
        readFileSync(join(REPO_ROOT, '.github/workflows/test-build.yml'), 'utf8'),
      );
      const output = join(makeTempDir(), 'resolved');
      // Exercise only the secret-free input resolver. No build or delivery steps are executed.
      const resolveInputs = workflow.jobs.validate.steps.find(
        (step: { id: string }) => step.id === 'resolve',
      );
      execFileSync('bash', ['-e', '-c', resolveInputs.run], {
        env: {
          NODE_ENV: 'test',
          PATH: process.env.PATH,
          INPUT_TARGET: target,
          INPUT_BRANCH: 'test/runtime',
          INPUT_ORIGIN: '',
          GITHUB_OUTPUT: output,
        },
      });
      const fields = Object.fromEntries(
        readFileSync(output, 'utf8')
          .trim()
          .split('\n')
          .map((line) => line.split('=')),
      );
      expect(fields).toMatchObject({
        platform,
        profile: 'development',
        extension,
        inspect_kind: inspectKind,
        distribute_mode: 'artifact',
        expected_channel: '',
      });
    },
  );

  it('uses repository pins when a build has no retained workspace archive', () => {
    const action = parseYaml(
      readFileSync(join(REPO_ROOT, '.github/actions/prepare-workspace/action.yml'), 'utf8'),
    );
    expect(action.inputs.inputs_sha256).toMatchObject({ required: false, default: '' });
    const prepare = action.runs.steps.find((step: { id: string }) => step.id === 'prepare');
    expect(prepare.env.CHERRY_RUNTIME_INPUT_SHA256).toBe('${{ inputs.inputs_sha256 }}');
    expect(prepare.run).toContain('scripts/prepareRuntimeBuild.ts');
  });

  it('prepares the same embedded workspace through the existing Branch Build menu', () => {
    const workflow = parseYaml(
      readFileSync(join(REPO_ROOT, '.github/workflows/branch-build.yml'), 'utf8'),
    );
    expect(workflow.on.workflow_dispatch.inputs.target.options).toEqual([
      'android-dev',
      'ios-dev',
      'ios-simulator',
      'android-production',
    ]);
    const steps = workflow.jobs.build.steps;
    const prepare = steps.find((step: { id: string }) => step.id === 'workspace');
    expect(prepare.if).toContain("inputs.target == 'android-dev'");
    expect(prepare.if).toContain("inputs.target == 'ios-dev'");
    expect(prepare.if).toContain("inputs.target == 'android-production'");
    expect(prepare.if).toContain(
      "hashFiles('branch-source/modules/workspace-runner/package.json')",
    );
    expect(prepare.if).not.toContain('vars.');
    expect(prepare.with.inputs_sha256).toBe('${{ vars.CHERRY_RUNTIME_INPUT_SHA256 }}');
    const build = steps.find((step: { id: string }) => step.id === 'build');
    expect(build.env.CHERRY_RUNTIME_CHANNEL).toBe('${{ steps.workspace.outputs.channel }}');
    expect(build.env.CHERRY_RUNTIME_ASSETS).toBe('${{ steps.workspace.outputs.assets }}');
    expect(build.run).toContain('scripts/verifyRuntimePackage.ts');
  });

  it('keeps the selected test origin across both EAS environment merge orders', () => {
    const previous = process.env;
    try {
      const profile = { PROFILE: 'development', CONFIG_SERVICE_ORIGIN: 'https://eas.example.org' };
      const job = {
        CONFIG_SERVICE_ORIGIN: 'https://workflow.example.org',
        CHERRY_TEST_CONFIG_SERVICE_ORIGIN: 'https://workflow.example.org',
      };
      const configure = () => configureApp({ config: appConfig.expo } as unknown as ConfigContext);
      process.env = { ...previous, ...job, ...profile };
      const submit = configure();
      expect(submit.extra?.configServiceOrigin).toBe(job.CONFIG_SERVICE_ORIGIN);
      process.env = { ...previous, ...profile, ...job };
      expect(configure()).toEqual(submit);
      process.env = { ...previous, ...profile, CHERRY_TEST_CONFIG_SERVICE_ORIGIN: '' };
      expect(configure().extra?.configServiceOrigin).toBe(profile.CONFIG_SERVICE_ORIGIN);
    } finally {
      process.env = previous;
    }
  });

  it('keeps the same development app, widget, group and URL scheme with a workspace channel', () => {
    const previous = process.env;
    try {
      process.env = { ...previous, PROFILE: 'development' };
      delete process.env.CHERRY_RUNTIME_CHANNEL;
      const configure = () => configureApp({ config: appConfig.expo } as unknown as ConfigContext);
      const ordinary = configure();
      process.env.CHERRY_RUNTIME_CHANNEL = '{}';
      const app = configure();
      expect(app.ios?.bundleIdentifier).toBe(appConfig.expo.ios.bundleIdentifier + '.dev');
      expect(app.android?.package).toBe(appConfig.expo.android.package + '.dev');
      expect(app.scheme).toBe('cherrystudio-dev');
      expect(app).toEqual(ordinary);
    } finally {
      process.env = previous;
    }
  });

  it('uses pure workflow_dispatch and isolates local-test from local-release in test-build.yml', () => {
    const rawWorkflow = readFileSync(join(REPO_ROOT, '.github/workflows/test-build.yml'), 'utf8');
    const workflow = parseYaml(rawWorkflow) as {
      on?: {
        workflow_dispatch?: {
          inputs?: Record<string, { options?: string[]; default?: string; required?: boolean }>;
        };
        pull_request?: unknown;
      };
      jobs: Record<
        string,
        {
          if?: string;
          environment?: string;
          steps?: Array<{
            uses?: string;
            with?: Record<string, unknown>;
            env?: Record<string, string>;
            run?: string;
          }>;
        }
      >;
    };

    expect(workflow.on?.workflow_dispatch).toBeDefined();
    expect(workflow.on?.pull_request).toBeUndefined();
    expect(workflow.on?.workflow_dispatch?.inputs?.branch?.required).toBe(false);
    expect(workflow.on?.workflow_dispatch?.inputs?.branch?.default).toBe('');
    expect(workflow.on?.workflow_dispatch?.inputs?.target?.options).toEqual([
      'android-test-apk',
      'android-test-google-play',
      'ios-testflight',
      'android-dev',
      'ios-dev',
    ]);
    expect(workflow.on?.workflow_dispatch?.inputs?.environment).toBeUndefined();

    const validateJob = workflow.jobs.validate!;
    expect(validateJob.if).toContain("github.repository == 'CherryHQ/cherry-studio-app'");
    expect(validateJob.if).not.toContain('default_branch');

    const buildJob = workflow.jobs.build!;
    expect(buildJob.environment).toBe('local-test');
    const workspace = buildJob.steps?.find((step) => step.uses?.endsWith('/prepare-workspace'));
    expect(workspace?.with?.inputs_sha256).toBe(
      "${{ vars[needs.validate.outputs.profile == 'development' && 'CHERRY_RUNTIME_INPUT_SHA256' || 'CHERRY_RUNTIME_TEST_INPUT_SHA256'] }}",
    );
    const buildCheckouts =
      buildJob.steps?.filter((step) => step.uses?.startsWith('actions/checkout@')) ?? [];
    expect(buildCheckouts).toHaveLength(1);
    const buildSerialized = JSON.stringify(buildJob);
    expect(buildSerialized).not.toContain('trusted-tools');
    expect(buildSerialized).not.toContain('SENTRY_AUTH_TOKEN');
    expect(buildSerialized).not.toContain('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON');
    expect(buildSerialized).not.toContain('ASC_API_KEY');
    expect(buildSerialized).not.toContain('ASC_APP_SPECIFIC_PASSWORD');
    expect(buildSerialized).not.toContain('local-release');
    const buildStep = buildJob.steps?.find((step) => step.env?.EXPO_PUBLIC_SENTRY_DSN === '');
    expect(buildStep?.env?.CONFIG_SERVICE_ORIGIN).toBe(
      '${{ steps.config.outputs.resolved_origin }}',
    );
    expect(buildStep?.run).toContain(
      'export CHERRY_TEST_CONFIG_SERVICE_ORIGIN="$CONFIG_SERVICE_ORIGIN"',
    );
    expect(buildStep?.run).toContain('unset CONFIG_SERVICE_ORIGIN');
    expect(buildStep?.env?.CHERRY_RUNTIME_CHANNEL).toBe('${{ steps.workspace.outputs.channel }}');
    expect(buildStep?.env?.CHERRY_RUNTIME_ASSETS).toBe('${{ steps.workspace.outputs.assets }}');
    expect(buildStep?.run).toContain('scripts/verifyRuntimePackage.ts');
    const inspectStep = buildJob.steps?.find((step) =>
      step.run?.includes('scripts/distributeBranchTest.ts inspect'),
    );
    expect(inspectStep?.run).toContain('--expected-config-origin');
    expect(inspectStep?.run).toContain('--expected-channel');

    for (const [jobName, expectedCommand] of [
      ['distribute-google-play', 'upload-google-play'],
      ['distribute-testflight', 'upload-testflight'],
    ] as const) {
      const job = workflow.jobs[jobName]!;
      expect(job.environment).toBe('local-release');
      const checkoutStep = job.steps?.find((step) => step.uses?.startsWith('actions/checkout@'));
      expect(checkoutStep?.with?.ref).toBe('${{ github.sha }}');
      const jobSerialized = JSON.stringify(job);
      expect(jobSerialized).not.toContain('ref: refs/heads/${{ inputs.branch }}');
      const uploadStep = job.steps?.find((step) => step.run?.includes(expectedCommand));
      expect(uploadStep?.run).toContain('scripts/distributeBranchTest.ts');
    }

    for (const job of Object.values(workflow.jobs)) {
      for (const step of job.steps ?? []) {
        if (step.run) {
          expect(step.run).not.toMatch(/\$\{\{\s*inputs\./);
          expect(step.run).not.toMatch(/\$\{\{\s*github\.event\./);
        }
      }
    }
  });
});
