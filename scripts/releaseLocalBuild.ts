import { spawn, type StdioOptions } from 'node:child_process';
import { randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { parseArgs } from 'node:util';

import { requireCliPath, requireSafeId, validateCliPath } from './cliInput';
import { verifyAppStoreCredentials } from './release/appStoreDirect';
import {
  detectCcacheBinary,
  detectXcodeVersion,
  resolveAndroidNdkCcacheEnv,
  resolveCanonicalWorkdirPaths,
  resolveEagerBundleDisableValue,
  resolveExpoDoctorDisableValue,
  resolveIosCompilerCachePlan,
  type XcodeVersionInfo,
} from './release/buildCacheEnv';
import {
  createEasStageTimingTracker,
  readXcodeCompilationCacheMetrics,
  type XcodeCompilationCacheMetrics,
} from './release/easLogTimings';
import { verifyGooglePlayCredentials } from './release/googlePlayDirect';
import {
  formatDuration,
  formatGradleProfileMarkdown,
  preserveAndParseGradleProfile,
  type GradleProfileSummary,
} from './release/gradleProfile';
import {
  inspectDsymSlice,
  pairKey,
  REQUIRED_IDENTIFIERS,
  resolveSentryCli,
  type UuidArch,
} from './release/iosSymbolShared';
import {
  SHA_RE,
  TAG_RE,
  assertNoSecretLeak,
  fileEvidence,
  parseReleaseTag,
  redactSecretsInStream,
  sanitizeDiagnostic,
  sanitizeReleaseResult,
  sanitizeSecrets,
} from './release/shared';
import {
  readSubmitReceipt,
  recordSubmitReceipt,
  submitStoreArtifactDirect,
} from './release/storeSubmission';
import { readMachOSlices, verifyIosSymbolPackage } from './verifyIosSymbolPackage';
import { verifyRuntimePackage } from './verifyRuntimePackage';

export {
  assertNoSecretLeak,
  fileEvidence,
  parseReleaseTag,
  redactSecretsInStream,
  sanitizeSecrets,
} from './release/shared';
export {
  readSubmitReceipt,
  recordSubmitReceipt,
  submitStoreArtifactDirect,
  type SubmitReceipt,
  type SubmitReceiptStatus,
} from './release/storeSubmission';

export type ReleaseTargetId =
  | 'android-public'
  | 'android-google-play'
  | 'android-domestic-stores'
  | 'ios-production';

export interface ReleaseTargetConfig {
  id: ReleaseTargetId;
  platform: 'android' | 'ios';
  profile: string;
  channel: string;
  ext: 'apk' | 'aab' | 'ipa';
  minFreeDiskGb: number;
  expectInstallPermission: boolean | null;
  writeDomesticManifest: boolean;
}

export const RELEASE_TARGETS: Record<ReleaseTargetId, ReleaseTargetConfig> = {
  'android-public': {
    id: 'android-public',
    platform: 'android',
    profile: 'production',
    channel: 'production-apk',
    ext: 'apk',
    minFreeDiskGb: 30,
    expectInstallPermission: true,
    writeDomesticManifest: false,
  },
  'android-google-play': {
    id: 'android-google-play',
    platform: 'android',
    profile: 'production-google-play',
    channel: 'production-google-play',
    ext: 'aab',
    minFreeDiskGb: 30,
    expectInstallPermission: false,
    writeDomesticManifest: false,
  },
  'android-domestic-stores': {
    id: 'android-domestic-stores',
    platform: 'android',
    profile: 'production-domestic-stores',
    channel: 'production-domestic-stores',
    ext: 'apk',
    minFreeDiskGb: 30,
    expectInstallPermission: false,
    writeDomesticManifest: true,
  },
  'ios-production': {
    id: 'ios-production',
    platform: 'ios',
    profile: 'production',
    channel: 'production-ios',
    ext: 'ipa',
    minFreeDiskGb: 50,
    expectInstallPermission: null,
    writeDomesticManifest: false,
  },
};

export const REPO_RELEASE_NAMESPACE = 'cherry-studio-app';

export const REQUIRED_RELEASE_ENV_VARS = [
  'EXPO_TOKEN',
  'EXPO_PUBLIC_SENTRY_DSN',
  'SENTRY_AUTH_TOKEN',
  'CHERRY_CLOUD_CLIENT_SECRET',
  'CHERRYAI_CLIENT_SECRET',
  'CONFIG_SERVICE_ORIGIN',
  'EXPO_PUBLIC_GITHUB_OAUTH_CLIENT_ID',
  'EXPO_PUBLIC_GITHUB_OAUTH_CLIENT_SECRET',
] as const;

export const DEFAULT_ANDROID_GRADLE_OPTS =
  '-Dorg.gradle.parallel=false -Dorg.gradle.daemon=false -Dorg.gradle.workers.max=2 -Dorg.gradle.caching=true';
export const DEFAULT_PNPM_VIRTUAL_STORE_MAX_LENGTH = '40';

const INSTALL_PERMISSION = 'android.permission.REQUEST_INSTALL_PACKAGES';

export interface LocalCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

const MAX_CAPTURE_BYTES = 64 * 1024 * 1024;
const MAX_STREAM_TAIL_CHARS = 256 * 1024;

export type RunLocalCommand = (
  command: string,
  args: string[],
  options?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    input?: string | Buffer;
    streamOutput?: boolean;
    timeoutMs?: number;
    logPrefix?: string;
    secrets?: Iterable<string>;
    onLine?: (line: string) => void;
  },
) => Promise<LocalCommandResult>;

function appendRollingTail(current: string, chunk: string): string {
  const combined = current + chunk;
  return combined.length > MAX_STREAM_TAIL_CHARS
    ? combined.slice(combined.length - MAX_STREAM_TAIL_CHARS)
    : combined;
}

function createStreamLineWriter(
  target: NodeJS.WriteStream,
  {
    prefix,
    redact,
    onLine,
  }: { prefix?: string; redact: (line: string) => string; onLine?: (line: string) => void },
) {
  const decoder = new StringDecoder('utf8');
  let remainder = '';
  return {
    push(chunk: Buffer) {
      const text = remainder + decoder.write(chunk);
      const lines = text.split('\n');
      remainder = lines.pop() ?? '';
      let emitted = '';
      for (const line of lines) {
        const clean = line.endsWith('\r') ? line.slice(0, -1) : line;
        const safeLine = redact(clean);
        target.write(prefix ? `[${prefix}] ${safeLine}\n` : `${safeLine}\n`);
        onLine?.(safeLine);
        emitted += `${safeLine}\n`;
      }
      return emitted;
    },
    flush() {
      const finalText = remainder + decoder.end();
      remainder = '';
      if (finalText.length > 0) {
        const clean = finalText.endsWith('\r') ? finalText.slice(0, -1) : finalText;
        const safeLine = redact(clean);
        target.write(prefix ? `[${prefix}] ${safeLine}\n` : `${safeLine}\n`);
        onLine?.(safeLine);
        return safeLine;
      }
      return '';
    },
  };
}

export const defaultRunLocalCommand: RunLocalCommand = async (command, args, options) => {
  const streamOutput = Boolean(options?.streamOutput);
  const logPrefix = options?.logPrefix?.trim() || undefined;
  const redact = (line: string) => redactSecretsInStream(line, options?.secrets, options?.env);

  return await new Promise<LocalCommandResult>((resolvePromise, rejectPromise) => {
    // Always pipe streamed output so secrets are redacted line-by-line even across chunk boundaries.
    const stdio: StdioOptions = streamOutput
      ? ['ignore', 'pipe', 'pipe']
      : [options?.input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'];

    const child = spawn(command, args, {
      cwd: options?.cwd,
      env: options?.env ?? process.env,
      timeout: options?.timeoutMs,
      stdio,
    });

    let settled = false;
    const finishWithError = (error: unknown) => {
      if (settled) return;
      settled = true;
      rejectPromise(error instanceof Error ? error : new Error(String(error)));
    };

    child.on('error', finishWithError);

    let stdoutTail = '';
    let stderrTail = '';
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalBytes = 0;

    if (streamOutput) {
      const stdoutWriter = createStreamLineWriter(process.stdout, {
        prefix: logPrefix,
        redact,
        onLine: options?.onLine,
      });
      const stderrWriter = createStreamLineWriter(process.stderr, {
        prefix: logPrefix,
        redact,
        onLine: options?.onLine,
      });

      child.stdout?.on('data', (chunk: Buffer) => {
        const text = stdoutWriter.push(chunk);
        if (text) stdoutTail = appendRollingTail(stdoutTail, text);
      });
      child.stdout?.on('end', () => {
        const tail = stdoutWriter.flush();
        if (tail) stdoutTail = appendRollingTail(stdoutTail, tail);
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        const text = stderrWriter.push(chunk);
        if (text) stderrTail = appendRollingTail(stderrTail, text);
      });
      child.stderr?.on('end', () => {
        const tail = stderrWriter.flush();
        if (tail) stderrTail = appendRollingTail(stderrTail, tail);
      });
    } else {
      child.stdout?.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_CAPTURE_BYTES) {
          child.kill('SIGTERM');
          finishWithError(
            new Error(`${basename(command)} output exceeded ${MAX_CAPTURE_BYTES} bytes.`),
          );
          return;
        }
        stdoutChunks.push(chunk);
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_CAPTURE_BYTES) {
          child.kill('SIGTERM');
          finishWithError(
            new Error(`${basename(command)} output exceeded ${MAX_CAPTURE_BYTES} bytes.`),
          );
          return;
        }
        stderrChunks.push(chunk);
      });

      if (options?.input !== undefined && child.stdin) {
        child.stdin.on('error', () => {
          // Child termination surfaces via close exitCode.
        });
        child.stdin.end(options.input);
      }
    }

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (streamOutput) {
        resolvePromise({ stdout: stdoutTail, stderr: stderrTail, exitCode: code });
        return;
      }
      resolvePromise({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        exitCode: code,
      });
    });
  });
};

export function resolveTargetConfig(name: string): ReleaseTargetConfig {
  if (!(name in RELEASE_TARGETS)) {
    throw new Error(
      `Unknown release target: ${name}. Expected one of ${Object.keys(RELEASE_TARGETS).join(', ')}.`,
    );
  }
  return RELEASE_TARGETS[name as ReleaseTargetId];
}

export function resolveReleaseRoot(
  env: Record<string, string | undefined> = process.env,
  explicitRoot?: string,
): string {
  const raw =
    explicitRoot?.trim() || env.RUNNER_RELEASE_ROOT?.trim() || env.CHERRY_RELEASE_ROOT?.trim();
  return resolve(raw || join(homedir(), 'releases'));
}

export function resolveRepoReleasesDir(
  releaseRoot: string,
  repoNamespace = REPO_RELEASE_NAMESPACE,
): string {
  return join(releaseRoot, repoNamespace);
}

function canonicalizePathForComparison(targetPath: string): string {
  let current = resolve(targetPath);
  const missingSegments: string[] = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    missingSegments.unshift(basename(current));
    current = parent;
  }
  let canonicalBase = current;
  if (existsSync(current)) {
    try {
      canonicalBase = realpathSync.native(current);
    } catch {
      canonicalBase = current;
    }
  }
  const full = missingSegments.length > 0 ? join(canonicalBase, ...missingSegments) : canonicalBase;
  return process.platform === 'darwin' || process.platform === 'win32' ? full.toLowerCase() : full;
}

function isSameOrSubpath(candidatePath: string, basePath: string): boolean {
  const rel = relative(
    canonicalizePathForComparison(basePath),
    canonicalizePathForComparison(candidatePath),
  );
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function assertIsolatedDryRunRoot(
  releaseRoot: string,
  baseEnv: Record<string, string | undefined>,
): void {
  const protectedRoots = Array.from(
    new Set(
      [
        baseEnv.RUNNER_RELEASE_ROOT?.trim(),
        baseEnv.CHERRY_RELEASE_ROOT?.trim(),
        join(homedir(), 'releases'),
      ]
        .filter((value): value is string => Boolean(value))
        .map((value) => resolve(value)),
    ),
  );
  for (const protectedRoot of protectedRoots) {
    if (isSameOrSubpath(releaseRoot, protectedRoot)) {
      throw new Error(
        `Dry-run release root (${releaseRoot}) must be isolated outside production release roots (${protectedRoots.join(', ')}).`,
      );
    }
  }
}

/**
 * Validates that all required release secrets and build configuration variables are present
 * in the process environment without echoing secret values.
 */
export function assertReleaseEnv(
  env: Record<string, string | undefined> = process.env,
  { skipSentryUpload = false }: { skipSentryUpload?: boolean } = {},
): Partial<Record<(typeof REQUIRED_RELEASE_ENV_VARS)[number], string>> {
  const missing: string[] = [];
  const resolved: Partial<Record<(typeof REQUIRED_RELEASE_ENV_VARS)[number], string>> = {};
  for (const key of REQUIRED_RELEASE_ENV_VARS) {
    const value = env[key]?.trim();
    if (!value) {
      if (skipSentryUpload && key === 'SENTRY_AUTH_TOKEN') {
        continue;
      }
      missing.push(key);
    } else {
      resolved[key] = value;
    }
  }
  if (missing.length > 0) {
    throw new Error(`Missing required release environment variables: ${missing.join(', ')}`);
  }
  return resolved;
}

export function assertDiskSpace(
  targetPath: string,
  minFreeGb: number,
  statfs: (path: string) => { bavail: number | bigint; bsize: number | bigint } = (path) =>
    statfsSync(path),
): { availableBytes: number; requiredBytes: number } {
  let probe = resolve(targetPath);
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  const stats = statfs(probe);
  const availableBytes = Number(stats.bavail) * Number(stats.bsize);
  const requiredBytes = minFreeGb * 1024 ** 3;
  if (availableBytes < requiredBytes) {
    const availableGb = (availableBytes / 1024 ** 3).toFixed(1);
    throw new Error(
      `Insufficient disk space at ${probe}: ${availableGb} GiB available, require at least ${minFreeGb} GiB.`,
    );
  }
  return { availableBytes, requiredBytes };
}

function readAppIdentifiers(projectDir: string) {
  const appJson = JSON.parse(readFileSync(join(projectDir, 'app.json'), 'utf8')) as {
    expo?: {
      version?: string;
      android?: { package?: string };
      ios?: { bundleIdentifier?: string };
    };
  };
  const version = appJson.expo?.version;
  const androidPackage = appJson.expo?.android?.package;
  const iosBundleId = appJson.expo?.ios?.bundleIdentifier;
  if (!version || !androidPackage || !iosBundleId) {
    throw new Error('app.json is missing expo.version, android.package, or ios.bundleIdentifier.');
  }
  return { version, androidPackage, iosBundleId };
}

function resolveAndroidBuildToolsDir(env: NodeJS.ProcessEnv): string | undefined {
  const sdkRoot = env.ANDROID_HOME?.trim() || env.ANDROID_SDK_ROOT?.trim();
  if (!sdkRoot) return undefined;
  const buildToolsRoot = join(sdkRoot, 'build-tools');
  if (!existsSync(buildToolsRoot)) return undefined;
  const versions = readdirSync(buildToolsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const latest = versions.at(-1);
  return latest ? join(buildToolsRoot, latest) : undefined;
}

async function runChecked(
  run: RunLocalCommand,
  command: string,
  args: string[],
  options?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    input?: string | Buffer;
    secrets?: Iterable<string>;
  },
): Promise<LocalCommandResult> {
  const result = await run(command, args, options);
  if (result.exitCode !== 0) {
    const detail = sanitizeSecrets(result.stderr || result.stdout, options?.secrets, options?.env);
    throw new Error(
      `${basename(command)} ${args[0] ?? ''} exited with ${result.exitCode}${detail ? `: ${detail}` : ''}`,
    );
  }
  return result;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface InspectedArtifact {
  nativeBuildVersion: string;
  signingCertificateSha256: string | null;
  symbolVerification?: unknown;
  iosSymbolsStagedDir?: string;
  offlineIosSymbols?: OfflineIosSymbol[];
  symbolUploadPending?: boolean;
}

async function inspectApk({
  artifactPath,
  expectedPackage,
  expectInstallPermission,
  env,
  run,
  secrets,
}: {
  artifactPath: string;
  expectedPackage: string;
  expectInstallPermission: boolean;
  env: NodeJS.ProcessEnv;
  run: RunLocalCommand;
  secrets: string[];
}): Promise<InspectedArtifact> {
  await runChecked(run, 'unzip', ['-tq', artifactPath], { env, secrets });
  const zipList = await runChecked(run, 'unzip', ['-Z1', artifactPath], { env, secrets });
  const entries = zipList.stdout.split(/\r?\n/).map((line) => line.trim());
  if (!entries.includes('AndroidManifest.xml')) {
    throw new Error(`APK is missing AndroidManifest.xml: ${artifactPath}`);
  }

  if (env.CHERRY_RUNTIME_CHANNEL) verifyRuntimePackage(artifactPath, env);
  const buildToolsDir = resolveAndroidBuildToolsDir(env);
  const apksigner = buildToolsDir ? join(buildToolsDir, 'apksigner') : 'apksigner';
  const certs = await runChecked(run, apksigner, ['verify', '--print-certs-pem', artifactPath], {
    env,
    secrets,
  });
  // apksigner prints APK signing certificates before the optional source stamp certificate.
  const apkSigners = certs.stdout.split(/^Source Stamp Signer\b/m, 1)[0] ?? '';
  const signingCertificatePem = /-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/.exec(
    apkSigners,
  )?.[0];
  if (!signingCertificatePem) {
    throw new Error('Could not read APK signing certificate from apksigner output.');
  }
  const signingCertificate = new X509Certificate(signingCertificatePem);

  let badging: LocalCommandResult;
  const aapt2 = buildToolsDir ? join(buildToolsDir, 'aapt2') : 'aapt2';
  const aapt = buildToolsDir ? join(buildToolsDir, 'aapt') : 'aapt';
  try {
    badging = await runChecked(run, aapt2, ['dump', 'badging', artifactPath], { env, secrets });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
    badging = await runChecked(run, aapt, ['dump', 'badging', artifactPath], { env, secrets });
  }

  const packageMatch = /^package:\s*name='([^']+)'/m.exec(badging.stdout);
  const versionCodeMatch = /\bversionCode='([^']+)'/.exec(badging.stdout);
  if (packageMatch?.[1] !== expectedPackage) {
    throw new Error(
      `APK package mismatch: expected ${expectedPackage}, got ${packageMatch?.[1] ?? 'unknown'}.`,
    );
  }
  if (!versionCodeMatch?.[1] || !/^[0-9]+$/.test(versionCodeMatch[1])) {
    throw new Error(`Could not extract numeric versionCode from APK badging output.`);
  }

  const hasInstallPermission = new RegExp(
    `uses-permission:\\s*name='${escapeRegex(INSTALL_PERMISSION)}'`,
  ).test(badging.stdout);
  if (hasInstallPermission !== expectInstallPermission) {
    throw new Error(
      expectInstallPermission
        ? `Public APK must declare ${INSTALL_PERMISSION}.`
        : `Store APK must not declare ${INSTALL_PERMISSION}.`,
    );
  }

  return {
    nativeBuildVersion: versionCodeMatch[1],
    signingCertificateSha256: signingCertificate.fingerprint256.replaceAll(':', '').toLowerCase(),
  };
}

