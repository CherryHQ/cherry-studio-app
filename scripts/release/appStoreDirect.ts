import { sign } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fileEvidence, sanitizeSecrets } from './shared';

export const DEFAULT_ASC_APP_ID = '6809783714';
export const DEFAULT_IOS_BUNDLE_ID = 'com.cherryai.cherrystudio-app';

const ASC_API_BASE = 'https://api.appstoreconnect.apple.com/v1';
const ASC_API_TIMEOUT_MS = 60_000;
const UPLOAD_ATTEMPTS = 2;
// Apple can take minutes to surface an accepted upload in /v1/builds; poll with a linearly
// increasing delay (15s, 30s, ... 75s, about 3.75 minutes total) within the submit-ios timeout.
const RECONCILE_POLL_ATTEMPTS = 6;
const RECONCILE_POLL_BASE_DELAY_MS = 15_000;
const RETRY_DELAY_MS = 5_000;
const TRANSIENT_ERROR_RE =
  /timed out|timeout|temporarily unavailable|econnreset|econnrefused|enotfound|connection reset|network error|http\s*(?:429|500|502|503|504)|NSURLErrorDomain/i;
const REDUNDANT_BINARY_RE =
  /redundant binary upload|already been uploaded|already exists|bundle version .* must be higher/i;

export type AppStoreAuthMode = 'api-key' | 'apple-id';
export type AppStoreBuildDisposition = 'missing' | 'accepted' | 'terminal-failed' | 'unknown';

export interface StoreCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

export type RunStoreCommand = (
  command: string,
  args: string[],
  options?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    streamOutput?: boolean;
    logPrefix?: string;
    secrets?: Iterable<string>;
  },
) => Promise<StoreCommandResult>;

export type AppStoreAuthConfig =
  | {
      mode: 'api-key';
      apiKeyId: string;
      apiIssuerId: string;
      privateKeyPem: string;
      secrets: string[];
    }
  | {
      mode: 'apple-id';
      appleId: string;
      password: string;
      providerPublicId?: string;
      secrets: string[];
    };

export interface VerifyAppStoreCredentialsResult {
  ok: true;
  authMode: AppStoreAuthMode;
  appId: string;
  message: string;
}

export interface AppStoreBuildStatusResult {
  found: boolean;
  disposition: AppStoreBuildDisposition;
  buildStatus: string | null;
  deliveryId: string | null;
}

export interface UploadAppStoreIpaResult {
  action: 'uploaded' | 'reconciled-succeeded';
  authMode: AppStoreAuthMode;
  appId: string;
  bundleId: string;
  bundleVersion: string | null;
  deliveryId: string | null;
  buildStatus: string | null;
  sha256: string;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolvePromise) => setTimeout(resolvePromise, ms));

function decodePemIfBase64(raw: string): string {
  const trimmed = raw.trim();
  const normalized = trimmed.replace(/\\n/g, '\n').trim();
  if (normalized.includes('PRIVATE KEY')) {
    return `${normalized}\n`;
  }
  const decoded = Buffer.from(trimmed, 'base64').toString('utf8').replace(/\\n/g, '\n').trim();
  if (!decoded.includes('PRIVATE KEY')) {
    throw new Error('ASC_API_KEY_P8 must contain a PEM private key or base64-encoded .p8 key.');
  }
  return `${decoded}\n`;
}

