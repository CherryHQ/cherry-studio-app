import { spawn } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { parseArgs } from 'node:util';

import {
  DEFAULT_ASC_APP_ID,
  DEFAULT_IOS_BUNDLE_ID,
  type RunStoreCommand,
  type StoreCommandResult,
  type UploadAppStoreIpaResult,
  uploadAppStoreIpaDirect,
} from './release/appStoreDirect';
import {
  DEFAULT_GOOGLE_PLAY_PACKAGE,
  type UploadGooglePlayBundleResult,
  uploadGooglePlayBundleDirect,
} from './release/googlePlayDirect';
import {
  fileEvidence,
  redactSecretsInStream,
  sanitizeDiagnostic,
  sanitizeReleaseResult,
  sanitizeSecrets,
} from './release/shared';

export const GOOGLE_PLAY_INTERNAL_TRACK = 'internal';
export const GOOGLE_PLAY_INTERNAL_RELEASE_STATUS = 'completed' as const;
const INSTALL_PERMISSION = 'android.permission.REQUEST_INSTALL_PACKAGES';
const MAX_CAPTURE_BYTES = 16 * 1024 * 1024;

export type BranchArtifactKind = 'android-apk' | 'android-aab' | 'ios-ipa';

export interface InspectedBranchArtifact {
  kind: BranchArtifactKind;
  sha256: string;
  size: number;
  packageOrBundleId: string;
  appVersion: string;
  nativeBuildVersion: string;
  embeddedConfigOrigin: string | null;
  embeddedChannel: string | null;
}

/** Validate and normalize a bare HTTPS origin with no credentials, path, query, or fragment. */
export function validateConfigServiceOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('CONFIG_SERVICE_ORIGIN is empty.');
  }
  if (/\s/.test(trimmed)) {
    throw new Error('CONFIG_SERVICE_ORIGIN must not contain whitespace.');
  }
  const normalized = trimmed.replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch (error) {
    throw new Error(`Invalid CONFIG_SERVICE_ORIGIN "${trimmed}": expected a valid HTTPS URL.`, {
      cause: error,
    });
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Invalid CONFIG_SERVICE_ORIGIN "${trimmed}": protocol must be https:.`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(
      `Invalid CONFIG_SERVICE_ORIGIN "${trimmed}": credentials, query, and hash are not allowed.`,
    );
  }
  if (parsed.pathname !== '/') {
    throw new Error(
      `Invalid CONFIG_SERVICE_ORIGIN "${trimmed}": path must be empty (bare HTTPS origin only).`,
    );
  }
  return parsed.origin;
}

function createLineRedactor(
  secrets: Iterable<string>,
  env: Record<string, string | undefined>,
  prefix?: string,
) {
  const decoder = new StringDecoder('utf8');
  let remainder = '';
  return {
    push(chunk: Buffer) {
      const text = remainder + decoder.write(chunk);
      const lines = text.split('\n');
      remainder = lines.pop() ?? '';
      for (const line of lines) {
        const clean = line.endsWith('\r') ? line.slice(0, -1) : line;
        const safeLine = redactSecretsInStream(clean, secrets, env);
        process.stdout.write(prefix ? `[${prefix}] ${safeLine}\n` : `${safeLine}\n`);
      }
    },
    flush() {
      const finalText = remainder + decoder.end();
      remainder = '';
      if (finalText.length > 0) {
        const clean = finalText.endsWith('\r') ? finalText.slice(0, -1) : finalText;
        const safeLine = redactSecretsInStream(clean, secrets, env);
        process.stdout.write(prefix ? `[${prefix}] ${safeLine}\n` : `${safeLine}\n`);
      }
    },
  };
}

export const defaultRunStoreCommand: RunStoreCommand = (command, args, options) => {
  return new Promise<StoreCommandResult>((resolvePromise, rejectPromise) => {
    const env = options?.env ?? process.env;
    const secrets = options?.secrets ? [...options.secrets] : [];
    const child = spawn(command, args, {
      cwd: options?.cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const redactor = options?.streamOutput
      ? createLineRedactor(secrets, env, options.logPrefix)
      : null;

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutBytes < MAX_CAPTURE_BYTES) {
        stdoutChunks.push(chunk.subarray(0, MAX_CAPTURE_BYTES - stdoutBytes));
        stdoutBytes += chunk.length;
      }
      redactor?.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes < MAX_CAPTURE_BYTES) {
        stderrChunks.push(chunk.subarray(0, MAX_CAPTURE_BYTES - stderrBytes));
        stderrBytes += chunk.length;
      }
      redactor?.push(chunk);
    });
    child.once('error', (error) => {
      redactor?.flush();
      rejectPromise(error);
    });
    child.once('close', (exitCode) => {
      redactor?.flush();
      resolvePromise({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        exitCode,
      });
    });
  });
};

function resolveAndroidBuildToolsDir(env: Record<string, string | undefined>): string | undefined {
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

function toProcessEnv(env: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return env as unknown as NodeJS.ProcessEnv;
}

async function runChecked(
  run: RunStoreCommand,
  command: string,
  args: string[],
  env: Record<string, string | undefined>,
  secrets: Iterable<string> = [],
): Promise<StoreCommandResult> {
  const result = await run(command, args, { env: toProcessEnv(env), secrets });
  if (result.exitCode !== 0) {
    const detail = sanitizeSecrets(result.stderr || result.stdout, secrets, env);
    throw new Error(
      `${basename(command)} ${args[0] ?? ''} exited with ${result.exitCode ?? 'null'}${detail ? `: ${detail}` : ''}`,
    );
  }
  return result;
}

async function tryRunToolCandidates(
  run: RunStoreCommand,
  candidates: Array<{ executable: string; args: string[] }>,
  env: Record<string, string | undefined>,
): Promise<string> {
  const seen = new Set<string>();
  let lastError: unknown;
  for (const { executable, args } of candidates) {
    const key = `${executable}\0${args.join('\0')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const result = await runChecked(run, executable, args, env);
      return result.stdout;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        lastError = error;
        continue;
      }
      throw error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('Neither aapt2 nor aapt could be executed to inspect the APK.');
}

