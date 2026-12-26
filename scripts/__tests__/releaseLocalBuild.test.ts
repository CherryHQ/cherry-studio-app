import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { parse } from 'yaml';

import {
  assertDiskSpace,
  assertReleaseEnv,
  cleanupStaleWorkdirs,
  DEFAULT_ANDROID_GRADLE_OPTS,
  DEFAULT_PNPM_VIRTUAL_STORE_MAX_LENGTH,
  defaultRunLocalCommand,
  findCompleteBuild,
  findLatestPendingBuild,
  parseReleaseTag,
  pruneReleases,
  readSubmitReceipt,
  recordSubmitReceipt,
  recoverPendingAndroidBuild,
  recoverPendingIosBuild,
  REQUIRED_RELEASE_ENV_VARS,
  resolveReleaseRoot,
  runLocalReleaseBatch,
  runLocalReleaseBuild,
  uploadEmbeddedBundleFromArchive,
  verifyArchivedIpa,
  type RunLocalCommand,
  type RunLocalReleaseBuildOptions,
} from '../releaseLocalBuild';
import * as workspace from '../verifyRuntimePackage';

const APK_SIGNING_CERTIFICATE_PEM = `-----BEGIN CERTIFICATE-----
MIIBHjCB0aADAgECAgEBMAUGAytlcDAfMR0wGwYDVQQDDBRDaGVycnlSZWxlYXNl
Rml4dHVyZTAeFw0yNjExMzAxMDI1MzRaFw0zNjExMjcxMDI1MzRaMB8xHTAbBgNV
BAMMFENoZXJyeVJlbGVhc2VGaXh0dXJlMCowBQYDK2VwAyEAwRJuacim2xRkDUD0
pBKNF7rCyvBPHx2XGBY9YkXxy4SjMjAwMB0GA1UdDgQWBBS1vdCkMzLQxecAI5/1
aqnoYTGyfjAPBgNVHRMBAf8EBTADAQH/MAUGAytlcANBAIXCuiV7XR+X1+MmX2Se
gZJDBr4LUSN3eKOKAt/3ugcn17DI7Nvhto19xmRkhQcqoHKe6tyhurl9Io1yZaCz
5Q0=
-----END CERTIFICATE-----\n`;
const APK_SIGNING_CERTIFICATE_SHA256 =
  '0bb919f9782f0af07b1eb9bc7dd1c63b38c58053852460a9c0de404e46c22368';

const createdRoots: string[] = [];
const xcode27 = () => ({ major: 27, version: '27.2', build: '27B52' });

function makeTempDir(prefix = 'cherry-release-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  createdRoots.push(dir);
  return dir;
}

function makeReleaseEnv(
  overrides: Partial<Record<string, string | undefined>> = {},
): NodeJS.ProcessEnv {
  const defaults: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    EXPO_TOKEN: 'synthetic-expo-token-0000',
    EXPO_PUBLIC_SENTRY_DSN: 'https://syntheticKey@ingest.example/1',
    SENTRY_AUTH_TOKEN: 'synthetic-sentry-auth-token-9999',
    CHERRY_CLOUD_CLIENT_SECRET: 'synthetic-cloud-secret-1111',
    CHERRYAI_CLIENT_SECRET: 'synthetic-cherryai-secret-2222',
    CONFIG_SERVICE_ORIGIN: 'https://config.example.test',
    EXPO_PUBLIC_GITHUB_OAUTH_CLIENT_ID: 'synthetic-gh-client-id-3333',
    EXPO_PUBLIC_GITHUB_OAUTH_CLIENT_SECRET: 'synthetic-gh-client-secret-4444',
  };
  const merged: NodeJS.ProcessEnv = { ...defaults };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete merged[key];
    else merged[key] = value;
  }
  return merged;
}

function makeProjectFixture(root: string): {
  projectDir: string;
  easCliPath: string;
  localPluginPath: string;
} {
  const projectDir = join(root, 'repo');
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, 'app.json'),
    JSON.stringify({
      expo: {
        version: '0.6.2',
        ios: { bundleIdentifier: 'com.cherryai.cherrystudio-app' },
        android: { package: 'com.cherryai.cherrystudio_app' },
      },
    }),
  );
  const easCliPath = join(projectDir, 'node_modules/eas-cli/bin/run');
  const localPluginPath = join(projectDir, 'node_modules/eas-cli-local-build-plugin/bin/run');
  mkdirSync(dirname(easCliPath), { recursive: true });
  mkdirSync(dirname(localPluginPath), { recursive: true });
  writeFileSync(easCliPath, '#!/usr/bin/env node\n');
  writeFileSync(localPluginPath, '#!/usr/bin/env node\n');
  return { projectDir, easCliPath, localPluginPath };
}