async function inspectAab({
  artifactPath,
  expectedPackage,
  env,
  run,
  secrets,
}: {
  artifactPath: string;
  expectedPackage: string;
  env: NodeJS.ProcessEnv;
  run: RunLocalCommand;
  secrets: string[];
}): Promise<InspectedArtifact> {
  await runChecked(run, 'unzip', ['-tq', artifactPath], { env, secrets });
  const zipList = await runChecked(run, 'unzip', ['-Z1', artifactPath], { env, secrets });
  const entries = zipList.stdout.split(/\r?\n/).map((line) => line.trim());
  if (env.CHERRY_RUNTIME_CHANNEL) verifyRuntimePackage(artifactPath, env);
  if (!entries.includes('base/manifest/AndroidManifest.xml')) {
    throw new Error(`AAB is missing base/manifest/AndroidManifest.xml: ${artifactPath}`);
  }

  const verifyResult = await runChecked(
    run,
    'jarsigner',
    ['-J-Duser.language=en', '-J-Duser.country=US', '-verify', '-verbose:summary', artifactPath],
    {
      env: { ...env, LC_ALL: 'C', LANG: 'C' },
      secrets,
    },
  );
  const verifyOutput = `${verifyResult.stdout}\n${verifyResult.stderr}`;
  if (
    !/jar verified\./i.test(verifyResult.stdout) ||
    /contains unsigned entries|\bjar is unsigned\b/i.test(verifyOutput)
  ) {
    throw new Error(
      `AAB signature verification failed or found unsigned entries: ${sanitizeSecrets(verifyOutput, secrets, env)}`,
    );
  }
  const manifestResult = await runChecked(
    run,
    'bundletool',
    ['dump', 'manifest', `--bundle=${artifactPath}`],
    { env, secrets },
  );
  const manifestXml = manifestResult.stdout;
  const packageMatch = /\bpackage="([^"]+)"/.exec(manifestXml);
  const versionCodeMatch = /\bandroid:versionCode="([^"]+)"/.exec(manifestXml);
  if (packageMatch?.[1] !== expectedPackage) {
    throw new Error(
      `AAB package mismatch: expected ${expectedPackage}, got ${packageMatch?.[1] ?? 'unknown'}.`,
    );
  }
  if (!versionCodeMatch?.[1] || !/^[0-9]+$/.test(versionCodeMatch[1])) {
    throw new Error('Could not extract numeric android:versionCode from AAB manifest.');
  }
  if (manifestXml.includes(INSTALL_PERMISSION)) {
    throw new Error(`Google Play AAB must not declare ${INSTALL_PERMISSION}.`);
  }

  return {
    nativeBuildVersion: versionCodeMatch[1],
    signingCertificateSha256: null,
  };
}

interface OfflineIosSymbol extends UuidArch {
  identifier: string;
  sourceLineBytes: number;
}

interface IosInspectionOptions {
  inspectDsym?: typeof inspectDsymSlice;
  resolveSentryCliBin?: () => string;
}

async function readRequiredIosImages(
  root: string,
  source: 'IPA' | 'archive',
  run: RunLocalCommand,
  env: NodeJS.ProcessEnv,
  secrets: string[],
) {
  const images = new Map<string, UuidArch[]>();
  for (const entry of readdirSync(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isDirectory() || !/\.(app|appex)$/.test(entry.name)) continue;
    const dir = join(entry.parentPath, entry.name);
    if (!existsSync(join(dir, 'Info.plist'))) continue;
    const plist = await runChecked(
      run,
      'plutil',
      ['-convert', 'json', '-o', '-', join(dir, 'Info.plist')],
      { env, secrets },
    );
    const { CFBundleIdentifier: identifier, CFBundleExecutable: executable } = JSON.parse(
      plist.stdout,
    );
    if (!REQUIRED_IDENTIFIERS.includes(identifier)) continue;
    if (images.has(identifier)) throw new Error(`Duplicate ${source} bundle ${identifier}.`);
    if (
      typeof executable !== 'string' ||
      !executable.trim() ||
      basename(executable) !== executable ||
      executable === '.' ||
      executable === '..' ||
      !lstatSync(join(dir, executable), { throwIfNoEntry: false })?.isFile()
    ) {
      throw new Error(`Invalid CFBundleExecutable in ${source} bundle ${identifier}.`);
    }
    let slices: UuidArch[];
    try {
      slices = readMachOSlices(readFileSync(join(dir, executable)));
    } catch (cause) {
      throw new Error(`Cannot read Mach-O UUIDs for ${source} bundle ${identifier}.`, { cause });
    }
    if (!slices.length || new Set(slices.map((slice) => slice.arch)).size !== slices.length) {
      throw new Error(`Invalid Mach-O slices for ${source} bundle ${identifier}.`);
    }
    images.set(identifier, slices);
  }
  for (const identifier of REQUIRED_IDENTIFIERS) {
    if (!images.has(identifier)) throw new Error(`Missing ${source} bundle ${identifier}.`);
  }
  return images;
}

async function verifyOfflineIosSymbols({
  artifactPath,
  archiveDir,
  run,
  env,
  secrets,
  inspectDsym = inspectDsymSlice,
  resolveSentryCliBin = resolveSentryCli,
}: IosInspectionOptions & {
  artifactPath: string;
  archiveDir: string;
  run: RunLocalCommand;
  env: NodeJS.ProcessEnv;
  secrets: string[];
}): Promise<OfflineIosSymbol[]> {
  const scratch = mkdtempSync(join(tmpdir(), 'cherry-offline-symbols-'));
  try {
    const ipa = join(scratch, 'ipa');
    await runChecked(run, 'ditto', ['-x', '-k', artifactPath, ipa], { env, secrets });
    const exported = await readRequiredIosImages(join(ipa, 'Payload'), 'IPA', run, env, secrets);
    const archived = await readRequiredIosImages(
      join(archiveDir, 'Products', 'Applications'),
      'archive',
      run,
      env,
      secrets,
    );
    const required = new Map<string, string>();
    for (const [identifier, slices] of exported) {
      const archiveKeys = new Set(archived.get(identifier)!.map(pairKey));
      if (
        slices.length !== archiveKeys.size ||
        slices.some((pair) => !archiveKeys.has(pairKey(pair)))
      ) {
        throw new Error(`IPA/archive Mach-O UUID or architecture mismatch for ${identifier}.`);
      }
      for (const pair of slices) {
        const key = pairKey(pair);
        if (required.has(key)) throw new Error(`Ambiguous Mach-O UUID ${key} for ${identifier}.`);
        required.set(key, identifier);
      }
    }

    const cli = resolveSentryCliBin();
    const evidence = new Map<string, OfflineIosSymbol>();
    const dsyms = join(archiveDir, 'dSYMs');
    if (!existsSync(dsyms) || !statSync(dsyms).isDirectory()) {
      throw new Error(`Missing Xcode archive dSYMs directory at ${dsyms}`);
    }
    for (const entry of readdirSync(dsyms, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile() || !entry.parentPath.endsWith('.dSYM/Contents/Resources/DWARF')) continue;
      const path = join(entry.parentPath, entry.name);
      let slices: UuidArch[];
      try {
        slices = readMachOSlices(readFileSync(path));
      } catch {
        // Vendor files may be unreadable. Only confirmed UUIDs can satisfy required coverage.
        continue;
      }
      for (const pair of slices) {
        const key = pairKey(pair);
        const identifier = required.get(key);
        if (!identifier) continue;
        let object = path;
        if (slices.length > 1) {
          object = join(scratch, `thin-${pair.uuid}-${pair.arch}`);
          await runChecked(run, 'xcrun', ['lipo', path, '-thin', pair.arch, '-output', object], {
            env,
            secrets,
          });
        }
        const { features, sourceLineBytes } = await inspectDsym(run, cli, object, pair);
        if (
          !features.includes('debug') ||
          !Number.isSafeInteger(sourceLineBytes) ||
          sourceLineBytes <= 0
        ) {
          throw new Error(
            `Missing dSYM debug info or positive sourceLineBytes for ${identifier} (${key}).`,
          );
        }
        evidence.set(key, { identifier, ...pair, sourceLineBytes });
      }
    }
    for (const [key, identifier] of required) {
      if (!evidence.has(key))
        throw new Error(`Missing matching .dSYM DWARF UUID slice for ${identifier} (${key}).`);
    }
    return [...evidence.values()];
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function inspectIpa({
  artifactPath,
  workdir,
  stagingDir,
  localBuildId,
  expectedBundleId,
  env,
  run,
  secrets,
  verifySymbols,
  inspectDsym,
  resolveSentryCliBin,
  skipSentryUpload = false,
}: IosInspectionOptions & {
  artifactPath: string;
  workdir: string;
  stagingDir: string;
  localBuildId: string;
  expectedBundleId: string;
  env: NodeJS.ProcessEnv;
  run: RunLocalCommand;
  secrets: string[];
  verifySymbols: typeof verifyIosSymbolPackage;
  skipSentryUpload?: boolean;
}): Promise<InspectedArtifact> {
  await runChecked(run, 'unzip', ['-tq', artifactPath], { env, secrets });
  const zipList = await runChecked(run, 'unzip', ['-Z1', artifactPath], { env, secrets });
  const plistEntries = zipList.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^Payload\/[^/]+\.app\/Info\.plist$/.test(line));
  if (plistEntries.length !== 1) {
    throw new Error(`Expected exactly one app Info.plist in IPA, found ${plistEntries.length}.`);
  }

  if (env.CHERRY_RUNTIME_CHANNEL) verifyRuntimePackage(artifactPath, env);
  const plistScratch = join(stagingDir, '.plist-extract');
  mkdirSync(plistScratch, { recursive: true });
  let parsedPlist: { CFBundleIdentifier?: string; CFBundleVersion?: string };
  try {
    await runChecked(
      run,
      'unzip',
      ['-q', '-o', '-j', artifactPath, plistEntries[0]!, '-d', plistScratch],
      {
        env,
        secrets,
      },
    );
    const extractedPlistPath = join(plistScratch, 'Info.plist');
    if (!existsSync(extractedPlistPath)) {
      throw new Error(`Failed to extract Info.plist from IPA: ${artifactPath}`);
    }
    const plistJson = await runChecked(
      run,
      'plutil',
      ['-convert', 'json', '-o', '-', extractedPlistPath],
      {
        env,
        secrets,
      },
    );
    parsedPlist = JSON.parse(plistJson.stdout) as {
      CFBundleIdentifier?: string;
      CFBundleVersion?: string;
    };
  } finally {
    rmSync(plistScratch, { recursive: true, force: true });
  }
  if (parsedPlist.CFBundleIdentifier !== expectedBundleId) {
    throw new Error(
      `IPA bundle identifier mismatch: expected ${expectedBundleId}, got ${parsedPlist.CFBundleIdentifier ?? 'unknown'}.`,
    );
  }
  const buildNumber = parsedPlist.CFBundleVersion?.trim();
  if (!buildNumber || !/^[0-9]+(?:\.[0-9]+)*$/.test(buildNumber)) {
    throw new Error(`Invalid CFBundleVersion in IPA Info.plist: ${buildNumber ?? 'missing'}.`);
  }

  if (skipSentryUpload) {
    const offlineIosSymbols = await verifyOfflineIosSymbols({
      artifactPath,
      archiveDir: join(workdir, 'build', 'ios', 'build', 'CherryStudio.xcarchive'),
      run,
      env,
      secrets,
      inspectDsym,
      resolveSentryCliBin,
    });
    return { nativeBuildVersion: buildNumber, signingCertificateSha256: null, offlineIosSymbols };
  }

  const sourceSymbolsDir = join(workdir, 'build', 'ios', 'build', 'ios-symbols');
  if (!existsSync(sourceSymbolsDir) || !statSync(sourceSymbolsDir).isDirectory()) {
    throw new Error(`Missing staged iOS symbols directory at ${sourceSymbolsDir}`);
  }
  const stagedSymbolsDir = join(stagingDir, 'ios-symbols');
  cpSync(sourceSymbolsDir, stagedSymbolsDir, { recursive: true });
  const hasPendingUpload =
    existsSync(join(stagedSymbolsDir, 'upload.pending')) &&
    !existsSync(join(stagedSymbolsDir, 'package.complete'));
  if (hasPendingUpload) {
    return {
      nativeBuildVersion: buildNumber,
      signingCertificateSha256: null,
      iosSymbolsStagedDir: stagedSymbolsDir,
      symbolUploadPending: true,
    };
  }
  const symbolVerification = await verifySymbols({
    archivePath: stagedSymbolsDir,
    buildId: localBuildId,
  });

  return {
    nativeBuildVersion: buildNumber,
    signingCertificateSha256: null,
    symbolVerification,
    iosSymbolsStagedDir: stagedSymbolsDir,
  };
}

const ANDROID_SENTRY_JS_UPLOAD_TASK_RE =
  /:app:createBundleReleaseJsAndAssets_SentryUpload_[A-Za-z0-9._@+-]+/;

function selectBuiltArtifact(artifactsDir: string, ext: 'apk' | 'aab' | 'ipa'): string {
  const suffix = `.${ext}`;
  const candidates = existsSync(artifactsDir)
    ? readdirSync(artifactsDir).filter(
        (name) => name.endsWith(suffix) && statSync(join(artifactsDir, name)).isFile(),
      )
    : [];
  if (candidates.length !== 1) {
    throw new Error(
      `Expected exactly one *${suffix} artifact in ${artifactsDir}, found ${candidates.length}.`,
    );
  }
  return join(artifactsDir, candidates[0]!);
}

function findRetainableAndroidArtifact(
  artifactsDir: string,
  workdir: string,
  ext: 'apk' | 'aab',
): string | null {
  const suffix = `.${ext}`;
  if (existsSync(artifactsDir)) {
    const fromArtifacts = readdirSync(artifactsDir).filter(
      (name) => name.endsWith(suffix) && statSync(join(artifactsDir, name)).isFile(),
    );
    if (fromArtifacts.length === 1) {
      return join(artifactsDir, fromArtifacts[0]!);
    }
  }
  const gradleOutDir =
    ext === 'apk'
      ? join(workdir, 'build', 'android', 'app', 'build', 'outputs', 'apk', 'release')
      : join(workdir, 'build', 'android', 'app', 'build', 'outputs', 'bundle', 'release');
  if (!existsSync(gradleOutDir) || !statSync(gradleOutDir).isDirectory()) {
    return null;
  }
  const fromGradle = readdirSync(gradleOutDir).filter(
    (name) => name.endsWith(suffix) && statSync(join(gradleOutDir, name)).isFile(),
  );
  if (fromGradle.length === 1) {
    return join(gradleOutDir, fromGradle[0]!);
  }
  const releaseDefault = `app-release${suffix}`;
  if (fromGradle.includes(releaseDefault)) {
    return join(gradleOutDir, releaseDefault);
  }
  return null;
}

function compareVersionsDesc(a: string, b: string): number {
  return b.localeCompare(a, undefined, { numeric: true });
}

function latestCompleteTimestampMs(versionDir: string): number {
  let latest = statSync(versionDir).mtimeMs;
  for (const channelEntry of readdirSync(versionDir, { withFileTypes: true })) {
    if (!channelEntry.isDirectory() || channelEntry.name.startsWith('.')) continue;
    const channelPath = join(versionDir, channelEntry.name);
    for (const buildEntry of readdirSync(channelPath, { withFileTypes: true })) {
      if (!buildEntry.isDirectory() || !buildEntry.name.startsWith('build-')) continue;
      const completePath = join(channelPath, buildEntry.name, '.complete');
      if (existsSync(completePath)) {
        latest = Math.max(latest, statSync(completePath).mtimeMs);
      }
    }
  }
  return latest;
}

export function pruneReleases({
  releaseRoot,
  repoNamespace = REPO_RELEASE_NAMESPACE,
  keepStable = 5,
  keepPrerelease = 1,
  activeVersion,
  dryRun = false,
}: {
  releaseRoot: string;
  repoNamespace?: string;
  keepStable?: number;
  keepPrerelease?: number;
  activeVersion?: string;
  dryRun?: boolean;
}): { kept: string[]; removed: string[] } {
  const releasesDir = resolveRepoReleasesDir(releaseRoot, repoNamespace);
  if (!existsSync(releasesDir)) return { kept: [], removed: [] };

  const entries = readdirSync(releasesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && TAG_RE.test(entry.name))
    .map((entry) => {
      const fullPath = join(releasesDir, entry.name);
      return {
        name: entry.name,
        fullPath,
        isPrerelease: entry.name.includes('-'),
        pinned: existsSync(join(fullPath, '.pin')) || entry.name === activeVersion,
        timestampMs: latestCompleteTimestampMs(fullPath),
      };
    })
    .sort((a, b) => {
      if (b.timestampMs !== a.timestampMs) return b.timestampMs - a.timestampMs;
      return compareVersionsDesc(a.name, b.name);
    });

  const kept: string[] = [];
  const removed: string[] = [];
  let stableCount = 0;
  let prereleaseCount = 0;

  for (const entry of entries) {
    if (entry.pinned) {
      kept.push(entry.name);
      continue;
    }
    if (entry.isPrerelease) {
      if (prereleaseCount < keepPrerelease) {
        prereleaseCount++;
        kept.push(entry.name);
      } else {
        if (!dryRun) rmSync(entry.fullPath, { recursive: true, force: true });
        removed.push(entry.name);
      }
      continue;
    }
    if (stableCount < keepStable) {
      stableCount++;
      kept.push(entry.name);
    } else {
      if (!dryRun) rmSync(entry.fullPath, { recursive: true, force: true });
      removed.push(entry.name);
    }
  }

  return { kept, removed };
}

function updateLatestSymlink(channelDir: string, buildDirName: string) {
  const latestLink = join(channelDir, 'latest');
  const tempLink = join(channelDir, `.latest-${process.pid}-${randomBytes(4).toString('hex')}`);
  try {
    symlinkSync(buildDirName, tempLink);
    renameSync(tempLink, latestLink);
  } finally {
    rmSync(tempLink, { force: true });
  }
}

function allocateFinalBuildDir(
  channelDir: string,
  nativeBuildVersion: string,
  shortSha: string,
  runId: string,
  attempt: string,
): string {
  const baseName = `build-${nativeBuildVersion}-${shortSha}-run${runId}`;
  const first = join(channelDir, baseName);
  if (!existsSync(first)) return first;
  const withAttempt = join(channelDir, `${baseName}-attempt${attempt}`);
  if (!existsSync(withAttempt)) return withAttempt;
  return join(channelDir, `${baseName}-attempt${attempt}-${randomBytes(3).toString('hex')}`);
}

export function writeGitHubOutputs(outputPath: string, values: Record<string, string>) {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (value.includes('\n') || value.includes('\r')) {
      const delimiter = `__CHERRY_EOF_${randomBytes(6).toString('hex')}__`;
      lines.push(`${key}<<${delimiter}\n${value}\n${delimiter}\n`);
    } else {
      lines.push(`${key}=${value}\n`);
    }
  }
  appendFileSync(outputPath, lines.join(''));
}