async function dumpApkBadging(
  run: RunStoreCommand,
  artifactPath: string,
  env: Record<string, string | undefined>,
): Promise<string> {
  const buildToolsDir = resolveAndroidBuildToolsDir(env);
  const args = ['dump', 'badging', artifactPath];
  const executables = buildToolsDir
    ? [join(buildToolsDir, 'aapt2'), join(buildToolsDir, 'aapt'), 'aapt2', 'aapt']
    : ['aapt2', 'aapt'];
  return tryRunToolCandidates(
    run,
    executables.map((executable) => ({ executable, args })),
    env,
  );
}

export async function dumpApkManifestXmlTree(
  run: RunStoreCommand,
  artifactPath: string,
  env: Record<string, string | undefined>,
): Promise<string> {
  const buildToolsDir = resolveAndroidBuildToolsDir(env);
  const aapt2Args = ['dump', 'xmltree', artifactPath, '--file', 'AndroidManifest.xml'];
  const aaptArgs = ['dump', 'xmltree', artifactPath, 'AndroidManifest.xml'];
  const candidates = buildToolsDir
    ? [
        { executable: join(buildToolsDir, 'aapt2'), args: aapt2Args },
        { executable: join(buildToolsDir, 'aapt'), args: aaptArgs },
        { executable: 'aapt2', args: aapt2Args },
        { executable: 'aapt', args: aaptArgs },
      ]
    : [
        { executable: 'aapt2', args: aapt2Args },
        { executable: 'aapt', args: aaptArgs },
      ];
  return tryRunToolCandidates(run, candidates, env);
}

function parseEmbeddedAppConfig(rawJson: string): string | null {
  const parsed = JSON.parse(rawJson) as { extra?: { configServiceOrigin?: unknown } };
  const rawOrigin = parsed?.extra?.configServiceOrigin;
  if (typeof rawOrigin !== 'string') return null;
  const trimmed = rawOrigin.trim().replace(/\/+$/, '');
  return trimmed || null;
}

function extractChannelFromHeadersJson(rawHeaders: string): string | null {
  const unescaped = rawHeaders.replaceAll('&quot;', '"').replaceAll('\\"', '"').trim();
  if (!unescaped) return null;
  try {
    const parsed = JSON.parse(unescaped) as Record<string, unknown>;
    const channel = parsed?.['expo-channel-name'];
    return typeof channel === 'string' && channel.trim() ? channel.trim() : null;
  } catch {
    return null;
  }
}

