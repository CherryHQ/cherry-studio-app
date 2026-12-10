import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';

export type BuildTargetPlatform = 'android' | 'ios' | 'all';

export interface AdaptiveCcacheResult {
  enabled: boolean;
  env: Record<string, string>;
}

/**
 * Resolves the persistent per-user cache directory for Cherry Studio build tooling.
 */
export function resolveXdgCacheRoot(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CACHE_HOME?.trim() || join(homedir(), '.cache');
  return join(base, 'cherry-studio-app');
}

function defaultIsExecutable(candidate: string): boolean {
  try {
    if (!statSync(candidate).isFile()) return false;
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds the first executable `ccache` binary on `PATH` using `command -v` first-hit semantics.
 * Rejects relative `PATH` entries or paths containing whitespace because CocoaPods resolves
 * `command -v ccache` from a different working directory and React Native invokes `$CCACHE_BINARY`
 * without shell quoting.
 */
export function detectCcacheBinary(
  env: NodeJS.ProcessEnv = process.env,
  isExecutable: (candidate: string) => boolean = defaultIsExecutable,
): string | null {
  const pathValue = env.PATH;
  if (!pathValue) return null;
  for (const entry of pathValue.split(delimiter)) {
    const dir = entry.trim();
    if (!dir) continue;
    const rawCandidate = join(dir, 'ccache');
    const resolvedCandidate = resolve(dir, 'ccache');
    if (!isExecutable(resolvedCandidate)) continue;
    if (!isAbsolute(dir) || /\s/.test(rawCandidate) || /\s/.test(resolvedCandidate)) {
      return null;
    }
    return resolvedCandidate;
  }
  return null;
}

/**
 * Computes non-invasive ccache environment overrides for iOS native builds.
 * Does not modify `app.json` or force `CCACHE_NOHASHDIR=1`, preserving DWARF/Sentry fidelity.
 */
export function resolveAdaptiveCcacheEnv({
  platform,
  workdir,
  env = process.env,
  ccachePath,
}: {
  platform?: BuildTargetPlatform;
  workdir?: string;
  env?: NodeJS.ProcessEnv;
  ccachePath: string | null;
}): AdaptiveCcacheResult {
  if (env.CHERRY_DISABLE_CCACHE === '1' || env.USE_CCACHE === '0') {
    return {
      enabled: false,
      env: platform !== 'android' ? { USE_CCACHE: '0' } : {},
    };
  }
  if (
    platform === 'android' ||
    !ccachePath ||
    (env.USE_CCACHE !== undefined && env.USE_CCACHE !== '1')
  ) {
    return { enabled: false, env: {} };
  }

  const nextEnv: Record<string, string> = {};
  if (!env.CCACHE_DIR) {
    nextEnv.CCACHE_DIR = join(resolveXdgCacheRoot(env), 'ccache');
  }
  if (!env.CCACHE_MAXSIZE) {
    nextEnv.CCACHE_MAXSIZE = '30G';
  }
  if (workdir && !env.CCACHE_BASEDIR) {
    nextEnv.CCACHE_BASEDIR = workdir;
  }
  if ((platform === 'ios' || platform === 'all') && env.USE_CCACHE === undefined) {
    nextEnv.USE_CCACHE = '1';
  }
  return { enabled: true, env: nextEnv };
}

/**
 * Resolves `EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP` consistently for build wrappers.
 * Returns `undefined` when the caller opted back into eager JS bundling.
 */
export function resolveEagerBundleDisableValue(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (env.CHERRY_EAGER_BUNDLE === '1' || env.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP === '') {
    return undefined;
  }
  return env.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP ?? '1';
}

/**
 * Appends `-Dorg.gradle.caching=true` to `GRADLE_OPTS` unless already configured.
 */
export function appendGradleBuildCacheOpt(currentGradleOpts: string | undefined): string {
  const trimmed = currentGradleOpts?.trim() ?? '';
  if (/(?:^|\s)-Dorg\.gradle\.caching(?:=|\s|$)/.test(trimmed)) {
    return trimmed;
  }
  return trimmed ? `${trimmed} -Dorg.gradle.caching=true` : '-Dorg.gradle.caching=true';
}

/**
 * Parses `--platform` / `-p` from `pnpm build:local` CLI arguments.
 */
export function resolveBuildLocalPlatform(
  args: readonly string[],
): BuildTargetPlatform | undefined {
  let detected: BuildTargetPlatform | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    let value: string | undefined;
    if (arg === '--platform' || arg === '-p') {
      value = args[i + 1];
      i++;
    } else if (arg.startsWith('--platform=')) {
      value = arg.slice('--platform='.length);
    } else if (arg.startsWith('-p=')) {
      value = arg.slice('-p='.length);
    }
    if (!value) continue;
    const normalized = value.trim().toLowerCase();
    if (normalized === 'android' || normalized === 'ios' || normalized === 'all') {
      detected = normalized;
    }
  }
  return detected;
}
