import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  appendGradleBuildCacheOpt,
  detectCcacheBinary,
  resolveAdaptiveCcacheEnv,
  resolveBuildLocalPlatform,
  resolveEagerBundleDisableValue,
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