export function extractAndroidUpdatesChannelFromManifest(text: string): string | null {
  for (const tagMatch of text.matchAll(/<meta-data\b[^>]*>/g)) {
    const tag = tagMatch[0];
    if (!tag.includes('expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY')) continue;
    const valueMatch = /android:value="([^"]*)"/.exec(tag);
    if (valueMatch?.[1]) {
      const channel = extractChannelFromHeadersJson(valueMatch[1]);
      if (channel) return channel;
    }
  }

  let inMetaData = false;
  let currentName = '';
  let currentValue = '';
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^E:\s+meta-data\b/.test(trimmed)) {
      inMetaData = true;
      currentName = '';
      currentValue = '';
      continue;
    }
    if (/^E:\s+/.test(trimmed)) {
      inMetaData = false;
      currentName = '';
      currentValue = '';
      continue;
    }
    if (!inMetaData) continue;
    const nameMatch = /:name(?:\([^)]*\))?="([^"]*)"/.exec(trimmed);
    if (nameMatch?.[1]) currentName = nameMatch[1];
    const valueMatch = /:value(?:\([^)]*\))?="(.+)/.exec(trimmed);
    if (valueMatch?.[1]) {
      const rest = valueMatch[1];
      const rawMarkerIndex = rest.indexOf('" (Raw: "');
      if (rawMarkerIndex >= 0) {
        currentValue = rest.slice(0, rawMarkerIndex);
      } else if (rest.endsWith('"')) {
        currentValue = rest.slice(0, -1);
      }
    }
    if (
      currentName === 'expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY' &&
      currentValue
    ) {
      const channel = extractChannelFromHeadersJson(currentValue);
      if (channel) return channel;
    }
  }
  return null;
}

function assertEmbeddedMetadata({
  embeddedConfigOrigin,
  embeddedChannel,
  expectedConfigOrigin,
  expectedChannel,
}: {
  embeddedConfigOrigin: string | null;
  embeddedChannel: string | null;
  expectedConfigOrigin?: string;
  expectedChannel?: string;
}) {
  if (expectedConfigOrigin) {
    const normalizedExpected = validateConfigServiceOrigin(expectedConfigOrigin);
    if (embeddedConfigOrigin !== normalizedExpected) {
      throw new Error(
        `Embedded configServiceOrigin mismatch: expected ${normalizedExpected}, got ${embeddedConfigOrigin ?? 'missing'}.`,
      );
    }
  }
  if (expectedChannel) {
    const normalizedChannel = expectedChannel.trim();
    if (embeddedChannel !== normalizedChannel) {
      throw new Error(
        `Embedded expo-channel-name mismatch: expected ${normalizedChannel}, got ${embeddedChannel ?? 'missing'}.`,
      );
    }
  }
}