function resolveProjectBinaries(projectDir: string) {
  const requireFromProject = createRequire(resolve(projectDir, 'package.json'));
  return {
    easCliPath: requireFromProject.resolve('eas-cli/bin/run'),
    localPluginPath: requireFromProject.resolve('eas-cli-local-build-plugin/bin/run'),
  };
}

const STALE_UNTRACKED_WORKDIR_AGE_MS = 5 * 60_000;

export function cleanupStaleWorkdirs(workdirsRoot: string, nowMs = Date.now()): string[] {
  if (!existsSync(workdirsRoot)) return [];
  const removed: string[] = [];
  for (const entry of readdirSync(workdirsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(`${REPO_RELEASE_NAMESPACE}-`)) {
      continue;
    }
    const entryPath = join(workdirsRoot, entry.name);
    const pidFile = join(entryPath, '.owner.pid');
    let shouldRemove = false;
    if (existsSync(pidFile)) {
      const pid = Number.parseInt(readFileSync(pidFile, 'utf8').trim(), 10);
      if (Number.isInteger(pid) && pid > 0) {
        if (pid === process.pid) {
          continue;
        }
        try {
          process.kill(pid, 0);
          continue;
        } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code === 'ESRCH') {
            shouldRemove = true;
          } else {
            continue;
          }
        }
      } else if (statSync(entryPath).mtimeMs < nowMs - STALE_UNTRACKED_WORKDIR_AGE_MS) {
        shouldRemove = true;
      }
    } else if (statSync(entryPath).mtimeMs < nowMs - STALE_UNTRACKED_WORKDIR_AGE_MS) {
      shouldRemove = true;
    }

    if (shouldRemove) {
      rmSync(entryPath, { recursive: true, force: true });
      removed.push(entry.name);
    }
  }
  return removed;
}

async function verifyGitWorkspaceMatchesCommit({
  projectDir,
  expectedSha,
  env,
  run,
  secrets,
}: {
  projectDir: string;
  expectedSha: string;
  env: NodeJS.ProcessEnv;
  run: RunLocalCommand;
  secrets: string[];
}) {
  const headResult = await runChecked(run, 'git', ['rev-parse', 'HEAD'], {
    cwd: projectDir,
    env,
    secrets,
  });
  const actualSha = headResult.stdout.trim().toLowerCase();
  if (actualSha !== expectedSha) {
    throw new Error(
      `Refusing release build: git HEAD (${actualSha || 'unknown'}) does not match --commit (${expectedSha}).`,
    );
  }
  const statusResult = await runChecked(
    run,
    'git',
    ['status', '--porcelain', '--untracked-files=normal'],
    {
      cwd: projectDir,
      env,
      secrets,
    },
  );
  if (statusResult.stdout.trim().length > 0) {
    throw new Error(
      `Refusing release build from dirty git working tree in ${projectDir}. Commit or clean changes first.`,
    );
  }
}

async function cloneIsolatedProjectDir({
  projectDir,
  isolatedDir,
  env,
  run,
  secrets,
}: {
  projectDir: string;
  isolatedDir: string;
  env: NodeJS.ProcessEnv;
  run: RunLocalCommand;
  secrets: string[];
}) {
  await runChecked(
    run,
    'git',
    ['clone', '-q', '--no-hardlinks', '--depth', '1', `file://${projectDir}`, isolatedDir],
    { env, secrets },
  );
  // Install project-local dependencies so @expo/fingerprint resolves paths inside isolatedDir rather than symlink targets.
  if (existsSync(join(isolatedDir, 'pnpm-lock.yaml'))) {
    await runChecked(run, 'pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], {
      cwd: isolatedDir,
      env: {
        ...env,
        PNPM_CONFIG_VIRTUAL_STORE_DIR_MAX_LENGTH:
          env.PNPM_CONFIG_VIRTUAL_STORE_DIR_MAX_LENGTH ?? DEFAULT_PNPM_VIRTUAL_STORE_MAX_LENGTH,
      },
      secrets,
    });
  }
}

interface ReleaseBuildTools extends IosInspectionOptions {
  detectXcodeVersion?: (env: NodeJS.ProcessEnv) => XcodeVersionInfo | null;
}

export interface RunLocalReleaseBuildOptions extends ReleaseBuildTools {
  target: ReleaseTargetId;
  tag: string;
  commitSha: string;
  runId: string;
  attempt: string;
  projectDir?: string;
  releaseRoot?: string;
  env?: NodeJS.ProcessEnv;
  run?: RunLocalCommand;
  statfs?: (path: string) => { bavail: number | bigint; bsize: number | bigint };
  verifySymbols?: typeof verifyIosSymbolPackage;
  localBuildId?: string;
  now?: () => Date;
  easCliPath?: string;
  localPluginPath?: string;
  keepStable?: number;
  keepPrerelease?: number;
  skipPrune?: boolean;
  logPrefix?: string;
  isolateGitRepo?: boolean;
  verifyGitHead?: boolean;
  skipStaleWorkdirCleanup?: boolean;
  dryRun?: boolean;
  skipSentryUpload?: boolean;
}

export class PendingRecoveryError extends Error {
  constructor(
    message: string,
    readonly pendingDir: string,
  ) {
    super(message);
    this.name = 'PendingRecoveryError';
  }
}

interface BuildCacheTimings extends Partial<XcodeCompilationCacheMetrics> {
  ccacheEnabled?: boolean;
  nativeCompilerCache?: 'xcode-cas' | 'ccache' | 'android-ndk-ccache' | 'off';
  cacheSelectionReason?: string;
  xcodeVersion?: string;
  xcodeBuild?: string;
  prefixMappingEnabled?: boolean;
  indexStoreDisabled?: boolean;
  cacheLimitBytes?: number;
  expoDoctorSkipped?: boolean;
}

function formatCacheSummary(timings: BuildCacheTimings): string {
  const build = timings.xcodeBuild ? `(${timings.xcodeBuild})` : '';
  const parts = [
    `cache=${timings.nativeCompilerCache}${build}`,
    `reason=${timings.cacheSelectionReason}`,
  ];
  if (timings.xcodeVersion) parts.push(`Xcode=${timings.xcodeVersion}`);
  if (timings.cacheHitRate !== undefined)
    parts.push(`hits=${(100 * timings.cacheHitRate).toFixed(1)}%`);
  if (timings.expoDoctorSkipped !== undefined)
    parts.push(`doctor=${timings.expoDoctorSkipped ? 'skipped' : 'enabled'}`);
  return parts.join(', ');
}

export interface BuildTargetTimings extends BuildCacheTimings {
  schemaVersion: 1;
  target: ReleaseTargetId;
  easBuildMs: number;
  inspectMs: number;
  totalMs: number;
  isolateCloneMs?: number;
  stageTimingsMs?: Record<string, number>;
  startedAt: string;
  completedAt: string;
}