/** Resolve App Store Connect authentication (Team API Key first, Apple ID app-specific password fallback). */
export function resolveAppStoreAuth(env: NodeJS.ProcessEnv): AppStoreAuthConfig {
  const apiKeyId = env.ASC_API_KEY_ID?.trim() ?? '';
  const apiIssuerId = env.ASC_API_ISSUER_ID?.trim() ?? '';
  const apiKeyP8 = env.ASC_API_KEY_P8?.trim() ?? '';

  if (apiKeyId || apiIssuerId || apiKeyP8) {
    if (!apiKeyId || !apiIssuerId || !apiKeyP8) {
      throw new Error(
        'Incomplete App Store Connect API Key configuration: set ASC_API_KEY_ID, ASC_API_ISSUER_ID, and ASC_API_KEY_P8 together.',
      );
    }
    const privateKeyPem = decodePemIfBase64(apiKeyP8);
    const trimmedPem = privateKeyPem.trim();
    return {
      mode: 'api-key',
      apiKeyId,
      apiIssuerId,
      privateKeyPem,
      secrets: [apiKeyP8, privateKeyPem, trimmedPem, trimmedPem.replace(/\n/g, '\\n')],
    };
  }

  const appleId = env.ASC_APPLE_ID?.trim() ?? '';
  const password = env.ASC_APP_SPECIFIC_PASSWORD?.trim() ?? '';
  const providerPublicId = env.ASC_PROVIDER_PUBLIC_ID?.trim() || undefined;

  if (appleId || password) {
    if (!appleId || !password) {
      throw new Error(
        'Incomplete App Store Apple ID configuration: set both ASC_APPLE_ID and ASC_APP_SPECIFIC_PASSWORD.',
      );
    }
    return {
      mode: 'apple-id',
      appleId,
      password,
      providerPublicId,
      secrets: [password],
    };
  }

  throw new Error(
    'Missing App Store Connect credentials. Configure ASC_API_KEY_ID + ASC_API_ISSUER_ID + ASC_API_KEY_P8, or ASC_APPLE_ID + ASC_APP_SPECIFIC_PASSWORD.',
  );
}

async function withPreparedAltoolAuth<T>({
  auth,
  baseEnv,
  tempRoot,
  fn,
}: {
  auth: AppStoreAuthConfig;
  baseEnv: NodeJS.ProcessEnv;
  tempRoot?: string;
  fn: (ctx: { args: string[]; env: NodeJS.ProcessEnv; secrets: string[] }) => Promise<T>;
}): Promise<T> {
  if (auth.mode === 'api-key') {
    const resolvedTempRoot = tempRoot || baseEnv.RUNNER_TEMP?.trim() || tmpdir();
    const keyDir = mkdtempSync(join(resolvedTempRoot, 'cherry-asc-key-'));
    try {
      const keyPath = join(keyDir, `AuthKey_${auth.apiKeyId}.p8`);
      writeFileSync(keyPath, auth.privateKeyPem, { mode: 0o600 });
      return await fn({
        args: ['--api-key', auth.apiKeyId, '--api-issuer', auth.apiIssuerId],
        env: { ...baseEnv, API_PRIVATE_KEYS_DIR: keyDir },
        secrets: auth.secrets,
      });
    } finally {
      rmSync(keyDir, { recursive: true, force: true });
    }
  }

  const args = ['-u', auth.appleId, '-p', '@env:ASC_APP_SPECIFIC_PASSWORD'];
  if (auth.providerPublicId) {
    args.push('--provider-public-id', auth.providerPublicId);
  }
  return fn({
    args,
    env: { ...baseEnv, ASC_APP_SPECIFIC_PASSWORD: auth.password },
    secrets: auth.secrets,
  });
}

function findBalancedJsonEnd(text: string, startIndex: number): number {
  const opener = text[startIndex];
  if (opener !== '{' && opener !== '[') return -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIndex; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{' || ch === '[') {
      depth += 1;
    } else if (ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
      if (depth < 0) return -1;
    }
  }
  return -1;
}