/** Inspect a built APK, AAB, or IPA and verify its identifier, version, and packaging invariants. */
export async function inspectBranchArtifact({
  kind,
  artifactPath,
  expectedPackage,
  expectedBundleId,
  expectedConfigOrigin,
  expectedChannel,
  env = process.env,
  run = defaultRunStoreCommand,
  tempRoot,
}: {
  kind: BranchArtifactKind;
  artifactPath: string;
  expectedPackage?: string;
  expectedBundleId?: string;
  expectedConfigOrigin?: string;
  expectedChannel?: string;
  env?: Record<string, string | undefined>;
  run?: RunStoreCommand;
  tempRoot?: string;
}): Promise<InspectedBranchArtifact> {
  if (!existsSync(artifactPath) || !statSync(artifactPath).isFile()) {
    throw new Error(`Built artifact does not exist: ${artifactPath}`);
  }
  const evidence = await fileEvidence(artifactPath);

  if (kind === 'android-apk') {
    await runChecked(run, 'unzip', ['-tq', artifactPath], env);
    const badgingStdout = await dumpApkBadging(run, artifactPath, env);
    const packageMatch = /^package:\s*name='([^']+)'/m.exec(badgingStdout);
    const versionCodeMatch = /\bversionCode='([^']+)'/.exec(badgingStdout);
    const versionNameMatch = /\bversionName='([^']+)'/.exec(badgingStdout);
    const packageName = packageMatch?.[1]?.trim() ?? '';
    const versionCode = versionCodeMatch?.[1]?.trim() ?? '';
    const appVersion = versionNameMatch?.[1]?.trim() ?? '';
    if (!packageName) {
      throw new Error(`Could not extract package name from APK badging output: ${artifactPath}`);
    }
    if (expectedPackage && packageName !== expectedPackage) {
      throw new Error(`APK package mismatch: expected ${expectedPackage}, got ${packageName}.`);
    }
    if (!/^[0-9]+$/.test(versionCode)) {
      throw new Error(`Could not extract numeric versionCode from APK badging output.`);
    }
    let embeddedConfigOrigin: string | null = null;
    if (expectedConfigOrigin) {
      const zipList = await runChecked(run, 'unzip', ['-Z1', artifactPath], env);
      const entries = zipList.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      if (entries.includes('assets/app.config')) {
        const appConfigResult = await runChecked(
          run,
          'unzip',
          ['-p', artifactPath, 'assets/app.config'],
          env,
        );
        embeddedConfigOrigin = parseEmbeddedAppConfig(appConfigResult.stdout);
      }
    }
    let embeddedChannel: string | null = null;
    if (expectedChannel) {
      const xmlTree = await dumpApkManifestXmlTree(run, artifactPath, env);
      embeddedChannel = extractAndroidUpdatesChannelFromManifest(xmlTree);
    }
    assertEmbeddedMetadata({
      embeddedConfigOrigin,
      embeddedChannel,
      expectedConfigOrigin,
      expectedChannel,
    });
    return {
      kind,
      sha256: evidence.sha256,
      size: evidence.size,
      packageOrBundleId: packageName,
      appVersion,
      nativeBuildVersion: versionCode,
      embeddedConfigOrigin,
      embeddedChannel,
    };
  }

  if (kind === 'android-aab') {
    await runChecked(run, 'unzip', ['-tq', artifactPath], env);
    const verifyResult = await run(
      'jarsigner',
      ['-J-Duser.language=en', '-J-Duser.country=US', '-verify', '-verbose:summary', artifactPath],
      { env: toProcessEnv({ ...env, LC_ALL: 'C', LANG: 'C' }) },
    );
    const verifyCombined = `${verifyResult.stdout}\n${verifyResult.stderr}`;
    if (
      verifyResult.exitCode !== 0 ||
      !/jar verified\./i.test(verifyResult.stdout) ||
      /contains unsigned entries|\bjar is unsigned\b/i.test(verifyCombined)
    ) {
      throw new Error(
        `AAB signature verification failed or found unsigned entries: ${sanitizeDiagnostic(verifyCombined, env)}`,
      );
    }
    const manifestResult = await runChecked(
      run,
      'bundletool',
      ['dump', 'manifest', `--bundle=${artifactPath}`],
      env,
    );
    const manifestXml = manifestResult.stdout;
    const packageMatch = /\bpackage="([^"]+)"/.exec(manifestXml);
    const versionCodeMatch = /\bandroid:versionCode="([^"]+)"/.exec(manifestXml);
    const versionNameMatch = /\bandroid:versionName="([^"]+)"/.exec(manifestXml);
    const packageName = packageMatch?.[1]?.trim() ?? '';
    const versionCode = versionCodeMatch?.[1]?.trim() ?? '';
    const appVersion = versionNameMatch?.[1]?.trim() ?? '';
    if (!packageName) {
      throw new Error(`Could not extract package name from AAB manifest: ${artifactPath}`);
    }
    if (expectedPackage && packageName !== expectedPackage) {
      throw new Error(`AAB package mismatch: expected ${expectedPackage}, got ${packageName}.`);
    }
    if (!/^[0-9]+$/.test(versionCode)) {
      throw new Error('Could not extract numeric android:versionCode from AAB manifest.');
    }
    if (manifestXml.includes(INSTALL_PERMISSION)) {
      throw new Error(`Google Play AAB must not declare ${INSTALL_PERMISSION}.`);
    }
    let embeddedConfigOrigin: string | null = null;
    if (expectedConfigOrigin) {
      const zipList = await runChecked(run, 'unzip', ['-Z1', artifactPath], env);
      const entries = zipList.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      if (entries.includes('base/assets/app.config')) {
        const appConfigResult = await runChecked(
          run,
          'unzip',
          ['-p', artifactPath, 'base/assets/app.config'],
          env,
        );
        embeddedConfigOrigin = parseEmbeddedAppConfig(appConfigResult.stdout);
      }
    }
    const embeddedChannel = extractAndroidUpdatesChannelFromManifest(manifestXml);
    assertEmbeddedMetadata({
      embeddedConfigOrigin,
      embeddedChannel,
      expectedConfigOrigin,
      expectedChannel,
    });
    return {
      kind,
      sha256: evidence.sha256,
      size: evidence.size,
      packageOrBundleId: packageName,
      appVersion,
      nativeBuildVersion: versionCode,
      embeddedConfigOrigin,
      embeddedChannel,
    };
  }

  if (kind === 'ios-ipa') {
    await runChecked(run, 'unzip', ['-tq', artifactPath], env);
    const zipList = await runChecked(run, 'unzip', ['-Z1', artifactPath], env);
    const entries = zipList.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const plistEntries = entries.filter((line) => /^Payload\/[^/]+\.app\/Info\.plist$/.test(line));
    if (plistEntries.length !== 1) {
      throw new Error(`Expected exactly one app Info.plist in IPA, found ${plistEntries.length}.`);
    }
    const appConfigEntry = entries.find((line) =>
      /^Payload\/[^/]+\.app\/EXConstants\.bundle\/app\.config$/.test(line),
    );
    const expoPlistEntry = entries.find((line) => /^Payload\/[^/]+\.app\/Expo\.plist$/.test(line));
    const resolvedTempRoot = tempRoot || env.RUNNER_TEMP?.trim() || tmpdir();
    const scratchDir = mkdtempSync(join(resolvedTempRoot, 'cherry-branch-ipa-'));
    try {
      await runChecked(
        run,
        'unzip',
        ['-q', '-o', '-j', artifactPath, plistEntries[0]!, '-d', scratchDir],
        env,
      );
      const plistPath = join(scratchDir, 'Info.plist');
      if (!existsSync(plistPath)) {
        throw new Error(`Failed to extract Info.plist from IPA: ${artifactPath}`);
      }
      const plistJson = await runChecked(
        run,
        'plutil',
        ['-convert', 'json', '-o', '-', plistPath],
        env,
      );
      const parsed = JSON.parse(plistJson.stdout) as {
        CFBundleIdentifier?: string;
        CFBundleShortVersionString?: string;
        CFBundleVersion?: string;
      };
      const bundleId = parsed.CFBundleIdentifier?.trim() ?? '';
      const appVersion = parsed.CFBundleShortVersionString?.trim() ?? '';
      const buildNumber = parsed.CFBundleVersion?.trim() ?? '';
      if (!bundleId) {
        throw new Error(`IPA Info.plist is missing CFBundleIdentifier: ${artifactPath}`);
      }
      if (expectedBundleId && bundleId !== expectedBundleId) {
        throw new Error(
          `IPA bundle identifier mismatch: expected ${expectedBundleId}, got ${bundleId}.`,
        );
      }
      if (!appVersion) {
        throw new Error(`IPA Info.plist is missing CFBundleShortVersionString: ${artifactPath}`);
      }
      if (!/^[0-9]+(?:\.[0-9]+)*$/.test(buildNumber)) {
        throw new Error(`Invalid CFBundleVersion in IPA Info.plist: ${buildNumber || 'missing'}.`);
      }

      let embeddedConfigOrigin: string | null = null;
      if (appConfigEntry) {
        const appConfigResult = await runChecked(
          run,
          'unzip',
          ['-p', artifactPath, appConfigEntry],
          env,
        );
        embeddedConfigOrigin = parseEmbeddedAppConfig(appConfigResult.stdout);
      }

      let embeddedChannel: string | null = null;
      if (expoPlistEntry) {
        await runChecked(
          run,
          'unzip',
          ['-q', '-o', '-j', artifactPath, expoPlistEntry, '-d', scratchDir],
          env,
        );
        const expoPlistPath = join(scratchDir, 'Expo.plist');
        if (existsSync(expoPlistPath)) {
          const expoPlistJson = await runChecked(
            run,
            'plutil',
            ['-convert', 'json', '-o', '-', expoPlistPath],
            env,
          );
          const expoPlist = JSON.parse(expoPlistJson.stdout) as {
            EXUpdatesRequestHeaders?: Record<string, unknown>;
          };
          const channel = expoPlist.EXUpdatesRequestHeaders?.['expo-channel-name'];
          embeddedChannel = typeof channel === 'string' && channel.trim() ? channel.trim() : null;
        }
      }

      assertEmbeddedMetadata({
        embeddedConfigOrigin,
        embeddedChannel,
        expectedConfigOrigin,
        expectedChannel,
      });

      return {
        kind,
        sha256: evidence.sha256,
        size: evidence.size,
        packageOrBundleId: bundleId,
        appVersion,
        nativeBuildVersion: buildNumber,
        embeddedConfigOrigin,
        embeddedChannel,
      };
    } finally {
      rmSync(scratchDir, { recursive: true, force: true });
    }
  }

  throw new Error(`Unsupported artifact kind: ${String(kind)}`);
}

