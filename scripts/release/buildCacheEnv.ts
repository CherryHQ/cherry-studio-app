import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';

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

export interface XcodeVersionInfo {
  major: number;
  version: string;
  build: string;
}

export function parseXcodeVersionOutput(stdout: string): XcodeVersionInfo | null {
  const match = /^Xcode[ \t]+(\d+(?:\.\d+)*)\r?\nBuild version[ \t]+([A-Za-z0-9._-]+)$/.exec(
    stdout.trim(),
  );
  if (!match) return null;
  const [, version, build] = match;
  const major = Number(version.split('.')[0]);
  if (!Number.isSafeInteger(major) || build === '.' || build === '..') return null;
  return { major, version, build };
}

export function detectXcodeVersion(env: NodeJS.ProcessEnv = process.env): XcodeVersionInfo | null {
  const result = spawnSync('xcodebuild', ['-version'], { env, encoding: 'utf8', timeout: 5000 });
  return result.status === 0 && !result.error ? parseXcodeVersionOutput(result.stdout) : null;
}

export function isSafeXcconfigPath(value: string): boolean {
  // Unquoted build settings must stay on one line, without comments or variable expansions.
  return isAbsolute(value) && !/[\s\p{Cc}=$"'\\]|\/\/|\/\*/u.test(value);
}

export function resolveCanonicalWorkdirPaths(parentDir: string) {
  const canonicalParent = realpathSync.native(parentDir);
  const workdir = join(canonicalParent, 'work');
  return { parentDir: canonicalParent, workdir, projectBuildDir: join(workdir, 'build') };
}

export function resolveCanonicalExistingOrParentPath(targetPath: string) {
  const target = resolve(targetPath);
  let ancestor = target;
  const missing: string[] = [];
  while (true) {
    const entry = lstatSync(ancestor, { throwIfNoEntry: false });
    if (entry) {
      if (ancestor === target && entry.isSymbolicLink()) {
        return { ok: false, reason: 'symlink-workdir' } as const;
      }
      break;
    }
    missing.unshift(basename(ancestor));
    ancestor = dirname(ancestor);
  }
  const path = join(realpathSync.native(ancestor), ...missing);
  return { ok: true, path, projectBuildDir: join(path, 'build') } as const;
}

export function parseCacheLimitSizeBytes(raw: string): number | null {
  if (raw === '0') return 0;
  const match = /^(\d+)([KMGTP])$/i.exec(raw);
  if (!match) return null;
  const bytes = Number(match[1]) * 1024 ** ('KMGTP'.indexOf(match[2].toUpperCase()) + 1);
  return Number.isSafeInteger(bytes) ? bytes : null;
}

export function renderXcodeCasXcconfig({
  casPath,
  cacheLimitSize,
  projectBuildDir,
  diagnosticRemarks,
}: {
  casPath: string;
  cacheLimitSize: string;
  projectBuildDir: string;
  diagnosticRemarks: boolean;
}): string {
  return `// Generated by Cherry Studio build wrapper; do not commit.
COMPILATION_CACHE_ENABLE_CACHING = YES
COMPILATION_CACHE_CAS_PATH = ${casPath}
COMPILATION_CACHE_KEEP_CAS_DIRECTORY = YES
COMPILATION_CACHE_LIMIT_SIZE = ${cacheLimitSize}
COMPILATION_CACHE_ENABLE_DIAGNOSTIC_REMARKS = ${diagnosticRemarks ? 'YES' : 'NO'}
SWIFT_ENABLE_PREFIX_MAPPING = YES
SWIFT_ENABLE_PROJECT_PREFIX_MAPPING = YES
CLANG_ENABLE_PREFIX_MAPPING = YES
CLANG_ENABLE_PROJECT_PREFIX_MAPPING = YES
SWIFT_OTHER_PREFIX_MAPPINGS = $(inherited) ${projectBuildDir}=/^cherry
CLANG_OTHER_PREFIX_MAPPINGS = $(inherited) ${projectBuildDir}=/^cherry
COMPILER_INDEX_STORE_ENABLE = NO
INDEX_ENABLE_DATA_STORE = NO
`;
}

export function resolveIosCompilerCachePlan({
  platform,
  profileName,
  workdir,
  projectBuildDir,
  xcconfigPath,
  env,
  xcodeVersion,
  ccachePath,
}: {
  platform?: BuildTargetPlatform;
  profileName: string;
  workdir?: string;
  projectBuildDir?: string;
  xcconfigPath?: string;
  env: NodeJS.ProcessEnv;
  xcodeVersion: XcodeVersionInfo | null;
  ccachePath: string | null;
}) {
  const metadata = {
    trustTier: profileName === 'production' ? 'release' : 'development',
    xcodeVersion,
  } as const;
  if (platform !== 'ios') return { ...metadata, mode: 'off', reason: 'non-ios', env: {} } as const;

  const explicit = env.CHERRY_ENABLE_XCODE_CAS === '1';
  if (explicit && env.USE_CCACHE === '1') {
    throw new Error(
      'Xcode CAS (CHERRY_ENABLE_XCODE_CAS=1) and USE_CCACHE=1 are mutually exclusive.',
    );
  }
  function fallback(reason: string) {
    const ccache = resolveAdaptiveCcacheEnv({ platform: 'ios', workdir, env, ccachePath });
    return {
      ...metadata,
      mode: ccache.enabled ? 'ccache' : 'off',
      reason,
      env: ccache.env,
    } as const;
  }
  if (env.CHERRY_DISABLE_XCODE_CAS === '1') return fallback('disabled-by-env');
  if (env.USE_CCACHE === '1') return fallback('explicit-use-ccache');
  if (env.GYM_XCCONFIG?.trim() || env.XCODE_XCCONFIG_FILE?.trim()) {
    return fallback('user-xcconfig-conflict');
  }
  if (!xcodeVersion || xcodeVersion.major < 27) return fallback('xcode-unsupported');

  const casPath =
    env.CHERRY_XCODE_CAS_PATH?.trim() ||
    join(resolveXdgCacheRoot(env), 'xcode-cas', 'v1', xcodeVersion.build, metadata.trustTier);
  const cacheLimitSize = env.CHERRY_XCODE_CAS_LIMIT_SIZE?.trim() || '30G';
  const cacheLimitBytes = parseCacheLimitSizeBytes(cacheLimitSize);
  if (
    !projectBuildDir ||
    !xcconfigPath ||
    !isSafeXcconfigPath(projectBuildDir) ||
    !isSafeXcconfigPath(casPath) ||
    !isSafeXcconfigPath(xcconfigPath) ||
    cacheLimitBytes === null
  ) {
    return fallback('unsafe-config');
  }
  const diagnosticRemarks = env.CHERRY_XCODE_CAS_DIAGNOSTICS === '1';
  return {
    ...metadata,
    mode: 'xcode-cas',
    reason: explicit ? 'explicit-enabled' : 'default-enabled',
    env: { USE_CCACHE: '0', GYM_XCCONFIG: xcconfigPath },
    casPath,
    cacheLimitSize,
    cacheLimitBytes,
    prefixMappingEnabled: true,
    indexStoreDisabled: true,
    diagnosticRemarks,
    xcconfigPath,
    xcconfigContent: renderXcodeCasXcconfig({
      casPath,
      cacheLimitSize,
      projectBuildDir,
      diagnosticRemarks,
    }),
  } as const;
}

export function resolveAndroidNdkCcacheEnv({
  platform,
  projectBuildDir,
  env,
  ccachePath,
}: {
  platform?: BuildTargetPlatform;
  projectBuildDir?: string;
  env: NodeJS.ProcessEnv;
  ccachePath: string | null;
}) {
  const disabled = (reason: string) => ({ enabled: false, reason, env: {} }) as const;
  if (platform !== 'android') return disabled('non-android');
  if (env.CHERRY_DISABLE_ANDROID_CCACHE === '1' || env.CHERRY_DISABLE_CCACHE === '1') {
    return disabled('disabled-by-env');
  }
  if (!ccachePath) return disabled('ccache-missing');
  if (env.CMAKE_C_COMPILER_LAUNCHER?.trim() || env.CMAKE_CXX_COMPILER_LAUNCHER?.trim()) {
    return disabled('user-launcher-configured');
  }
  if (!projectBuildDir || /[\r\n]/.test(projectBuildDir)) return disabled('missing-workdir');

  const cacheDir = env.CCACHE_DIR || join(resolveXdgCacheRoot(env), 'ccache-android');
  return {
    enabled: true,
    reason: 'default-enabled',
    cacheDir,
    env: {
      CMAKE_C_COMPILER_LAUNCHER: ccachePath,
      CMAKE_CXX_COMPILER_LAUNCHER: ccachePath,
      CCACHE_DIR: cacheDir,
      CCACHE_MAXSIZE: env.CCACHE_MAXSIZE || '20G',
      CCACHE_BASEDIR: env.CCACHE_BASEDIR || projectBuildDir,
      CCACHE_NOHASHDIR: env.CCACHE_NOHASHDIR ?? '1',
      CCACHE_COMPILERCHECK: env.CCACHE_COMPILERCHECK || 'content',
    },
  } as const;
}

export function appendGradleNoDaemonOpt(currentGradleOpts: string | undefined): string {
  const trimmed = currentGradleOpts?.trim() ?? '';
  if (/(?:^|\s)-Dorg\.gradle\.daemon(?:=|\s|$)/.test(trimmed)) return trimmed;
  return [trimmed, '-Dorg.gradle.daemon=false'].filter(Boolean).join(' ');
}

export function resolveExpoDoctorDisableValue(
  env: NodeJS.ProcessEnv,
  { defaultDisable = false }: { defaultDisable?: boolean } = {},
): string | undefined {
  const value = env.EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP;
  if (env.CHERRY_ENABLE_EXPO_DOCTOR === '1' || value === '') return undefined;
  return value ?? (env.CHERRY_SKIP_EXPO_DOCTOR === '1' || defaultDisable ? '1' : undefined);
}

export function resolveBuildLocalProfile(args: readonly string[]): string {
  let profile = 'development';
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--profile' || arg === '-e') {
      profile = args[++i] || profile;
    } else if (arg.startsWith('--profile=') || arg.startsWith('-e=')) {
      profile = arg.slice(arg.indexOf('=') + 1) || profile;
    } else if (arg.startsWith('-e')) {
      profile = arg.slice(2) || profile;
    }
  }
  return profile;
}