export async function runLocalReleaseBuild(options: RunLocalReleaseBuildOptions) {
  const dryRun = options.dryRun === true;
  const skipSentryUpload = options.skipSentryUpload ?? dryRun;
  if (skipSentryUpload && !dryRun) {
    throw new Error('skipSentryUpload is only allowed when dryRun is true.');
  }
  const target = resolveTargetConfig(options.target);
  const parsedTag = parseReleaseTag(options.tag);
  if (!SHA_RE.test(options.commitSha)) {
    throw new Error(`Invalid commit SHA: ${options.commitSha}`);
  }
  const commitSha = options.commitSha.toLowerCase();
  const projectDir = resolve(options.projectDir ?? process.cwd());
  const baseEnv = options.env ?? process.env;
  const run = options.run ?? defaultRunLocalCommand;
  const verifySymbols = options.verifySymbols ?? verifyIosSymbolPackage;
  const now = options.now ?? (() => new Date());
  const localBuildId = (options.localBuildId ?? randomUUID()).toLowerCase();

  const { version: appVersion, androidPackage, iosBundleId } = readAppIdentifiers(projectDir);
  if (parsedTag.baseVersion !== appVersion) {
    throw new Error(
      `Release tag ${parsedTag.tag} base version (${parsedTag.baseVersion}) does not match app.json expo.version (${appVersion}).`,
    );
  }

  if (dryRun && !options.releaseRoot?.trim()) {
    throw new Error(
      'Dry-run builds require an explicit isolated --root directory outside the production release archive.',
    );
  }
  const releaseRoot = resolveReleaseRoot(baseEnv, options.releaseRoot);
  if (dryRun) {
    assertIsolatedDryRunRoot(releaseRoot, baseEnv);
  }
  const releaseSecrets = assertReleaseEnv(baseEnv, { skipSentryUpload });
  const secretValues = [
    ...Object.values(releaseSecrets).filter((value): value is string => Boolean(value)),
    baseEnv.SENTRY_AUTH_TOKEN ?? '',
    baseEnv.GH_TOKEN ?? '',
    baseEnv.GITHUB_TOKEN ?? '',
    baseEnv.GITCODE_TOKEN ?? '',
  ].filter(Boolean);

  if (options.verifyGitHead !== false && existsSync(join(projectDir, '.git'))) {
    await verifyGitWorkspaceMatchesCommit({
      projectDir,
      expectedSha: commitSha,
      env: baseEnv,
      run,
      secrets: secretValues,
    });
  }

  assertDiskSpace(releaseRoot, target.minFreeDiskGb, options.statfs);

  const workdirsRoot = join(releaseRoot, '_workdirs');
  mkdirSync(workdirsRoot, { recursive: true, mode: 0o700 });
  chmodSync(workdirsRoot, 0o700);
  if (!options.skipStaleWorkdirCleanup) {
    cleanupStaleWorkdirs(workdirsRoot, now().getTime());
  }

  const jobSlug = `${REPO_RELEASE_NAMESPACE}-${options.runId}-${target.id}-attempt${options.attempt}-${randomBytes(4).toString('hex')}`;
  const jobDir = join(workdirsRoot, jobSlug);
  mkdirSync(jobDir, { recursive: true, mode: 0o700 });
  chmodSync(jobDir, 0o700);
  writeFileSync(join(jobDir, '.owner.pid'), `${process.pid}\n`, { mode: 0o600 });

  const {
    parentDir: canonicalJobDir,
    workdir,
    projectBuildDir,
  } = resolveCanonicalWorkdirPaths(jobDir);
  const artifactsDir = join(canonicalJobDir, 'artifacts');
  mkdirSync(artifactsDir, { recursive: true, mode: 0o700 });

  const channelDir = join(resolveRepoReleasesDir(releaseRoot), parsedTag.tag, target.id);
  mkdirSync(channelDir, { recursive: true });
  const stagingDir = join(
    channelDir,
    `.staging-run${options.runId}-attempt${options.attempt}-${randomBytes(4).toString('hex')}`,
  );
  mkdirSync(stagingDir, { recursive: true });
  const startedAtDate = now();
  const startedAtMs = startedAtDate.getTime();
  const cacheTimings: BuildCacheTimings = {};

  try {
    let buildProjectDir = projectDir;
    let isolateCloneMs = 0;
    if (options.isolateGitRepo && existsSync(join(projectDir, '.git'))) {
      const isolateStartedAtMs = now().getTime();
      const isolatedDir = join(jobDir, 'src');
      await cloneIsolatedProjectDir({
        projectDir,
        isolatedDir,
        env: baseEnv,
        run,
        secrets: secretValues,
      });
      buildProjectDir = isolatedDir;
      isolateCloneMs = Math.max(0, now().getTime() - isolateStartedAtMs);
    }

    const binsProjectDir = existsSync(join(buildProjectDir, 'node_modules'))
      ? buildProjectDir
      : projectDir;
    const resolvedBins =
      options.easCliPath && options.localPluginPath
        ? { easCliPath: options.easCliPath, localPluginPath: options.localPluginPath }
        : resolveProjectBinaries(binsProjectDir);

    const ccachePath = detectCcacheBinary(baseEnv);
    let cacheEnv: Record<string, string>;
    if (target.platform === 'ios') {
      const xcodeVersion = (options.detectXcodeVersion ?? detectXcodeVersion)(baseEnv);
      const plan = resolveIosCompilerCachePlan({
        platform: target.platform,
        profileName: target.profile,
        workdir,
        projectBuildDir,
        xcconfigPath: join(canonicalJobDir, 'cherry-build.xcconfig'),
        env: baseEnv,
        xcodeVersion,
        ccachePath,
      });
      cacheTimings.nativeCompilerCache = plan.mode;
      cacheTimings.cacheSelectionReason = plan.reason;
      if (xcodeVersion) {
        cacheTimings.xcodeVersion = xcodeVersion.version;
        cacheTimings.xcodeBuild = xcodeVersion.build;
      }
      if (plan.mode === 'xcode-cas') {
        mkdirSync(plan.casPath, { recursive: true });
        assertDiskSpace(plan.casPath, target.minFreeDiskGb, options.statfs);
        writeFileSync(plan.xcconfigPath, plan.xcconfigContent, { mode: 0o600 });
        cacheTimings.cacheLimitBytes = plan.cacheLimitBytes;
        cacheTimings.prefixMappingEnabled = plan.prefixMappingEnabled;
        cacheTimings.indexStoreDisabled = plan.indexStoreDisabled;
      }
      cacheEnv = plan.env;
    } else {
      const ndkCache = resolveAndroidNdkCcacheEnv({
        platform: target.platform,
        projectBuildDir,
        env: baseEnv,
        ccachePath,
      });
      cacheTimings.nativeCompilerCache = ndkCache.enabled ? 'android-ndk-ccache' : 'off';
      cacheTimings.cacheSelectionReason = ndkCache.reason;
      cacheEnv = ndkCache.env;
    }
    cacheTimings.ccacheEnabled =
      cacheTimings.nativeCompilerCache === 'ccache' ||
      cacheTimings.nativeCompilerCache === 'android-ndk-ccache';

    const buildEnv: NodeJS.ProcessEnv = {
      ...baseEnv,
      ...releaseSecrets,
      ...cacheEnv,
      PNPM_CONFIG_VIRTUAL_STORE_DIR_MAX_LENGTH:
        baseEnv.PNPM_CONFIG_VIRTUAL_STORE_DIR_MAX_LENGTH ?? DEFAULT_PNPM_VIRTUAL_STORE_MAX_LENGTH,
      ...(target.platform === 'android'
        ? {
            GRADLE_OPTS: baseEnv.GRADLE_OPTS ?? DEFAULT_ANDROID_GRADLE_OPTS,
            ANYDOC_SKIP_IOS_CORE: baseEnv.ANYDOC_SKIP_IOS_CORE ?? '1',
          }
        : {}),
      EAS_LOCAL_BUILD_PLUGIN_PATH:
        baseEnv.EAS_LOCAL_BUILD_PLUGIN_PATH ?? resolvedBins.localPluginPath,
      EAS_LOCAL_BUILD_WORKINGDIR: workdir,
      EAS_LOCAL_BUILD_ARTIFACTS_DIR: artifactsDir,
      // Retain workdir until this script inspects/archives outputs (raw Gradle profile, iOS symbols,
      // or Android post-packaging Sentry recovery). The finally block always cleans jobDir on exit.
      EAS_LOCAL_BUILD_SKIP_CLEANUP: '1',
      // Move embedded OTA bsdiff uploads out of the build-native critical path (handled by upload-embedded).
      // In dry-run mode, force disabled unconditionally so caller env cannot register production updates.
      EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE: dryRun
        ? '0'
        : (baseEnv.EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE ?? '0'),
      SENTRY_ALLOW_FAILURE: 'false',
      SENTRY_DISABLE_AUTO_UPLOAD: skipSentryUpload ? 'true' : 'false',
      SENTRY_DISABLE_NATIVE_DEBUG_UPLOAD: skipSentryUpload ? 'true' : 'false',
      ...(target.platform === 'ios'
        ? skipSentryUpload
          ? {
              CHERRY_LOCAL_RELEASE_SYMBOL_GATE: 'false',
              SENTRY_DISABLE_XCODE_DEBUG_UPLOAD: 'true',
            }
          : {
              CHERRY_LOCAL_RELEASE_SYMBOL_GATE: 'true',
              CHERRY_LOCAL_BUILD_ID: localBuildId,
              CHERRY_SOURCE_SHA: commitSha,
              SENTRY_DISABLE_XCODE_DEBUG_UPLOAD: 'false',
            }
        : {}),
    };
    delete buildEnv.EAS_LOCAL_BUILD_ARTIFACT_PATH;
    const eagerDisableValue = resolveEagerBundleDisableValue(baseEnv);
    if (eagerDisableValue === undefined) {
      delete buildEnv.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP;
    } else {
      // Skip EAS eager JS pre-bundling; Gradle/Xcode produces the canonical release bundle and source maps.
      buildEnv.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP = eagerDisableValue;
    }

    const doctorDisableValue = resolveExpoDoctorDisableValue(baseEnv, { defaultDisable: true });
    if (doctorDisableValue === undefined) {
      delete buildEnv.EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP;
    } else {
      buildEnv.EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP = doctorDisableValue;
    }
    cacheTimings.expoDoctorSkipped = doctorDisableValue !== undefined;

    const stageTracker = createEasStageTimingTracker();
    const easBuildStartedAtMs = now().getTime();
    const buildResult = await run(
      process.execPath,
      [
        resolvedBins.easCliPath,
        'build',
        '--local',
        '--platform',
        target.platform,
        '--profile',
        target.profile,
        '--non-interactive',
      ],
      {
        cwd: buildProjectDir,
        env: buildEnv,
        streamOutput: true,
        logPrefix: options.logPrefix,
        secrets: secretValues,
        onLine: (line) => stageTracker.observeLine(line, now().getTime()),
      },
    );
    const easBuildEndedAtMs = now().getTime();
    const easBuildMs = Math.max(0, easBuildEndedAtMs - easBuildStartedAtMs);

    const artifactName = `cherry-studio-${parsedTag.releaseVersion}-${target.platform}.${target.ext}`;
    const androidDirInWorkdir = join(workdir, 'build', 'android');
    const captureGradleProfile = (): GradleProfileSummary | null => {
      if (target.platform !== 'android') return null;
      const summary = preserveAndParseGradleProfile({
        androidDir: androidDirInWorkdir,
        destinationHtmlPath: join(stagingDir, 'gradle-profile.html'),
      });
      if (summary) {
        writeFileSync(
          join(stagingDir, 'gradle-profile-summary.json'),
          `${JSON.stringify(summary, null, 2)}\n`,
        );
      }
      return summary;
    };

    if (buildResult.exitCode !== 0) {
      const detail = sanitizeSecrets(
        buildResult.stderr || buildResult.stdout,
        secretValues,
        buildEnv,
      );
      if (
        !dryRun &&
        target.platform === 'android' &&
        (target.ext === 'apk' || target.ext === 'aab')
      ) {
        const candidatePath = findRetainableAndroidArtifact(artifactsDir, workdir, target.ext);
        if (candidatePath) {
          const stagedCandidatePath = join(stagingDir, artifactName);
          copyFileSync(candidatePath, stagedCandidatePath);
          let inspectedCandidate: InspectedArtifact | null = null;
          try {
            inspectedCandidate =
              target.ext === 'apk'
                ? await inspectApk({
                    artifactPath: stagedCandidatePath,
                    expectedPackage: androidPackage,
                    expectInstallPermission: target.expectInstallPermission === true,
                    env: buildEnv,
                    run,
                    secrets: secretValues,
                  })
                : await inspectAab({
                    artifactPath: stagedCandidatePath,
                    expectedPackage: androidPackage,
                    env: buildEnv,
                    run,
                    secrets: secretValues,
                  });
          } catch {
            inspectedCandidate = null;
          }

          if (inspectedCandidate) {
            captureGradleProfile();
            const candidateEvidence = await fileEvidence(stagedCandidatePath);
            writeFileSync(
              join(stagingDir, 'SHA256SUMS'),
              `${candidateEvidence.sha256}  ${artifactName}\n`,
            );
            const builtAt = now().toISOString();
            const pendingManifest = {
              schemaVersion: 1,
              releaseTag: parsedTag.tag,
              version: parsedTag.releaseVersion,
              baseVersion: appVersion,
              commitSha,
              target: target.id,
              platform: target.platform,
              profile: target.profile,
              channel: target.channel,
              bundleOrPackageId: androidPackage,
              nativeBuildVersion: inspectedCandidate.nativeBuildVersion,
              localBuildId,
              artifact: {
                filename: artifactName,
                size: candidateEvidence.size,
                sha256: candidateEvidence.sha256,
              },
              signing: {
                certificateSha256: inspectedCandidate.signingCertificateSha256,
              },
              sentry: {
                autoUpload: true,
                verified: false,
                symbolPackageComplete: false,
                pendingUpload: true,
              },
              timings: { easBuildMs, ...cacheTimings },
              githubRun: {
                runId: options.runId,
                attempt: options.attempt,
              },
              builtAt,
            };
            const serializedPendingManifest = `${JSON.stringify(pendingManifest, null, 2)}\n`;
            assertNoSecretLeak(serializedPendingManifest, secretValues);
            writeFileSync(join(stagingDir, 'build-manifest.json'), serializedPendingManifest);

            const combinedBuildLog = `${buildResult.stdout}\n${buildResult.stderr}`;
            const jsUploadTaskMatch = ANDROID_SENTRY_JS_UPLOAD_TASK_RE.exec(combinedBuildLog);
            const workdirBuild = join(workdir, 'build');
            let retainedWorkdir = false;
            if (existsSync(workdirBuild)) {
              const recoveryWorkdirParent = join(stagingDir, 'recovery-workdir');
              mkdirSync(recoveryWorkdirParent, { recursive: true, mode: 0o700 });
              renameSync(workdirBuild, join(recoveryWorkdirParent, 'build'));
              retainedWorkdir = true;
            }
            const recoveryMeta = {
              schemaVersion: 1,
              target: target.id,
              profile: target.profile,
              channel: target.channel,
              nativeBuildVersion: inspectedCandidate.nativeBuildVersion,
              jsUploadTaskName: jsUploadTaskMatch?.[0] ?? null,
              retainedWorkdir,
              failureSummary: detail || `eas build --local exited with ${buildResult.exitCode}`,
              retainedAt: builtAt,
            };
            const serializedRecoveryMeta = `${JSON.stringify(recoveryMeta, null, 2)}\n`;
            assertNoSecretLeak(serializedRecoveryMeta, secretValues);
            writeFileSync(join(stagingDir, 'recovery-meta.json'), serializedRecoveryMeta);

            const pendingDir = join(
              channelDir,
              `pending-android-${inspectedCandidate.nativeBuildVersion}-${commitSha.slice(0, 7)}-run${options.runId}-attempt${options.attempt}-${randomBytes(3).toString('hex')}`,
            );
            renameSync(stagingDir, pendingDir);
            throw new PendingRecoveryError(
              `Android build failed after signing (exit ${buildResult.exitCode}). Retained signed ${target.ext.toUpperCase()} and recovery workspace at ${pendingDir} (versionCode: ${inspectedCandidate.nativeBuildVersion}, buildId: ${localBuildId}). Retry Sentry uploads with \`node --import tsx scripts/releaseLocalBuild.ts recover-android --pending-dir ${pendingDir}\` without burning another versionCode.`,
              pendingDir,
            );
          }
        }
      }
      throw new Error(
        `eas build --local exited with ${buildResult.exitCode}${detail ? `: ${detail}` : ''}`,
      );
    }

    const inspectStartedAtMs = now().getTime();
    const builtArtifactPath = selectBuiltArtifact(artifactsDir, target.ext);
    const stagedArtifactPath = join(stagingDir, artifactName);
    copyFileSync(builtArtifactPath, stagedArtifactPath);

    const gradleProfile = captureGradleProfile();

    const inspected =
      target.ext === 'apk'
        ? await inspectApk({
            artifactPath: stagedArtifactPath,
            expectedPackage: androidPackage,
            expectInstallPermission: target.expectInstallPermission === true,
            env: buildEnv,
            run,
            secrets: secretValues,
          })
        : target.ext === 'aab'
          ? await inspectAab({
              artifactPath: stagedArtifactPath,
              expectedPackage: androidPackage,
              env: buildEnv,
              run,
              secrets: secretValues,
            })
          : await inspectIpa({
              artifactPath: stagedArtifactPath,
              workdir,
              stagingDir,
              localBuildId,
              expectedBundleId: iosBundleId,
              env: buildEnv,
              run,
              secrets: secretValues,
              verifySymbols,
              inspectDsym: options.inspectDsym,
              resolveSentryCliBin: options.resolveSentryCliBin,
              skipSentryUpload,
            });
    const inspectMs = Math.max(0, now().getTime() - inspectStartedAtMs);

    const evidence = await fileEvidence(stagedArtifactPath);
    writeFileSync(join(stagingDir, 'SHA256SUMS'), `${evidence.sha256}  ${artifactName}\n`);

    if (inspected.symbolVerification !== undefined) {
      writeFileSync(
        join(stagingDir, 'ios-symbol-verification.json'),
        `${JSON.stringify(inspected.symbolVerification, null, 2)}\n`,
      );
    }

    if (cacheTimings.nativeCompilerCache === 'xcode-cas') {
      Object.assign(cacheTimings, readXcodeCompilationCacheMetrics(workdir));
    }
    const builtAtDate = now();
    const builtAt = builtAtDate.toISOString();
    const stageTimingsMs = stageTracker.finish(easBuildEndedAtMs);
    const timings: BuildTargetTimings = {
      schemaVersion: 1,
      target: target.id,
      easBuildMs,
      inspectMs,
      totalMs: Math.max(0, builtAtDate.getTime() - startedAtMs),
      ...(isolateCloneMs > 0 ? { isolateCloneMs } : {}),
      ...(Object.keys(stageTimingsMs).length > 0 ? { stageTimingsMs } : {}),
      ...cacheTimings,
      startedAt: startedAtDate.toISOString(),
      completedAt: builtAt,
    };
    writeFileSync(join(stagingDir, 'timings.json'), `${JSON.stringify(timings, null, 2)}\n`);

    const manifest = {
      schemaVersion: 1,
      ...(dryRun ? { dryRun: true } : {}),
      releaseTag: parsedTag.tag,
      version: parsedTag.releaseVersion,
      baseVersion: appVersion,
      commitSha,
      target: target.id,
      platform: target.platform,
      profile: target.profile,
      channel: target.channel,
      bundleOrPackageId: target.platform === 'ios' ? iosBundleId : androidPackage,
      nativeBuildVersion: inspected.nativeBuildVersion,
      localBuildId,
      artifact: {
        filename: artifactName,
        size: evidence.size,
        sha256: evidence.sha256,
      },
      signing: {
        certificateSha256: inspected.signingCertificateSha256,
      },
      sentry: {
        autoUpload: !skipSentryUpload,
        verified: !skipSentryUpload && target.platform === 'ios' && !inspected.symbolUploadPending,
        symbolPackageComplete:
          !skipSentryUpload && target.platform === 'ios' && !inspected.symbolUploadPending,
        ...(skipSentryUpload ? { skippedForDryRun: true } : {}),
        ...(inspected.symbolUploadPending ? { pendingUpload: true } : {}),
      },
      ...(inspected.offlineIosSymbols ? { offlineIosSymbols: inspected.offlineIosSymbols } : {}),
      timings: {
        easBuildMs: timings.easBuildMs,
        inspectMs: timings.inspectMs,
        totalMs: timings.totalMs,
        ...(timings.isolateCloneMs !== undefined ? { isolateCloneMs: timings.isolateCloneMs } : {}),
        ...(timings.stageTimingsMs !== undefined ? { stageTimingsMs: timings.stageTimingsMs } : {}),
        ...cacheTimings,
      },
      githubRun: {
        runId: options.runId,
        attempt: options.attempt,
      },
      builtAt,
    };
    const serializedManifest = `${JSON.stringify(manifest, null, 2)}\n`;
    assertNoSecretLeak(serializedManifest, secretValues);
    writeFileSync(join(stagingDir, 'build-manifest.json'), serializedManifest);

    if (target.writeDomesticManifest) {
      const domesticManifest = {
        buildId: localBuildId,
        commit: commitSha,
        packageName: androidPackage,
        appVersion,
        versionCode: inspected.nativeBuildVersion,
        channel: target.channel,
        signingCertificateSha256: inspected.signingCertificateSha256,
      };
      const serializedDomestic = `${JSON.stringify(domesticManifest, null, 2)}\n`;
      assertNoSecretLeak(serializedDomestic, secretValues);
      writeFileSync(join(stagingDir, 'release-manifest.json'), serializedDomestic);
    }

    if (inspected.symbolUploadPending) {
      const pendingDir = join(
        channelDir,
        `pending-symbols-${inspected.nativeBuildVersion}-${commitSha.slice(0, 7)}-run${options.runId}-attempt${options.attempt}-${randomBytes(3).toString('hex')}`,
      );
      renameSync(stagingDir, pendingDir);
      throw new PendingRecoveryError(
        `iOS symbol upload to Sentry is pending verification. Retained signed IPA and original symbols at ${pendingDir} (symbols: ${join(pendingDir, 'ios-symbols')}, buildId: ${localBuildId}). Retry with \`node --import tsx scripts/releaseLocalBuild.ts recover-ios --pending-dir ${pendingDir}\` once Sentry is available, then re-run failed jobs.`,
        pendingDir,
      );
    }

    const finalDir = allocateFinalBuildDir(
      channelDir,
      inspected.nativeBuildVersion,
      commitSha.slice(0, 7),
      options.runId,
      options.attempt,
    );
    renameSync(stagingDir, finalDir);
    writeFileSync(
      join(finalDir, '.complete'),
      `${JSON.stringify({ buildId: localBuildId, completedAt: now().toISOString() }, null, 2)}\n`,
    );
    if (!dryRun) {
      updateLatestSymlink(channelDir, basename(finalDir));
    }

    const pruneResult =
      options.skipPrune || dryRun
        ? { kept: [], removed: [] }
        : pruneReleases({
            releaseRoot,
            keepStable: options.keepStable ?? 5,
            keepPrerelease: options.keepPrerelease ?? 1,
            activeVersion: parsedTag.tag,
          });

    return {
      target: target.id,
      buildId: localBuildId,
      archiveDir: finalDir,
      artifactName,
      artifactPath: join(finalDir, artifactName),
      symbolsDir:
        target.platform === 'ios' && !skipSentryUpload ? join(finalDir, 'ios-symbols') : '',
      nativeBuildVersion: inspected.nativeBuildVersion,
      sha256: evidence.sha256,
      timings,
      gradleProfile,
      pruned: pruneResult.removed,
    };
  } catch (error) {
    if (error instanceof Error && cacheTimings.nativeCompilerCache) {
      // Preserve PendingRecoveryError and its archive path for batch retries.
      error.message += ` [${sanitizeDiagnostic(formatCacheSummary(cacheTimings), baseEnv, secretValues)}]`;
    }
    throw error;
  } finally {
    rmSync(jobDir, { recursive: true, force: true });
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

export async function findCompleteBuild({
  target: targetId,
  tag,
  commitSha,
  releaseRoot,
}: {
  target: ReleaseTargetId;
  tag: string;
  commitSha: string;
  releaseRoot: string;
}) {
  const target = resolveTargetConfig(targetId);
  const parsedTag = parseReleaseTag(tag);
  if (!SHA_RE.test(commitSha)) {
    throw new Error(`Invalid commit SHA: ${commitSha}`);
  }
  const normalizedSha = commitSha.toLowerCase();
  const channelDir = join(resolveRepoReleasesDir(releaseRoot), parsedTag.tag, target.id);
  if (!existsSync(channelDir)) return { found: false as const };

  const candidates = readdirSync(channelDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('build-'))
    .map((entry) => join(channelDir, entry.name))
    .filter(
      (dir) => existsSync(join(dir, '.complete')) && existsSync(join(dir, 'build-manifest.json')),
    )
    .sort(
      (a, b) => statSync(join(b, '.complete')).mtimeMs - statSync(join(a, '.complete')).mtimeMs,
    );

  for (const dir of candidates) {
    try {
      const manifest = JSON.parse(readFileSync(join(dir, 'build-manifest.json'), 'utf8')) as {
        dryRun?: boolean;
        releaseTag?: string;
        commitSha?: string;
        target?: string;
        localBuildId?: string;
        nativeBuildVersion?: string;
        artifact?: { filename?: string; sha256?: string };
      };
      if (
        manifest.dryRun === true ||
        manifest.releaseTag !== parsedTag.tag ||
        manifest.commitSha?.toLowerCase() !== normalizedSha ||
        manifest.target !== target.id ||
        !manifest.artifact?.filename ||
        !manifest.artifact?.sha256 ||
        !manifest.localBuildId ||
        !manifest.nativeBuildVersion
      ) {
        continue;
      }
      const checksumPath = join(dir, 'SHA256SUMS');
      if (!existsSync(checksumPath) || !statSync(checksumPath).isFile()) continue;
      const artifactPath = join(dir, manifest.artifact.filename);
      if (!existsSync(artifactPath) || !statSync(artifactPath).isFile()) continue;
      if (target.platform === 'ios' && !existsSync(join(dir, 'ios-symbols', 'package.complete'))) {
        continue;
      }
      const liveEvidence = await fileEvidence(artifactPath);
      if (liveEvidence.sha256 !== manifest.artifact.sha256) continue;
      return {
        found: true as const,
        buildId: manifest.localBuildId,
        archiveDir: dir,
        artifactName: manifest.artifact.filename,
        artifactPath,
        symbolsDir: target.platform === 'ios' ? join(dir, 'ios-symbols') : '',
        nativeBuildVersion: manifest.nativeBuildVersion,
        sha256: liveEvidence.sha256,
      };
    } catch {
      continue;
    }
  }
  return { found: false as const };
}

export async function findLatestPendingBuild({
  target: targetId,
  tag,
  commitSha,
  releaseRoot,
}: {
  target: ReleaseTargetId;
  tag: string;
  commitSha: string;
  releaseRoot: string;
}) {
  const target = resolveTargetConfig(targetId);
  const parsedTag = parseReleaseTag(tag);
  if (!SHA_RE.test(commitSha)) {
    throw new Error(`Invalid commit SHA: ${commitSha}`);
  }
  const normalizedSha = commitSha.toLowerCase();
  const channelDir = join(resolveRepoReleasesDir(releaseRoot), parsedTag.tag, target.id);
  if (!existsSync(channelDir)) return { found: false as const };

  const prefix = target.platform === 'ios' ? 'pending-symbols-' : 'pending-android-';
  const candidates = readdirSync(channelDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
    .map((entry) => join(channelDir, entry.name))
    .filter((dir) => existsSync(join(dir, 'build-manifest.json')))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);

  for (const dir of candidates) {
    try {
      const manifest = JSON.parse(readFileSync(join(dir, 'build-manifest.json'), 'utf8')) as {
        dryRun?: boolean;
        releaseTag?: string;
        commitSha?: string;
        target?: string;
        localBuildId?: string;
        nativeBuildVersion?: string;
        artifact?: { filename?: string; sha256?: string };
      };
      if (
        manifest.dryRun === true ||
        manifest.releaseTag !== parsedTag.tag ||
        manifest.commitSha?.toLowerCase() !== normalizedSha ||
        manifest.target !== target.id ||
        !manifest.artifact?.filename ||
        !manifest.artifact?.sha256 ||
        !manifest.localBuildId ||
        !manifest.nativeBuildVersion
      ) {
        continue;
      }
      const artifactPath = join(dir, manifest.artifact.filename);
      if (!existsSync(artifactPath) || !statSync(artifactPath).isFile()) continue;
      const liveEvidence = await fileEvidence(artifactPath);
      if (liveEvidence.sha256 !== manifest.artifact.sha256) continue;
      return {
        found: true as const,
        pendingDir: dir,
        buildId: manifest.localBuildId,
        artifactName: manifest.artifact.filename,
        artifactPath,
        nativeBuildVersion: manifest.nativeBuildVersion,
        sha256: liveEvidence.sha256,
      };
    } catch {
      continue;
    }
  }
  return { found: false as const };
}

export async function recoverPendingAndroidBuild({
  pendingDir,
  env = process.env,
  run = defaultRunLocalCommand,
  now = () => new Date(),
}: {
  pendingDir: string;
  env?: NodeJS.ProcessEnv;
  run?: RunLocalCommand;
  now?: () => Date;
}) {
  const resolvedPendingDir = resolve(pendingDir);
  if (!existsSync(resolvedPendingDir) || !statSync(resolvedPendingDir).isDirectory()) {
    throw new Error(`Pending Android build directory does not exist: ${resolvedPendingDir}`);
  }
  if (!basename(resolvedPendingDir).startsWith('pending-android-')) {
    throw new Error(`Expected pending-android-* directory, got ${basename(resolvedPendingDir)}.`);
  }

  const manifestPath = join(resolvedPendingDir, 'build-manifest.json');
  const checksumPath = join(resolvedPendingDir, 'SHA256SUMS');
  const recoveryMetaPath = join(resolvedPendingDir, 'recovery-meta.json');
  if (!existsSync(manifestPath) || !existsSync(checksumPath) || !existsSync(recoveryMetaPath)) {
    throw new Error(
      `Pending Android build directory ${resolvedPendingDir} is missing build-manifest.json, SHA256SUMS, or recovery-meta.json.`,
    );
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    target?: string;
    commitSha?: string;
    localBuildId?: string;
    nativeBuildVersion?: string;
    artifact?: { filename?: string; sha256?: string };
    sentry?: Record<string, unknown>;
    githubRun?: { runId?: string; attempt?: string };
  };
  if (
    !manifest.target ||
    !(manifest.target in RELEASE_TARGETS) ||
    RELEASE_TARGETS[manifest.target as ReleaseTargetId].platform !== 'android' ||
    !manifest.localBuildId ||
    !manifest.nativeBuildVersion ||
    !manifest.commitSha ||
    !manifest.artifact?.filename ||
    !manifest.artifact?.sha256
  ) {
    throw new Error(`Invalid build-manifest.json in ${resolvedPendingDir}.`);
  }

  const target = resolveTargetConfig(manifest.target);
  const pendingArtifactPath = join(resolvedPendingDir, manifest.artifact.filename);
  if (!existsSync(pendingArtifactPath) || !statSync(pendingArtifactPath).isFile()) {
    throw new Error(`Missing pending Android artifact at ${pendingArtifactPath}.`);
  }
  const liveEvidence = await fileEvidence(pendingArtifactPath);
  if (liveEvidence.sha256 !== manifest.artifact.sha256) {
    throw new Error(
      `Pending Android artifact SHA-256 mismatch: expected ${manifest.artifact.sha256}, got ${liveEvidence.sha256}.`,
    );
  }

  const recoveryMeta = JSON.parse(readFileSync(recoveryMetaPath, 'utf8')) as {
    jsUploadTaskName?: string | null;
    retainedWorkdir?: boolean;
  };
  const recoveryWorkdir = join(resolvedPendingDir, 'recovery-workdir');
  const recoveryBuildDir = join(recoveryWorkdir, 'build');
  const recoveryAndroidDir = join(recoveryBuildDir, 'android');
  const gradlewPath = join(recoveryAndroidDir, 'gradlew');
  if (!existsSync(gradlewPath) || !statSync(gradlewPath).isFile()) {
    throw new Error(
      `Missing retained Gradle wrapper at ${gradlewPath}; cannot rerun Sentry uploads without original build outputs.`,
    );
  }

  const releaseSecrets = assertReleaseEnv(env);
  const secretValues = [
    ...Object.values(releaseSecrets),
    env.GH_TOKEN ?? '',
    env.GITHUB_TOKEN ?? '',
    env.GITCODE_TOKEN ?? '',
  ].filter(Boolean);

  const gradleTasks = [
    ':app:uploadSentryProguardMappingsRelease',
    '--rerun',
    ':app:sentryUploadSourceBundleRelease',
    '--rerun',
    ':app:uploadSentryNativeSymbolsForRelease',
    '--rerun',
  ];
  if (
    typeof recoveryMeta.jsUploadTaskName === 'string' &&
    new RegExp(`^${ANDROID_SENTRY_JS_UPLOAD_TASK_RE.source}$`).test(recoveryMeta.jsUploadTaskName)
  ) {
    gradleTasks.push(recoveryMeta.jsUploadTaskName, '--rerun');
  }
  gradleTasks.push('-PreactNativeArchitectures=arm64-v8a', '-Dorg.gradle.jvmargs=-Xmx8192m');

  const recoveryEnv: NodeJS.ProcessEnv = {
    ...env,
    ...releaseSecrets,
    PROFILE: 'production',
    NODE_ENV: 'production',
    EAS_BUILD: '1',
    EAS_BUILD_PROFILE: target.profile,
    EAS_BUILD_WORKINGDIR: recoveryBuildDir,
    APK_UPDATES_ENABLED: target.id === 'android-public' ? 'true' : 'false',
    DOMESTIC_STORES_ENABLED: target.id === 'android-domestic-stores' ? 'true' : 'false',
    ANDROID_COMPRESS_NATIVE_LIBS: target.id === 'android-google-play' ? 'false' : 'true',
    SENTRY_URL: env.SENTRY_URL ?? 'https://sentry.io/',
    SENTRY_ALLOW_FAILURE: 'false',
    SENTRY_DISABLE_AUTO_UPLOAD: 'false',
    SENTRY_DISABLE_NATIVE_DEBUG_UPLOAD: 'false',
    GRADLE_OPTS: env.GRADLE_OPTS ?? DEFAULT_ANDROID_GRADLE_OPTS,
  };

  const result = await run(gradlewPath, gradleTasks, {
    cwd: recoveryAndroidDir,
    env: recoveryEnv,
    streamOutput: true,
    logPrefix: `recover-${target.id}`,
    secrets: secretValues,
  });
  if (result.exitCode !== 0) {
    const detail = sanitizeSecrets(result.stderr || result.stdout, secretValues, recoveryEnv);
    throw new Error(
      `Android Sentry upload recovery exited with ${result.exitCode}${detail ? `: ${detail}` : ''}`,
    );
  }

  rmSync(recoveryWorkdir, { recursive: true, force: true });

  const recoveredAt = now().toISOString();
  const updatedManifest = {
    ...manifest,
    sentry: {
      ...manifest.sentry,
      autoUpload: true,
      verified: true,
      pendingUpload: false,
    },
    recoveredAt,
  };
  const serializedManifest = `${JSON.stringify(updatedManifest, null, 2)}\n`;
  assertNoSecretLeak(serializedManifest, secretValues);
  writeFileSync(manifestPath, serializedManifest);

  const channelDir = dirname(resolvedPendingDir);
  const finalDir = allocateFinalBuildDir(
    channelDir,
    manifest.nativeBuildVersion,
    manifest.commitSha.slice(0, 7),
    manifest.githubRun?.runId ?? 'recovery',
    manifest.githubRun?.attempt ?? '1',
  );
  renameSync(resolvedPendingDir, finalDir);
  writeFileSync(
    join(finalDir, '.complete'),
    `${JSON.stringify({ buildId: manifest.localBuildId, completedAt: recoveredAt }, null, 2)}\n`,
  );
  updateLatestSymlink(channelDir, basename(finalDir));

  return {
    target: target.id,
    buildId: manifest.localBuildId,
    archiveDir: finalDir,
    artifactName: manifest.artifact.filename,
    artifactPath: join(finalDir, manifest.artifact.filename),
    nativeBuildVersion: manifest.nativeBuildVersion,
    sha256: liveEvidence.sha256,
  };
}

export interface EmbeddedUpdateReceipt {
  schemaVersion: 1;
  status: 'uploaded' | 'already-exists' | 'failed' | 'dry-run-verified';
  channel: string;
  platform: 'android' | 'ios';
  artifactSha256: string;
  durationMs: number;
  message: string | null;
  recordedAt: string;
}

export async function uploadEmbeddedBundleFromArchive({
  archiveDir,
  projectDir = process.cwd(),
  easCliPath,
  env = process.env,
  run = defaultRunLocalCommand,
  now = () => new Date(),
  dryRun = false,
}: {
  archiveDir: string;
  projectDir?: string;
  easCliPath?: string;
  env?: NodeJS.ProcessEnv;
  run?: RunLocalCommand;
  now?: () => Date;
  dryRun?: boolean;
}): Promise<{
  status: 'already-uploaded' | 'uploaded' | 'already-exists' | 'dry-run-verified';
  receipt: EmbeddedUpdateReceipt;
}> {
  const resolvedArchiveDir = resolve(archiveDir);
  const manifestPath = join(resolvedArchiveDir, 'build-manifest.json');
  if (!existsSync(manifestPath) || !statSync(manifestPath).isFile()) {
    throw new Error(`Missing build-manifest.json in ${resolvedArchiveDir}`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    dryRun?: boolean;
    platform?: 'android' | 'ios';
    channel?: string;
    artifact?: { filename?: string; sha256?: string };
  };
  if (
    (manifest.platform !== 'android' && manifest.platform !== 'ios') ||
    !manifest.channel ||
    !manifest.artifact?.filename ||
    !manifest.artifact?.sha256
  ) {
    throw new Error(`Invalid build-manifest.json in ${resolvedArchiveDir}`);
  }
  if (!dryRun && manifest.dryRun === true) {
    throw new Error(
      `Refusing to upload embedded bundle from a dry-run archive: ${resolvedArchiveDir}`,
    );
  }

  const receiptPath = join(resolvedArchiveDir, 'embedded-update-receipt.json');
  if (!dryRun && existsSync(receiptPath)) {
    try {
      const existing = JSON.parse(
        readFileSync(receiptPath, 'utf8'),
      ) as Partial<EmbeddedUpdateReceipt>;
      if (
        (existing.status === 'uploaded' || existing.status === 'already-exists') &&
        existing.artifactSha256 === manifest.artifact.sha256 &&
        existing.channel === manifest.channel
      ) {
        return {
          status: 'already-uploaded',
          receipt: existing as EmbeddedUpdateReceipt,
        };
      }
    } catch {
      // Rewrite corrupt receipt below.
    }
  }

  const artifactPath = join(resolvedArchiveDir, manifest.artifact.filename);
  if (!existsSync(artifactPath) || !statSync(artifactPath).isFile()) {
    throw new Error(`Missing archived binary at ${artifactPath}`);
  }
  const liveEvidence = await fileEvidence(artifactPath);
  if (liveEvidence.sha256 !== manifest.artifact.sha256) {
    throw new Error(
      `Archived binary SHA-256 mismatch: expected ${manifest.artifact.sha256}, got ${liveEvidence.sha256}.`,
    );
  }

  const secrets = [env.EXPO_TOKEN ?? ''].filter(Boolean);
  const resolvedEasCli = dryRun
    ? ''
    : (easCliPath ?? resolveProjectBinaries(resolve(projectDir)).easCliPath);
  const listResult = await runChecked(run, 'unzip', ['-Z1', artifactPath], { env, secrets });
  const entries = listResult.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const bundleEntry = entries.find((entry) =>
    manifest.platform === 'ios'
      ? entry.endsWith('/main.jsbundle')
      : entry.endsWith('assets/index.android.bundle'),
  );
  const manifestEntry = entries.find((entry) =>
    manifest.platform === 'ios'
      ? entry.includes('EXUpdates.bundle/app.manifest')
      : entry.endsWith('assets/app.manifest'),
  );
  if (!bundleEntry || !manifestEntry) {
    throw new Error(
      `Could not find embedded JS bundle or app.manifest inside ${manifest.artifact.filename}.`,
    );
  }

  const scratchDir = mkdtempSync(join(tmpdir(), 'cherry-embedded-upload-'));
  const startedAtMs = now().getTime();
  try {
    await runChecked(
      run,
      'unzip',
      ['-q', '-o', '-j', artifactPath, bundleEntry, '-d', scratchDir],
      {
        env,
        secrets,
      },
    );
    await runChecked(
      run,
      'unzip',
      ['-q', '-o', '-j', artifactPath, manifestEntry, '-d', scratchDir],
      { env, secrets },
    );

    const bundlePath = join(
      scratchDir,
      manifest.platform === 'ios' ? 'main.jsbundle' : 'index.android.bundle',
    );
    const extractedManifestPath = join(scratchDir, 'app.manifest');
    if (!existsSync(bundlePath) || !existsSync(extractedManifestPath)) {
      throw new Error(`Failed to extract embedded bundle or manifest from ${artifactPath}`);
    }
    const bundleBytes = statSync(bundlePath).size;
    const manifestBytes = statSync(extractedManifestPath).size;
    if (bundleBytes <= 0 || manifestBytes <= 0) {
      throw new Error(`Extracted embedded bundle or app.manifest is empty in ${artifactPath}`);
    }
    let parsedEmbeddedManifest: unknown;
    try {
      parsedEmbeddedManifest = JSON.parse(readFileSync(extractedManifestPath, 'utf8'));
    } catch {
      throw new Error(`Extracted embedded app.manifest is not valid JSON in ${artifactPath}`);
    }
    if (!parsedEmbeddedManifest || typeof parsedEmbeddedManifest !== 'object') {
      throw new Error(`Extracted embedded app.manifest is not a JSON object in ${artifactPath}`);
    }

    if (dryRun) {
      const durationMs = Math.max(0, now().getTime() - startedAtMs);
      const receipt: EmbeddedUpdateReceipt = {
        schemaVersion: 1,
        status: 'dry-run-verified',
        channel: manifest.channel,
        platform: manifest.platform,
        artifactSha256: liveEvidence.sha256,
        durationMs,
        message: `Verified extractable embedded JS bundle (${bundleBytes} bytes) and app.manifest (${manifestBytes} bytes) without uploading to EAS`,
        recordedAt: now().toISOString(),
      };
      return { status: 'dry-run-verified', receipt };
    }

    const uploadResult = await run(
      process.execPath,
      [
        resolvedEasCli,
        'update:embedded:upload',
        '--platform',
        manifest.platform,
        '--bundle',
        bundlePath,
        '--manifest',
        extractedManifestPath,
        '--channel',
        manifest.channel,
        '--non-interactive',
      ],
      {
        cwd: resolve(projectDir),
        env,
        streamOutput: true,
        logPrefix: `embedded-${manifest.channel}`,
        secrets,
      },
    );
    const durationMs = Math.max(0, now().getTime() - startedAtMs);
    const combinedOutput = `${uploadResult.stdout}\n${uploadResult.stderr}`;
    const alreadyExists = uploadResult.exitCode !== 0 && /already registered/i.test(combinedOutput);

    if (uploadResult.exitCode !== 0 && !alreadyExists) {
      const failedReceipt: EmbeddedUpdateReceipt = {
        schemaVersion: 1,
        status: 'failed',
        channel: manifest.channel,
        platform: manifest.platform,
        artifactSha256: liveEvidence.sha256,
        durationMs,
        message: sanitizeDiagnostic(uploadResult.stderr || uploadResult.stdout, env, secrets),
        recordedAt: now().toISOString(),
      };
      writeFileSync(receiptPath, `${JSON.stringify(failedReceipt, null, 2)}\n`);
      throw new Error(
        `eas update:embedded:upload (${manifest.channel}) exited with ${uploadResult.exitCode}: ${failedReceipt.message}`,
      );
    }

    const finalStatus: 'uploaded' | 'already-exists' = alreadyExists
      ? 'already-exists'
      : 'uploaded';
    const receipt: EmbeddedUpdateReceipt = {
      schemaVersion: 1,
      status: finalStatus,
      channel: manifest.channel,
      platform: manifest.platform,
      artifactSha256: liveEvidence.sha256,
      durationMs,
      message: alreadyExists ? 'Embedded update ID already registered on EAS' : null,
      recordedAt: now().toISOString(),
    };
    writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
    return { status: finalStatus, receipt };
  } finally {
    rmSync(scratchDir, { recursive: true, force: true });
  }
}

export async function verifyArchivedIpa({
  ipaPath,
  expectedSha256,
  symbolsDir,
}: {
  ipaPath: string;
  expectedSha256: string;
  symbolsDir?: string;
}): Promise<{ ipaPath: string; sha256: string; size: number }> {
  const resolvedIpa = resolve(ipaPath);
  if (!existsSync(resolvedIpa) || !statSync(resolvedIpa).isFile()) {
    throw new Error(`Archived IPA does not exist: ${resolvedIpa}`);
  }
  const normalizedExpected = expectedSha256.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedExpected)) {
    throw new Error(`Invalid expected IPA SHA-256: ${expectedSha256}`);
  }
  const liveEvidence = await fileEvidence(resolvedIpa);
  if (liveEvidence.sha256 !== normalizedExpected) {
    throw new Error(
      `Archived IPA SHA-256 mismatch: expected ${normalizedExpected}, got ${liveEvidence.sha256}.`,
    );
  }

  if (symbolsDir?.trim()) {
    const resolvedSymbols = resolve(symbolsDir);
    const pointerPath = join(resolvedSymbols, 'package.complete');
    if (!existsSync(pointerPath) || !statSync(pointerPath).isFile()) {
      throw new Error(`Missing iOS symbol completion pointer at ${pointerPath}`);
    }
    const pointer = JSON.parse(readFileSync(pointerPath, 'utf8')) as { directory?: string };
    if (!pointer.directory || !/^[A-Za-z0-9-]+$/.test(pointer.directory)) {
      throw new Error(`Invalid iOS symbol completion pointer directory in ${pointerPath}`);
    }
    const manifestPath = join(resolvedSymbols, pointer.directory, 'manifest.json');
    if (existsSync(manifestPath)) {
      const symbolManifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        ipa?: { sha256?: string };
      };
      if (
        typeof symbolManifest.ipa?.sha256 === 'string' &&
        symbolManifest.ipa.sha256.toLowerCase() !== liveEvidence.sha256
      ) {
        throw new Error(
          `iOS symbol manifest IPA SHA-256 (${symbolManifest.ipa.sha256}) does not match archived IPA (${liveEvidence.sha256}).`,
        );
      }
    }
  }

  return {
    ipaPath: resolvedIpa,
    sha256: liveEvidence.sha256,
    size: liveEvidence.size,
  };
}