/** Upload an inspected branch AAB directly to Google Play's `internal` testing track as `completed`. */
export async function distributeGooglePlayInternal({
  artifactPath,
  expectedSha256,
  packageName = DEFAULT_GOOGLE_PLAY_PACKAGE,
  nativeBuildVersion,
  releaseName,
  env = process.env,
  fetchImpl = fetch,
  createFileBody,
  sleep,
  now,
}: {
  artifactPath: string;
  expectedSha256: string;
  packageName?: string;
  nativeBuildVersion: string;
  releaseName?: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  createFileBody?: (filePath: string) => Promise<BodyInit>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}): Promise<UploadGooglePlayBundleResult> {
  const serviceAccountJson = env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim() ?? '';
  if (!serviceAccountJson) {
    throw new Error('Missing GOOGLE_PLAY_SERVICE_ACCOUNT_JSON for Google Play internal upload.');
  }
  return uploadGooglePlayBundleDirect({
    artifactPath,
    expectedSha256,
    packageName,
    track: GOOGLE_PLAY_INTERNAL_TRACK,
    releaseStatus: GOOGLE_PLAY_INTERNAL_RELEASE_STATUS,
    releaseName,
    nativeBuildVersion,
    serviceAccountJson,
    fetchImpl,
    createFileBody,
    sleep,
    now,
  });
}