afterEach(() => {
  jest.restoreAllMocks();
  for (const root of createdRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('assertReleaseEnv & resolveReleaseRoot', () => {
  it('validates and trims all 8 required release env vars', () => {
    expect(REQUIRED_RELEASE_ENV_VARS).toHaveLength(8);
    const loaded = assertReleaseEnv(
      makeReleaseEnv({
        EXPO_TOKEN: '  expo-token-value  ',
        CONFIG_SERVICE_ORIGIN: ' https://config.example.test ',
      }),
    );
    expect(loaded.EXPO_TOKEN).toBe('expo-token-value');
    expect(loaded.CONFIG_SERVICE_ORIGIN).toBe('https://config.example.test');
  });

  it('rejects missing or whitespace-only release env vars without echoing present secrets', () => {
    const presentSecret = 'super-secret-do-not-echo-9876';
    let errorMessage = '';
    try {
      assertReleaseEnv(
        makeReleaseEnv({
          SENTRY_AUTH_TOKEN: presentSecret,
          CHERRYAI_CLIENT_SECRET: '   ',
          EXPO_TOKEN: undefined,
        }),
      );
    } catch (error) {
      errorMessage = (error as Error).message;
    }
    expect(errorMessage).toContain('EXPO_TOKEN');
    expect(errorMessage).toContain('CHERRYAI_CLIENT_SECRET');
    expect(errorMessage).not.toContain('SENTRY_AUTH_TOKEN');
    expect(errorMessage).not.toContain(presentSecret);
  });

  it('resolves release root with explicitRoot > RUNNER_RELEASE_ROOT > CHERRY_RELEASE_ROOT > ~/releases', () => {
    const explicit = join(tmpdir(), 'explicit-root');
    const orgRoot = join(tmpdir(), 'org-runner-root');
    const legacyRoot = join(tmpdir(), 'legacy-cherry-root');
    expect(
      resolveReleaseRoot(
        { RUNNER_RELEASE_ROOT: orgRoot, CHERRY_RELEASE_ROOT: legacyRoot },
        explicit,
      ),
    ).toBe(explicit);
    expect(
      resolveReleaseRoot({ RUNNER_RELEASE_ROOT: orgRoot, CHERRY_RELEASE_ROOT: legacyRoot }),
    ).toBe(orgRoot);
    expect(resolveReleaseRoot({ CHERRY_RELEASE_ROOT: legacyRoot })).toBe(legacyRoot);
    expect(resolveReleaseRoot({})).toBe(join(homedir(), 'releases'));
  });
});

describe('assertDiskSpace & parseReleaseTag', () => {
  it('enforces minimum free GiB threshold', () => {
    const ok = assertDiskSpace('/tmp', 30, () => ({ bavail: 40 * 1024 ** 2, bsize: 1024 }));
    expect(ok.availableBytes).toBeGreaterThanOrEqual(ok.requiredBytes);
    expect(() =>
      assertDiskSpace('/tmp', 50, () => ({ bavail: 20 * 1024 ** 2, bsize: 1024 })),
    ).toThrow('Insufficient disk space');
  });

  it('parses stable and prerelease tags and rejects malformed tags', () => {
    expect(parseReleaseTag('v0.6.2')).toEqual({
      tag: 'v0.6.2',
      releaseVersion: '0.6.2',
      baseVersion: '0.6.2',
      isPrerelease: false,
    });
    expect(parseReleaseTag('v0.6.2-rc.1')).toEqual({
      tag: 'v0.6.2-rc.1',
      releaseVersion: '0.6.2-rc.1',
      baseVersion: '0.6.2',
      isPrerelease: true,
    });
    expect(() => parseReleaseTag('0.6.2')).toThrow('Invalid release tag');
  });
});

describe('pruneReleases', () => {
  it('retains 5 newest stable versions within cherry-studio-app, honors .pin, and preserves sibling repos and non-version folders', () => {
    const root = makeTempDir();
    const releasesDir = join(root, 'cherry-studio-app');
    const versions = ['v0.6.0', 'v0.6.1', 'v0.6.2', 'v0.6.3', 'v0.6.4', 'v0.6.5', 'v0.6.6'];
    versions.forEach((tag, index) => {
      const complete = join(
        releasesDir,
        tag,
        'android-public',
        `build-10${index}-abc-run1`,
        '.complete',
      );
      mkdirSync(dirname(complete), { recursive: true });
      writeFileSync(complete, '{}');
      const time = new Date(1_700_000_000_000 + index * 1000);
      utimesSync(complete, time, time);
    });
    // Pin oldest stable release v0.6.0 so it survives rolling pruning.
    writeFileSync(join(releasesDir, 'v0.6.0', '.pin'), '');

    for (const [idx, pre] of ['v0.6.5-rc.1', 'v0.6.6-rc.1'].entries()) {
      const complete = join(
        releasesDir,
        pre,
        'ios-production',
        `build-5${idx}-abc-run2`,
        '.complete',
      );
      mkdirSync(dirname(complete), { recursive: true });
      writeFileSync(complete, '{}');
      const time = new Date(1_700_000_100_000 + idx * 1000);
      utimesSync(complete, time, time);
    }

    // Sibling org repo and non-version folder must never be touched by cherry-studio-app pruning.
    const siblingMarker = join(root, 'cherry-studio/v1.0.0/macos-arm64/.complete');
    const nonVersionMarker = join(releasesDir, 'notes/readme.txt');
    mkdirSync(dirname(siblingMarker), { recursive: true });
    mkdirSync(dirname(nonVersionMarker), { recursive: true });
    writeFileSync(siblingMarker, '{}');
    writeFileSync(nonVersionMarker, 'keep');

    const dry = pruneReleases({
      releaseRoot: root,
      keepStable: 5,
      keepPrerelease: 1,
      dryRun: true,
    });
    expect(dry.removed.sort()).toEqual(['v0.6.1', 'v0.6.5-rc.1']);
    expect(existsSync(join(releasesDir, 'v0.6.1'))).toBe(true);

    const applied = pruneReleases({ releaseRoot: root, keepStable: 5, keepPrerelease: 1 });
    expect(applied.removed.sort()).toEqual(['v0.6.1', 'v0.6.5-rc.1']);
    expect(existsSync(join(releasesDir, 'v0.6.0'))).toBe(true);
    expect(existsSync(join(releasesDir, 'v0.6.1'))).toBe(false);
    expect(existsSync(join(releasesDir, 'v0.6.2'))).toBe(true);
    expect(existsSync(join(releasesDir, 'v0.6.6'))).toBe(true);
    expect(existsSync(join(releasesDir, 'v0.6.6-rc.1'))).toBe(true);
    expect(existsSync(join(releasesDir, 'v0.6.5-rc.1'))).toBe(false);
    expect(existsSync(siblingMarker)).toBe(true);
    expect(existsSync(nonVersionMarker)).toBe(true);
  });
});

describe('runLocalReleaseBuild', () => {
  const commitSha = '1e1bc7acbe0e23dbde016b0e97976f24651c487f';

  it('builds and archives android-public APK under <root>/cherry-studio-app/<tag>, enforces install permission, and cleans _workdirs', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const releaseRoot = join(root, 'releases');
    const baseEnv = makeReleaseEnv({
      EAS_LOCAL_BUILD_ARTIFACT_PATH: '/should/be/cleared',
      CHERRY_RUNTIME_CHANNEL: 'approved APK channel',
      CHERRY_RUNTIME_ASSETS: '/workspace-assets',
    });

    const verifyChannel = jest
      .spyOn(workspace, 'verifyRuntimePackage')
      .mockImplementation(() => {});
    let capturedBuildEnv: NodeJS.ProcessEnv | undefined;
    let capturedEasArgs: string[] = [];
    let includeInstallPermission = true;
    let apkSignerOutput = `V2 Signer: certificate DN: CN=CherryReleaseFixture\n${APK_SIGNING_CERTIFICATE_PEM}`;
    const apkBytes = Buffer.from('synthetic-public-apk-payload');

    const run: RunLocalCommand = jest.fn(async (_cmd, args, opts) => {
      if (args[0] === easCliPath) {
        capturedEasArgs = args;
        capturedBuildEnv = opts?.env;
        const artifactsDir = opts!.env!.EAS_LOCAL_BUILD_ARTIFACTS_DIR!;
        const workdir = opts!.env!.EAS_LOCAL_BUILD_WORKINGDIR!;
        writeFileSync(join(artifactsDir, 'build-123.apk'), apkBytes);
        const profileDir = join(workdir, 'build/android/build/reports/profile');
        mkdirSync(profileDir, { recursive: true });
        writeFileSync(
          join(profileDir, 'profile-2026-12-03-10-00-00.html'),
          '<h2>Summary</h2><table><tr><td>Total Build Time</td><td>9m48.0s</td></tr></table><h2>Task Execution</h2><table><tr><td>:app:minifyReleaseWithR8</td><td>1m30.0s</td><td></td></tr></table>',
        );
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (args[0] === '-tq') return { stdout: '', stderr: '', exitCode: 0 };
      if (args[0] === '-Z1')
        return { stdout: 'AndroidManifest.xml\nclasses.dex\n', exitCode: 0, stderr: '' };
      if (args[0] === 'verify') {
        expect(args[1]).toBe('--print-certs-pem');
        return {
          stdout: apkSignerOutput,
          stderr: '',
          exitCode: 0,
        };
      }
      if (args[0] === 'dump' && args[1] === 'badging') {
        return {
          stdout: [
            "package: name='com.cherryai.cherrystudio_app' versionCode='128' versionName='0.6.2'",
            ...(includeInstallPermission
              ? ["uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'"]
              : []),
          ].join('\n'),
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected command args: ${args.join(' ')}`);
    });

    const buildOptions: RunLocalReleaseBuildOptions = {
      target: 'android-public',
      tag: 'v0.6.2',
      commitSha,
      runId: '9001',
      attempt: '1',
      projectDir,
      releaseRoot,
      easCliPath,
      localPluginPath,
      env: baseEnv,
      statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      run,
      now: () => new Date('2026-11-23T06:00:00.000Z'),
    };
    const result = await runLocalReleaseBuild(buildOptions);

    expect(capturedEasArgs.slice(1)).toEqual([
      'build',
      '--local',
      '--platform',
      'android',
      '--profile',
      'production',
      '--non-interactive',
    ]);
    expect(capturedEasArgs).not.toContain('--output');
    expect(capturedBuildEnv?.EAS_LOCAL_BUILD_ARTIFACT_PATH).toBeUndefined();
    expect(capturedBuildEnv?.CHERRY_RUNTIME_CHANNEL).toBe(baseEnv.CHERRY_RUNTIME_CHANNEL);
    expect(verifyChannel).toHaveBeenCalledWith(expect.stringMatching(/\.apk$/), capturedBuildEnv);
    expect(capturedBuildEnv?.CHERRY_RUNTIME_ASSETS).toBe(baseEnv.CHERRY_RUNTIME_ASSETS);
    expect(capturedBuildEnv?.EAS_LOCAL_BUILD_SKIP_CLEANUP).toBe('1');
    expect(capturedBuildEnv?.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP).toBe('1');
    expect(capturedBuildEnv?.EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE).toBe('0');
    expect(capturedBuildEnv?.EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP).toBe('1');
    expect(result.timings).toMatchObject({
      nativeCompilerCache: 'off',
      ccacheEnabled: false,
      cacheSelectionReason: 'ccache-missing',
      expoDoctorSkipped: true,
    });
    expect(statSync(join(releaseRoot, '_workdirs')).mode & 0o777).toBe(0o700);
    expect(capturedBuildEnv?.SENTRY_ALLOW_FAILURE).toBe('false');
    expect(capturedBuildEnv?.PNPM_CONFIG_VIRTUAL_STORE_DIR_MAX_LENGTH).toBe(
      DEFAULT_PNPM_VIRTUAL_STORE_MAX_LENGTH,
    );
    expect(capturedBuildEnv?.GRADLE_OPTS).toBe(DEFAULT_ANDROID_GRADLE_OPTS);
    expect(capturedBuildEnv?.ANYDOC_SKIP_IOS_CORE).toBe('1');
    expect(capturedBuildEnv?.CHERRY_CLOUD_CLIENT_SECRET).toBe(baseEnv.CHERRY_CLOUD_CLIENT_SECRET);

    expect(result.nativeBuildVersion).toBe('128');
    expect(result.archiveDir).toBe(
      join(releaseRoot, 'cherry-studio-app/v0.6.2/android-public/build-128-1e1bc7a-run9001'),
    );
    expect(existsSync(join(result.archiveDir, '.complete'))).toBe(true);
    expect(existsSync(join(result.archiveDir, 'timings.json'))).toBe(true);
    expect(existsSync(join(result.archiveDir, 'gradle-profile.html'))).toBe(true);
    expect(
      JSON.parse(readFileSync(join(result.archiveDir, 'gradle-profile-summary.json'), 'utf8'))
        .topTasks[0],
    ).toMatchObject({
      path: ':app:minifyReleaseWithR8',
      durationMs: 90_000,
    });
    expect(readFileSync(join(result.archiveDir, 'SHA256SUMS'), 'utf8')).toBe(
      `${createHash('sha256').update(apkBytes).digest('hex')}  cherry-studio-0.6.2-android.apk\n`,
    );
    const latestLink = join(releaseRoot, 'cherry-studio-app/v0.6.2/android-public/latest');
    expect(lstatSync(latestLink).isSymbolicLink()).toBe(true);
    expect(readlinkSync(latestLink)).toBe('build-128-1e1bc7a-run9001');

    const manifestText = readFileSync(join(result.archiveDir, 'build-manifest.json'), 'utf8');
    const manifest = JSON.parse(manifestText);
    expect(manifest.commitSha).toBe(commitSha);
    expect(manifest.signing.certificateSha256).toBe(APK_SIGNING_CERTIFICATE_SHA256);
    for (const secretValue of REQUIRED_RELEASE_ENV_VARS.map((key) => baseEnv[key]!)) {
      expect(manifestText).not.toContain(secretValue);
    }

    // Shared _workdirs and temporary staging directories must be completely cleaned.
    expect(readdirSync(join(releaseRoot, '_workdirs'))).toEqual([]);
    expect(
      readdirSync(join(releaseRoot, 'cherry-studio-app/v0.6.2/android-public')).some((name) =>
        name.startsWith('.staging-'),
      ),
    ).toBe(false);

    // Public APK missing REQUEST_INSTALL_PACKAGES must fail and leave no staging/workdir leftovers.
    includeInstallPermission = false;
    await expect(
      runLocalReleaseBuild({
        ...buildOptions,
        runId: '9002',
      }),
    ).rejects.toThrow('REQUEST_INSTALL_PACKAGES');
    expect(readdirSync(join(releaseRoot, '_workdirs'))).toEqual([]);
    expect(
      readdirSync(join(releaseRoot, 'cherry-studio-app/v0.6.2/android-public')).some((name) =>
        name.startsWith('.staging-'),
      ),
    ).toBe(false);

    includeInstallPermission = true;
    apkSignerOutput = `Source Stamp Signer certificate DN: CN=CherryReleaseFixture\n${APK_SIGNING_CERTIFICATE_PEM}`;
    await expect(runLocalReleaseBuild({ ...buildOptions, runId: '9003' })).rejects.toThrow(
      'Could not read APK signing certificate',
    );
  });

  it('validates Google Play AAB and domestic-stores APK isolation and rejects install permission', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const releaseRoot = join(root, 'releases');

    let badPermission = false;
    let unsignedEntriesWarning = false;
    const run: RunLocalCommand = jest.fn(async (_cmd, args, opts) => {
      if (args[0] === easCliPath) {
        const isPlay = args.includes('production-google-play');
        writeFileSync(
          join(opts!.env!.EAS_LOCAL_BUILD_ARTIFACTS_DIR!, isPlay ? 'app.aab' : 'app.apk'),
          isPlay ? 'aab-bytes' : 'apk-bytes',
        );
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (args[0] === '-tq') return { stdout: '', stderr: '', exitCode: 0 };
      if (args[0] === '-Z1') {
        const isAab = args[1]!.endsWith('.aab');
        return {
          stdout: isAab ? 'base/manifest/AndroidManifest.xml\n' : 'AndroidManifest.xml\n',
          stderr: '',
          exitCode: 0,
        };
      }
      if (args.includes('-verify')) {
        return {
          stdout: unsignedEntriesWarning
            ? 'jar verified.\n\nWarning:\nThis jar contains unsigned entries which have not been integrity-checked.\n'
            : 'jar verified.\n',
          stderr: '',
          exitCode: 0,
        };
      }
      if (args[0] === 'dump' && args[1] === 'manifest') {
        return {
          stdout: `<manifest package="com.cherryai.cherrystudio_app" android:versionCode="129">${
            badPermission
              ? '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES"/>'
              : ''
          }</manifest>`,
          stderr: '',
          exitCode: 0,
        };
      }
      if (args[0] === 'verify') {
        return {
          stdout: APK_SIGNING_CERTIFICATE_PEM,
          stderr: '',
          exitCode: 0,
        };
      }
      if (args[0] === 'dump' && args[1] === 'badging') {
        return {
          stdout: `package: name='com.cherryai.cherrystudio_app' versionCode='130'`,
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected command: ${args.join(' ')}`);
    });

    const play = await runLocalReleaseBuild({
      target: 'android-google-play',
      tag: 'v0.6.2',
      commitSha,
      runId: '9003',
      attempt: '1',
      projectDir,
      releaseRoot,
      easCliPath,
      localPluginPath,
      env: makeReleaseEnv(),
      statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      run,
    });
    expect(play.artifactName).toBe('cherry-studio-0.6.2-android.aab');
    expect(play.archiveDir).toContain('cherry-studio-app/v0.6.2/android-google-play');

    unsignedEntriesWarning = true;
    await expect(
      runLocalReleaseBuild({
        target: 'android-google-play',
        tag: 'v0.6.2',
        commitSha,
        runId: '9003b',
        attempt: '1',
        projectDir,
        releaseRoot,
        easCliPath,
        localPluginPath,
        env: makeReleaseEnv(),
        statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
        run,
      }),
    ).rejects.toThrow('unsigned entries');
    unsignedEntriesWarning = false;

    badPermission = true;
    await expect(
      runLocalReleaseBuild({
        target: 'android-google-play',
        tag: 'v0.6.2',
        commitSha,
        runId: '9004',
        attempt: '1',
        projectDir,
        releaseRoot,
        easCliPath,
        localPluginPath,
        env: makeReleaseEnv(),
        statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
        run,
      }),
    ).rejects.toThrow('REQUEST_INSTALL_PACKAGES');

    const domestic = await runLocalReleaseBuild({
      target: 'android-domestic-stores',
      tag: 'v0.6.2',
      commitSha,
      runId: '9005',
      attempt: '1',
      projectDir,
      releaseRoot,
      easCliPath,
      localPluginPath,
      env: makeReleaseEnv(),
      statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      run,
    });
    expect(domestic.archiveDir).toContain('cherry-studio-app/v0.6.2/android-domestic-stores');
    const domesticManifest = JSON.parse(
      readFileSync(join(domestic.archiveDir, 'release-manifest.json'), 'utf8'),
    );
    expect(domesticManifest).toMatchObject({
      commit: commitSha,
      packageName: 'com.cherryai.cherrystudio_app',
      appVersion: '0.6.2',
      versionCode: '130',
      channel: 'production-domestic-stores',
      signingCertificateSha256: APK_SIGNING_CERTIFICATE_SHA256,
    });
  });

  it('builds ios-production, selects .ipa over buildArtifactPaths .tar.gz, archives ios-symbols, and supports findCompleteBuild + recordSubmitReceipt', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const releaseRoot = join(root, 'releases');

    const localBuildId = '550e8400-e29b-41d4-a716-446655440000';
    let capturedEnv: NodeJS.ProcessEnv | undefined;
    const ipaBytes = Buffer.from('synthetic-ios-ipa-bytes');

    const run: RunLocalCommand = jest.fn(async (cmd, args, opts) => {
      if (args[0] === easCliPath) {
        capturedEnv = opts?.env;
        const artifactsDir = opts!.env!.EAS_LOCAL_BUILD_ARTIFACTS_DIR!;
        const workdir = opts!.env!.EAS_LOCAL_BUILD_WORKINGDIR!;
        expect(existsSync(workdir)).toBe(false);
        const configPath = join(dirname(workdir), 'cherry-build.xcconfig');
        expect(opts!.env!.GYM_XCCONFIG).toBe(configPath);
        expect(realpathSync.native(configPath)).toBe(configPath);
        expect(readFileSync(configPath, 'utf8')).toContain(`${workdir}/build=/^cherry`);
        mkdirSync(join(workdir, 'logs'), { recursive: true });
        writeFileSync(
          join(workdir, 'logs/CherryStudio.log'),
          'note: 3 hits / 4 cacheable tasks (75%)',
        );
        // Simulate local-build-plugin writing both IPA and buildArtifactPaths tar.gz.
        writeFileSync(join(artifactsDir, 'build-100.ipa'), ipaBytes);
        writeFileSync(join(artifactsDir, 'build-101.tar.gz'), Buffer.from('symbols-tar'));
        const symbolsDir = join(workdir, 'build/ios/build/ios-symbols');
        mkdirSync(join(symbolsDir, 'package-abc'), { recursive: true });
        writeFileSync(join(symbolsDir, 'package.complete'), '{"directory":"package-abc"}');
        writeFileSync(join(symbolsDir, 'package-abc/dsyms.zip'), 'dsyms');
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (cmd === 'unzip' && args[0] === '-tq') return { stdout: '', stderr: '', exitCode: 0 };
      if (cmd === 'unzip' && args[0] === '-Z1') {
        return { stdout: 'Payload/CherryStudio.app/Info.plist\n', stderr: '', exitCode: 0 };
      }
      if (cmd === 'unzip' && args.includes('-j')) {
        const destDir = args[args.indexOf('-d') + 1]!;
        writeFileSync(join(destDir, 'Info.plist'), 'bplist00');
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (cmd === 'plutil') {
        return {
          stdout: JSON.stringify({
            CFBundleIdentifier: 'com.cherryai.cherrystudio-app',
            CFBundleVersion: '64',
          }),
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected command ${cmd} ${args.join(' ')}`);
    });

    const verifySymbols = jest.fn(async ({ archivePath, buildId }) => ({
      status: 'download-verified' as const,
      buildId,
      manifestSha256: 'abc',
      symbolPackage: { size: 5, sha256: 'def' },
      slices: 3,
      thirdPartySymbols: [],
      verifiedAt: '2026-11-23T06:00:00.000Z',
      expiry: 'unknown' as const,
      archivePath,
    }));

    const result = await runLocalReleaseBuild({
      target: 'ios-production',
      tag: 'v0.6.2',
      commitSha,
      runId: '9006',
      attempt: '1',
      projectDir,
      releaseRoot,
      easCliPath,
      localPluginPath,
      localBuildId,
      env: makeReleaseEnv({ XDG_CACHE_HOME: join(root, 'xdg') }),
      detectXcodeVersion: xcode27,
      statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      run,
      verifySymbols,
    });

    expect(capturedEnv?.USE_CCACHE).toBe('0');
    expect(capturedEnv?.GYM_DERIVED_DATA_PATH).toBeUndefined();
    expect(capturedEnv?.EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP).toBe('1');
    expect(existsSync(capturedEnv!.GYM_XCCONFIG!)).toBe(false);
    expect(existsSync(join(root, 'xdg/cherry-studio-app/xcode-cas/v1/27B52/release'))).toBe(true);
    const cacheMetadata = {
      nativeCompilerCache: 'xcode-cas',
      cacheSelectionReason: 'default-enabled',
      ccacheEnabled: false,
      xcodeVersion: '27.2',
      xcodeBuild: '27B52',
      cacheLimitBytes: 30 * 1024 ** 3,
      prefixMappingEnabled: true,
      indexStoreDisabled: true,
      expoDoctorSkipped: true,
      cacheHits: 3,
      cacheableTasks: 4,
      cacheHitRate: 0.75,
      cacheMetricsAvailable: true,
    };
    expect(result.timings).toMatchObject(cacheMetadata);
    const manifest = JSON.parse(
      readFileSync(join(result.archiveDir, 'build-manifest.json'), 'utf8'),
    );
    expect(manifest.timings).toMatchObject(cacheMetadata);
    expect(capturedEnv?.CHERRY_LOCAL_RELEASE_SYMBOL_GATE).toBe('true');
    expect(capturedEnv?.CHERRY_LOCAL_BUILD_ID).toBe(localBuildId);
    expect(capturedEnv?.CHERRY_SOURCE_SHA).toBe(commitSha);
    expect(capturedEnv?.EAS_LOCAL_BUILD_SKIP_CLEANUP).toBe('1');
    expect(capturedEnv?.ANYDOC_SKIP_IOS_CORE).toBeUndefined();
    expect(capturedEnv?.PNPM_CONFIG_VIRTUAL_STORE_DIR_MAX_LENGTH).toBe(
      DEFAULT_PNPM_VIRTUAL_STORE_MAX_LENGTH,
    );
    expect(readFileSync(result.artifactPath)).toEqual(ipaBytes);
    expect(existsSync(join(result.symbolsDir, 'package.complete'))).toBe(true);
    expect(existsSync(join(result.archiveDir, 'ios-symbol-verification.json'))).toBe(true);
    expect(verifySymbols).toHaveBeenCalledWith({
      archivePath: expect.stringMatching(/\.staging-run9006-attempt1-[^/]+\/ios-symbols$/),
      buildId: localBuildId,
    });
    expect(readdirSync(join(releaseRoot, '_workdirs'))).toEqual([]);

    const found = await findCompleteBuild({
      target: 'ios-production',
      tag: 'v0.6.2',
      commitSha,
      releaseRoot,
    });
    expect(found).toEqual({
      found: true,
      buildId: localBuildId,
      archiveDir: result.archiveDir,
      artifactName: result.artifactName,
      artifactPath: result.artifactPath,
      symbolsDir: result.symbolsDir,
      nativeBuildVersion: '64',
      sha256: result.sha256,
    });

    expect(readSubmitReceipt(result.archiveDir)).toBeNull();

    const wrongSha = await findCompleteBuild({
      target: 'ios-production',
      tag: 'v0.6.2',
      commitSha: 'f'.repeat(40),
      releaseRoot,
    });
    expect(wrongSha).toEqual({ found: false });

    const receipt = recordSubmitReceipt({
      buildDir: result.archiveDir,
      buildId: localBuildId,
      status: 'succeeded',
      now: () => new Date('2026-11-23T06:05:00.000Z'),
    });
    expect(receipt.status).toBe('succeeded');
    expect(existsSync(join(result.archiveDir, 'submit-receipt.json'))).toBe(true);
    expect(readSubmitReceipt(result.archiveDir)).toEqual(receipt);

    // Tampered IPA must invalidate findCompleteBuild reuse.
    writeFileSync(result.artifactPath, 'corrupt-ipa');
    await expect(
      findCompleteBuild({ target: 'ios-production', tag: 'v0.6.2', commitSha, releaseRoot }),
    ).resolves.toEqual({ found: false });
  });

  it('checks the CAS volume before starting EAS and cleans up on failure', async () => {
    const root = makeTempDir();
    const cache = join(root, 'cas');
    const releaseRoot = join(root, 'releases');
    const run = jest.fn();
    await expect(
      runLocalReleaseBuild({
        ...makeProjectFixture(root),
        target: 'ios-production',
        tag: 'v0.6.2',
        commitSha,
        runId: '8999',
        attempt: '1',
        releaseRoot,
        env: makeReleaseEnv({ CHERRY_XCODE_CAS_PATH: cache }),
        detectXcodeVersion: xcode27,
        run,
        statfs: (path) => ({ bavail: (path === cache ? 49 : 100) * 1024 ** 2, bsize: 1024 }),
      }),
    ).rejects.toThrow(/Insufficient disk space.*cache=xcode-cas\(27B52\).*Xcode=27.2/);
    expect(run).not.toHaveBeenCalled();
    expect(readdirSync(join(releaseRoot, '_workdirs'))).toEqual([]);
  });

  it('enables adaptive ccache with CCACHE_BASEDIR for iOS when ccache is available on PATH', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const releaseRoot = join(root, 'releases');
    const ccacheBin = join(root, 'bin');
    mkdirSync(ccacheBin, { recursive: true });
    writeFileSync(join(ccacheBin, 'ccache'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

    const localBuildId = '550e8400-e29b-41d4-a716-446655440001';
    let capturedEnv: NodeJS.ProcessEnv | undefined;

    const run: RunLocalCommand = jest.fn(async (cmd, args, opts) => {
      if (args[0] === easCliPath) {
        capturedEnv = opts?.env;
        const artifactsDir = opts!.env!.EAS_LOCAL_BUILD_ARTIFACTS_DIR!;
        const workdir = opts!.env!.EAS_LOCAL_BUILD_WORKINGDIR!;
        writeFileSync(join(artifactsDir, 'build-102.ipa'), Buffer.from('ipa'));
        const symbolsDir = join(workdir, 'build/ios/build/ios-symbols');
        mkdirSync(join(symbolsDir, 'package-abc'), { recursive: true });
        writeFileSync(join(symbolsDir, 'package.complete'), '{"directory":"package-abc"}');
        writeFileSync(join(symbolsDir, 'package-abc/dsyms.zip'), 'dsyms');
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (cmd === 'unzip' && args[0] === '-tq') return { stdout: '', stderr: '', exitCode: 0 };
      if (cmd === 'unzip' && args[0] === '-Z1') {
        return { stdout: 'Payload/CherryStudio.app/Info.plist\n', stderr: '', exitCode: 0 };
      }
      if (cmd === 'unzip' && args.includes('-j')) {
        const destDir = args[args.indexOf('-d') + 1]!;
        writeFileSync(join(destDir, 'Info.plist'), 'bplist00');
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (cmd === 'plutil') {
        return {
          stdout: JSON.stringify({
            CFBundleIdentifier: 'com.cherryai.cherrystudio-app',
            CFBundleVersion: '65',
          }),
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected command ${cmd} ${args.join(' ')}`);
    });

    const verifySymbols = jest.fn(async ({ archivePath, buildId }) => ({
      status: 'download-verified' as const,
      buildId,
      manifestSha256: 'abc',
      symbolPackage: { size: 5, sha256: 'def' },
      slices: 3,
      thirdPartySymbols: [],
      verifiedAt: '2026-11-23T06:00:00.000Z',
      expiry: 'unknown' as const,
      archivePath,
    }));

    const result = await runLocalReleaseBuild({
      target: 'ios-production',
      tag: 'v0.6.2',
      commitSha,
      runId: '9007',
      detectXcodeVersion: () => ({ major: 26, version: '26.2', build: '26B52' }),
      attempt: '1',
      projectDir,
      releaseRoot,
      easCliPath,
      localPluginPath,
      localBuildId,
      env: {
        ...makeReleaseEnv(),
        PATH: ccacheBin,
        CHERRY_ENABLE_EXPO_DOCTOR: '1',
        EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP: '1',
        XDG_CACHE_HOME: join(root, 'xdg'),
      },
      statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      run,
      verifySymbols,
    });

    expect(capturedEnv?.USE_CCACHE).toBe('1');
    expect(capturedEnv?.CCACHE_DIR).toBe(join(root, 'xdg/cherry-studio-app/ccache'));
    expect(capturedEnv?.CCACHE_BASEDIR).toBe(capturedEnv?.EAS_LOCAL_BUILD_WORKINGDIR);
    expect(capturedEnv?.EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP).toBeUndefined();
    expect(result.timings).toMatchObject({
      ccacheEnabled: true,
      nativeCompilerCache: 'ccache',
      cacheSelectionReason: 'xcode-unsupported',
      expoDoctorSkipped: false,
    });
    expect(DEFAULT_ANDROID_GRADLE_OPTS).toContain('-Dorg.gradle.caching=true');
  });

  it('honors CHERRY_EAGER_BUNDLE=1, captures streamed plain-phase timings beyond tail cap, and applies Android NDK ccache', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const releaseRoot = join(root, 'releases');
    const ccacheBin = join(root, 'bin');
    mkdirSync(ccacheBin, { recursive: true });
    writeFileSync(join(ccacheBin, 'ccache'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

    let capturedEnv: NodeJS.ProcessEnv | undefined;
    let tick = 1000;

    const run: RunLocalCommand = jest.fn(async (_cmd, args, opts) => {
      if (args[0] === easCliPath) {
        capturedEnv = opts?.env;
        opts?.onLine?.('[INSTALL_DEPENDENCIES] pnpm install');
        tick += 5_000;
        opts?.onLine?.('[RUN_GRADLEW] assembleRelease');
        const artifactsDir = opts!.env!.EAS_LOCAL_BUILD_ARTIFACTS_DIR!;
        writeFileSync(join(artifactsDir, 'build-103.aab'), Buffer.from('aab'));
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (args[0] === '-tq') return { stdout: '', stderr: '', exitCode: 0 };
      if (args[0] === '-Z1') {
        return { stdout: 'base/manifest/AndroidManifest.xml\n', stderr: '', exitCode: 0 };
      }
      if (args.includes('-verify')) {
        return { stdout: 'jar verified.\n', stderr: '', exitCode: 0 };
      }
      if (args[0] === 'dump' && args[1] === 'manifest') {
        return {
          stdout:
            '<manifest package="com.cherryai.cherrystudio_app" android:versionCode="129"></manifest>',
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected command ${_cmd} ${args.join(' ')}`);
    });

    const result = await runLocalReleaseBuild({
      target: 'android-google-play',
      tag: 'v0.6.2',
      commitSha,
      runId: '9008',
      attempt: '1',
      projectDir,
      releaseRoot,
      easCliPath,
      localPluginPath,
      env: {
        ...makeReleaseEnv(),
        CHERRY_EAGER_BUNDLE: '1',
        PATH: ccacheBin,
        XDG_CACHE_HOME: join(root, 'xdg'),
      },
      now: () => new Date(tick),
      statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      run,
    });

    expect(capturedEnv?.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP).toBeUndefined();
    expect(capturedEnv).toMatchObject({
      CMAKE_C_COMPILER_LAUNCHER: join(ccacheBin, 'ccache'),
      CMAKE_CXX_COMPILER_LAUNCHER: join(ccacheBin, 'ccache'),
      CCACHE_DIR: join(root, 'xdg/cherry-studio-app/ccache-android'),
      CCACHE_BASEDIR: join(capturedEnv!.EAS_LOCAL_BUILD_WORKINGDIR!, 'build'),
      CCACHE_NOHASHDIR: '1',
      GRADLE_OPTS: DEFAULT_ANDROID_GRADLE_OPTS,
    });
    expect(result.timings).toMatchObject({
      nativeCompilerCache: 'android-ndk-ccache',
      ccacheEnabled: true,
      cacheSelectionReason: 'default-enabled',
    });
    expect(result.timings.stageTimingsMs?.['eas.INSTALL_DEPENDENCIES']).toBe(5_000);
  });
});

describe('runLocalReleaseBatch', () => {
  const commitSha = '1e1bc7acbe0e23dbde016b0e97976f24651c487f';

  function createDeferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  function makeBatchCommandRunner({
    onEasStart,
    failIosWithSecret,
  }: {
    onEasStart?: (platform: string, profile: string) => Promise<void>;
    failIosWithSecret?: string;
  } = {}): RunLocalCommand {
    return jest.fn(async (cmd, args, opts) => {
      if (args.includes('--local')) {
        const profile = args[args.indexOf('--profile') + 1]!;
        const platform = args[args.indexOf('--platform') + 1]!;
        if (onEasStart) {
          await onEasStart(platform, profile);
        }
        if (platform === 'ios' && failIosWithSecret) {
          return { stdout: '', stderr: `ios failed token=${failIosWithSecret}`, exitCode: 1 };
        }
        const artifactsDir = opts!.env!.EAS_LOCAL_BUILD_ARTIFACTS_DIR!;
        const workdir = opts!.env!.EAS_LOCAL_BUILD_WORKINGDIR!;
        if (platform === 'ios') {
          writeFileSync(join(artifactsDir, 'app.ipa'), Buffer.from('batch-ios-ipa'));
          const symbolsDir = join(workdir, 'build/ios/build/ios-symbols');
          mkdirSync(join(symbolsDir, 'package-abc'), { recursive: true });
          writeFileSync(join(symbolsDir, 'package.complete'), '{"directory":"package-abc"}');
          writeFileSync(join(symbolsDir, 'package-abc/dsyms.zip'), 'dsyms');
        } else if (profile === 'production-google-play') {
          writeFileSync(join(artifactsDir, 'app.aab'), Buffer.from('batch-play-aab'));
        } else {
          writeFileSync(join(artifactsDir, 'app.apk'), Buffer.from('batch-public-apk'));
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (cmd === 'unzip' && args[0] === '-tq') return { stdout: '', stderr: '', exitCode: 0 };
      if (cmd === 'unzip' && args[0] === '-Z1') {
        const file = args[1]!;
        if (file.endsWith('.ipa')) {
          return { stdout: 'Payload/CherryStudio.app/Info.plist\n', stderr: '', exitCode: 0 };
        }
        return {
          stdout: file.endsWith('.aab')
            ? 'base/manifest/AndroidManifest.xml\n'
            : 'AndroidManifest.xml\n',
          stderr: '',
          exitCode: 0,
        };
      }
      if (cmd === 'unzip' && args.includes('-j')) {
        const destDir = args[args.indexOf('-d') + 1]!;
        writeFileSync(join(destDir, 'Info.plist'), 'bplist00');
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (cmd === 'plutil') {
        return {
          stdout: JSON.stringify({
            CFBundleIdentifier: 'com.cherryai.cherrystudio-app',
            CFBundleVersion: '70',
          }),
          stderr: '',
          exitCode: 0,
        };
      }
      if (args.includes('-verify')) return { stdout: 'jar verified.\n', stderr: '', exitCode: 0 };
      if (args[0] === 'dump' && args[1] === 'manifest') {
        return {
          stdout: '<manifest package="com.cherryai.cherrystudio_app" android:versionCode="202"/>',
          stderr: '',
          exitCode: 0,
        };
      }
      if (args[0] === 'verify') {
        return {
          stdout: APK_SIGNING_CERTIFICATE_PEM,
          stderr: '',
          exitCode: 0,
        };
      }
      if (args[0] === 'dump' && args[1] === 'badging') {
        return {
          stdout: [
            "package: name='com.cherryai.cherrystudio_app' versionCode='201' versionName='0.6.2'",
            "uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'",
          ].join('\n'),
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected command ${cmd} ${args.join(' ')}`);
    });
  }

  const okVerifySymbols = jest.fn(async ({ archivePath, buildId }) => ({
    status: 'download-verified' as const,
    buildId,
    manifestSha256: 'abc',
    symbolPackage: { size: 5, sha256: 'def' },
    slices: 3,
    thirdPartySymbols: [],
    verifiedAt: '2026-11-23T06:00:00.000Z',
    expiry: 'unknown' as const,
    archivePath,
  }));

  it('builds Android sequentially and iOS in parallel, checks combined disk space upfront, and prunes once', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const releaseRoot = join(root, 'releases');

    // Pre-populate 6 old stable versions so single prune at end removes only oldest after all builds finish.
    for (let i = 0; i < 6; i++) {
      const marker = join(
        releaseRoot,
        'cherry-studio-app',
        `v0.5.${i}`,
        'android-public',
        `build-${i}-abc-run1`,
        '.complete',
      );
      mkdirSync(dirname(marker), { recursive: true });
      writeFileSync(marker, '{}');
      const time = new Date(1_700_000_000_000 + i * 1000);
      utimesSync(marker, time, time);
    }

    // Combined threshold for Android (30 GiB) + iOS (50 GiB) must reject 75 GiB before starting any build.
    await expect(
      runLocalReleaseBatch({
        tag: 'v0.6.2',
        commitSha,
        runId: '9100',
        attempt: '1',
        projectDir,
        releaseRoot,
        easCliPath,
        localPluginPath,
        env: makeReleaseEnv(),
        statfs: () => ({ bavail: 75 * 1024 ** 2, bsize: 1024 }),
        run: jest.fn(),
        verifySymbols: okVerifySymbols,
      }),
    ).rejects.toThrow('Insufficient disk space');

    const activeBuilds = new Set<string>();
    let sawConcurrentAndroidAndIos = false;
    const bothStarted = createDeferred();
    let androidPublicFinished = false;
    let playSawFinishedPublic = false;

    const run = makeBatchCommandRunner({
      onEasStart: async (platform, profile) => {
        const key = `${platform}:${profile}`;
        activeBuilds.add(key);
        if (profile === 'production-google-play') {
          playSawFinishedPublic = androidPublicFinished;
        }
        if (activeBuilds.has('android:production') && activeBuilds.has('ios:production')) {
          sawConcurrentAndroidAndIos = true;
          bothStarted.resolve();
        }
        if (profile === 'production' && !sawConcurrentAndroidAndIos) {
          await bothStarted.promise;
        }
        activeBuilds.delete(key);
        if (key === 'android:production') {
          androidPublicFinished = true;
        }
      },
    });

    const result = await runLocalReleaseBatch({
      tag: 'v0.6.2',
      commitSha,
      runId: '9101',
      detectXcodeVersion: () => null,
      attempt: '1',
      projectDir,
      releaseRoot,
      easCliPath,
      localPluginPath,
      env: makeReleaseEnv(),
      statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      run,
      verifySymbols: okVerifySymbols,
    });

    expect(sawConcurrentAndroidAndIos).toBe(true);
    expect(playSawFinishedPublic).toBe(true);
    expect(result.overallOk).toBe(true);
    expect(result.targets['android-public'].status).toBe('built');
    expect(result.targets['android-google-play'].status).toBe('built');
    expect(result.targets['ios-production'].status).toBe('built');
    expect(result.targets['android-domestic-stores'].status).toBe('skipped');
    // activeVersion (v0.6.2) is pinned for the batch, so keeping 5 unpinned stable versions prunes only v0.5.0.
    expect(result.pruned).toEqual(['v0.5.0']);
    expect(existsSync(join(releaseRoot, 'cherry-studio-app', 'v0.5.0'))).toBe(false);
    expect(existsSync(join(releaseRoot, 'cherry-studio-app', 'v0.5.1'))).toBe(true);
  });

  it('isolates iOS failure from Android success and reuses archived Android builds on retry', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const releaseRoot = join(root, 'releases');
    const secretToken = 'secret-sentry-value-do-not-leak';
    const env = makeReleaseEnv({
      SENTRY_AUTH_TOKEN: secretToken,
      XDG_CACHE_HOME: join(root, 'xdg'),
    });

    const firstRun = makeBatchCommandRunner({ failIosWithSecret: secretToken });
    const failedBatch = await runLocalReleaseBatch({
      tag: 'v0.6.2',
      commitSha,
      runId: '9201',
      detectXcodeVersion: xcode27,
      attempt: '1',
      projectDir,
      releaseRoot,
      easCliPath,
      localPluginPath,
      env,
      statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      run: firstRun,
      verifySymbols: okVerifySymbols,
    });

    expect(failedBatch.overallOk).toBe(false);
    expect(failedBatch.targets['android-public'].status).toBe('built');
    expect(failedBatch.targets['android-google-play'].status).toBe('built');
    expect(failedBatch.targets['ios-production']).toMatchObject({
      target: 'ios-production',
      status: 'failed',
    });
    if (failedBatch.targets['ios-production'].status === 'failed') {
      expect(failedBatch.targets['ios-production'].error).toContain('[redacted]');
      expect(failedBatch.targets['ios-production'].error).toContain(
        'cache=xcode-cas(27B52), reason=default-enabled, Xcode=27.2',
      );
      expect(failedBatch.targets['ios-production'].error).not.toContain(secretToken);
    }

    // Retry should require only 50 GiB (iOS only), reuse both Android artifacts, and build only iOS.
    const seenPlatforms: string[] = [];
    const retryRun: RunLocalCommand = jest.fn(async (cmd, args, opts) => {
      if (args.includes('--local')) {
        seenPlatforms.push(args[args.indexOf('--platform') + 1]!);
      }
      return makeBatchCommandRunner()(cmd, args, opts);
    });

    const retriedBatch = await runLocalReleaseBatch({
      tag: 'v0.6.2',
      commitSha,
      runId: '9202',
      detectXcodeVersion: xcode27,
      attempt: '1',
      projectDir,
      releaseRoot,
      easCliPath,
      localPluginPath,
      env,
      // 60 GiB is enough for iOS alone (50 GiB) because Android builds are reused.
      statfs: () => ({ bavail: 60 * 1024 ** 2, bsize: 1024 }),
      run: retryRun,
      verifySymbols: okVerifySymbols,
    });

    expect(seenPlatforms).toEqual(['ios']);
    expect(retriedBatch.overallOk).toBe(true);
    expect(retriedBatch.targets['android-public'].status).toBe('reused');
    expect(retriedBatch.targets['android-google-play'].status).toBe('reused');
    expect(retriedBatch.targets['ios-production']).toMatchObject({
      status: 'built',
      timings: { nativeCompilerCache: 'xcode-cas', cacheMetricsAvailable: false },
    });
  });

  it('skips Google Play AAB on prerelease tags', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const releaseRoot = join(root, 'releases');

    const result = await runLocalReleaseBatch({
      tag: 'v0.6.2-rc.1',
      commitSha,
      runId: '9301',
      detectXcodeVersion: () => null,
      attempt: '1',
      projectDir,
      releaseRoot,
      easCliPath,
      localPluginPath,
      env: makeReleaseEnv(),
      statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      run: makeBatchCommandRunner(),
      verifySymbols: okVerifySymbols,
    });

    expect(result.overallOk).toBe(true);
    expect(result.targets['android-public'].status).toBe('built');
    expect(result.targets['android-google-play'].status).toBe('skipped');
    expect(result.targets['ios-production'].status).toBe('built');
  });
});

describe('release hardening & integrity guards', () => {
  const commitSha = '1e1bc7acbe0e23dbde016b0e97976f24651c487f';

  it('redacts secrets across chunk boundaries and final partial lines during live streaming', async () => {
    const secret = 'super-live-secret-token-4242';
    const stdoutWrites: string[] = [];
    const stderrWrites: string[] = [];
    const stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdoutWrites.push(String(chunk));
      return true;
    });
    const stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderrWrites.push(String(chunk));
      return true;
    });

    try {
      const script = [
        `const s = ${JSON.stringify(secret)};`,
        `process.stdout.write('url=https://example.test/build chunk=' + s.slice(0, 10));`,
        `setTimeout(() => {`,
        `  process.stdout.write(s.slice(10) + '\\n');`,
        `  process.stderr.write('tail-no-newline=' + s);`,
        `}, 25);`,
      ].join('\n');

      const res = await defaultRunLocalCommand(process.execPath, ['-e', script], {
        streamOutput: true,
        logPrefix: 'ios-production',
        secrets: [secret],
      });

      expect(res.exitCode).toBe(0);
      expect(stdoutWrites.join('')).toContain('https://example.test/build');
      expect(stdoutWrites.join('')).toContain(
        '[ios-production] url=https://example.test/build chunk=[redacted]',
      );
      expect(stdoutWrites.join('')).not.toContain(secret);
      expect(stderrWrites.join('')).toContain('[ios-production] tail-no-newline=[redacted]');
      expect(stderrWrites.join('')).not.toContain(secret);
      expect(res.stdout).not.toContain(secret);
      expect(res.stderr).not.toContain(secret);
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });

  it('cleans up dead-PID and aged untracked _workdirs while preserving live and sibling dirs', () => {
    const root = makeTempDir();
    const workdirsRoot = join(root, '_workdirs');
    mkdirSync(workdirsRoot, { recursive: true });

    const deadDir = join(workdirsRoot, 'cherry-studio-app-1-android-public-dead');
    const liveDir = join(workdirsRoot, 'cherry-studio-app-2-ios-production-live');
    const oldLegacyDir = join(workdirsRoot, 'cherry-studio-app-3-legacy');
    const siblingDir = join(workdirsRoot, 'cherry-studio-9-macos-live');
    for (const dir of [deadDir, liveDir, oldLegacyDir, siblingDir]) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(join(deadDir, '.owner.pid'), '999001\n');
    writeFileSync(join(liveDir, '.owner.pid'), `${process.pid}\n`);
    writeFileSync(join(siblingDir, '.owner.pid'), '999001\n');
    const staleDate = new Date(Date.now() - 10 * 60_000);
    utimesSync(oldLegacyDir, staleDate, staleDate);

    const originalKill = process.kill;
    const killSpy = jest.spyOn(process, 'kill').mockImplementation(((
      pid: number,
      signal?: number,
    ) => {
      if (pid === 999001 && signal === 0) {
        const err = new Error('ESRCH') as NodeJS.ErrnoException;
        err.code = 'ESRCH';
        throw err;
      }
      return originalKill.call(process, pid, signal as NodeJS.Signals | number | undefined);
    }) as typeof process.kill);

    try {
      const removed = cleanupStaleWorkdirs(workdirsRoot);
      expect(removed.sort()).toEqual([
        'cherry-studio-app-1-android-public-dead',
        'cherry-studio-app-3-legacy',
      ]);
      expect(existsSync(deadDir)).toBe(false);
      expect(existsSync(oldLegacyDir)).toBe(false);
      expect(existsSync(liveDir)).toBe(true);
      expect(existsSync(siblingDir)).toBe(true);
    } finally {
      killSpy.mockRestore();
    }
  });

  it('retains signed IPA and original symbols in pending-symbols-* when upload.pending is present', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const releaseRoot = join(root, 'releases');
    const localBuildId = '660e8400-e29b-41d4-a716-446655440000';
    const ipaBytes = Buffer.from('pending-ios-ipa-bytes');

    const run: RunLocalCommand = jest.fn(async (cmd, args, opts) => {
      if (args[0] === easCliPath) {
        writeFileSync(join(opts!.env!.EAS_LOCAL_BUILD_ARTIFACTS_DIR!, 'build.ipa'), ipaBytes);
        const symbolsDir = join(
          opts!.env!.EAS_LOCAL_BUILD_WORKINGDIR!,
          'build/ios/build/ios-symbols',
        );
        mkdirSync(join(symbolsDir, 'attempt-abc'), { recursive: true });
        writeFileSync(join(symbolsDir, 'upload.pending'), '{"directory":"attempt-abc"}');
        writeFileSync(join(symbolsDir, 'attempt-abc/dsyms.zip'), 'orig-dsyms');
        writeFileSync(join(symbolsDir, 'attempt-abc/archive-info.plist'), '<plist/>');
        const symbolManifestText = JSON.stringify({ schemaVersion: 1, buildId: localBuildId });
        writeFileSync(join(symbolsDir, 'attempt-abc/manifest.json'), symbolManifestText);
        writeFileSync(
          join(symbolsDir, 'attempt-abc/verification.json'),
          JSON.stringify({
            schemaVersion: 1,
            buildId: localBuildId,
            manifestSha256: createHash('sha256').update(symbolManifestText).digest('hex'),
            preflight: { status: 'passed' },
            upload: { status: 'failed' },
            remoteVerification: { status: 'pending' },
            records: [],
            failure: { code: 'SENTRY_TIMEOUT' },
          }),
        );
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (cmd === 'unzip' && args[0] === '-tq') return { stdout: '', stderr: '', exitCode: 0 };
      if (cmd === 'unzip' && args[0] === '-Z1') {
        return { stdout: 'Payload/CherryStudio.app/Info.plist\n', stderr: '', exitCode: 0 };
      }
      if (cmd === 'unzip' && args.includes('-j')) {
        const destDir = args[args.indexOf('-d') + 1]!;
        writeFileSync(join(destDir, 'Info.plist'), 'bplist00');
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (cmd === 'plutil') {
        return {
          stdout: JSON.stringify({
            CFBundleIdentifier: 'com.cherryai.cherrystudio-app',
            CFBundleVersion: '65',
          }),
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected command ${cmd}`);
    });

    await expect(
      runLocalReleaseBuild({
        target: 'ios-production',
        tag: 'v0.6.2',
        commitSha,
        runId: '9401',
        detectXcodeVersion: () => null,
        attempt: '1',
        projectDir,
        releaseRoot,
        easCliPath,
        localPluginPath,
        localBuildId,
        env: makeReleaseEnv(),
        statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
        run,
        verifySymbols: jest.fn(),
      }),
    ).rejects.toThrow('pending-symbols-65-');

    const channelDir = join(releaseRoot, 'cherry-studio-app/v0.6.2/ios-production');
    const entries = readdirSync(channelDir);
    const pendingName = entries.find((name) => name.startsWith('pending-symbols-65-'));
    expect(pendingName).toBeDefined();
    const pendingDir = join(channelDir, pendingName!);
    expect(existsSync(join(pendingDir, 'cherry-studio-0.6.2-ios.ipa'))).toBe(true);
    expect(existsSync(join(pendingDir, 'ios-symbols/upload.pending'))).toBe(true);
    expect(existsSync(join(pendingDir, '.complete'))).toBe(false);
    expect(
      JSON.parse(readFileSync(join(pendingDir, 'build-manifest.json'), 'utf8')).sentry,
    ).toMatchObject({
      pendingUpload: true,
      verified: false,
      symbolPackageComplete: false,
    });
    expect(readdirSync(join(releaseRoot, '_workdirs'))).toEqual([]);
    await expect(
      findCompleteBuild({ target: 'ios-production', tag: 'v0.6.2', commitSha, releaseRoot }),
    ).resolves.toEqual({ found: false });

    const repairedRecords = [
      { id: '901', uuid: 'uuid-1', arch: 'arm64', symbolType: 'macho', features: ['debug'] },
    ];
    const verifySymbolsRecovery = jest.fn(async ({ archivePath, buildId }) => ({
      status: 'download-verified' as const,
      buildId,
      manifestSha256: 'abc',
      symbolPackage: { size: 5, sha256: 'def' },
      slices: 3,
      thirdPartySymbols: [],
      repairedRecords,
      verifiedAt: '2026-11-23T06:10:00.000Z',
      expiry: 'unknown' as const,
      archivePath,
    }));

    const recovered = await recoverPendingIosBuild({
      pendingDir,
      verifySymbols: verifySymbolsRecovery,
      now: () => new Date('2026-11-23T06:10:00.000Z'),
    });
    expect(verifySymbolsRecovery).toHaveBeenCalledWith({
      archivePath: join(pendingDir, 'ios-symbols'),
      buildId: localBuildId,
      retryUpload: true,
    });
    expect(existsSync(pendingDir)).toBe(false);
    expect(recovered.archiveDir).toBe(
      join(channelDir, `build-65-${commitSha.slice(0, 7)}-run9401`),
    );
    expect(existsSync(join(recovered.archiveDir, '.complete'))).toBe(true);
    expect(existsSync(join(recovered.archiveDir, 'ios-symbol-verification.json'))).toBe(true);
    expect(existsSync(join(recovered.symbolsDir, 'upload.pending'))).toBe(false);
    expect(existsSync(join(recovered.symbolsDir, 'package.complete'))).toBe(true);
    const completePtr = JSON.parse(
      readFileSync(join(recovered.symbolsDir, 'package.complete'), 'utf8'),
    ) as { directory: string };
    expect(completePtr.directory).toMatch(/^package-[A-Za-z0-9]+$/);
    const promotedReceipt = JSON.parse(
      readFileSync(join(recovered.symbolsDir, completePtr.directory, 'verification.json'), 'utf8'),
    );
    expect(promotedReceipt).toMatchObject({
      upload: { status: 'passed' },
      remoteVerification: { status: 'passed' },
      failure: null,
      records: repairedRecords,
    });
    expect(
      JSON.parse(readFileSync(join(recovered.archiveDir, 'build-manifest.json'), 'utf8')).sentry,
    ).toMatchObject({
      pendingUpload: false,
      verified: true,
      symbolPackageComplete: true,
    });
    await expect(
      findCompleteBuild({ target: 'ios-production', tag: 'v0.6.2', commitSha, releaseRoot }),
    ).resolves.toMatchObject({
      found: true,
      buildId: localBuildId,
      archiveDir: recovered.archiveDir,
      artifactPath: recovered.artifactPath,
    });
  });

  it('enforces git HEAD / clean tree and installs local deps inside isolated clone without node_modules symlinks', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const releaseRoot = join(root, 'releases');

    writeFileSync(join(projectDir, '.gitignore'), 'node_modules/\n');
    writeFileSync(join(projectDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    execFileSync('git', ['init', '-q'], { cwd: projectDir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: projectDir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: projectDir });
    execFileSync('git', ['add', 'app.json', '.gitignore', 'pnpm-lock.yaml'], { cwd: projectDir });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: projectDir });
    const headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: projectDir,
      encoding: 'utf8',
    }).trim();

    // Mismatched --commit must fail before launching EAS.
    await expect(
      runLocalReleaseBuild({
        target: 'android-public',
        tag: 'v0.6.2',
        commitSha: 'a'.repeat(40),
        runId: '9501',
        attempt: '1',
        projectDir,
        releaseRoot,
        easCliPath,
        localPluginPath,
        env: makeReleaseEnv(),
        statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      }),
    ).rejects.toThrow('does not match --commit');

    // Dirty working tree must fail.
    writeFileSync(join(projectDir, 'untracked-dirty.txt'), 'dirty');
    await expect(
      runLocalReleaseBuild({
        target: 'android-public',
        tag: 'v0.6.2',
        commitSha: headSha,
        runId: '9502',
        attempt: '1',
        projectDir,
        releaseRoot,
        easCliPath,
        localPluginPath,
        env: makeReleaseEnv(),
        statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      }),
    ).rejects.toThrow('dirty git working tree');
    rmSync(join(projectDir, 'untracked-dirty.txt'));

    const pnpmInstalls: { cwd?: string; args: string[] }[] = [];
    const easCwdsByPlatform = new Map<string, string>();
    let hadIsolatedGit = false;
    let hadAnyNodeModulesSymlink = false;

    const run: RunLocalCommand = async (cmd, args, opts) => {
      if (cmd === 'pnpm' && args[0] === 'install') {
        pnpmInstalls.push({ cwd: opts?.cwd, args });
        mkdirSync(join(opts!.cwd!, 'node_modules'), { recursive: true });
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (args[0] === easCliPath) {
        const platform = args[args.indexOf('--platform') + 1]!;
        const cwd = opts?.cwd ?? '';
        easCwdsByPlatform.set(platform, cwd);
        if (platform === 'ios') {
          hadIsolatedGit = existsSync(join(cwd, '.git')) && cwd !== projectDir;
          hadAnyNodeModulesSymlink =
            existsSync(join(cwd, 'node_modules')) &&
            lstatSync(join(cwd, 'node_modules')).isSymbolicLink();
          writeFileSync(join(opts!.env!.EAS_LOCAL_BUILD_ARTIFACTS_DIR!, 'app.ipa'), 'ipa');
          const symbolsDir = join(
            opts!.env!.EAS_LOCAL_BUILD_WORKINGDIR!,
            'build/ios/build/ios-symbols',
          );
          mkdirSync(join(symbolsDir, 'package-abc'), { recursive: true });
          writeFileSync(join(symbolsDir, 'package.complete'), '{"directory":"package-abc"}');
          writeFileSync(join(symbolsDir, 'package-abc/dsyms.zip'), 'dsyms');
        } else {
          writeFileSync(join(opts!.env!.EAS_LOCAL_BUILD_ARTIFACTS_DIR!, 'app.apk'), 'apk');
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (cmd === 'git') {
        return defaultRunLocalCommand(cmd, args, opts);
      }
      if (args[0] === '-tq') return { stdout: '', stderr: '', exitCode: 0 };
      if (args[0] === '-Z1') {
        return {
          stdout: args[1]!.endsWith('.ipa')
            ? 'Payload/CherryStudio.app/Info.plist\n'
            : 'AndroidManifest.xml\n',
          stderr: '',
          exitCode: 0,
        };
      }
      if (cmd === 'unzip' && args.includes('-j')) {
        const destDir = args[args.indexOf('-d') + 1]!;
        writeFileSync(join(destDir, 'Info.plist'), 'bplist00');
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (cmd === 'plutil') {
        return {
          stdout: JSON.stringify({
            CFBundleIdentifier: 'com.cherryai.cherrystudio-app',
            CFBundleVersion: '70',
          }),
          stderr: '',
          exitCode: 0,
        };
      }
      if (args[0] === 'verify') {
        return {
          stdout: APK_SIGNING_CERTIFICATE_PEM,
          stderr: '',
          exitCode: 0,
        };
      }
      if (args[0] === 'dump' && args[1] === 'badging') {
        return {
          stdout: [
            "package: name='com.cherryai.cherrystudio_app' versionCode='128' versionName='0.6.2'",
            "uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'",
          ].join('\n'),
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected ${cmd} ${args.join(' ')}`);
    };

    const batchResult = await runLocalReleaseBatch({
      tag: 'v0.6.2',
      commitSha: headSha,
      runId: '9503',
      detectXcodeVersion: () => null,
      attempt: '1',
      projectDir,
      releaseRoot,
      easCliPath,
      localPluginPath,
      includeGooglePlay: false,
      env: makeReleaseEnv(),
      statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      run,
      verifySymbols: jest.fn(async ({ archivePath, buildId }) => ({
        status: 'download-verified' as const,
        buildId,
        manifestSha256: 'abc',
        symbolPackage: { size: 5, sha256: 'def' },
        slices: 3,
        thirdPartySymbols: [],
        verifiedAt: '2026-11-23T06:00:00.000Z',
        expiry: 'unknown' as const,
        archivePath,
      })),
    });

    expect(batchResult.overallOk).toBe(true);
    // Android uses projectDir directly; only iOS clones and installs inside _workdirs/.../src.
    expect(easCwdsByPlatform.get('android')).toBe(projectDir);
    expect(easCwdsByPlatform.get('ios')).toMatch(
      /\/_workdirs\/cherry-studio-app-9503-ios-production-attempt1-[^/]+\/src$/,
    );
    expect(pnpmInstalls).toEqual([
      {
        cwd: easCwdsByPlatform.get('ios'),
        args: ['install', '--frozen-lockfile', '--prefer-offline'],
      },
    ]);
    expect(hadIsolatedGit).toBe(true);
    expect(hadAnyNodeModulesSymlink).toBe(false);
  });

  it('verifyArchivedIpa validates IPA SHA-256 against output and symbol manifest', async () => {
    const root = makeTempDir();
    const ipaPath = join(root, 'cherry-studio-0.6.2-ios.ipa');
    const ipaBytes = Buffer.from('verified-ipa-bytes');
    const sha256 = createHash('sha256').update(ipaBytes).digest('hex');
    writeFileSync(ipaPath, ipaBytes);

    const symbolsDir = join(root, 'ios-symbols');
    mkdirSync(join(symbolsDir, 'package-1'), { recursive: true });
    writeFileSync(join(symbolsDir, 'package.complete'), '{"directory":"package-1"}');
    writeFileSync(join(symbolsDir, 'package-1/manifest.json'), JSON.stringify({ ipa: { sha256 } }));

    await expect(
      verifyArchivedIpa({ ipaPath, expectedSha256: sha256, symbolsDir }),
    ).resolves.toEqual({ ipaPath, sha256, size: ipaBytes.length });

    writeFileSync(
      join(symbolsDir, 'package-1/manifest.json'),
      JSON.stringify({ ipa: { sha256: '0'.repeat(64) } }),
    );
    await expect(
      verifyArchivedIpa({ ipaPath, expectedSha256: sha256, symbolsDir }),
    ).rejects.toThrow('does not match archived IPA');

    writeFileSync(ipaPath, Buffer.from('swapped-ipa-bytes'));
    await expect(
      verifyArchivedIpa({ ipaPath, expectedSha256: sha256, symbolsDir }),
    ).rejects.toThrow('SHA-256 mismatch');
  });

  it('eas.json omits EAS Submit configuration and retains build profiles for local native builds', () => {
    const repo = resolve(__dirname, '../..');
    const easConfig = JSON.parse(readFileSync(join(repo, 'eas.json'), 'utf8')) as {
      build?: Record<string, Record<string, unknown>>;
      submit?: Record<string, unknown>;
    };
    expect(easConfig.submit).toBeUndefined();
    expect(easConfig.build?.['production-google-play']).toBeDefined();
    expect(easConfig.build?.production).toBeDefined();
  });

  it.each([
    'success',
    'already-submitted',
    'tampered-aab',
    'tampered-archive',
    'submit-failed',
  ] as const)(
    'submit-google-play checks receipt, verifies archived AAB integrity, and records submit outcome (%s)',
    (scenario) => {
      const root = makeTempDir('cherry-play-submit-test-');
      const archiveDir = join(root, 'archive');
      mkdirSync(archiveDir, { recursive: true });
      const artifactName = 'cherry-studio-0.6.2-android.aab';
      const aabPath = join(archiveDir, artifactName);
      const originalBytes = Buffer.from('verified-aab-bytes');
      const expectedSha256 = createHash('sha256').update(originalBytes).digest('hex');
      writeFileSync(aabPath, originalBytes);
      writeFileSync(join(archiveDir, 'SHA256SUMS'), `${expectedSha256}  ${artifactName}\n`);
      if (scenario === 'tampered-aab') {
        writeFileSync(aabPath, Buffer.from('tampered-aab-bytes'));
      } else if (scenario === 'tampered-archive') {
        const tamperedBytes = Buffer.from('tampered-archive-bytes');
        const tamperedSha256 = createHash('sha256').update(tamperedBytes).digest('hex');
        writeFileSync(aabPath, tamperedBytes);
        writeFileSync(join(archiveDir, 'SHA256SUMS'), `${tamperedSha256}  ${artifactName}\n`);
      }

      const buildId = 'cherry-studio-app-999-android-google-play-attempt1';
      writeFileSync(
        join(archiveDir, 'build-manifest.json'),
        JSON.stringify({
          schemaVersion: 1,
          localBuildId: buildId,
          artifact: { filename: artifactName, sha256: expectedSha256 },
        }),
      );
      if (scenario === 'already-submitted') {
        recordSubmitReceipt({ buildDir: archiveDir, buildId, status: 'succeeded' });
      }

      const callsPath = join(root, 'calls');
      const summaryPath = join(root, 'summary');
      const githubOutputPath = join(root, 'github-output');
      writeFileSync(githubOutputPath, '');
      const { privateKey: playPrivateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      });
      const playSaJson = JSON.stringify({
        type: 'service_account',
        client_email: 'test@example.iam.gserviceaccount.com',
        private_key: playPrivateKey,
      });
      const deliveryId = 'com.cherryai.cherrystudio_app:edit-999:277';
      const fetchPreload = join(root, 'mock-play-fetch.cjs');
      writeFileSync(
        fetchPreload,
        `const fs = require('node:fs');
const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
globalThis.fetch = async (input, init) => {
  const url = String(input);
  const method = (init && init.method) || 'GET';
  if (url === 'https://oauth2.googleapis.com/token') {
    return json(200, { access_token: 'mock-token' });
  }
  if (method === 'POST' && url.endsWith('/edits')) {
    return json(200, { id: 'edit-999' });
  }
  if (method === 'GET' && url.endsWith('/edits/edit-999/bundles')) {
    return json(200, { bundles: [] });
  }
  if (method === 'GET' && url.endsWith('/edits/edit-999/tracks/production')) {
    return json(200, { track: 'production', releases: [] });
  }
  if (method === 'POST' && url.includes('/bundles?uploadType=resumable')) {
    return new Response('', {
      status: 200,
      headers: { Location: 'https://upload.example.test/session-1' },
    });
  }
  if (method === 'PUT' && url === 'https://upload.example.test/session-1') {
    fs.appendFileSync(process.env.CALLS, 'submit\\n');
    if (process.env.SCENARIO === 'submit-failed') {
      return json(400, { error: { message: 'Mock Play API rejection' } });
    }
    return json(200, { versionCode: 277, sha256: process.env.GOOGLE_PLAY_EXPECTED_SHA256 });
  }
  if (method === 'PUT' && url.endsWith('/edits/edit-999/tracks/production')) {
    return json(200, { track: 'production', releases: [] });
  }
  if (
    method === 'POST' &&
    url.includes('/edits/edit-999:commit') &&
    url.includes('changesInReviewBehavior=ERROR_IF_IN_REVIEW')
  ) {
    return json(200, { id: 'edit-999' });
  }
  if (method === 'DELETE' && url.endsWith('/edits/edit-999')) {
    return new Response(null, { status: 204 });
  }
  throw new Error('Unexpected fetch in test: ' + method + ' ' + url);
};
`,
      );

      const repo = resolve(__dirname, '../..');
      const workflow = parse(readFileSync(join(repo, '.github/workflows/release.yml'), 'utf8')) as {
        jobs: Record<
          string,
          {
            needs?: string[];
            environment?: string;
            'runs-on'?: string | string[];
            if?: string;
            'timeout-minutes'?: number;
            outputs?: Record<string, string>;
            'continue-on-error'?: boolean;
            steps: Array<{ name: string; if?: string; run?: string }>;
          }
        >;
      };

      expect(workflow.jobs['build-native']?.outputs?.android_google_play_artifact_path).toBe(
        '${{ steps.build.outputs.android_google_play_artifact_path }}',
      );
      const playJob = workflow.jobs['submit-google-play'];
      expect(playJob).toBeDefined();
      expect(playJob['timeout-minutes']).toBe(30);
      expect(playJob.needs).toEqual(['validate', 'build-native']);
      expect(playJob.environment).toBe('local-release');
      expect(playJob['runs-on']).toEqual(['self-hosted', 'macOS', 'ARM64', 'release']);
      expect(playJob.if).toContain("needs.validate.outputs.is_prerelease != 'true'");
      expect(playJob.if).toContain(
        "needs.build-native.outputs.android_google_play_ready == 'true'",
      );

      // Direct store uploads run directly from Mac Studio before APK staging, with no cloud await jobs.
      expect(workflow.jobs['await-google-play']).toBeUndefined();
      expect(workflow.jobs['await-ios']).toBeUndefined();
      expect(workflow.jobs['stage-github']?.needs).toEqual([
        'validate',
        'build-native',
        'submit-google-play',
        'submit-ios',
      ]);
      expect(workflow.jobs['stage-gitcode']?.needs).toEqual([
        'validate',
        'build-native',
        'submit-google-play',
        'submit-ios',
      ]);
      expect(workflow.jobs['upload-embedded-updates']?.['continue-on-error']).toBe(true);

      const stepNames = playJob.steps.map((step) => step.name);
      const installStep = playJob.steps.find((step) => step.name === 'Install dependencies');
      expect(installStep?.run).toContain('--ignore-scripts');
      const checkIdx = stepNames.indexOf('Check existing Google Play submit receipt');
      const verifyIdx = stepNames.indexOf('Verify archived Google Play AAB integrity');
      const submitIdx = stepNames.indexOf('Upload AAB directly to Google Play production draft');
      expect(checkIdx).toBeGreaterThan(-1);
      expect(verifyIdx).toBeGreaterThan(checkIdx);
      expect(submitIdx).toBeGreaterThan(verifyIdx);

      const checkStep = playJob.steps[checkIdx]!;
      const verifyStep = playJob.steps[verifyIdx]!;
      const submitStep = playJob.steps[submitIdx]!;
      expect(verifyStep.if).toContain("steps.receipt.outputs.already_submitted != 'true'");
      expect(submitStep.if).toContain("steps.receipt.outputs.already_submitted != 'true'");

      const sharedEnv = {
        ...process.env,
        NODE_OPTIONS: `--require=${fetchPreload}`,
        GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: playSaJson,
        GOOGLE_PLAY_ARCHIVE_DIR: archiveDir,
        GOOGLE_PLAY_ARTIFACT_NAME: artifactName,
        GOOGLE_PLAY_ARTIFACT_PATH: aabPath,
        GOOGLE_PLAY_EXPECTED_SHA256: expectedSha256,
        GOOGLE_PLAY_BUILD_ID: buildId,
        APP_VERSION: '0.6.2',
        NATIVE_BUILD_VERSION: '277',
        GITHUB_OUTPUT: githubOutputPath,
        GITHUB_STEP_SUMMARY: summaryPath,
        CALLS: callsPath,
        SCENARIO: scenario,
      };

      const checkResult = spawnSync('bash', ['-eo', 'pipefail', '-c', checkStep.run!], {
        cwd: repo,
        encoding: 'utf8',
        env: sharedEnv,
      });
      expect(checkResult.status).toBe(0);
      const outputText = readFileSync(githubOutputPath, 'utf8');
      const alreadySubmitted = /already_submitted=(true|false)/.exec(outputText)?.[1];
      expect(alreadySubmitted).toBe(scenario === 'already-submitted' ? 'true' : 'false');

      if (alreadySubmitted === 'false') {
        const result = spawnSync(
          'bash',
          ['-eo', 'pipefail', '-c', `${verifyStep.run!}\n${submitStep.run!}`],
          {
            cwd: repo,
            encoding: 'utf8',
            env: sharedEnv,
          },
        );
        expect(result.status === 0).toBe(scenario === 'success');
      }

      const calls = existsSync(callsPath)
        ? readFileSync(callsPath, 'utf8').trim().split('\n').filter(Boolean)
        : [];
      const receipt = readSubmitReceipt(archiveDir);

      if (scenario === 'already-submitted') {
        expect(calls).toEqual([]);
        expect(receipt).toMatchObject({ status: 'succeeded', buildId });
      } else if (scenario === 'success') {
        expect(calls).toEqual(['submit']);
        expect(receipt).toMatchObject({
          schemaVersion: 3,
          transport: 'direct',
          status: 'succeeded',
          buildId,
          deliveryId,
        });
        expect(readFileSync(summaryPath, 'utf8')).toContain(deliveryId);
      } else if (scenario === 'tampered-aab' || scenario === 'tampered-archive') {
        expect(calls).toEqual([]);
        expect(receipt).toBeNull();
      } else {
        expect(calls).toEqual(['submit']);
        expect(receipt).toMatchObject({
          status: 'failed',
          buildId,
        });
        expect(receipt?.message).toContain('Mock Play API rejection');
      }
    },
  );

  it('retains pending-android-* when Sentry fails after signing, discovers it via findLatestPendingBuild, and promotes via recoverPendingAndroidBuild', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const releaseRoot = join(root, 'releases');
    const aabBytes = Buffer.from('signed-play-aab-after-sentry-failure');

    const buildRun: RunLocalCommand = jest.fn(async (_cmd, args, opts) => {
      if (args[0] === easCliPath) {
        const workdir = opts!.env!.EAS_LOCAL_BUILD_WORKINGDIR!;
        const bundleDir = join(workdir, 'build/android/app/build/outputs/bundle/release');
        mkdirSync(bundleDir, { recursive: true });
        writeFileSync(join(bundleDir, 'app-release.aab'), aabBytes);
        writeFileSync(join(workdir, 'build/android/gradlew'), '#!/bin/sh\nexit 0\n', {
          mode: 0o700,
        });
        return {
          stdout:
            '> Task :app:createBundleReleaseJsAndAssets_SentryUpload_com.cherryai.cherrystudio_app@0.6.2+310_310\n',
          stderr: 'Sentry upload timed out',
          exitCode: 1,
        };
      }
      if (args[0] === '-tq') return { stdout: '', stderr: '', exitCode: 0 };
      if (args[0] === '-Z1') {
        return { stdout: 'base/manifest/AndroidManifest.xml\n', stderr: '', exitCode: 0 };
      }
      if (args.includes('-verify')) return { stdout: 'jar verified.\n', stderr: '', exitCode: 0 };
      if (args[0] === 'dump' && args[1] === 'manifest') {
        return {
          stdout: '<manifest package="com.cherryai.cherrystudio_app" android:versionCode="310"/>',
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected command: ${args.join(' ')}`);
    });

    await expect(
      runLocalReleaseBuild({
        target: 'android-google-play',
        tag: 'v0.6.2',
        commitSha,
        runId: '9601',
        attempt: '1',
        projectDir,
        releaseRoot,
        easCliPath,
        localPluginPath,
        env: makeReleaseEnv(),
        statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
        run: buildRun,
      }),
    ).rejects.toThrow('pending-android-310-');

    const pending = await findLatestPendingBuild({
      target: 'android-google-play',
      tag: 'v0.6.2',
      commitSha,
      releaseRoot,
    });
    expect(pending.found).toBe(true);
    if (!pending.found) throw new Error('expected pending Android build');
    expect(existsSync(join(pending.pendingDir, 'recovery-workdir/build/android/gradlew'))).toBe(
      true,
    );
    expect(readdirSync(join(releaseRoot, '_workdirs'))).toEqual([]);

    let capturedGradleArgs: string[] = [];
    let capturedGradleEnv: NodeJS.ProcessEnv | undefined;
    const recoverRun: RunLocalCommand = jest.fn(async (_cmd, args, opts) => {
      capturedGradleArgs = args;
      capturedGradleEnv = opts?.env;
      return { stdout: 'UPLOADED\n', stderr: '', exitCode: 0 };
    });

    const recovered = await recoverPendingAndroidBuild({
      pendingDir: pending.pendingDir,
      env: makeReleaseEnv(),
      run: recoverRun,
      now: () => new Date('2026-12-03T22:00:00.000Z'),
    });
    expect(capturedGradleArgs).toEqual([
      ':app:uploadSentryProguardMappingsRelease',
      '--rerun',
      ':app:sentryUploadSourceBundleRelease',
      '--rerun',
      ':app:uploadSentryNativeSymbolsForRelease',
      '--rerun',
      ':app:createBundleReleaseJsAndAssets_SentryUpload_com.cherryai.cherrystudio_app@0.6.2+310_310',
      '--rerun',
      '-PreactNativeArchitectures=arm64-v8a',
      '-Dorg.gradle.jvmargs=-Xmx8192m',
    ]);
    expect(capturedGradleEnv?.ANDROID_COMPRESS_NATIVE_LIBS).toBe('false');
    expect(capturedGradleEnv?.APK_UPDATES_ENABLED).toBe('false');
    expect(existsSync(pending.pendingDir)).toBe(false);
    expect(existsSync(join(recovered.archiveDir, '.complete'))).toBe(true);
    expect(existsSync(join(recovered.archiveDir, 'recovery-workdir'))).toBe(false);
    expect(readFileSync(recovered.artifactPath)).toEqual(aabBytes);

    const complete = await findCompleteBuild({
      target: 'android-google-play',
      tag: 'v0.6.2',
      commitSha,
      releaseRoot,
    });
    expect(complete).toMatchObject({
      found: true,
      archiveDir: recovered.archiveDir,
      nativeBuildVersion: '310',
    });
  });

  it('uploads embedded OTA bundle from archived binary idempotently and handles already-registered errors', async () => {
    const root = makeTempDir();
    const archiveDir = join(root, 'archive');
    mkdirSync(archiveDir, { recursive: true });
    const apkBytes = Buffer.from('archived-apk-with-bundle');
    const sha256 = createHash('sha256').update(apkBytes).digest('hex');
    const apkPath = join(archiveDir, 'cherry-studio-0.6.2-android.apk');
    writeFileSync(apkPath, apkBytes);
    writeFileSync(
      join(archiveDir, 'build-manifest.json'),
      JSON.stringify({
        platform: 'android',
        channel: 'production-apk',
        artifact: { filename: 'cherry-studio-0.6.2-android.apk', sha256 },
      }),
    );

    let easCalls = 0;
    const run: RunLocalCommand = jest.fn(async (cmd, args) => {
      if (cmd === 'unzip' && args[0] === '-Z1') {
        return {
          stdout: 'assets/index.android.bundle\nassets/app.manifest\n',
          stderr: '',
          exitCode: 0,
        };
      }
      if (cmd === 'unzip' && args.includes('-j')) {
        const destDir = args[args.indexOf('-d') + 1]!;
        const entry = args[args.length - 3]!;
        writeFileSync(
          join(destDir, entry.endsWith('.bundle') ? 'index.android.bundle' : 'app.manifest'),
          entry.endsWith('.bundle') ? 'bundle-content' : '{"id":"embedded-manifest"}',
        );
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (args[1] === 'update:embedded:upload') {
        easCalls++;
        expect(args).toContain('--channel');
        expect(args).toContain('production-apk');
        return { stdout: 'Registered android embedded update\n', stderr: '', exitCode: 0 };
      }
      throw new Error(`Unexpected command ${cmd} ${args.join(' ')}`);
    });

    const first = await uploadEmbeddedBundleFromArchive({
      archiveDir,
      easCliPath: '/fake/eas-cli/bin/run',
      run,
    });
    expect(first.status).toBe('uploaded');
    expect(easCalls).toBe(1);

    // Second invocation reuses embedded-update-receipt.json without invoking EAS CLI again.
    const second = await uploadEmbeddedBundleFromArchive({
      archiveDir,
      easCliPath: '/fake/eas-cli/bin/run',
      run,
    });
    expect(second.status).toBe('already-uploaded');
    expect(easCalls).toBe(1);
  });

  it('release-retry.yml restricts execution to default branch, protects local-release, validates submit-store support, and scopes store secrets per step', () => {
    const repo = resolve(__dirname, '../..');
    const raw = readFileSync(join(repo, '.github/workflows/release-retry.yml'), 'utf8');
    const retryWorkflow = parse(raw) as {
      on: { workflow_dispatch: { inputs: { action: { options: string[] } } } };
      jobs: Record<
        string,
        {
          if?: string;
          environment?: string;
          'runs-on'?: string | string[];
          needs?: string[];
          steps?: Array<{
            id?: string;
            name?: string;
            if?: string;
            env?: Record<string, string>;
            run?: string;
          }>;
        }
      >;
    };

    expect(retryWorkflow.on.workflow_dispatch.inputs.action.options).toEqual(
      expect.arrayContaining([
        'recover-ios-symbols',
        'recover-android-public-sentry',
        'recover-android-google-play-sentry',
        'stage-github',
        'stage-gitcode',
        'resume-google-play',
        'resume-ios',
        'upload-embedded-updates',
        'rebuild-apk',
        'rebuild-aab',
        'rebuild-ios',
      ]),
    );
    expect(retryWorkflow.jobs.validate?.if).toContain('default_branch');
    expect(retryWorkflow.jobs.execute?.environment).toBe('local-release');
    expect(retryWorkflow.jobs.execute?.['runs-on']).toEqual([
      'self-hosted',
      'macOS',
      'ARM64',
      'release',
    ]);
    expect(retryWorkflow.jobs['await-store-submission']).toBeUndefined();
    expect(raw).toContain('submit-store');
    expect(raw).toContain('scripts/releaseLocalBuild.ts?ref=$commit_sha');
    const execSteps = retryWorkflow.jobs.execute?.steps ?? [];
    const primaryStep = execSteps.find((s) => s.id === 'primary');
    const playStep = execSteps.find((s) => s.name === 'Upload Google Play AAB draft');
    const iosStep = execSteps.find((s) => s.name === 'Upload iOS IPA to App Store Connect');
    expect(primaryStep).toBeDefined();
    expect(playStep).toBeDefined();
    expect(iosStep).toBeDefined();
    expect(primaryStep!.env?.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON).toBeUndefined();
    expect(primaryStep!.env?.ASC_API_KEY_P8).toBeUndefined();
    expect(primaryStep!.env?.ASC_APP_SPECIFIC_PASSWORD).toBeUndefined();
    expect(playStep!.env?.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON).toBeDefined();
    expect(playStep!.env?.ASC_API_KEY_P8).toBeUndefined();
    expect(playStep!.env?.ASC_APP_SPECIFIC_PASSWORD).toBeUndefined();
    expect(iosStep!.env?.ASC_API_KEY_P8).toBeDefined();
    expect(iosStep!.env?.ASC_APP_SPECIFIC_PASSWORD).toBeDefined();
    expect(iosStep!.env?.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON).toBeUndefined();
  });

  it('rejects skipSentryUpload when dryRun is false', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const releaseRoot = join(root, 'releases');

    await expect(
      runLocalReleaseBuild({
        target: 'android-public',
        tag: 'v0.6.2',
        commitSha,
        runId: '9501',
        attempt: '1',
        projectDir,
        releaseRoot,
        easCliPath,
        localPluginPath,
        env: makeReleaseEnv(),
        skipSentryUpload: true,
      }),
    ).rejects.toThrow('skipSentryUpload is only allowed when dryRun is true');

    await expect(
      runLocalReleaseBatch({
        tag: 'v0.6.2',
        commitSha,
        runId: '9502',
        attempt: '1',
        projectDir,
        releaseRoot,
        easCliPath,
        localPluginPath,
        env: makeReleaseEnv(),
        skipSentryUpload: true,
      }),
    ).rejects.toThrow('skipSentryUpload is only allowed when dryRun is true');
  });

  it('runs Android dry-run builds with Sentry disabled, forces embedded upload off, isolates root, preserves Gradle profile, and excludes from findCompleteBuild', async () => {
    const root = makeTempDir();
    const { projectDir, easCliPath, localPluginPath } = makeProjectFixture(root);
    const prodRoot = join(root, 'prod-releases');
    const secondaryProdRoot = join(root, 'cherry-prod-releases');
    const dryRunRoot = join(root, 'dry-run-releases');
    mkdirSync(prodRoot, { recursive: true });
    mkdirSync(secondaryProdRoot, { recursive: true });
    const symlinkToProd = join(root, 'prod-link');
    symlinkSync(prodRoot, symlinkToProd);
    const envWithEmbeddedEnabled: NodeJS.ProcessEnv = {
      ...makeReleaseEnv(),
      RUNNER_RELEASE_ROOT: prodRoot,
      CHERRY_RELEASE_ROOT: secondaryProdRoot,
      EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE: '1',
    };
    delete envWithEmbeddedEnabled.SENTRY_AUTH_TOKEN;

    // Direct --dry-run without explicit isolated root or targeting any production root
    // (including nested paths, symlinks, shadowed CHERRY_RELEASE_ROOT, and macOS case variants) must fail.
    await expect(
      runLocalReleaseBuild({
        target: 'android-public',
        tag: 'v0.6.2-dryrun.41',
        commitSha,
        runId: '41',
        attempt: '1',
        projectDir,
        easCliPath,
        localPluginPath,
        env: envWithEmbeddedEnabled,
        dryRun: true,
      }),
    ).rejects.toThrow('explicit isolated --root');

    const disallowedRoots = [
      join(prodRoot, 'nested-dryrun'),
      join(symlinkToProd, 'nested-via-symlink'),
      secondaryProdRoot,
      ...(process.platform === 'darwin' ? [join(root, 'PROD-RELEASES', 'case-variant')] : []),
    ];
    for (const disallowedRoot of disallowedRoots) {
      await expect(
        runLocalReleaseBuild({
          target: 'android-public',
          tag: 'v0.6.2-dryrun.41',
          commitSha,
          runId: '41',
          attempt: '1',
          projectDir,
          releaseRoot: disallowedRoot,
          easCliPath,
          localPluginPath,
          env: envWithEmbeddedEnabled,
          dryRun: true,
        }),
      ).rejects.toThrow('isolated outside production release roots');
    }

    let capturedEasEnv: NodeJS.ProcessEnv | undefined;
    const run: RunLocalCommand = jest.fn(async (cmd, args, opts) => {
      if (args[0] === easCliPath) {
        capturedEasEnv = opts?.env;
        writeFileSync(
          join(opts!.env!.EAS_LOCAL_BUILD_ARTIFACTS_DIR!, 'dryrun.apk'),
          Buffer.from('dry-run-apk-bytes'),
        );
        const profileDir = join(
          opts!.env!.EAS_LOCAL_BUILD_WORKINGDIR!,
          'build/android/build/reports/profile',
        );
        mkdirSync(profileDir, { recursive: true });
        writeFileSync(
          join(profileDir, 'profile-2026-12-04-11-00-00.html'),
          '<html><body><h2>Task Execution</h2><table><tr><td>:app:compileReleaseKotlin</td><td class="numeric">1m15.00s</td><td></td></tr></table></body></html>',
        );
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      if (cmd === 'unzip' && args[0] === '-tq') return { stdout: '', stderr: '', exitCode: 0 };
      if (cmd === 'unzip' && args[0] === '-Z1') {
        return { stdout: 'AndroidManifest.xml\nclasses.dex\n', stderr: '', exitCode: 0 };
      }
      if (cmd.endsWith('apksigner')) {
        return { stdout: APK_SIGNING_CERTIFICATE_PEM, stderr: '', exitCode: 0 };
      }
      if (cmd.endsWith('aapt2')) {
        return {
          stdout: [
            "package: name='com.cherryai.cherrystudio_app' versionCode='315' versionName='0.6.2'",
            "uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'",
          ].join('\n'),
          stderr: '',
          exitCode: 0,
        };
      }
      throw new Error(`Unexpected command ${cmd} ${args.join(' ')}`);
    });

    const built = await runLocalReleaseBuild({
      target: 'android-public',
      tag: 'v0.6.2-dryrun.42',
      commitSha,
      runId: '42',
      attempt: '1',
      projectDir,
      releaseRoot: dryRunRoot,
      easCliPath,
      localPluginPath,
      env: envWithEmbeddedEnabled,
      statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      run,
      dryRun: true,
    });

    expect(capturedEasEnv?.SENTRY_DISABLE_AUTO_UPLOAD).toBe('true');
    expect(capturedEasEnv?.SENTRY_DISABLE_NATIVE_DEBUG_UPLOAD).toBe('true');
    expect(capturedEasEnv?.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP).toBe('1');
    expect(capturedEasEnv?.EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE).toBe('0');
    expect(capturedEasEnv?.EAS_LOCAL_BUILD_SKIP_CLEANUP).toBe('1');
    expect(built.gradleProfile?.topTasks[0]?.path).toBe(':app:compileReleaseKotlin');
    expect(existsSync(join(built.archiveDir, 'gradle-profile.html'))).toBe(true);
    expect(
      existsSync(join(dryRunRoot, 'cherry-studio-app/v0.6.2-dryrun.42/android-public/latest')),
    ).toBe(false);

    const manifest = JSON.parse(
      readFileSync(join(built.archiveDir, 'build-manifest.json'), 'utf8'),
    );
    expect(manifest.dryRun).toBe(true);
    expect(manifest.sentry).toMatchObject({
      autoUpload: false,
      verified: false,
      skippedForDryRun: true,
    });

    // Production findCompleteBuild must ignore dry-run archives even under the same root.
    await expect(
      findCompleteBuild({
        target: 'android-public',
        tag: 'v0.6.2-dryrun.42',
        commitSha,
        releaseRoot: dryRunRoot,
      }),
    ).resolves.toEqual({ found: false });
  });

  it('verifies IPA, archive and source lines offline for the app and both extensions', async () => {
    const root = makeTempDir();
    const fixture = makeProjectFixture(root);
    const verifySymbols = jest.fn();

    const makeThinArm64MachO = (uuidHex: string) => {
      const buf = Buffer.alloc(56);
      buf.writeUInt32BE(0xcffaedfe, 0);
      buf.writeUInt32LE(0x0100000c, 4);
      buf.writeUInt32LE(0, 8);
      buf.writeUInt32LE(1, 16);
      buf.writeUInt32LE(24, 20);
      buf.writeUInt32LE(0x1b, 32);
      buf.writeUInt32LE(24, 36);
      Buffer.from(uuidHex.replace(/-/g, ''), 'hex').copy(buf, 40);
      return buf;
    };

    const identifier = 'com.cherryai.cherrystudio-app';
    const app = {
      name: 'CherryStudio',
      id: identifier,
      uuid: '11223344-5566-7788-99aa-bbccddeeff00',
    };
    const widget = {
      name: 'ExpoWidgetsTarget',
      id: identifier + '.ExpoWidgetsTarget',
      uuid: '21223344-5566-7788-99aa-bbccddeeff00',
    };
    const share = {
      name: 'CherryShareExtension',
      id: identifier + '.CherryShareExtension',
      uuid: '31223344-5566-7788-99aa-bbccddeeff00',
    };
    const otherUuid = 'ffeeddcc-bbaa-9988-7766-554433221100';
    const targets = [app, widget, share];
    const plist = (target: typeof app) =>
      JSON.stringify({
        CFBundleIdentifier: target.id,
        CFBundleExecutable: target.name,
        CFBundleVersion: '75',
      });

    // The widget dSYM contains a second architecture. Only its arm64 slice matches the IPA.
    const fatWidget = () => {
      const header = Buffer.alloc(48);
      header.writeUInt32BE(0xcafebabe, 0);
      header.writeUInt32BE(2, 4);
      const slices = [makeThinArm64MachO(widget.uuid), makeThinArm64MachO(otherUuid)];
      slices[1].writeUInt32LE(2, 8); // arm64e
      for (const [i, slice] of slices.entries()) {
        const record = 8 + 20 * i;
        header.writeUInt32BE(0x0100000c, record);
        header.writeUInt32BE(slice.readUInt32LE(8), record + 4);
        header.writeUInt32BE(48 + i * slice.length, record + 8);
        header.writeUInt32BE(slice.length, record + 12);
      }
      return Buffer.concat([header, ...slices]);
    };

    let capturedEasEnv: NodeJS.ProcessEnv | undefined;
    let scratch = '';
    let scenario = 'matching';
    const writeBundles = (dir: string, source: 'archive' | 'IPA') => {
      const main = join(dir, 'CherryStudio.app');
      for (const target of targets) {
        if (target === share && scenario === 'missing-' + source) continue;
        const bundle = target === app ? main : join(main, 'PlugIns', target.name + '.appex');
        mkdirSync(bundle, { recursive: true });
        const invalidExecutable =
          source === 'IPA' && target === widget && scenario === 'invalid-executable';
        writeFileSync(
          join(bundle, 'Info.plist'),
          plist(invalidExecutable ? { ...target, name: '../bad' } : target),
        );
        const mismatch = source === 'archive' && target === share && scenario === 'archive-uuid';
        const image = makeThinArm64MachO(mismatch ? otherUuid : target.uuid);
        if (source === 'archive' && target === share && scenario === 'archive-arch')
          image.writeUInt32LE(2, 8);
        if (source === 'IPA' && target === share && scenario === 'missing-uuid') image.fill(0, 40);
        const extraSlice = source === 'archive' && target === widget && scenario === 'extra-slice';
        writeFileSync(join(bundle, target.name), extraSlice ? fatWidget() : image);
      }
    };
    const ok = { stdout: '', stderr: '', exitCode: 0 };
    const run: RunLocalCommand = async (cmd, args, opts) => {
      if (args[0] === fixture.easCliPath) {
        capturedEasEnv = opts!.env!;
        writeFileSync(
          join(capturedEasEnv.EAS_LOCAL_BUILD_ARTIFACTS_DIR!, 'dryrun.ipa'),
          'dry-run-ipa-bytes',
        );
        const archiveDir = join(
          capturedEasEnv.EAS_LOCAL_BUILD_WORKINGDIR!,
          'build/ios/build/CherryStudio.xcarchive',
        );
        writeBundles(join(archiveDir, 'Products/Applications'), 'archive');
        for (const target of targets) {
          const dwarfDir = join(
            archiveDir,
            'dSYMs',
            target.name + '.dSYM/Contents/Resources/DWARF',
          );
          mkdirSync(dwarfDir, { recursive: true });
          if (target === share && scenario === 'empty-dsym-dir') continue;
          const uuid = target === share && scenario === 'dsym-uuid' ? otherUuid : target.uuid;
          writeFileSync(
            join(dwarfDir, target.name),
            target === widget ? fatWidget() : makeThinArm64MachO(uuid),
          );
        }
        return ok;
      }
      if (cmd === 'unzip' && args[0] === '-tq') return ok;
      if (cmd === 'unzip' && args[0] === '-Z1')
        return { ...ok, stdout: 'Payload/CherryStudio.app/Info.plist\n' };
      if (cmd === 'unzip' && args.includes('-j')) {
        writeFileSync(join(args.at(-1)!, 'Info.plist'), plist(app));
        return ok;
      }
      if (cmd === 'ditto' && args[0] === '-x' && args[1] === '-k') {
        scratch = dirname(args.at(-1)!);
        writeBundles(join(args.at(-1)!, 'Payload'), 'IPA');
        return ok;
      }
      if (cmd === 'plutil') return { ...ok, stdout: readFileSync(args.at(-1)!, 'utf8') };
      if (cmd === 'xcrun' && args[0] === 'lipo') {
        expect(args.slice(2, 5)).toEqual(['-thin', 'arm64', '-output']);
        writeFileSync(args.at(-1)!, makeThinArm64MachO(widget.uuid));
        return ok;
      }
      throw new Error(`Unexpected command ${cmd} ${args.join(' ')}`);
    };
    const inspectDsym: NonNullable<RunLocalReleaseBuildOptions['inspectDsym']> = jest.fn(
      async (_run, cli, path, pair) => {
        expect(cli).toBe('fixture-sentry-cli');
        expect(readFileSync(path)).toEqual(makeThinArm64MachO(pair.uuid));
        return {
          features: pair.uuid === widget.uuid && scenario === 'no-debug' ? ['symtab'] : ['debug'],
          sourceLineBytes: pair.uuid === share.uuid && scenario === 'zero-lines' ? 0 : 42,
        };
      },
    );
    const options: RunLocalReleaseBuildOptions = {
      ...fixture,
      target: 'ios-production',
      tag: 'v0.6.2-dryrun.43',
      commitSha,
      runId: '43',
      attempt: '1',
      releaseRoot: join(root, 'dry-run-releases'),
      env: makeReleaseEnv({ XDG_CACHE_HOME: join(root, 'xdg') }),
      statfs: () => ({ bavail: 100 * 1024 ** 2, bsize: 1024 }),
      run,
      verifySymbols,
      dryRun: true,
      detectXcodeVersion: xcode27,
      inspectDsym,
      resolveSentryCliBin: () => 'fixture-sentry-cli',
    };
    const built = await runLocalReleaseBuild(options);
    expect(capturedEasEnv?.CHERRY_LOCAL_RELEASE_SYMBOL_GATE).toBe('false');
    expect(capturedEasEnv?.SENTRY_DISABLE_XCODE_DEBUG_UPLOAD).toBe('true');
    expect(capturedEasEnv?.EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE).toBe('0');
    expect(inspectDsym).toHaveBeenCalledTimes(3);
    expect(built.symbolsDir).toBe('');
    expect(built.nativeBuildVersion).toBe('75');
    expect(existsSync(scratch)).toBe(false);
    const manifest = JSON.parse(
      readFileSync(join(built.archiveDir, 'build-manifest.json'), 'utf8'),
    );
    expect(manifest.offlineIosSymbols).toEqual(
      expect.arrayContaining(
        targets.map((target) => ({
          identifier: target.id,
          uuid: target.uuid,
          arch: 'arm64',
          sourceLineBytes: 42,
        })),
      ),
    );
    expect(manifest.sentry.verified).toBe(false);
    for (const [mode, error] of [
      ['missing-IPA', 'Missing IPA bundle ' + share.id],
      ['missing-archive', 'Missing archive bundle ' + share.id],
      ['invalid-executable', 'Invalid CFBundleExecutable in IPA bundle ' + widget.id],
      ['missing-uuid', 'Cannot read Mach-O UUIDs for IPA bundle ' + share.id],
      ['archive-uuid', 'mismatch for ' + share.id],
      ['archive-arch', 'mismatch for ' + share.id],
      ['extra-slice', 'mismatch for ' + widget.id],
      ['empty-dsym-dir', 'Missing matching .dSYM DWARF UUID slice'],
      ['dsym-uuid', 'Missing matching .dSYM DWARF UUID slice'],
      ['zero-lines', 'sourceLineBytes for ' + share.id],
      ['no-debug', 'debug info'],
    ]) {
      scenario = mode;
      await expect(runLocalReleaseBuild(options)).rejects.toThrow(error);
      expect(existsSync(scratch)).toBe(false);
    }
    expect(verifySymbols).not.toHaveBeenCalled();
  });

  it('verifies embedded JS bundle extraction in dry-run without calling EAS CLI and refuses real upload for dry-run archives', async () => {
    const root = makeTempDir();
    const archiveDir = join(root, 'dry-run-archive');
    mkdirSync(archiveDir, { recursive: true });
    const apkBytes = Buffer.from('dry-run-apk-with-bundle');
    const sha256 = createHash('sha256').update(apkBytes).digest('hex');
    writeFileSync(join(archiveDir, 'cherry-studio-0.6.2-dryrun.1-android.apk'), apkBytes);
    writeFileSync(
      join(archiveDir, 'build-manifest.json'),
      JSON.stringify({
        dryRun: true,
        platform: 'android',
        channel: 'production-apk',
        artifact: { filename: 'cherry-studio-0.6.2-dryrun.1-android.apk', sha256 },
      }),
    );

    const run: RunLocalCommand = jest.fn(async (cmd, args) => {
      if (cmd === 'unzip' && args[0] === '-Z1') {
        return {
          stdout: 'assets/index.android.bundle\nassets/app.manifest\n',
          stderr: '',
          exitCode: 0,
        };
      }
      if (cmd === 'unzip' && args.includes('-j')) {
        const destDir = args[args.indexOf('-d') + 1]!;
        const entry = args[args.length - 3]!;
        writeFileSync(
          join(destDir, entry.endsWith('.bundle') ? 'index.android.bundle' : 'app.manifest'),
          entry.endsWith('.bundle') ? 'hermes-bundle-bytes' : '{"id":"dry-run-manifest"}',
        );
        return { stdout: '', stderr: '', exitCode: 0 };
      }
      throw new Error(`Unexpected command ${cmd} ${args.join(' ')}`);
    });

    const verified = await uploadEmbeddedBundleFromArchive({
      archiveDir,
      dryRun: true,
      run,
    });
    expect(verified.status).toBe('dry-run-verified');
    expect(verified.receipt.status).toBe('dry-run-verified');
    expect(existsSync(join(archiveDir, 'embedded-update-receipt.json'))).toBe(false);

    // Non-dry-run upload must refuse a dry-run archive.
    await expect(
      uploadEmbeddedBundleFromArchive({
        archiveDir,
        easCliPath: '/fake/eas-cli/bin/run',
        run,
      }),
    ).rejects.toThrow('Refusing to upload embedded bundle from a dry-run archive');
  });

  it.each([
    ['release', 'build-native', 'build'],
    ['release-retry', 'execute', 'primary'],
    ['branch-build', 'build', 'build'],
    ['test-build', 'build', 'build'],
  ])('forwards repository rollback switches to the %s build step', (workflow, job, step) => {
    const path = resolve(__dirname, '../../.github/workflows', workflow + '.yml');
    const steps: { id?: string; env?: Record<string, string> }[] = parse(readFileSync(path, 'utf8'))
      .jobs[job].steps;
    const env = steps.find((item) => item.id === step)?.env;
    expect(env).toMatchObject({
      CHERRY_DISABLE_XCODE_CAS: '${{ vars.CHERRY_DISABLE_XCODE_CAS }}',
      CHERRY_DISABLE_ANDROID_CCACHE: '${{ vars.CHERRY_DISABLE_ANDROID_CCACHE }}',
    });
    if (workflow.startsWith('release')) {
      expect(env?.CHERRY_ENABLE_EXPO_DOCTOR).toBe('${{ vars.CHERRY_ENABLE_EXPO_DOCTOR }}');
    }
  });

  it('release-dry-run.yml validates trusted ancestor ref on secret-free ubuntu-latest, isolates concurrency from release.yml, and enforces zero release mutations', () => {
    const repo = resolve(__dirname, '../..');
    const raw = readFileSync(join(repo, '.github/workflows/release-dry-run.yml'), 'utf8');
    const dryRunWorkflow = parse(raw) as {
      permissions: { contents?: string };
      on: { workflow_dispatch: { inputs: { mode: { options: string[] } } } };
      jobs: Record<
        string,
        {
          if?: string;
          needs?: string[];
          environment?: string;
          'runs-on'?: string | string[];
          concurrency?: { group?: string };
        }
      >;
    };

    expect(dryRunWorkflow.permissions).toEqual({ contents: 'read' });
    expect(dryRunWorkflow.on.workflow_dispatch.inputs.mode.options).toEqual([
      'preflight',
      'android-public',
      'ios-production',
      'full',
    ]);
    expect(dryRunWorkflow.on.workflow_dispatch.inputs).toMatchObject({
      ios_compiler_cache: { type: 'choice', options: ['auto', 'ccache', 'off'], default: 'auto' },
      android_ndk_ccache: { type: 'boolean', default: true },
      xcode_cas_diagnostics: { type: 'boolean', default: false },
    });
    expect(dryRunWorkflow.jobs.validate?.['runs-on']).toBe('ubuntu-latest');
    expect(dryRunWorkflow.jobs.validate?.environment).toBeUndefined();
    expect(dryRunWorkflow.jobs.validate?.if).toContain('default_branch');
    expect(dryRunWorkflow.jobs['preflight-mac']?.needs).toEqual(['validate']);
    expect(dryRunWorkflow.jobs['dry-run-build-mac']?.needs).toEqual(['validate', 'preflight-mac']);
    expect(dryRunWorkflow.jobs['dry-run-build-mac']?.environment).toBe('local-release');
    expect(dryRunWorkflow.jobs['dry-run-build-mac']?.concurrency?.group).toBe(
      'cherry-studio-app-release-dry-run-build',
    );
    expect(dryRunWorkflow.jobs['dry-run-build-mac']?.concurrency?.group).not.toBe(
      'cherry-studio-app-native-local-build',
    );
    expect(dryRunWorkflow.jobs['dry-run-cloud-await']).toBeUndefined();
    expect(raw).toContain('git merge-base --is-ancestor');
    expect(raw).toContain('%{size_upload}');
    expect(raw).toContain('-attempt-${{ github.run_attempt }}');
    expect(raw).not.toContain('| grep -q');
    expect(raw).not.toContain("|| echo '[]'");
    expect(raw).not.toContain('submit-store');
    expect(raw).not.toContain('await-submit');
    expect(raw).not.toContain('eas submit');
    expect(raw).toContain('verify-store-credentials');
    expect(raw).not.toContain('publishGitcodeRelease');
    expect(raw).not.toContain('gh release create');
    expect(raw).not.toContain('gh release upload');
    expect(raw).not.toContain('contents: write');
  });
});

it('rejects malformed output paths before build or archive work starts', () => {
  for (const command of ['build', 'build-all']) {
    for (const flag of ['--github-output', '--summary']) {
      const result = spawnSync(
        process.execPath,
        ['--import', 'tsx', 'scripts/releaseLocalBuild.ts', command, flag, 'bad\npath'],
        { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } },
      );
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('Invalid ' + flag);
      expect(result.stderr).not.toContain('Missing required');
    }
  }
});

it('validates raw roots while preserving historical root trimming', () => {
  expect(resolveReleaseRoot({}, ' /srv/releases ')).toBe('/srv/releases');
});
