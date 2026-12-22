import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  appendGradleBuildCacheOpt,
  appendGradleNoDaemonOpt,
  detectCcacheBinary,
  detectXcodeVersion,
  isSafeXcconfigPath,
  parseCacheLimitSizeBytes,
  parseXcodeVersionOutput,
  resolveAdaptiveCcacheEnv,
  resolveAndroidNdkCcacheEnv,
  resolveBuildLocalPlatform,
  resolveBuildLocalProfile,
  resolveCanonicalExistingOrParentPath,
  resolveCanonicalWorkdirPaths,
  resolveEagerBundleDisableValue,
  resolveExpoDoctorDisableValue,
  resolveIosCompilerCachePlan,
  resolveXdgCacheRoot,
} from '../release/buildCacheEnv';

const makeEnv = (overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv => ({
  NODE_ENV: 'test',
  ...overrides,
});

describe('buildCacheEnv', () => {
  it('resolves XDG cache root with XDG_CACHE_HOME override', () => {
    expect(resolveXdgCacheRoot(makeEnv({ XDG_CACHE_HOME: '/tmp/custom-xdg' }))).toBe(
      '/tmp/custom-xdg/cherry-studio-app',
    );
    expect(resolveXdgCacheRoot(makeEnv({ XDG_CACHE_HOME: '   ' }))).toContain('cherry-studio-app');
  });

  it('matches CocoaPods command -v semantics and rejects whitespace, directories, or relative PATH first hits', () => {
    expect(detectCcacheBinary(makeEnv({ PATH: '' }))).toBeNull();
    // An earlier executable containing spaces must NOT be skipped in favor of a later binary
    expect(
      detectCcacheBinary(
        makeEnv({ PATH: '/with space/bin:/opt/homebrew/bin:/usr/local/bin' }),
        (candidate) =>
          candidate === '/with space/bin/ccache' || candidate === '/opt/homebrew/bin/ccache',
      ),
    ).toBeNull();

    const temp = mkdtempSync(join(tmpdir(), 'cherry-ccache-detect-'));
    try {
      const dirWithCcacheName = join(temp, 'dirbin');
      const spaceDir = join(temp, 'has space');
      const realDir = join(temp, 'realbin');
      mkdirSync(join(dirWithCcacheName, 'ccache'), { recursive: true, mode: 0o755 });
      mkdirSync(spaceDir, { recursive: true });
      writeFileSync(join(spaceDir, 'ccache'), '#!/bin/sh\n', { mode: 0o755 });
      mkdirSync(realDir, { recursive: true });
      writeFileSync(join(realDir, 'ccache'), '#!/bin/sh\n', { mode: 0o755 });

      expect(
        detectCcacheBinary(makeEnv({ PATH: `${dirWithCcacheName}:${realDir}:${spaceDir}` })),
      ).toBe(join(realDir, 'ccache'));
      expect(detectCcacheBinary(makeEnv({ PATH: `${spaceDir}:${realDir}` }))).toBeNull();
      expect(
        detectCcacheBinary(makeEnv({ PATH: '.' }), (c) => c === resolve('.', 'ccache')),
      ).toBeNull();
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('configures adaptive ccache env per platform and honors opt-out flags', () => {
    expect(
      resolveAdaptiveCcacheEnv({
        platform: 'ios',
        workdir: '/tmp/eas-workdir',
        env: makeEnv(),
        ccachePath: null,
      }),
    ).toEqual({ enabled: false, env: {} });

    expect(
      resolveAdaptiveCcacheEnv({
        platform: undefined,
        workdir: '/tmp/eas-workdir',
        env: makeEnv({ CHERRY_DISABLE_CCACHE: '1', USE_CCACHE: '1' }),
        ccachePath: '/opt/homebrew/bin/ccache',
      }),
    ).toEqual({ enabled: false, env: { USE_CCACHE: '0' } });

    expect(
      resolveAdaptiveCcacheEnv({
        platform: 'ios',
        workdir: '/tmp/eas-workdir',
        env: makeEnv({ CHERRY_DISABLE_CCACHE: '1', USE_CCACHE: '1' }),
        ccachePath: '/opt/homebrew/bin/ccache',
      }),
    ).toEqual({ enabled: false, env: { USE_CCACHE: '0' } });

    expect(
      resolveAdaptiveCcacheEnv({
        platform: 'ios',
        workdir: '/tmp/eas-workdir',
        env: makeEnv({ USE_CCACHE: '0' }),
        ccachePath: '/opt/homebrew/bin/ccache',
      }),
    ).toEqual({ enabled: false, env: { USE_CCACHE: '0' } });

    expect(
      resolveAdaptiveCcacheEnv({
        platform: 'ios',
        workdir: '/tmp/eas-workdir',
        env: makeEnv({ USE_CCACHE: 'false' }),
        ccachePath: '/opt/homebrew/bin/ccache',
      }),
    ).toEqual({ enabled: false, env: {} });

    expect(
      resolveAdaptiveCcacheEnv({
        platform: 'ios',
        workdir: '/tmp/eas-workdir',
        env: makeEnv({ XDG_CACHE_HOME: '/tmp/xdg' }),
        ccachePath: '/opt/homebrew/bin/ccache',
      }),
    ).toEqual({
      enabled: true,
      env: {
        CCACHE_DIR: join('/tmp/xdg', 'cherry-studio-app', 'ccache'),
        CCACHE_MAXSIZE: '30G',
        CCACHE_BASEDIR: '/tmp/eas-workdir',
        USE_CCACHE: '1',
      },
    });

    expect(
      resolveAdaptiveCcacheEnv({
        platform: 'android',
        workdir: '/tmp/eas-workdir',
        env: makeEnv({ XDG_CACHE_HOME: '/tmp/xdg', CCACHE_DIR: '/custom/ccache' }),
        ccachePath: '/opt/homebrew/bin/ccache',
      }),
    ).toEqual({ enabled: false, env: {} });
  });

  it('resolves eager JS bundling disable env consistently', () => {
    expect(resolveEagerBundleDisableValue(makeEnv())).toBe('1');
    expect(resolveEagerBundleDisableValue(makeEnv({ CHERRY_EAGER_BUNDLE: '1' }))).toBeUndefined();
    expect(
      resolveEagerBundleDisableValue(makeEnv({ EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP: '' })),
    ).toBeUndefined();
    expect(
      resolveEagerBundleDisableValue(makeEnv({ EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP: '1' })),
    ).toBe('1');
  });

  it('appends -Dorg.gradle.caching=true idempotently', () => {
    expect(appendGradleBuildCacheOpt(undefined)).toBe('-Dorg.gradle.caching=true');
    expect(appendGradleBuildCacheOpt('-Xmx4096m')).toBe('-Xmx4096m -Dorg.gradle.caching=true');
    expect(appendGradleBuildCacheOpt('-Dorg.gradle.caching=false -Xmx4096m')).toBe(
      '-Dorg.gradle.caching=false -Xmx4096m',
    );
  });

  it('parses build:local platform flags across formats', () => {
    expect(resolveBuildLocalPlatform(['--platform', 'android'])).toBe('android');
    expect(resolveBuildLocalPlatform(['--platform=iOS'])).toBe('ios');
    expect(resolveBuildLocalPlatform(['-p', 'android'])).toBe('android');
    expect(resolveBuildLocalPlatform(['-p=all'])).toBe('all');
    expect(resolveBuildLocalPlatform(['--profile', 'preview'])).toBeUndefined();
  });
});

describe('Xcode CAS', () => {
  const version = { major: 27, version: '27.2', build: '27B52' };
  const options = {
    platform: 'ios' as const,
    profileName: 'production',
    workdir: '/tmp/job/work',
    projectBuildDir: '/tmp/job/work/build',
    xcconfigPath: '/tmp/job/cherry-build.xcconfig',
    xcodeVersion: version,
    ccachePath: '/bin/ccache',
    env: makeEnv({ XDG_CACHE_HOME: '/cache' }),
  };

  it('reads the selected toolchain via PATH and rejects failed or unsafe output', () => {
    expect(parseXcodeVersionOutput('Xcode 27.2\r\nBuild version 27B52\n')).toEqual(version);
    for (const invalid of [
      'Xcode 27',
      'Xcode x\nBuild version 1',
      'Xcode 27\nBuild version ../dir',
      'Xcode 27\nBuild version ..',
      'Xcode 27.2\nBuild version 27B52\nVAR=YES',
    ]) {
      expect(parseXcodeVersionOutput(invalid)).toBeNull();
    }
    const bin = mkdtempSync(join(tmpdir(), 'cherry-xcode-'));
    try {
      const env = makeEnv({ PATH: bin });
      expect(detectXcodeVersion(env)).toBeNull();
      const tool = join(bin, 'xcodebuild');
      const script =
        '#!/bin/sh\n[ "$1" = "-version" ] || exit 2\nprintf "Xcode 27.2\\nBuild version 27B52\\n"\n';
      writeFileSync(tool, script, { mode: 0o755 });
      expect(detectXcodeVersion(env)).toEqual(version);
      writeFileSync(tool, script + 'exit 1\n');
      expect(detectXcodeVersion(env)).toBeNull();
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });

  it('canonicalizes existing ancestors without creating work/ or following a final symlink', () => {
    const root = mkdtempSync(join(tmpdir(), 'cherry-work-'));
    try {
      const parent = join(root, 'parent');
      mkdirSync(parent);
      const link = join(root, 'linked');
      symlinkSync(parent, link, 'dir');
      const canonical = realpathSync.native(parent);
      expect(resolveCanonicalWorkdirPaths(link)).toEqual({
        parentDir: canonical,
        workdir: join(canonical, 'work'),
        projectBuildDir: join(canonical, 'work/build'),
      });
      expect(resolveCanonicalExistingOrParentPath(link)).toEqual({
        ok: false,
        reason: 'symlink-workdir',
      });
      expect(resolveCanonicalExistingOrParentPath(parent)).toEqual({
        ok: true,
        path: canonical,
        projectBuildDir: join(canonical, 'build'),
      });
      expect(resolveCanonicalExistingOrParentPath(join(link, 'work/sub'))).toEqual({
        ok: true,
        path: join(canonical, 'work/sub'),
        projectBuildDir: join(canonical, 'work/sub/build'),
      });
      expect(existsSync(join(parent, 'work'))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('allows only literal absolute paths and binary cache limits', () => {
    expect(isSafeXcconfigPath('/private/tmp/x-y.123')).toBe(true);
    for (const path of [
      '',
      'relative',
      '/a b',
      '/a=b',
      '/$VAR',
      '/x"',
      "/x'",
      '/x//y',
      '/x\nY',
      '/x\u0001z',
      '/x\\',
    ]) {
      expect(isSafeXcconfigPath(path)).toBe(false);
    }
    expect(parseCacheLimitSizeBytes('0')).toBe(0);
    for (const [i, unit] of [...'KmGtP'].entries()) {
      expect(parseCacheLimitSizeBytes(`2${unit}`)).toBe(2 * 1024 ** (i + 1));
    }
    for (const invalid of ['1', '', '-1G', '30GB', '1.5M', '30G\nYES', '999P']) {
      expect(parseCacheLimitSizeBytes(invalid)).toBeNull();
    }
  });

  it('uses a build-specific release CAS, stable source paths and no index store or ccache', () => {
    const plan = resolveIosCompilerCachePlan(options);
    expect(plan).toMatchObject({
      mode: 'xcode-cas',
      reason: 'default-enabled',
      trustTier: 'release',
      xcodeVersion: version,
      casPath: '/cache/cherry-studio-app/xcode-cas/v1/27B52/release',
      cacheLimitSize: '30G',
      cacheLimitBytes: 30 * 1024 ** 3,
      prefixMappingEnabled: true,
      indexStoreDisabled: true,
      diagnosticRemarks: false,
      xcconfigPath: options.xcconfigPath,
      xcconfigContent: `// Generated by Cherry Studio build wrapper; do not commit.
COMPILATION_CACHE_ENABLE_CACHING = YES
COMPILATION_CACHE_CAS_PATH = /cache/cherry-studio-app/xcode-cas/v1/27B52/release
COMPILATION_CACHE_KEEP_CAS_DIRECTORY = YES
COMPILATION_CACHE_LIMIT_SIZE = 30G
COMPILATION_CACHE_ENABLE_DIAGNOSTIC_REMARKS = NO
SWIFT_ENABLE_PREFIX_MAPPING = YES
SWIFT_ENABLE_PROJECT_PREFIX_MAPPING = YES
CLANG_ENABLE_PREFIX_MAPPING = YES
CLANG_ENABLE_PROJECT_PREFIX_MAPPING = YES
SWIFT_OTHER_PREFIX_MAPPINGS = $(inherited) /tmp/job/work/build=/^cherry
CLANG_OTHER_PREFIX_MAPPINGS = $(inherited) /tmp/job/work/build=/^cherry
COMPILER_INDEX_STORE_ENABLE = NO
INDEX_ENABLE_DATA_STORE = NO
`,
    });
    expect(plan.env).toEqual({ USE_CCACHE: '0', GYM_XCCONFIG: options.xcconfigPath });
    for (const profileName of [
      'production-test',
      'development',
      'development-simulator',
      'preview',
    ]) {
      expect(resolveIosCompilerCachePlan({ ...options, profileName })).toMatchObject({
        trustTier: 'development',
        casPath: '/cache/cherry-studio-app/xcode-cas/v1/27B52/development',
      });
    }
    expect(
      resolveIosCompilerCachePlan({
        ...options,
        ccachePath: null,
        env: makeEnv({
          USE_CCACHE: '0',
          CHERRY_ENABLE_XCODE_CAS: '1',
          CHERRY_XCODE_CAS_DIAGNOSTICS: '1',
          CHERRY_XCODE_CAS_PATH: '/custom',
          CHERRY_XCODE_CAS_LIMIT_SIZE: '2m',
        }),
      }),
    ).toMatchObject({
      mode: 'xcode-cas',
      reason: 'explicit-enabled',
      casPath: '/custom',
      cacheLimitBytes: 2 * 1024 ** 2,
      xcconfigContent: expect.stringContaining('COMPILATION_CACHE_ENABLE_DIAGNOSTIC_REMARKS = YES'),
    });
  });

  it('enforces platform, mutual exclusion and opt-out precedence before fallbacks', () => {
    const conflict = makeEnv({
      USE_CCACHE: '1',
      CHERRY_ENABLE_XCODE_CAS: '1',
      CHERRY_DISABLE_XCODE_CAS: '1',
    });
    expect(
      resolveIosCompilerCachePlan({ ...options, platform: 'android', env: conflict }),
    ).toMatchObject({ mode: 'off', reason: 'non-ios', env: {} });
    expect(() => resolveIosCompilerCachePlan({ ...options, env: conflict })).toThrow(
      /mutually exclusive/,
    );
    expect(
      resolveIosCompilerCachePlan({
        ...options,
        env: makeEnv({ CHERRY_DISABLE_XCODE_CAS: '1', CHERRY_DISABLE_CCACHE: '1' }),
      }),
    ).toMatchObject({ mode: 'off', reason: 'disabled-by-env', env: { USE_CCACHE: '0' } });
    const cases: [string, Partial<Parameters<typeof resolveIosCompilerCachePlan>[0]>][] = [
      ['disabled-by-env', { env: makeEnv({ CHERRY_DISABLE_XCODE_CAS: '1' }) }],
      ['explicit-use-ccache', { env: makeEnv({ USE_CCACHE: '1', GYM_XCCONFIG: '/user' }) }],
      ['user-xcconfig-conflict', { env: makeEnv({ GYM_XCCONFIG: '/user' }) }],
      ['user-xcconfig-conflict', { env: makeEnv({ XCODE_XCCONFIG_FILE: '/user' }) }],
      ['xcode-unsupported', { xcodeVersion: null }],
      ['xcode-unsupported', { xcodeVersion: { major: 26, version: '26.1', build: '26A1' } }],
      ['unsafe-config', { projectBuildDir: '/tmp/with space' }],
      ['unsafe-config', { xcconfigPath: '/tmp/x\nSETTING' }],
      ['unsafe-config', { env: makeEnv({ CHERRY_XCODE_CAS_PATH: 'local' }) }],
      ['unsafe-config', { env: makeEnv({ CHERRY_XCODE_CAS_LIMIT_SIZE: '12GB' }) }],
    ];
    for (const [reason, override] of cases) {
      const plan = resolveIosCompilerCachePlan({ ...options, ...override });
      expect(plan).toMatchObject({
        mode: 'ccache',
        reason,
        env: { CCACHE_BASEDIR: options.workdir },
      });
      expect(plan.env).not.toHaveProperty('GYM_XCCONFIG');
    }
  });
});

it('uses both Android launchers only when neither is configured and respects ccache overrides', () => {
  const options = {
    platform: 'android' as const,
    env: makeEnv({ XDG_CACHE_HOME: '/cache' }),
    ccachePath: '/bin/ccache',
    projectBuildDir: '/work/build',
  };
  expect(resolveAndroidNdkCcacheEnv(options)).toEqual({
    enabled: true,
    reason: 'default-enabled',
    cacheDir: '/cache/cherry-studio-app/ccache-android',
    env: {
      CMAKE_C_COMPILER_LAUNCHER: '/bin/ccache',
      CMAKE_CXX_COMPILER_LAUNCHER: '/bin/ccache',
      CCACHE_DIR: '/cache/cherry-studio-app/ccache-android',
      CCACHE_MAXSIZE: '20G',
      CCACHE_BASEDIR: '/work/build',
      CCACHE_NOHASHDIR: '1',
      CCACHE_COMPILERCHECK: 'content',
    },
  });
  const overrides = {
    CCACHE_DIR: '/custom',
    CCACHE_MAXSIZE: '5G',
    CCACHE_BASEDIR: '/base',
    CCACHE_NOHASHDIR: '',
    CCACHE_COMPILERCHECK: 'mtime',
  };
  expect(resolveAndroidNdkCcacheEnv({ ...options, env: makeEnv(overrides) }).env).toMatchObject(
    overrides,
  );
  const cases: [string, Partial<Parameters<typeof resolveAndroidNdkCcacheEnv>[0]>][] = [
    ['non-android', { platform: 'ios' }],
    ['disabled-by-env', { env: makeEnv({ CHERRY_DISABLE_CCACHE: '1' }) }],
    ['disabled-by-env', { env: makeEnv({ CHERRY_DISABLE_ANDROID_CCACHE: '1' }) }],
    ['ccache-missing', { ccachePath: null }],
    ['user-launcher-configured', { env: makeEnv({ CMAKE_C_COMPILER_LAUNCHER: '/custom' }) }],
    ['user-launcher-configured', { env: makeEnv({ CMAKE_CXX_COMPILER_LAUNCHER: '/custom' }) }],
    ['missing-workdir', { projectBuildDir: undefined }],
    ['missing-workdir', { projectBuildDir: '/a\rb' }],
  ];
  for (const [reason, override] of cases) {
    expect(resolveAndroidNdkCcacheEnv({ ...options, ...override })).toEqual({
      enabled: false,
      reason,
      env: {},
    });
  }
  expect(appendGradleNoDaemonOpt(undefined)).toBe('-Dorg.gradle.daemon=false');
  expect(appendGradleNoDaemonOpt(appendGradleNoDaemonOpt('-Xmx2g'))).toBe(
    '-Xmx2g -Dorg.gradle.daemon=false',
  );
  expect(appendGradleNoDaemonOpt('-Dorg.gradle.daemon=true')).toBe('-Dorg.gradle.daemon=true');
});

it('parses profile flags and follows EAS non-empty Doctor disable semantics', () => {
  expect(resolveBuildLocalProfile([])).toBe('development');
  for (const args of [
    ['--profile', 'production'],
    ['--profile=production'],
    ['-e', 'production'],
    ['-e=production'],
    ['-eproduction'],
  ]) {
    expect(resolveBuildLocalProfile(args)).toBe('production');
  }
  const release = { defaultDisable: true };
  expect(resolveExpoDoctorDisableValue(makeEnv())).toBeUndefined();
  expect(resolveExpoDoctorDisableValue(makeEnv(), release)).toBe('1');
  expect(resolveExpoDoctorDisableValue(makeEnv({ CHERRY_SKIP_EXPO_DOCTOR: '1' }))).toBe('1');
  expect(resolveExpoDoctorDisableValue(makeEnv({ EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP: '0' }))).toBe(
    '0',
  );
  expect(
    resolveExpoDoctorDisableValue(
      makeEnv({ EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP: '', CHERRY_SKIP_EXPO_DOCTOR: '1' }),
      release,
    ),
  ).toBeUndefined();
  expect(
    resolveExpoDoctorDisableValue(
      makeEnv({ EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP: '1', CHERRY_ENABLE_EXPO_DOCTOR: '1' }),
      release,
    ),
  ).toBeUndefined();
});