/** Upload an inspected branch IPA directly to App Store Connect / TestFlight via `xcrun altool`. */
export async function distributeTestFlight({
  artifactPath,
  expectedSha256,
  appId = DEFAULT_ASC_APP_ID,
  bundleId = DEFAULT_IOS_BUNDLE_ID,
  appVersion,
  nativeBuildVersion,
  env = process.env,
  run = defaultRunStoreCommand,
  fetchImpl = fetch,
  sleep,
  tempRoot,
  now,
}: {
  artifactPath: string;
  expectedSha256: string;
  appId?: string;
  bundleId?: string;
  appVersion: string;
  nativeBuildVersion: string;
  env?: Record<string, string | undefined>;
  run?: RunStoreCommand;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  tempRoot?: string;
  now?: () => Date;
}): Promise<UploadAppStoreIpaResult> {
  return uploadAppStoreIpaDirect({
    ipaPath: artifactPath,
    expectedSha256,
    appId,
    bundleId,
    bundleShortVersion: appVersion,
    bundleVersion: nativeBuildVersion,
    env: toProcessEnv(env),
    run,
    fetchImpl,
    sleep,
    tempRoot,
    now,
  });
}

function readAppIdentifiers(projectDir: string) {
  const appJson = JSON.parse(readFileSync(join(projectDir, 'app.json'), 'utf8')) as {
    expo?: {
      android?: { package?: string };
      ios?: { bundleIdentifier?: string };
    };
  };
  const androidPackage = appJson.expo?.android?.package;
  const iosBundleId = appJson.expo?.ios?.bundleIdentifier;
  if (!androidPackage || !iosBundleId) {
    throw new Error('app.json is missing expo.android.package or expo.ios.bundleIdentifier.');
  }
  return { androidPackage, iosBundleId };
}