export async function recoverPendingIosBuild({
  pendingDir,
  verifySymbols = verifyIosSymbolPackage,
  now = () => new Date(),
}: {
  pendingDir: string;
  verifySymbols?: typeof verifyIosSymbolPackage;
  now?: () => Date;
}) {
  const resolvedPendingDir = resolve(pendingDir);
  if (!existsSync(resolvedPendingDir) || !statSync(resolvedPendingDir).isDirectory()) {
    throw new Error(`Pending iOS build directory does not exist: ${resolvedPendingDir}`);
  }
  if (!basename(resolvedPendingDir).startsWith('pending-symbols-')) {
    throw new Error(`Expected pending-symbols-* directory, got ${basename(resolvedPendingDir)}.`);
  }
  const manifestPath = join(resolvedPendingDir, 'build-manifest.json');
  const checksumPath = join(resolvedPendingDir, 'SHA256SUMS');
  const symbolsDir = join(resolvedPendingDir, 'ios-symbols');
  if (!existsSync(manifestPath) || !existsSync(checksumPath) || !existsSync(symbolsDir)) {
    throw new Error(
      `Pending iOS build directory ${resolvedPendingDir} is missing build-manifest.json, SHA256SUMS, or ios-symbols.`,
    );
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    target?: string;
    commitSha?: string;
    localBuildId?: string;
    nativeBuildVersion?: string;
    artifact?: { filename?: string; sha256?: string };
    sentry?: Record<string, unknown>;
    githubRun?: { runId?: string; attempt?: string };
  };
  if (
    manifest.target !== 'ios-production' ||
    !manifest.localBuildId ||
    !manifest.nativeBuildVersion ||
    !manifest.commitSha ||
    !manifest.artifact?.filename ||
    !manifest.artifact?.sha256
  ) {
    throw new Error(`Invalid build-manifest.json in ${resolvedPendingDir}.`);
  }

  const pendingArtifactPath = join(resolvedPendingDir, manifest.artifact.filename);
  if (!existsSync(pendingArtifactPath) || !statSync(pendingArtifactPath).isFile()) {
    throw new Error(`Missing pending IPA at ${pendingArtifactPath}.`);
  }
  const liveEvidence = await fileEvidence(pendingArtifactPath);
  if (liveEvidence.sha256 !== manifest.artifact.sha256) {
    throw new Error(
      `Pending IPA SHA-256 mismatch: expected ${manifest.artifact.sha256}, got ${liveEvidence.sha256}.`,
    );
  }

  const symbolVerification = await verifySymbols({
    archivePath: symbolsDir,
    buildId: manifest.localBuildId,
    retryUpload: true,
  });

  // Promote ios-symbols from upload.pending (attempt-*) to package.complete (package-*) so submit-ios passes normal verification.
  const packageCompletePath = join(symbolsDir, 'package.complete');
  if (!existsSync(packageCompletePath)) {
    const pendingPointerPath = join(symbolsDir, 'upload.pending');
    if (!existsSync(pendingPointerPath)) {
      throw new Error(`Missing upload.pending and package.complete in ${symbolsDir}.`);
    }
    const pendingPointer = JSON.parse(readFileSync(pendingPointerPath, 'utf8')) as {
      directory?: string;
    };
    if (!pendingPointer.directory || !/^attempt-[A-Za-z0-9]+$/.test(pendingPointer.directory)) {
      throw new Error(`Invalid upload.pending directory pointer in ${pendingPointerPath}.`);
    }
    const attemptDir = join(symbolsDir, pendingPointer.directory);
    for (const requiredFile of [
      'dsyms.zip',
      'archive-info.plist',
      'manifest.json',
      'verification.json',
    ]) {
      if (!existsSync(join(attemptDir, requiredFile))) {
        throw new Error(`Missing ${requiredFile} in pending symbol attempt ${attemptDir}.`);
      }
    }

    const packageDirName = `package-${randomBytes(4).toString('hex')}`;
    const packageDir = join(symbolsDir, packageDirName);
    mkdirSync(packageDir, { recursive: true });
    for (const name of ['dsyms.zip', 'archive-info.plist', 'manifest.json']) {
      copyFileSync(join(attemptDir, name), join(packageDir, name));
    }

    const symbolManifestSha256 = (await fileEvidence(join(packageDir, 'manifest.json'))).sha256;
    const existingReceipt = JSON.parse(
      readFileSync(join(attemptDir, 'verification.json'), 'utf8'),
    ) as Record<string, unknown>;
    const repairedRecords = (symbolVerification as { repairedRecords?: unknown }).repairedRecords;
    const updatedReceipt = {
      ...existingReceipt,
      manifestSha256: symbolManifestSha256,
      preflight: { status: 'passed' },
      upload: { status: 'passed' },
      remoteVerification: { status: 'passed' },
      failure: null,
      records: Array.isArray(repairedRecords) ? repairedRecords : existingReceipt.records,
    };
    writeFileSync(
      join(packageDir, 'verification.json'),
      `${JSON.stringify(updatedReceipt, null, 2)}\n`,
    );
    writeFileSync(
      packageCompletePath,
      `${JSON.stringify({ directory: packageDirName }, null, 2)}\n`,
    );
    rmSync(pendingPointerPath, { force: true });
    rmSync(attemptDir, { recursive: true, force: true });
  }

  writeFileSync(
    join(resolvedPendingDir, 'ios-symbol-verification.json'),
    `${JSON.stringify(symbolVerification, null, 2)}\n`,
  );
  const updatedManifest = {
    ...manifest,
    sentry: {
      ...manifest.sentry,
      autoUpload: true,
      verified: true,
      symbolPackageComplete: true,
      pendingUpload: false,
    },
  };
  writeFileSync(manifestPath, `${JSON.stringify(updatedManifest, null, 2)}\n`);

  const channelDir = dirname(resolvedPendingDir);
  const finalDir = allocateFinalBuildDir(
    channelDir,
    manifest.nativeBuildVersion,
    manifest.commitSha.slice(0, 7),
    manifest.githubRun?.runId ?? 'recovery',
    manifest.githubRun?.attempt ?? '1',
  );
  renameSync(resolvedPendingDir, finalDir);
  writeFileSync(
    join(finalDir, '.complete'),
    `${JSON.stringify({ buildId: manifest.localBuildId, completedAt: now().toISOString() }, null, 2)}\n`,
  );
  updateLatestSymlink(channelDir, basename(finalDir));

  return {
    buildId: manifest.localBuildId,
    archiveDir: finalDir,
    artifactName: manifest.artifact.filename,
    artifactPath: join(finalDir, manifest.artifact.filename),
    symbolsDir: join(finalDir, 'ios-symbols'),
    nativeBuildVersion: manifest.nativeBuildVersion,
    sha256: liveEvidence.sha256,
    symbolVerification,
  };
}