function parseAltoolJsonValue(raw: string): unknown | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Scan for embedded JSON payload in tool logs.
  }
  const lineStartRe = /(?:^|\r?\n)\s*(?=[[{])/g;
  for (const match of trimmed.matchAll(lineStartRe)) {
    const start = match.index + match[0].length;
    const end = findBalancedJsonEnd(trimmed, start);
    if (end >= start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        // Ignore non-JSON bracketed log lines and keep scanning for the JSON payload.
      }
    }
  }
  let pos = trimmed.indexOf('{');
  while (pos >= 0) {
    const end = findBalancedJsonEnd(trimmed, pos);
    if (end >= pos) {
      try {
        return JSON.parse(trimmed.slice(pos, end + 1));
      } catch {
        // Keep scanning for a valid JSON object.
      }
    }
    pos = trimmed.indexOf('{', pos + 1);
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractAltoolErrorText(parsed: Record<string, unknown> | null): string {
  if (!parsed) return '';
  const productErrors = parsed['product-errors'];
  if (Array.isArray(productErrors) && productErrors.length > 0) {
    return productErrors
      .map((entry) => {
        if (entry && typeof entry === 'object') {
          const item = entry as Record<string, unknown>;
          return [item.code, item.message, item['user-info']]
            .filter(Boolean)
            .map((part) => (typeof part === 'string' ? part : JSON.stringify(part)))
            .join(': ');
        }
        return String(entry);
      })
      .join('; ');
  }
  return '';
}

function extractStringField(obj: Record<string, unknown> | null, keys: string[]): string | null {
  if (!obj) return null;
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

/** Verify App Store Connect upload credentials using a read-only `xcrun altool --list-apps` check. */
export async function verifyAppStoreCredentials({
  env,
  run,
  appId = DEFAULT_ASC_APP_ID,
  expectedBundleId,
  tempRoot,
}: {
  env: NodeJS.ProcessEnv;
  run: RunStoreCommand;
  appId?: string;
  /** When set, the app returned for `appId` must report this bundle identifier. */
  expectedBundleId?: string;
  tempRoot?: string;
}): Promise<VerifyAppStoreCredentialsResult> {
  const auth = resolveAppStoreAuth(env);
  return withPreparedAltoolAuth({
    auth,
    baseEnv: env,
    tempRoot,
    fn: async ({ args, env: cmdEnv, secrets }) => {
      const result = await run(
        'xcrun',
        ['altool', '--list-apps', '--filter-apple-id', appId, '--output-format', 'json', ...args],
        { env: cmdEnv, secrets },
      );
      const parsedValue =
        parseAltoolJsonValue(result.stdout) ?? parseAltoolJsonValue(result.stderr);
      const parsedObject = asRecord(parsedValue);
      const productErrors = extractAltoolErrorText(parsedObject);
      if (result.exitCode !== 0 || productErrors) {
        const detail = sanitizeSecrets(
          productErrors || result.stderr || result.stdout,
          secrets,
          cmdEnv,
        );
        throw new Error(
          `xcrun altool --list-apps exited with ${result.exitCode ?? 'null'}${detail ? `: ${detail}` : ''}`,
        );
      }
      const appEntries = Array.isArray(parsedValue)
        ? parsedValue
        : Array.isArray(parsedObject?.apps)
          ? parsedObject.apps
          : Array.isArray(parsedObject?.['app-list'])
            ? parsedObject['app-list']
            : null;
      if (!appEntries) {
        throw new Error(
          `xcrun altool --list-apps returned an unsupported or empty response without confirming Apple ID ${appId}.`,
        );
      }
      const matchedApp = appEntries.find((entry) => {
        const record = asRecord(entry);
        return record && String(record.id ?? record['apple-id'] ?? '') === appId;
      });
      const matchedRecord = asRecord(matchedApp);
      if (!matchedRecord) {
        throw new Error(
          `App Store Connect credentials authenticated (${auth.mode}), but Apple ID ${appId} was not returned by xcrun altool --list-apps.`,
        );
      }
      const appName = extractStringField(matchedRecord, ['name']);
      const bundleId = extractStringField(matchedRecord, ['bundleId', 'bundle-id']);
      if (expectedBundleId && bundleId && bundleId !== expectedBundleId) {
        throw new Error(
          `App Store Connect Apple ID ${appId} belongs to bundle ${bundleId}, but app.json declares ${expectedBundleId}. Update DEFAULT_ASC_APP_ID in scripts/release/appStoreDirect.ts.`,
        );
      }
      const appLabel = [appName, bundleId ? `(${bundleId})` : null].filter(Boolean).join(' ');
      return {
        ok: true,
        authMode: auth.mode,
        appId,
        message: appLabel
          ? `Verified ${appLabel} via ${auth.mode}`
          : `Verified Apple ID ${appId} via ${auth.mode}`,
      };
    },
  });
}

/** Mint a short-lived ES256 JWT for App Store Connect REST API v1 requests. */
export function createAppStoreConnectJwt({
  apiKeyId,
  apiIssuerId,
  privateKeyPem,
  now = () => new Date(),
}: {
  apiKeyId: string;
  apiIssuerId: string;
  privateKeyPem: string;
  now?: () => Date;
}): string {
  const issuedAt = Math.floor(now().getTime() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: apiKeyId, typ: 'JWT' })).toString(
    'base64url',
  );
  const payload = Buffer.from(
    JSON.stringify({
      iss: apiIssuerId,
      iat: issuedAt,
      exp: issuedAt + 600,
      aud: 'appstoreconnect-v1',
    }),
  ).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const signature = sign('sha256', Buffer.from(signingInput), {
    key: privateKeyPem,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  return `${signingInput}.${signature}`;
}

/** Query App Store Connect REST API v1 build processing status for an Apple ID + build number. */
export async function checkAppStoreBuildStatus({
  env,
  appId = DEFAULT_ASC_APP_ID,
  bundleShortVersion,
  bundleVersion,
  fetchImpl = fetch,
  now = () => new Date(),
}: {
  env: NodeJS.ProcessEnv;
  appId?: string;
  bundleShortVersion?: string;
  bundleVersion: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}): Promise<AppStoreBuildStatusResult> {
  const auth = resolveAppStoreAuth(env);
  if (auth.mode !== 'api-key') {
    // Xcode 27 `altool --build-status` requires `--delivery-id`, and Apple ID auth cannot mint
    // App Store Connect REST API v1 JWTs. Skip pre-upload lookup in Apple ID mode.
    return { found: false, disposition: 'missing', buildStatus: null, deliveryId: null };
  }

  const jwt = createAppStoreConnectJwt({
    apiKeyId: auth.apiKeyId,
    apiIssuerId: auth.apiIssuerId,
    privateKeyPem: auth.privateKeyPem,
    now,
  });
  const secrets = [...auth.secrets, jwt];
  const trimmedShortVersion = bundleShortVersion?.trim() || '';
  const url =
    `${ASC_API_BASE}/builds?filter[app]=${encodeURIComponent(appId)}` +
    `&filter[version]=${encodeURIComponent(bundleVersion)}` +
    `&filter[preReleaseVersion.platform]=IOS` +
    (trimmedShortVersion
      ? `&filter[preReleaseVersion.version]=${encodeURIComponent(trimmedShortVersion)}`
      : '') +
    `&sort=-uploadedDate&fields[builds]=version,processingState,uploadedDate`;

  const response = await fetchImpl(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${jwt}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(ASC_API_TIMEOUT_MS),
  });
  const text = await response.text();
  if (!response.ok) {
    const detail = sanitizeSecrets(text, secrets, env);
    throw new Error(
      `App Store Connect builds lookup (${bundleVersion}) failed (${response.status})${detail ? `: ${detail}` : ''}`,
    );
  }

  let data: Array<{
    id?: string;
    attributes?: { version?: string; processingState?: string };
  }> = [];
  try {
    const parsed = JSON.parse(text) as {
      data?: Array<{
        id?: string;
        attributes?: { version?: string; processingState?: string };
      }>;
    };
    if (Array.isArray(parsed.data)) {
      data = parsed.data;
    }
  } catch (error) {
    throw new Error(`App Store Connect builds lookup (${bundleVersion}) returned invalid JSON.`, {
      cause: error,
    });
  }

  const expectedVersion = bundleVersion.trim();
  const matching = data.filter((entry) => {
    const entryVersion = entry.attributes?.version;
    return (
      typeof entryVersion !== 'string' ||
      !entryVersion.trim() ||
      entryVersion.trim() === expectedVersion
    );
  });
  if (matching.length === 0) {
    return { found: false, disposition: 'missing', buildStatus: null, deliveryId: null };
  }

  const getState = (entry: (typeof matching)[number]) =>
    entry.attributes?.processingState?.trim().toUpperCase() || '';
  const validEntry = matching.find((entry) => getState(entry) === 'VALID');
  if (validEntry) {
    return {
      found: true,
      disposition: 'accepted',
      buildStatus: 'VALID',
      deliveryId: validEntry.id?.trim() || null,
    };
  }
  const processingEntry = matching.find((entry) => getState(entry) === 'PROCESSING');
  if (processingEntry) {
    return {
      found: true,
      disposition: 'accepted',
      buildStatus: 'PROCESSING',
      deliveryId: processingEntry.id?.trim() || null,
    };
  }
  const failedEntry = matching.find((entry) => {
    const state = getState(entry);
    return state === 'INVALID' || state === 'FAILED';
  });
  if (failedEntry) {
    return {
      found: true,
      disposition: 'terminal-failed',
      buildStatus: getState(failedEntry),
      deliveryId: failedEntry.id?.trim() || null,
    };
  }
  const firstOther = matching[0]!;
  return {
    found: true,
    disposition: 'unknown',
    buildStatus: firstOther.attributes?.processingState?.trim() || null,
    deliveryId: firstOther.id?.trim() || null,
  };
}

function resolveExistingBuildStatus(
  status: AppStoreBuildStatusResult,
  {
    authMode,
    appId,
    bundleId,
    bundleShortVersion,
    bundleVersion,
    sha256,
  }: {
    authMode: AppStoreAuthMode;
    appId: string;
    bundleId: string;
    bundleShortVersion: string;
    bundleVersion: string;
    sha256: string;
  },
): UploadAppStoreIpaResult | null {
  if (status.disposition === 'missing') {
    return null;
  }
  if (status.disposition === 'accepted') {
    return {
      action: 'reconciled-succeeded',
      authMode,
      appId,
      bundleId,
      bundleVersion,
      deliveryId: status.deliveryId,
      buildStatus: status.buildStatus,
      sha256,
    };
  }
  if (status.disposition === 'terminal-failed') {
    throw new Error(
      `App Store Connect build ${bundleShortVersion} (${bundleVersion}) is in terminal state ${status.buildStatus}; refusing to mark upload succeeded. Rebuild with a new build number.`,
    );
  }
  throw new Error(
    `App Store Connect build ${bundleShortVersion} (${bundleVersion}) has unrecognized processingState "${status.buildStatus ?? 'empty'}"; refusing to mark upload succeeded.`,
  );
}

/** Directly upload an exported iOS IPA to App Store Connect via `xcrun altool --upload-package`. */
export async function uploadAppStoreIpaDirect({
  ipaPath,
  expectedSha256,
  appId = DEFAULT_ASC_APP_ID,
  bundleId = DEFAULT_IOS_BUNDLE_ID,
  bundleShortVersion,
  bundleVersion,
  env,
  run,
  fetchImpl = fetch,
  sleep = defaultSleep,
  tempRoot,
  now = () => new Date(),
}: {
  ipaPath: string;
  expectedSha256?: string;
  appId?: string;
  bundleId?: string;
  bundleShortVersion: string;
  bundleVersion?: string;
  env: NodeJS.ProcessEnv;
  run: RunStoreCommand;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  tempRoot?: string;
  now?: () => Date;
}): Promise<UploadAppStoreIpaResult> {
  if (!existsSync(ipaPath) || !statSync(ipaPath).isFile()) {
    throw new Error(`iOS IPA artifact does not exist: ${ipaPath}`);
  }
  const evidence = await fileEvidence(ipaPath);
  const resolvedSha256 = (expectedSha256 ?? evidence.sha256).trim().toLowerCase();
  if (evidence.sha256.toLowerCase() !== resolvedSha256) {
    throw new Error(
      `Archived IPA SHA-256 mismatch: expected ${resolvedSha256}, got ${evidence.sha256}.`,
    );
  }

  const trimmedBundleVersion = bundleVersion?.trim() || null;
  const auth = resolveAppStoreAuth(env);

  if (trimmedBundleVersion && auth.mode === 'api-key') {
    const existing = await checkAppStoreBuildStatus({
      env,
      appId,
      bundleShortVersion,
      bundleVersion: trimmedBundleVersion,
      fetchImpl,
      now,
    });
    const resolved = resolveExistingBuildStatus(existing, {
      authMode: auth.mode,
      appId,
      bundleId,
      bundleShortVersion,
      bundleVersion: trimmedBundleVersion,
      sha256: resolvedSha256,
    });
    if (resolved) {
      return resolved;
    }
  }

  return withPreparedAltoolAuth({
    auth,
    baseEnv: env,
    tempRoot,
    fn: async ({ args, env: cmdEnv, secrets }) => {
      const uploadArgs = [
        'altool',
        '--upload-package',
        ipaPath,
        '--type',
        'ios',
        '--apple-id',
        appId,
        '--bundle-id',
        bundleId,
        '--bundle-short-version-string',
        bundleShortVersion,
        ...(trimmedBundleVersion ? ['--bundle-version', trimmedBundleVersion] : []),
        '--output-format',
        'json',
        ...args,
      ];

      for (let attempt = 1; attempt <= UPLOAD_ATTEMPTS; attempt++) {
        const result = await run('xcrun', uploadArgs, {
          env: cmdEnv,
          streamOutput: true,
          logPrefix: 'submit-ios',
          secrets,
        });
        const parsed = asRecord(
          parseAltoolJsonValue(result.stdout) ?? parseAltoolJsonValue(result.stderr),
        );
        const productErrors = extractAltoolErrorText(parsed);
        const rawCombined = `${productErrors}\n${result.stderr}\n${result.stdout}`;

        if (result.exitCode === 0 && !productErrors) {
          return {
            action: 'uploaded',
            authMode: auth.mode,
            appId,
            bundleId,
            bundleVersion: trimmedBundleVersion,
            deliveryId: extractStringField(parsed, ['delivery-uuid', 'delivery-id']),
            buildStatus: extractStringField(parsed, ['build-status', 'success-message']),
            sha256: resolvedSha256,
          };
        }

        if (REDUNDANT_BINARY_RE.test(rawCombined)) {
          if (trimmedBundleVersion && auth.mode === 'api-key') {
            for (let poll = 1; poll <= RECONCILE_POLL_ATTEMPTS; poll++) {
              const reconciled = await checkAppStoreBuildStatus({
                env,
                appId,
                bundleShortVersion,
                bundleVersion: trimmedBundleVersion,
                fetchImpl,
                now,
              });
              const resolved = resolveExistingBuildStatus(reconciled, {
                authMode: auth.mode,
                appId,
                bundleId,
                bundleShortVersion,
                bundleVersion: trimmedBundleVersion,
                sha256: resolvedSha256,
              });
              if (resolved) {
                return resolved;
              }
              if (poll < RECONCILE_POLL_ATTEMPTS) {
                await sleep(RECONCILE_POLL_BASE_DELAY_MS * poll);
              }
            }
            throw new Error(
              `App Store Connect reported a redundant binary upload for ${bundleShortVersion} (${trimmedBundleVersion}), but /v1/builds has not yet surfaced the build after ${RECONCILE_POLL_ATTEMPTS} check(s). Verify the build status in App Store Connect before retrying.`,
            );
          }
          if (auth.mode === 'apple-id') {
            throw new Error(
              `App Store Connect reported a redundant binary upload${trimmedBundleVersion ? ` for ${bundleShortVersion} (${trimmedBundleVersion})` : ''}, and Apple ID authentication cannot query /v1/builds to distinguish VALID/PROCESSING from INVALID/FAILED. Check App Store Connect manually or configure Team API Key secrets.`,
            );
          }
        } else {
          const canRetry = attempt < UPLOAD_ATTEMPTS && TRANSIENT_ERROR_RE.test(rawCombined);
          if (canRetry) {
            await sleep(RETRY_DELAY_MS * attempt);
            if (trimmedBundleVersion && auth.mode === 'api-key') {
              const statusAfterTimeout = await checkAppStoreBuildStatus({
                env,
                appId,
                bundleShortVersion,
                bundleVersion: trimmedBundleVersion,
                fetchImpl,
                now,
              });
              const resolved = resolveExistingBuildStatus(statusAfterTimeout, {
                authMode: auth.mode,
                appId,
                bundleId,
                bundleShortVersion,
                bundleVersion: trimmedBundleVersion,
                sha256: resolvedSha256,
              });
              if (resolved) {
                return resolved;
              }
            }
            continue;
          }
        }

        const detail = sanitizeSecrets(
          productErrors || result.stderr || result.stdout,
          secrets,
          cmdEnv,
        );
        throw new Error(
          `xcrun altool --upload-package exited with ${result.exitCode ?? 'null'}${detail ? `: ${detail}` : ''}`,
        );
      }

      throw new Error('xcrun altool --upload-package failed after retries.');
    },
  });
}