function writeGitHubOutputs(outputPath: string, outputs: Record<string, string>) {
  const lines = Object.entries(outputs).map(([key, value]) => {
    if (/[\r\n]/.test(value)) {
      throw new Error(`Invalid multiline GitHub output for ${key}.`);
    }
    return `${key}=${value}`;
  });
  appendFileSync(outputPath, `${lines.join('\n')}\n`);
}

function requireCliPath(value: string | undefined, flag: string): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new Error(`Missing required ${flag} argument.`);
  }
  const resolved = resolve(trimmed);
  if (resolved.includes('\0')) {
    throw new Error(`Invalid ${flag} path.`);
  }
  return resolved;
}

function appendMarkdownSummary(summaryPath: string, lines: string[]) {
  mkdirSync(resolve(summaryPath, '..'), { recursive: true });
  appendFileSync(summaryPath, `${lines.join('\n')}\n`);
}

async function runCli(argv: string[]) {
  const [command = '', ...rest] = argv;

  if (command === 'validate-origin') {
    const { values } = parseArgs({
      args: rest,
      options: { origin: { type: 'string' } },
      strict: true,
    });
    if (!values.origin) {
      throw new Error('Usage: distributeBranchTest.ts validate-origin --origin <https://host>');
    }
    console.log(validateConfigServiceOrigin(values.origin));
    return;
  }

  if (command === 'inspect') {
    const { values } = parseArgs({
      args: rest,
      options: {
        kind: { type: 'string' },
        'artifact-path': { type: 'string' },
        'expected-package': { type: 'string' },
        'expected-bundle-id': { type: 'string' },
        'expected-config-origin': { type: 'string' },
        'expected-channel': { type: 'string' },
        'github-output': { type: 'string' },
      },
      strict: true,
    });
    const kind = values.kind;
    if (
      (kind !== 'android-apk' && kind !== 'android-aab' && kind !== 'ios-ipa') ||
      !values['artifact-path']
    ) {
      throw new Error(
        'Usage: distributeBranchTest.ts inspect --kind <android-apk|android-aab|ios-ipa> --artifact-path <path> [--expected-package <pkg>] [--expected-bundle-id <id>] [--expected-config-origin <origin>] [--expected-channel <channel>] [--github-output <path>]',
      );
    }
    const inspected = await inspectBranchArtifact({
      kind,
      artifactPath: requireCliPath(values['artifact-path'], '--artifact-path'),
      expectedPackage: values['expected-package']?.trim() || undefined,
      expectedBundleId: values['expected-bundle-id']?.trim() || undefined,
      expectedConfigOrigin: values['expected-config-origin']?.trim() || undefined,
      expectedChannel: values['expected-channel']?.trim() || undefined,
    });
    if (values['github-output']) {
      writeGitHubOutputs(requireCliPath(values['github-output'], '--github-output'), {
        app_version: inspected.appVersion,
        native_build_version: inspected.nativeBuildVersion,
        sha256: inspected.sha256,
        package_or_bundle_id: inspected.packageOrBundleId,
        size_bytes: String(inspected.size),
        embedded_config_origin: inspected.embeddedConfigOrigin ?? '',
        embedded_channel: inspected.embeddedChannel ?? '',
      });
    }
    console.log(JSON.stringify(sanitizeReleaseResult(inspected), null, 2));
    return;
  }

  if (command === 'upload-google-play') {
    const { values } = parseArgs({
      args: rest,
      options: {
        'artifact-path': { type: 'string' },
        'expected-sha256': { type: 'string' },
        'native-build-version': { type: 'string' },
        'release-name': { type: 'string' },
        branch: { type: 'string' },
        commit: { type: 'string' },
        'config-host': { type: 'string' },
        summary: { type: 'string' },
      },
      strict: true,
    });
    if (!values['artifact-path'] || !values['expected-sha256'] || !values['native-build-version']) {
      throw new Error(
        'Usage: distributeBranchTest.ts upload-google-play --artifact-path <path> --expected-sha256 <sha256> --native-build-version <versionCode> [--release-name <name>] [--branch <branch>] [--commit <sha>] [--config-host <host>] [--summary <path>]',
      );
    }
    const { androidPackage } = readAppIdentifiers(resolve(process.cwd()));
    const result = await distributeGooglePlayInternal({
      artifactPath: requireCliPath(values['artifact-path'], '--artifact-path'),
      expectedSha256: values['expected-sha256'].trim(),
      packageName: androidPackage,
      nativeBuildVersion: values['native-build-version'].trim(),
      releaseName: values['release-name']?.trim() || undefined,
    });
    if (values.summary) {
      const summaryPath = requireCliPath(values.summary, '--summary');
      const contextParts = [
        values.branch ? `branch \`${values.branch}\`` : null,
        values.commit ? `commit \`${values.commit}\`` : null,
        values['config-host'] ? `config host \`${values['config-host']}\`` : null,
      ].filter(Boolean);
      appendMarkdownSummary(summaryPath, [
        '### Google Play Internal Distribution',
        '',
        `- **Status**: \`${result.action}\` (\`${result.releaseStatus}\` on \`${result.track}\` track)`,
        `- **Package**: \`${result.packageName}\` (versionCode \`${result.versionCode}\`)`,
        `- **SHA-256**: \`${result.sha256}\``,
        `- **Delivery ID**: \`${result.deliveryId}\``,
        ...(contextParts.length ? [`- **Source**: ${contextParts.join(' · ')}`] : []),
        '',
      ]);
    }
    console.log(JSON.stringify(sanitizeReleaseResult(result), null, 2));
    return;
  }

  if (command === 'upload-testflight') {
    const { values } = parseArgs({
      args: rest,
      options: {
        'artifact-path': { type: 'string' },
        'expected-sha256': { type: 'string' },
        'app-version': { type: 'string' },
        'native-build-version': { type: 'string' },
        branch: { type: 'string' },
        commit: { type: 'string' },
        'config-host': { type: 'string' },
        summary: { type: 'string' },
      },
      strict: true,
    });
    if (
      !values['artifact-path'] ||
      !values['expected-sha256'] ||
      !values['app-version'] ||
      !values['native-build-version']
    ) {
      throw new Error(
        'Usage: distributeBranchTest.ts upload-testflight --artifact-path <path> --expected-sha256 <sha256> --app-version <ver> --native-build-version <buildNumber> [--branch <branch>] [--commit <sha>] [--config-host <host>] [--summary <path>]',
      );
    }
    const { iosBundleId } = readAppIdentifiers(resolve(process.cwd()));
    const result = await distributeTestFlight({
      artifactPath: requireCliPath(values['artifact-path'], '--artifact-path'),
      expectedSha256: values['expected-sha256'].trim(),
      bundleId: iosBundleId,
      appVersion: values['app-version'].trim(),
      nativeBuildVersion: values['native-build-version'].trim(),
    });
    if (values.summary) {
      const summaryPath = requireCliPath(values.summary, '--summary');
      const contextParts = [
        values.branch ? `branch \`${values.branch}\`` : null,
        values.commit ? `commit \`${values.commit}\`` : null,
        values['config-host'] ? `config host \`${values['config-host']}\`` : null,
      ].filter(Boolean);
      appendMarkdownSummary(summaryPath, [
        '### TestFlight Distribution',
        '',
        `- **Status**: \`${result.action}\` via \`${result.authMode}\``,
        `- **Bundle**: \`${result.bundleId}\` (${values['app-version'].trim()} / build \`${result.bundleVersion ?? values['native-build-version'].trim()}\`)`,
        `- **SHA-256**: \`${result.sha256}\``,
        ...(result.deliveryId ? [`- **Delivery ID**: \`${result.deliveryId}\``] : []),
        ...(contextParts.length ? [`- **Source**: ${contextParts.join(' · ')}`] : []),
        '',
      ]);
    }
    console.log(JSON.stringify(sanitizeReleaseResult(result), null, 2));
    return;
  }

  throw new Error(
    'Usage: distributeBranchTest.ts <validate-origin|inspect|upload-google-play|upload-testflight> ...',
  );
}

if (basename(process.argv[1] ?? '') === 'distributeBranchTest.ts') {
  runCli(process.argv.slice(2)).catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(sanitizeDiagnostic(message, process.env));
    process.exitCode = 1;
  });
}