export type BatchTargetOutcome =
  | {
      target: ReleaseTargetId;
      status: 'built' | 'reused';
      buildId: string;
      archiveDir: string;
      artifactName: string;
      artifactPath: string;
      symbolsDir: string;
      nativeBuildVersion: string;
      sha256: string;
      timings?: BuildTargetTimings;
      gradleProfile?: GradleProfileSummary | null;
    }
  | {
      target: ReleaseTargetId;
      status: 'failed';
      error: string;
      pendingDir?: string;
    }
  | {
      target: ReleaseTargetId;
      status: 'skipped';
    };

export interface RunLocalReleaseBatchOptions extends ReleaseBuildTools {
  tag: string;
  commitSha: string;
  runId: string;
  attempt: string;
  projectDir?: string;
  releaseRoot?: string;
  env?: NodeJS.ProcessEnv;
  run?: RunLocalCommand;
  statfs?: (path: string) => { bavail: number | bigint; bsize: number | bigint };
  verifySymbols?: typeof verifyIosSymbolPackage;
  now?: () => Date;
  easCliPath?: string;
  localPluginPath?: string;
  keepStable?: number;
  keepPrerelease?: number;
  includeGooglePlay?: boolean;
  includeDomesticStores?: boolean;
  reuseExisting?: boolean;
  verifyGitHead?: boolean;
  dryRun?: boolean;
  skipSentryUpload?: boolean;
}

