import { join } from 'node:path';

import {
  appendGradleBuildCacheOpt,
  detectCcacheBinary,
  resolveAdaptiveCcacheEnv,
  resolveBuildLocalPlatform,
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

  it('detects the first executable ccache binary on PATH', () => {
    expect(detectCcacheBinary(makeEnv({ PATH: '' }))).toBeNull();
    const detected = detectCcacheBinary(
      makeEnv({ PATH: '/nonexistent:/opt/homebrew/bin:/usr/local/bin' }),
      (candidate) => candidate === '/opt/homebrew/bin/ccache',
    );
    expect(detected).toBe('/opt/homebrew/bin/ccache');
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
        platform: 'ios',
        workdir: '/tmp/eas-workdir',
        env: makeEnv({ CHERRY_DISABLE_CCACHE: '1' }),
        ccachePath: '/opt/homebrew/bin/ccache',
      }),
    ).toEqual({ enabled: false, env: {} });

    expect(
      resolveAdaptiveCcacheEnv({
        platform: 'ios',
        workdir: '/tmp/eas-workdir',
        env: makeEnv({ USE_CCACHE: '0' }),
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
    ).toEqual({
      enabled: true,
      env: {
        CCACHE_MAXSIZE: '30G',
        CCACHE_BASEDIR: '/tmp/eas-workdir',
      },
    });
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
