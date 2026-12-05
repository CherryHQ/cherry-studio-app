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
const RETRY_DELAY_MS = 5_000;
const TRANSIENT_ERROR_RE =
  /timed out|timeout|temporarily unavailable|econnreset|econnrefused|enotfound|connection reset|network error|http\s*(?:429|500|502|503|504)|NSURLErrorDomain/i;
const REDUNDANT_BINARY_RE =
  /redundant binary upload|already been uploaded|already exists|bundle version .* must be higher/i;

export type AppStoreAuthMode = 'api-key' | 'apple-id';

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
    const keyDir = mkdtempSync(join(tempRoot ?? tmpdir(), 'cherry-asc-key-'));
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

function parseAltoolJsonValue(raw: string): unknown | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lineStartRe = /(?:^|\r?\n)\s*(?=[[{])/g;
  for (const match of trimmed.matchAll(lineStartRe)) {
    const start = match.index + match[0].length;
    try {
      return JSON.parse(trimmed.slice(start));
    } catch {
      // Ignore non-JSON bracketed log lines and keep scanning for the JSON payload.
    }
  }
  const objStart = trimmed.indexOf('{');
  if (objStart >= 0) {
    try {
      return JSON.parse(trimmed.slice(objStart));
    } catch {
      return null;
    }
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
  tempRoot,
}: {
  env: NodeJS.ProcessEnv;
  run: RunStoreCommand;
  appId?: string;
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
      if (Array.isArray(parsedValue)) {
        const matchedApp = parsedValue.find((entry) => {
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
        const appLabel = [appName, bundleId ? `(${bundleId})` : null].filter(Boolean).join(' ');
        return {
          ok: true,
          authMode: auth.mode,
          appId,
          message: appLabel
            ? `Verified ${appLabel} via ${auth.mode}`
            : `Verified Apple ID ${appId} via ${auth.mode}`,
        };
      }
      return {
        ok: true,
        authMode: auth.mode,
        appId,
        message:
          extractStringField(parsedObject, ['success-message']) ??
          `Authenticated with App Store Connect (${auth.mode})`,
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
  bundleVersion,
  fetchImpl = fetch,
  now = () => new Date(),
}: {
  env: NodeJS.ProcessEnv;
  appId?: string;
  bundleVersion: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}): Promise<AppStoreBuildStatusResult> {
  const auth = resolveAppStoreAuth(env);
  if (auth.mode !== 'api-key') {
    // Xcode 27 `altool --build-status` requires `--delivery-id`, and Apple ID auth cannot mint
    // App Store Connect REST API v1 JWTs. Skip pre-upload lookup in Apple ID mode.
    return { found: false, buildStatus: null, deliveryId: null };
  }

  const jwt = createAppStoreConnectJwt({
    apiKeyId: auth.apiKeyId,
    apiIssuerId: auth.apiIssuerId,
    privateKeyPem: auth.privateKeyPem,
    now,
  });
  const secrets = [...auth.secrets, jwt];
  const url =
    `${ASC_API_BASE}/builds?filter[app]=${encodeURIComponent(appId)}` +
    `&filter[version]=${encodeURIComponent(bundleVersion)}` +
    `&fields[builds]=version,processingState,uploadedDate`;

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

  const first = data[0];
  if (!first) {
    return { found: false, buildStatus: null, deliveryId: null };
  }
  return {
    found: true,
    buildStatus: first.attributes?.processingState?.trim() || null,
    deliveryId: first.id?.trim() || null,
  };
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
      bundleVersion: trimmedBundleVersion,
      fetchImpl,
      now,
    });
    if (existing.found) {
      return {
        action: 'reconciled-succeeded',
        authMode: auth.mode,
        appId,
        bundleId,
        bundleVersion: trimmedBundleVersion,
        deliveryId: existing.deliveryId,
        buildStatus: existing.buildStatus,
        sha256: resolvedSha256,
      };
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

        if (
          trimmedBundleVersion &&
          auth.mode === 'api-key' &&
          REDUNDANT_BINARY_RE.test(rawCombined)
        ) {
          const reconciled = await checkAppStoreBuildStatus({
            env,
            appId,
            bundleVersion: trimmedBundleVersion,
            fetchImpl,
            now,
          });
          if (reconciled.found) {
            return {
              action: 'reconciled-succeeded',
              authMode: auth.mode,
              appId,
              bundleId,
              bundleVersion: trimmedBundleVersion,
              deliveryId: reconciled.deliveryId,
              buildStatus: reconciled.buildStatus,
              sha256: resolvedSha256,
            };
          }
        }

        const canRetry = attempt < UPLOAD_ATTEMPTS && TRANSIENT_ERROR_RE.test(rawCombined);
        if (canRetry) {
          await sleep(RETRY_DELAY_MS * attempt);
          continue;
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