export async function runLocalReleaseBatch(options: RunLocalReleaseBatchOptions): Promise<{
  tag: string;
  commitSha: string;
  overallOk: boolean;
  targets: Record<ReleaseTargetId, BatchTargetOutcome>;
  pruned: string[];
}> {
  const dryRun = options.dryRun === true;
  const skipSentryUpload = options.skipSentryUpload ?? dryRun;
  if (skipSentryUpload && !dryRun) {
    throw new Error('skipSentryUpload is only allowed when dryRun is true.');
  }
  const parsedTag = parseReleaseTag(options.tag);
  if (!SHA_RE.test(options.commitSha)) {
    throw new Error(`Invalid commit SHA: ${options.commitSha}`);
  }
  const commitSha = options.commitSha.toLowerCase();
  const projectDir = resolve(options.projectDir ?? process.cwd());
  const baseEnv = options.env ?? process.env;
  const run = options.run ?? defaultRunLocalCommand;
  const now = options.now ?? (() => new Date());

  const { version: appVersion } = readAppIdentifiers(projectDir);
  if (parsedTag.baseVersion !== appVersion) {
    throw new Error(
      `Release tag ${parsedTag.tag} base version (${parsedTag.baseVersion}) does not match app.json expo.version (${appVersion}).`,
    );
  }

  const releaseSecrets = assertReleaseEnv(baseEnv, { skipSentryUpload });
  const secretValues = [
    ...Object.values(releaseSecrets).filter((value): value is string => Boolean(value)),
    baseEnv.SENTRY_AUTH_TOKEN ?? '',
    baseEnv.GH_TOKEN ?? '',
    baseEnv.GITHUB_TOKEN ?? '',
    baseEnv.GITCODE_TOKEN ?? '',
  ].filter(Boolean);

  if (options.verifyGitHead !== false && existsSync(join(projectDir, '.git'))) {
    await verifyGitWorkspaceMatchesCommit({
      projectDir,
      expectedSha: commitSha,
      env: baseEnv,
      run,
      secrets: secretValues,
    });
  }

  if (dryRun && !options.releaseRoot?.trim()) {
    throw new Error(
      'Dry-run builds require an explicit isolated --root directory outside the production release archive.',
    );
  }
  const releaseRoot = resolveReleaseRoot(baseEnv, options.releaseRoot);
  if (dryRun) {
    assertIsolatedDryRunRoot(releaseRoot, baseEnv);
  }
  const workdirsRoot = join(releaseRoot, '_workdirs');
  mkdirSync(workdirsRoot, { recursive: true, mode: 0o700 });
  chmodSync(workdirsRoot, 0o700);
  cleanupStaleWorkdirs(workdirsRoot, now().getTime());

  const includeGooglePlay = options.includeGooglePlay ?? !parsedTag.isPrerelease;
  const includeDomesticStores = options.includeDomesticStores ?? false;
  const androidTargets: ReleaseTargetId[] = [
    'android-public',
    ...(includeGooglePlay ? (['android-google-play'] as const) : []),
    ...(includeDomesticStores ? (['android-domestic-stores'] as const) : []),
  ];
  const iosTargets: ReleaseTargetId[] = ['ios-production'];
  const requestedTargets: ReleaseTargetId[] = [...androidTargets, ...iosTargets];

  const reused = new Map<
    ReleaseTargetId,
    Extract<Awaited<ReturnType<typeof findCompleteBuild>>, { found: true }>
  >();
  if (!dryRun && options.reuseExisting !== false) {
    for (const targetId of requestedTargets) {
      const existing = await findCompleteBuild({
        target: targetId,
        tag: parsedTag.tag,
        commitSha,
        releaseRoot,
      });
      if (existing.found) {
        reused.set(targetId, existing);
      }
    }
  }

  const androidNeedsBuild = androidTargets.some((id) => !reused.has(id));
  const iosNeedsBuild = iosTargets.some((id) => !reused.has(id));
  if (androidNeedsBuild || iosNeedsBuild) {
    const requiredGb =
      (androidNeedsBuild ? RELEASE_TARGETS['android-public'].minFreeDiskGb : 0) +
      (iosNeedsBuild ? RELEASE_TARGETS['ios-production'].minFreeDiskGb : 0);
    assertDiskSpace(releaseRoot, requiredGb, options.statfs);
  }

  const isolateGitRepo = androidNeedsBuild && iosNeedsBuild;

  const targets: Record<ReleaseTargetId, BatchTargetOutcome> = {
    'android-public': { target: 'android-public', status: 'skipped' },
    'android-google-play': { target: 'android-google-play', status: 'skipped' },
    'android-domestic-stores': { target: 'android-domestic-stores', status: 'skipped' },
    'ios-production': { target: 'ios-production', status: 'skipped' },
  };

  const executeTarget = async (targetId: ReleaseTargetId) => {
    const existing = reused.get(targetId);
    if (existing) {
      targets[targetId] = {
        target: targetId,
        status: 'reused',
        buildId: existing.buildId,
        archiveDir: existing.archiveDir,
        artifactName: existing.artifactName,
        artifactPath: existing.artifactPath,
        symbolsDir: existing.symbolsDir,
        nativeBuildVersion: existing.nativeBuildVersion,
        sha256: existing.sha256,
      };
      return;
    }

    try {
      const built = await runLocalReleaseBuild({
        target: targetId,
        tag: parsedTag.tag,
        commitSha,
        runId: options.runId,
        attempt: options.attempt,
        projectDir,
        releaseRoot,
        env: baseEnv,
        run,
        statfs: options.statfs,
        verifySymbols: options.verifySymbols,
        inspectDsym: options.inspectDsym,
        resolveSentryCliBin: options.resolveSentryCliBin,
        detectXcodeVersion: options.detectXcodeVersion,
        now,
        easCliPath: options.easCliPath,
        localPluginPath: options.localPluginPath,
        skipPrune: true,
        logPrefix: targetId,
        isolateGitRepo: isolateGitRepo && targetId === 'ios-production',
        verifyGitHead: false,
        skipStaleWorkdirCleanup: true,
        dryRun,
        skipSentryUpload,
      });
      targets[targetId] = {
        target: targetId,
        status: 'built',
        buildId: built.buildId,
        archiveDir: built.archiveDir,
        artifactName: built.artifactName,
        artifactPath: built.artifactPath,
        symbolsDir: built.symbolsDir,
        nativeBuildVersion: built.nativeBuildVersion,
        sha256: built.sha256,
        timings: built.timings,
        gradleProfile: built.gradleProfile,
      };
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : String(error);
      targets[targetId] = {
        target: targetId,
        status: 'failed',
        error: sanitizeSecrets(rawMessage, secretValues, baseEnv),
        ...(error instanceof PendingRecoveryError ? { pendingDir: error.pendingDir } : {}),
      };
    }
  };

  // Run Android targets sequentially so auto-incremented versionCodes never race, while iOS builds in parallel.
  const runAndroidLane = async () => {
    for (const targetId of androidTargets) {
      await executeTarget(targetId);
    }
  };
  const runIosLane = async () => {
    for (const targetId of iosTargets) {
      await executeTarget(targetId);
    }
  };

  await Promise.all([runAndroidLane(), runIosLane()]);

  const hasAnyReady = requestedTargets.some(
    (id) => targets[id].status === 'built' || targets[id].status === 'reused',
  );
  const pruneResult =
    hasAnyReady && !dryRun
      ? pruneReleases({
          releaseRoot,
          keepStable: options.keepStable ?? 5,
          keepPrerelease: options.keepPrerelease ?? 1,
          activeVersion: parsedTag.tag,
        })
      : { kept: [], removed: [] };

  const overallOk = requestedTargets.every(
    (id) => targets[id].status === 'built' || targets[id].status === 'reused',
  );

  return {
    tag: parsedTag.tag,
    commitSha,
    overallOk,
    targets,
    pruned: pruneResult.removed,
  };
}

const BATCH_OUTPUT_TARGETS: readonly ReleaseTargetId[] = [
  'android-public',
  'android-google-play',
  'ios-production',
];

function formatBatchOutputs(
  overallOk: boolean,
  targets: Record<ReleaseTargetId, BatchTargetOutcome>,
): Record<string, string> {
  const outputs: Record<string, string> = {
    overall_ok: overallOk ? 'true' : 'false',
  };
  for (const targetId of BATCH_OUTPUT_TARGETS) {
    const prefix = targetId.replace(/-/g, '_');
    const outcome = targets[targetId];
    const isReady = outcome.status === 'built' || outcome.status === 'reused';
    outputs[`${prefix}_ready`] = isReady ? 'true' : 'false';
    outputs[`${prefix}_status`] = outcome.status;
    outputs[`${prefix}_build_id`] = isReady ? outcome.buildId : '';
    outputs[`${prefix}_archive_dir`] = isReady ? outcome.archiveDir : '';
    outputs[`${prefix}_artifact_name`] = isReady ? outcome.artifactName : '';
    outputs[`${prefix}_artifact_path`] = isReady ? outcome.artifactPath : '';
    outputs[`${prefix}_native_build_version`] = isReady ? outcome.nativeBuildVersion : '';
    outputs[`${prefix}_sha256`] = isReady ? outcome.sha256 : '';
    outputs[`${prefix}_pending_dir`] =
      outcome.status === 'failed' ? (outcome.pendingDir ?? '') : '';
    if (targetId === 'ios-production') {
      outputs[`${prefix}_symbols_dir`] = isReady ? outcome.symbolsDir : '';
    }
  }
  return outputs;
}

function formatBatchSummary(
  tag: string,
  targets: Record<ReleaseTargetId, BatchTargetOutcome>,
  { dryRun = false }: { dryRun?: boolean } = {},
): string {
  const lines: string[] = [
    dryRun ? `### Native Build Dry-Run Summary (${tag})` : `### Native Build Summary (${tag})`,
    '',
    '| Target | Status | Native Build | Duration | SHA-256 | Archive |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  const failures: string[] = [];
  const gradleSections: string[] = [];

  for (const targetId of BATCH_OUTPUT_TARGETS) {
    const outcome = targets[targetId];
    if (outcome.status === 'built' || outcome.status === 'reused') {
      const duration = outcome.timings ? formatDuration(outcome.timings.totalMs) : 'reused';
      lines.push(
        `| \`${targetId}\` | ${outcome.status} | \`${outcome.nativeBuildVersion}\` | ${duration} | \`${outcome.sha256}\` | \`${outcome.archiveDir}\` |`,
      );
      if (outcome.gradleProfile) {
        gradleSections.push(formatGradleProfileMarkdown(targetId, outcome.gradleProfile));
      }
      if (
        outcome.timings?.isolateCloneMs ||
        outcome.timings?.stageTimingsMs ||
        outcome.timings?.nativeCompilerCache
      ) {
        const parts: string[] = [];
        if (outcome.timings.nativeCompilerCache) {
          parts.push(formatCacheSummary(outcome.timings));
        }
        if (outcome.timings.isolateCloneMs) {
          parts.push(`isolateClone=${formatDuration(outcome.timings.isolateCloneMs)}`);
        }
        if (outcome.timings.stageTimingsMs) {
          for (const [key, ms] of Object.entries(outcome.timings.stageTimingsMs)) {
            parts.push(`${key}=${formatDuration(ms)}`);
          }
        }
        if (parts.length > 0) {
          gradleSections.push(`- \`${targetId}\` stages: ${parts.join(', ')}\n`);
        }
      }
    } else if (outcome.status === 'failed') {
      lines.push(
        `| \`${targetId}\` | failed | — | — | — | ${outcome.pendingDir ? `\`${outcome.pendingDir}\`` : '—'} |`,
      );
      failures.push(`- \`${targetId}\`: ${outcome.error}`);
    } else {
      lines.push(`| \`${targetId}\` | skipped | — | — | — | — |`);
    }
  }

  const playOutcome = targets['android-google-play'];
  if (!dryRun && (playOutcome.status === 'built' || playOutcome.status === 'reused')) {
    lines.push(
      '',
      '### Google Play AAB',
      '',
      `\`submit-google-play\` uploads the archived AAB directly from Mac Studio to Google Play as a production draft. Signed AAB and \`SHA256SUMS\` remain archived at: \`${playOutcome.archiveDir}\``,
      'On the maintainer workstation, use the matching version code in Play Console to complete the draft and send it for review.',
    );
  }

  if (gradleSections.length > 0) {
    lines.push('', ...gradleSections);
  }

  if (failures.length > 0) {
    lines.push('', '### Build Failures', '', ...failures);
  }

  return `${lines.join('\n')}\n`;
}

function optionalCliPath(value: string | undefined, label: string): string | undefined {
  return value === undefined ? undefined : requireCliPath(value, label);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'build') {
    const { values } = parseArgs({
      args: rest,
      options: {
        target: { type: 'string' },
        tag: { type: 'string' },
        commit: { type: 'string' },
        'run-id': { type: 'string' },
        attempt: { type: 'string' },
        root: { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        'with-sentry-upload': { type: 'boolean', default: false },
        'github-output': { type: 'string' },
        summary: { type: 'string' },
      },
      strict: true,
    });
    const outputPath =
      values['github-output'] === undefined
        ? undefined
        : requireCliPath(values['github-output'], '--github-output');
    const summaryPath =
      values.summary === undefined ? undefined : requireCliPath(values.summary, '--summary');
    if (!values.target || !values.tag || !values.commit) {
      throw new Error('Missing required flags: --target, --tag, --commit.');
    }
    if (values['with-sentry-upload'] && !values['dry-run']) {
      throw new Error('--with-sentry-upload is only valid together with --dry-run.');
    }
    const result = await runLocalReleaseBuild({
      target: resolveTargetConfig(values.target).id,
      tag: values.tag,
      commitSha: values.commit,
      runId: requireSafeId(values['run-id'] ?? 'manual', '--run-id'),
      attempt: requireSafeId(values.attempt ?? '1', '--attempt'),
      releaseRoot: values.root === undefined ? undefined : validateCliPath(values.root, '--root'),
      dryRun: values['dry-run'],
      skipSentryUpload: values['dry-run'] ? !values['with-sentry-upload'] : false,
    });
    if (outputPath) {
      writeGitHubOutputs(outputPath, {
        build_id: result.buildId,
        archive_dir: result.archiveDir,
        artifact_name: result.artifactName,
        artifact_path: result.artifactPath,
        symbols_dir: result.symbolsDir,
        native_build_version: result.nativeBuildVersion,
        sha256: result.sha256,
      });
    }
    if (summaryPath) {
      appendFileSync(
        summaryPath,
        `- \`${result.target}\` build \`${result.buildId}\` (native \`${result.nativeBuildVersion}\`, ${formatDuration(result.timings.totalMs)}, ${formatCacheSummary(result.timings)}) archived to \`${result.archiveDir}\`\n`,
      );
      if (result.gradleProfile) {
        appendFileSync(
          summaryPath,
          `\n${formatGradleProfileMarkdown(result.target, result.gradleProfile)}`,
        );
      }
    }
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'build-all') {
    const { values } = parseArgs({
      args: rest,
      options: {
        tag: { type: 'string' },
        commit: { type: 'string' },
        'run-id': { type: 'string' },
        attempt: { type: 'string' },
        root: { type: 'string' },
        'google-play': { type: 'string', default: 'auto' },
        'no-reuse': { type: 'boolean', default: false },
        'allow-partial-failure': { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        'with-sentry-upload': { type: 'boolean', default: false },
        'github-output': { type: 'string' },
        summary: { type: 'string' },
      },
      strict: true,
    });
    const outputPath =
      values['github-output'] === undefined
        ? undefined
        : requireCliPath(values['github-output'], '--github-output');
    const summaryPath =
      values.summary === undefined ? undefined : requireCliPath(values.summary, '--summary');
    if (!values.tag || !values.commit) {
      throw new Error('Missing required flags: --tag, --commit.');
    }
    if (values['with-sentry-upload'] && !values['dry-run']) {
      throw new Error('--with-sentry-upload is only valid together with --dry-run.');
    }
    const googlePlayMode = values['google-play'] ?? 'auto';
    if (googlePlayMode !== 'auto' && googlePlayMode !== 'true' && googlePlayMode !== 'false') {
      throw new Error(`Invalid --google-play value: ${googlePlayMode}. Expected auto|true|false.`);
    }
    const result = await runLocalReleaseBatch({
      tag: values.tag,
      commitSha: values.commit,
      runId: requireSafeId(values['run-id'] ?? 'manual', '--run-id'),
      attempt: requireSafeId(values.attempt ?? '1', '--attempt'),
      releaseRoot: values.root === undefined ? undefined : validateCliPath(values.root, '--root'),
      includeGooglePlay: googlePlayMode === 'auto' ? undefined : googlePlayMode === 'true',
      reuseExisting: !values['no-reuse'],
      dryRun: values['dry-run'],
      skipSentryUpload: values['dry-run'] ? !values['with-sentry-upload'] : false,
    });
    if (outputPath) {
      writeGitHubOutputs(outputPath, formatBatchOutputs(result.overallOk, result.targets));
    }
    if (summaryPath) {
      appendFileSync(
        summaryPath,
        formatBatchSummary(result.tag, result.targets, { dryRun: values['dry-run'] }),
      );
    }
    console.log(JSON.stringify(result, null, 2));
    if (!result.overallOk && !values['allow-partial-failure']) {
      process.exitCode = 1;
    }
    return;
  }

  if (command === 'find-complete') {
    const { values } = parseArgs({
      args: rest,
      options: {
        target: { type: 'string' },
        tag: { type: 'string' },
        commit: { type: 'string' },
        root: { type: 'string' },
        'github-output': { type: 'string' },
      },
      strict: true,
    });
    const outputPath =
      values['github-output'] === undefined
        ? undefined
        : requireCliPath(values['github-output'], '--github-output');
    if (!values.target || !values.tag || !values.commit) {
      throw new Error('Missing required flags: --target, --tag, --commit.');
    }
    const releaseRoot = resolveReleaseRoot(
      process.env,
      values.root === undefined ? undefined : validateCliPath(values.root, '--root'),
    );
    const result = await findCompleteBuild({
      target: resolveTargetConfig(values.target).id,
      tag: values.tag,
      commitSha: values.commit,
      releaseRoot,
    });
    if (outputPath) {
      writeGitHubOutputs(
        outputPath,
        result.found
          ? {
              found: 'true',
              build_id: result.buildId,
              archive_dir: result.archiveDir,
              artifact_name: result.artifactName,
              artifact_path: result.artifactPath,
              symbols_dir: result.symbolsDir,
              native_build_version: result.nativeBuildVersion,
              sha256: result.sha256,
            }
          : { found: 'false' },
      );
    }
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'check-submit') {
    const { values } = parseArgs({
      args: rest,
      options: {
        'build-dir': { type: 'string' },
        'build-id': { type: 'string' },
        'github-output': { type: 'string' },
      },
      strict: true,
    });
    const outputPath =
      values['github-output'] === undefined
        ? undefined
        : requireCliPath(values['github-output'], '--github-output');
    if (!values['build-dir']) {
      throw new Error('Usage: check-submit --build-dir <dir> [--build-id <id>]');
    }
    const receipt = readSubmitReceipt(requireCliPath(values['build-dir'], '--build-dir'));
    const alreadySubmitted =
      receipt?.status === 'succeeded' &&
      (!values['build-id'] || receipt.buildId === values['build-id']);
    if (outputPath) {
      writeGitHubOutputs(outputPath, {
        already_submitted: alreadySubmitted ? 'true' : 'false',
        receipt_status: receipt?.status ?? '',
        delivery_id: receipt?.deliveryId ?? '',
        submission_id: receipt?.submissionId ?? '',
      });
    }
    console.log(JSON.stringify(sanitizeReleaseResult({ alreadySubmitted, receipt }), null, 2));
    return;
  }

  if (command === 'record-submit') {
    const { values } = parseArgs({
      args: rest,
      options: {
        'build-dir': { type: 'string' },
        'build-id': { type: 'string' },
        status: { type: 'string' },
        'delivery-id': { type: 'string' },
        'submission-id': { type: 'string' },
        message: { type: 'string' },
      },
      strict: true,
    });
    if (
      !values['build-dir'] ||
      (values.status !== 'submitted' && values.status !== 'succeeded' && values.status !== 'failed')
    ) {
      throw new Error(
        'Usage: record-submit --build-dir <dir> --status <submitted|succeeded|failed> [--delivery-id <id>] [--submission-id <uuid>]',
      );
    }
    const receipt = recordSubmitReceipt({
      buildDir: requireCliPath(values['build-dir'], '--build-dir'),
      buildId:
        values['build-id'] === undefined
          ? undefined
          : requireSafeId(values['build-id'], '--build-id'),
      status: values.status,
      deliveryId: values['delivery-id'],
      submissionId: values['submission-id'],
      message: values.message,
    });
    console.log(JSON.stringify(receipt, null, 2));
    return;
  }

  if (command === 'submit-store') {
    const { values } = parseArgs({
      args: rest,
      options: {
        'build-dir': { type: 'string' },
        'build-id': { type: 'string' },
        platform: { type: 'string' },
        profile: { type: 'string' },
        'artifact-path': { type: 'string' },
        'app-version': { type: 'string' },
        'native-build-version': { type: 'string' },
        'expected-sha256': { type: 'string' },
        'github-output': { type: 'string' },
        summary: { type: 'string' },
      },
      strict: true,
    });
    const outputPath =
      values['github-output'] === undefined
        ? undefined
        : requireCliPath(values['github-output'], '--github-output');
    const summaryPath =
      values.summary === undefined ? undefined : requireCliPath(values.summary, '--summary');
    if (
      !values['build-dir'] ||
      !values['build-id'] ||
      (values.platform !== 'android' && values.platform !== 'ios') ||
      !values['artifact-path']
    ) {
      throw new Error(
        'Usage: submit-store --build-dir <dir> --build-id <id> --platform <android|ios> --artifact-path <path> [--profile <profile>] [--app-version <version>]',
      );
    }
    const resolvedBuildDir = requireCliPath(values['build-dir'], '--build-dir');
    const resolvedProfile =
      values.profile?.trim() ||
      (values.platform === 'android' ? 'production-google-play' : 'production');
    const { androidPackage, iosBundleId } = readAppIdentifiers(resolve(process.cwd()));
    const result = await submitStoreArtifactDirect({
      buildDir: resolvedBuildDir,
      buildId: requireSafeId(values['build-id'], '--build-id'),
      platform: values.platform,
      profile: resolvedProfile,
      artifactPath: requireCliPath(values['artifact-path'], '--artifact-path'),
      packageName: androidPackage,
      bundleId: iosBundleId,
      appVersion: values['app-version'],
      nativeBuildVersion: values['native-build-version'],
      artifactSha256: values['expected-sha256'],
      env: process.env,
      run: defaultRunLocalCommand,
    });
    if (outputPath) {
      writeGitHubOutputs(outputPath, {
        action: result.action,
        transport: result.transport,
        delivery_id: result.deliveryId ?? '',
        receipt_status: result.receipt.status,
      });
    }
    if (summaryPath) {
      const versionNote = values['native-build-version']
        ? ` (native build \`${values['native-build-version']}\`)`
        : '';
      const idNote = result.deliveryId ? ` — delivery \`${result.deliveryId}\`` : '';
      appendFileSync(
        summaryPath,
        `- \`${values.platform}\` direct (${resolvedProfile})${versionNote}: \`${result.action}\` in ${formatDuration(result.submissionDurationMs)}${idNote}\n`,
      );
    }
    console.log(JSON.stringify(sanitizeReleaseResult(result), null, 2));
    return;
  }

  if (command === 'verify-store-credentials') {
    const { values } = parseArgs({
      args: rest,
      options: {
        platform: { type: 'string', default: 'all' },
        track: { type: 'string', default: 'production' },
        summary: { type: 'string' },
      },
      strict: true,
    });
    const summaryPath =
      values.summary === undefined ? undefined : requireCliPath(values.summary, '--summary');
    if (values.platform !== 'all' && values.platform !== 'android' && values.platform !== 'ios') {
      throw new Error(
        'Usage: verify-store-credentials [--platform <all|android|ios>] [--track <track>] [--summary <path>]',
      );
    }
    const resolvedTrack = values.track.trim() || 'production';
    const checkAndroid = values.platform === 'all' || values.platform === 'android';
    const checkIos = values.platform === 'all' || values.platform === 'ios';
    const { androidPackage, iosBundleId } = readAppIdentifiers(resolve(process.cwd()));
    const androidResult = checkAndroid
      ? await verifyGooglePlayCredentials({
          serviceAccountJson: process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON ?? '',
          packageName: androidPackage,
          track: resolvedTrack,
        })
      : undefined;
    const iosResult = checkIos
      ? await verifyAppStoreCredentials({
          env: process.env,
          run: defaultRunLocalCommand,
          expectedBundleId: iosBundleId,
        })
      : undefined;
    if (summaryPath) {
      if (androidResult) {
        appendFileSync(
          summaryPath,
          `| Google Play direct API (\`${androidResult.clientEmail}\`) | ok (track \`${androidResult.track}\`: latest \`${androidResult.latestReleaseName ?? 'none'}\` / \`${androidResult.latestReleaseStatus ?? 'none'}\`) |\n`,
        );
      }
      if (iosResult) {
        appendFileSync(
          summaryPath,
          `| App Store direct (\`${iosResult.authMode}\`) | ok (${iosResult.message}) |\n`,
        );
      }
    }
    console.log(
      JSON.stringify(
        sanitizeReleaseResult({ android: androidResult ?? null, ios: iosResult ?? null }),
        null,
        2,
      ),
    );
    return;
  }

  if (command === 'upload-embedded') {
    const { values } = parseArgs({
      args: rest,
      options: {
        'archive-dir': { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        summary: { type: 'string' },
      },
      strict: true,
    });
    const summaryPath =
      values.summary === undefined ? undefined : requireCliPath(values.summary, '--summary');
    if (!values['archive-dir']) {
      throw new Error('Usage: upload-embedded --archive-dir <dir> [--dry-run] [--summary <path>]');
    }
    const result = await uploadEmbeddedBundleFromArchive({
      archiveDir: requireCliPath(values['archive-dir'], '--archive-dir'),
      projectDir: resolve(process.cwd()),
      dryRun: values['dry-run'],
    });
    if (summaryPath) {
      appendFileSync(
        summaryPath,
        `- Embedded bundle (\`${result.receipt.channel}\` / \`${result.receipt.platform}\`): \`${result.status}\` (${formatDuration(result.receipt.durationMs)})\n`,
      );
    }
    console.log(JSON.stringify(sanitizeReleaseResult(result), null, 2));
    return;
  }

  if (command === 'find-pending') {
    const { values } = parseArgs({
      args: rest,
      options: {
        target: { type: 'string' },
        tag: { type: 'string' },
        commit: { type: 'string' },
        root: { type: 'string' },
        'github-output': { type: 'string' },
      },
      strict: true,
    });
    const outputPath =
      values['github-output'] === undefined
        ? undefined
        : requireCliPath(values['github-output'], '--github-output');
    if (!values.target || !values.tag || !values.commit) {
      throw new Error('Missing required flags: --target, --tag, --commit.');
    }
    const releaseRoot = resolveReleaseRoot(
      process.env,
      values.root === undefined ? undefined : validateCliPath(values.root, '--root'),
    );
    const result = await findLatestPendingBuild({
      target: resolveTargetConfig(values.target).id,
      tag: values.tag,
      commitSha: values.commit,
      releaseRoot,
    });
    if (outputPath) {
      writeGitHubOutputs(
        outputPath,
        result.found
          ? {
              found: 'true',
              pending_dir: result.pendingDir,
              build_id: result.buildId,
              artifact_name: result.artifactName,
              artifact_path: result.artifactPath,
              native_build_version: result.nativeBuildVersion,
              sha256: result.sha256,
            }
          : { found: 'false' },
      );
    }
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'verify-ipa') {
    const { values } = parseArgs({
      args: rest,
      options: {
        'ipa-path': { type: 'string' },
        'expected-sha256': { type: 'string' },
        'symbols-dir': { type: 'string' },
      },
      strict: true,
    });
    if (!values['ipa-path'] || !values['expected-sha256']) {
      throw new Error(
        'Usage: verify-ipa --ipa-path <path> --expected-sha256 <sha256> [--symbols-dir <dir>]',
      );
    }
    const verified = await verifyArchivedIpa({
      ipaPath: requireCliPath(values['ipa-path'], '--ipa-path'),
      expectedSha256: values['expected-sha256'],
      symbolsDir: optionalCliPath(values['symbols-dir'], '--symbols-dir'),
    });
    console.log(JSON.stringify(verified, null, 2));
    return;
  }

  if (command === 'recover-ios') {
    const { values } = parseArgs({
      args: rest,
      options: {
        'pending-dir': { type: 'string' },
        tag: { type: 'string' },
        commit: { type: 'string' },
        root: { type: 'string' },
        'github-output': { type: 'string' },
        summary: { type: 'string' },
      },
      strict: true,
    });
    const outputPath =
      values['github-output'] === undefined
        ? undefined
        : requireCliPath(values['github-output'], '--github-output');
    const summaryPath =
      values.summary === undefined ? undefined : requireCliPath(values.summary, '--summary');
    let pendingDir = values['pending-dir']
      ? requireCliPath(values['pending-dir'], '--pending-dir')
      : undefined;
    if (!pendingDir) {
      if (!values.tag || !values.commit) {
        throw new Error('Usage: recover-ios (--pending-dir <dir> | --tag <tag> --commit <sha>)');
      }
      const releaseRoot = resolveReleaseRoot(
        process.env,
        values.root === undefined ? undefined : validateCliPath(values.root, '--root'),
      );
      const found = await findLatestPendingBuild({
        target: 'ios-production',
        tag: values.tag,
        commitSha: values.commit,
        releaseRoot,
      });
      if (!found.found) {
        throw new Error(
          `No pending-symbols-* archive found for ios-production ${values.tag} (${values.commit}).`,
        );
      }
      pendingDir = found.pendingDir;
    }
    const recovered = await recoverPendingIosBuild({ pendingDir });
    if (outputPath) {
      writeGitHubOutputs(outputPath, {
        build_id: recovered.buildId,
        archive_dir: recovered.archiveDir,
        artifact_name: recovered.artifactName,
        artifact_path: recovered.artifactPath,
        symbols_dir: recovered.symbolsDir,
        native_build_version: recovered.nativeBuildVersion,
        sha256: recovered.sha256,
      });
    }
    if (summaryPath) {
      appendFileSync(
        summaryPath,
        `- Recovered \`ios-production\` build \`${recovered.buildId}\` (native \`${recovered.nativeBuildVersion}\`) to \`${recovered.archiveDir}\`\n`,
      );
    }
    console.log(JSON.stringify(sanitizeReleaseResult(recovered), null, 2));
    return;
  }

  if (command === 'recover-android') {
    const { values } = parseArgs({
      args: rest,
      options: {
        'pending-dir': { type: 'string' },
        target: { type: 'string' },
        tag: { type: 'string' },
        commit: { type: 'string' },
        root: { type: 'string' },
        'github-output': { type: 'string' },
        summary: { type: 'string' },
      },
      strict: true,
    });
    const outputPath =
      values['github-output'] === undefined
        ? undefined
        : requireCliPath(values['github-output'], '--github-output');
    const summaryPath =
      values.summary === undefined ? undefined : requireCliPath(values.summary, '--summary');
    let pendingDir = values['pending-dir']
      ? requireCliPath(values['pending-dir'], '--pending-dir')
      : undefined;
    if (!pendingDir) {
      if (!values.target || !values.tag || !values.commit) {
        throw new Error(
          'Usage: recover-android (--pending-dir <dir> | --target <android-target> --tag <tag> --commit <sha>)',
        );
      }
      const targetCfg = resolveTargetConfig(values.target);
      if (targetCfg.platform !== 'android') {
        throw new Error(`recover-android requires an Android target, got ${targetCfg.id}.`);
      }
      const releaseRoot = resolveReleaseRoot(
        process.env,
        values.root === undefined ? undefined : validateCliPath(values.root, '--root'),
      );
      const found = await findLatestPendingBuild({
        target: targetCfg.id,
        tag: values.tag,
        commitSha: values.commit,
        releaseRoot,
      });
      if (!found.found) {
        throw new Error(
          `No pending-android-* archive found for ${targetCfg.id} ${values.tag} (${values.commit}).`,
        );
      }
      pendingDir = found.pendingDir;
    }
    const recovered = await recoverPendingAndroidBuild({ pendingDir });
    if (outputPath) {
      writeGitHubOutputs(outputPath, {
        build_id: recovered.buildId,
        archive_dir: recovered.archiveDir,
        artifact_name: recovered.artifactName,
        artifact_path: recovered.artifactPath,
        native_build_version: recovered.nativeBuildVersion,
        sha256: recovered.sha256,
      });
    }
    if (summaryPath) {
      appendFileSync(
        summaryPath,
        `- Recovered \`${recovered.target}\` build \`${recovered.buildId}\` (native \`${recovered.nativeBuildVersion}\`) to \`${recovered.archiveDir}\`\n`,
      );
    }
    console.log(JSON.stringify(sanitizeReleaseResult(recovered), null, 2));
    return;
  }

  if (command === 'prune') {
    const { values } = parseArgs({
      args: rest,
      options: {
        root: { type: 'string' },
        keep: { type: 'string' },
        'keep-prerelease': { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
      },
      strict: true,
    });
    const keepStable = values.keep ? Number.parseInt(values.keep, 10) : 5;
    const keepPrerelease = values['keep-prerelease']
      ? Number.parseInt(values['keep-prerelease'], 10)
      : 1;
    if (!Number.isInteger(keepStable) || keepStable < 1) {
      throw new Error('--keep must be a positive integer.');
    }
    if (!Number.isInteger(keepPrerelease) || keepPrerelease < 0) {
      throw new Error('--keep-prerelease must be a non-negative integer.');
    }
    const result = pruneReleases({
      releaseRoot: resolveReleaseRoot(
        process.env,
        values.root === undefined ? undefined : validateCliPath(values.root, '--root'),
      ),
      keepStable,
      keepPrerelease,
      dryRun: values['dry-run'],
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  throw new Error(
    'Usage: releaseLocalBuild.ts <build|build-all|find-complete|find-pending|check-submit|record-submit|submit-store|verify-store-credentials|upload-embedded|verify-ipa|recover-ios|recover-android|prune> [options]',
  );
}

if (basename(process.argv[1] ?? '') === 'releaseLocalBuild.ts') {
  void main().catch((error) => {
    console.error(sanitizeDiagnostic(error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  });
}
