import { createSign } from 'node:crypto';
import { existsSync, openAsBlob, statSync } from 'node:fs';

import { fileEvidence, sanitizeSecrets } from './shared';

export const DEFAULT_GOOGLE_PLAY_PACKAGE = 'com.cherryai.cherrystudio_app';
export const DEFAULT_GOOGLE_PLAY_TRACK = 'production';
export type GooglePlayReleaseStatus = 'draft' | 'completed';
export const DEFAULT_GOOGLE_PLAY_RELEASE_STATUS: GooglePlayReleaseStatus = 'draft';

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ANDROID_PUBLISHER_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const API_BASE = 'https://androidpublisher.googleapis.com/androidpublisher/v3';
const UPLOAD_BASE = 'https://androidpublisher.googleapis.com/upload/androidpublisher/v3';
const UPLOAD_ATTEMPTS = 3;
const METADATA_ATTEMPTS = 2;
const RETRY_DELAY_MS = 3_000;
const API_TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MS = 8 * 60_000;
const CHANGES_IN_REVIEW_PARAM = 'changesInReviewBehavior=ERROR_IF_IN_REVIEW';

export interface GoogleServiceAccountCredentials {
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
  rawSecrets: string[];
}

export interface VerifyGooglePlayCredentialsResult {
  ok: true;
  clientEmail: string;
  packageName: string;
  track: string;
  releaseCount: number;
  latestReleaseName: string | null;
  latestReleaseStatus: string | null;
}

export interface UploadGooglePlayBundleResult {
  action: 'uploaded' | 'reconciled-succeeded';
  packageName: string;
  track: string;
  releaseStatus: string;
  editId: string;
  deliveryId: string;
  versionCode: number;
  sha256: string;
}

interface GooglePlayTrackRelease {
  name?: string;
  status?: string;
  versionCodes?: string[];
}

interface GooglePlayTrackResponse {
  track?: string;
  releases?: GooglePlayTrackRelease[];
}

interface GooglePlayBundle {
  versionCode?: number;
  sha1?: string;
  sha256?: string;
}

interface GooglePlayBundlesListResponse {
  bundles?: GooglePlayBundle[];
}

class GoogleHttpError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.name = 'GoogleHttpError';
    this.status = status;
    this.retryable = retryable;
  }
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolvePromise) => setTimeout(resolvePromise, ms));

const defaultCreateFileBody = async (filePath: string): Promise<BodyInit> => openAsBlob(filePath);

function parseServiceAccountObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is empty.');
  }
  const candidates = [trimmed];
  if (!trimmed.startsWith('{')) {
    candidates.push(Buffer.from(trimmed, 'base64').toString('utf8').trim());
  }
  for (const candidate of candidates) {
    if (!candidate.startsWith('{')) continue;
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try next encoding candidate before rejecting.
    }
  }
  throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON must be valid JSON or base64-encoded JSON.');
}

/** Parse a Google Play Service Account JSON string (raw or base64-encoded). */
export function parseGoogleServiceAccountJson(raw: string): GoogleServiceAccountCredentials {
  const parsed = parseServiceAccountObject(raw);
  if (typeof parsed.type === 'string' && parsed.type !== 'service_account') {
    throw new Error(
      `Unsupported Google credential type "${parsed.type}"; expected "service_account".`,
    );
  }
  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  const rawPrivateKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
  const privateKey = rawPrivateKey.replace(/\\n/g, '\n').trim();
  const tokenUri =
    typeof parsed.token_uri === 'string' && parsed.token_uri.trim()
      ? parsed.token_uri.trim()
      : GOOGLE_OAUTH_TOKEN_URL;

  if (!clientEmail || !clientEmail.includes('@')) {
    throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is missing a valid client_email.');
  }
  if (!privateKey.includes('PRIVATE KEY')) {
    throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is missing a valid PEM private_key.');
  }

  return {
    clientEmail,
    privateKey,
    tokenUri,
    rawSecrets: [raw.trim(), rawPrivateKey, privateKey, privateKey.replace(/\n/g, '\\n')].filter(
      Boolean,
    ),
  };
}

function createServiceAccountJwtAssertion({
  credentials,
  now = () => new Date(),
}: {
  credentials: GoogleServiceAccountCredentials;
  now?: () => Date;
}): string {
  const issuedAt = Math.floor(now().getTime() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claimSet = Buffer.from(
    JSON.stringify({
      iss: credentials.clientEmail,
      scope: ANDROID_PUBLISHER_SCOPE,
      aud: credentials.tokenUri,
      iat: issuedAt,
      exp: issuedAt + 3600,
    }),
  ).toString('base64url');
  const signingInput = `${header}.${claimSet}`;
  const signature = createSign('RSA-SHA256')
    .update(signingInput)
    .end()
    .sign(credentials.privateKey, 'base64url');
  return `${signingInput}.${signature}`;
}

/** Mint a short-lived OAuth2 access token for the Android Publisher API. */
export async function fetchGooglePlayAccessToken({
  credentials,
  fetchImpl = fetch,
  sleep = defaultSleep,
  now = () => new Date(),
}: {
  credentials: GoogleServiceAccountCredentials;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}): Promise<string> {
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= METADATA_ATTEMPTS; attempt++) {
    try {
      const assertion = createServiceAccountJwtAssertion({ credentials, now });
      const response = await fetchImpl(credentials.tokenUri, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }).toString(),
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
      const text = await response.text();
      let parsed: { access_token?: string } = {};
      try {
        parsed = JSON.parse(text) as { access_token?: string };
      } catch {
        // Handled by status/token checks below.
      }
      if (!response.ok || typeof parsed.access_token !== 'string' || !parsed.access_token.trim()) {
        const detail = sanitizeSecrets(text, credentials.rawSecrets);
        throw new GoogleHttpError(
          `Google OAuth2 token exchange failed (${response.status})${detail ? `: ${detail}` : ''}`,
          response.status,
          isRetryableStatus(response.status),
        );
      }
      return parsed.access_token;
    } catch (error) {
      const retryable =
        error instanceof GoogleHttpError ? error.retryable : !(error instanceof SyntaxError);
      lastError = error instanceof Error ? error : new Error(String(error));
      if (!retryable || attempt >= METADATA_ATTEMPTS) {
        throw new Error(sanitizeSecrets(lastError.message, credentials.rawSecrets), {
          cause: error,
        });
      }
      await sleep(RETRY_DELAY_MS * attempt);
    }
  }
  throw lastError ?? new Error('Google OAuth2 token exchange failed after retries.');
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

async function googleJsonRequest<T>({
  url,
  method = 'GET',
  accessToken,
  body,
  secrets,
  fetchImpl,
  label,
  retryTransient = false,
  sleep = defaultSleep,
}: {
  url: string;
  method?: string;
  accessToken: string;
  body?: unknown;
  secrets: string[];
  fetchImpl: typeof fetch;
  label: string;
  retryTransient?: boolean;
  sleep?: (ms: number) => Promise<void>;
}): Promise<T> {
  const maxAttempts = retryTransient ? METADATA_ATTEMPTS : 1;
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      };
      let serializedBody: string | undefined;
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json; charset=utf-8';
        serializedBody = JSON.stringify(body);
      }
      const response = await fetchImpl(url, {
        method,
        headers,
        body: serializedBody,
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
      const text = await response.text();
      if (!response.ok) {
        const detail = sanitizeSecrets(text, secrets);
        throw new GoogleHttpError(
          `${label} failed (${response.status})${detail ? `: ${detail}` : ''}`,
          response.status,
          isRetryableStatus(response.status),
        );
      }
      if (!text.trim()) {
        return {} as T;
      }
      return JSON.parse(text) as T;
    } catch (error) {
      const retryable =
        error instanceof GoogleHttpError ? error.retryable : !(error instanceof SyntaxError);
      lastError = error instanceof Error ? error : new Error(String(error));
      if (!retryTransient || !retryable || attempt >= maxAttempts) {
        if (error instanceof GoogleHttpError || error instanceof SyntaxError) {
          throw error;
        }
        throw new Error(sanitizeSecrets(lastError.message, secrets), { cause: error });
      }
      await sleep(RETRY_DELAY_MS * attempt);
    }
  }
  throw lastError ?? new Error(`${label} failed after retries.`);
}

async function withGooglePlayEdit<T>({
  packageName,
  accessToken,
  secrets,
  fetchImpl,
  sleep = defaultSleep,
  fn,
}: {
  packageName: string;
  accessToken: string;
  secrets: string[];
  fetchImpl: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  fn: (editId: string) => Promise<{ result: T; commit: boolean }>;
}): Promise<T> {
  const pkg = encodeURIComponent(packageName);
  const edit = await googleJsonRequest<{ id?: string }>({
    url: `${API_BASE}/applications/${pkg}/edits`,
    method: 'POST',
    accessToken,
    body: {},
    secrets,
    fetchImpl,
    label: 'Google Play create edit',
    retryTransient: true,
    sleep,
  });
  const editId = edit.id?.trim();
  if (!editId) {
    throw new Error('Google Play edits.insert response did not include an edit id.');
  }

  let committed = false;
  let hasPrimaryError = false;
  let primaryError: unknown;
  let resultValue!: T;
  let cleanupError: Error | null = null;
  try {
    const { result, commit } = await fn(editId);
    if (commit) {
      const commitUrl = `${API_BASE}/applications/${pkg}/edits/${encodeURIComponent(editId)}:commit`;
      try {
        await googleJsonRequest<unknown>({
          url: `${commitUrl}?${CHANGES_IN_REVIEW_PARAM}`,
          method: 'POST',
          accessToken,
          secrets,
          fetchImpl,
          label: 'Google Play commit edit',
        });
      } catch (error) {
        if (
          error instanceof GoogleHttpError &&
          error.status === 400 &&
          /changesNotSentForReview/i.test(error.message) &&
          !/CHANGES_(?:ALREADY_)?IN_REVIEW/i.test(error.message)
        ) {
          await googleJsonRequest<unknown>({
            url: `${commitUrl}?changesNotSentForReview=true&${CHANGES_IN_REVIEW_PARAM}`,
            method: 'POST',
            accessToken,
            secrets,
            fetchImpl,
            label: 'Google Play commit edit (changesNotSentForReview)',
          });
        } else {
          throw error;
        }
      }
      committed = true;
    }
    resultValue = result;
  } catch (error) {
    hasPrimaryError = true;
    primaryError = error;
  } finally {
    if (!committed) {
      try {
        const deleteResponse = await fetchImpl(
          `${API_BASE}/applications/${pkg}/edits/${encodeURIComponent(editId)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${accessToken}` },
            signal: AbortSignal.timeout(API_TIMEOUT_MS),
          },
        );
        if (!deleteResponse.ok && deleteResponse.status !== 404) {
          const detail = sanitizeSecrets(await deleteResponse.text().catch(() => ''), secrets);
          cleanupError = new GoogleHttpError(
            `Google Play delete edit failed (${deleteResponse.status})${detail ? `: ${detail}` : ''}`,
            deleteResponse.status,
            isRetryableStatus(deleteResponse.status),
          );
        }
      } catch (error) {
        const rawMessage = error instanceof Error ? error.message : String(error);
        cleanupError = new Error(
          `Google Play delete edit failed: ${sanitizeSecrets(rawMessage, secrets)}`,
          { cause: error },
        );
      }
    }
  }
  if (hasPrimaryError) {
    throw primaryError;
  }
  if (cleanupError) {
    throw cleanupError;
  }
  return resultValue;
}

/** Perform a read-only credential and track check without committing any Play edit. */
export async function verifyGooglePlayCredentials({
  serviceAccountJson,
  packageName = DEFAULT_GOOGLE_PLAY_PACKAGE,
  track = DEFAULT_GOOGLE_PLAY_TRACK,
  fetchImpl = fetch,
  sleep = defaultSleep,
  now = () => new Date(),
}: {
  serviceAccountJson: string;
  packageName?: string;
  track?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}): Promise<VerifyGooglePlayCredentialsResult> {
  const credentials = parseGoogleServiceAccountJson(serviceAccountJson);
  const accessToken = await fetchGooglePlayAccessToken({ credentials, fetchImpl, sleep, now });
  const secrets = [...credentials.rawSecrets, accessToken];
  const pkg = encodeURIComponent(packageName);
  const encodedTrack = encodeURIComponent(track);

  return withGooglePlayEdit({
    packageName,
    accessToken,
    secrets,
    fetchImpl,
    sleep,
    fn: async (editId) => {
      const trackData = await googleJsonRequest<GooglePlayTrackResponse>({
        url: `${API_BASE}/applications/${pkg}/edits/${encodeURIComponent(editId)}/tracks/${encodedTrack}`,
        accessToken,
        secrets,
        fetchImpl,
        label: `Google Play read track ${track}`,
        retryTransient: true,
        sleep,
      });
      const releases = Array.isArray(trackData.releases) ? trackData.releases : [];
      const latest = releases[0];
      return {
        commit: false,
        result: {
          ok: true,
          clientEmail: credentials.clientEmail,
          packageName,
          track,
          releaseCount: releases.length,
          latestReleaseName: latest?.name ?? null,
          latestReleaseStatus: latest?.status ?? null,
        },
      };
    },
  });
}

function normalizeOptionalPositiveInt(value: string | undefined, label: string): number | null {
  if (!value || !value.trim()) return null;
  if (!/^\d+$/.test(value.trim())) {
    throw new Error(`Invalid ${label}: expected a positive integer, got "${value}".`);
  }
  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${label}: expected a positive integer, got "${value}".`);
  }
  return parsed;
}

function verifyReturnedBundleIntegrity({
  bundle,
  expectedVersionCode,
  expectedSha256,
  requireSha256 = false,
}: {
  bundle: GooglePlayBundle;
  expectedVersionCode: number | null;
  expectedSha256: string;
  requireSha256?: boolean;
}): number {
  const actualVersionCode = bundle.versionCode;
  if (typeof actualVersionCode !== 'number' || !Number.isInteger(actualVersionCode)) {
    throw new Error('Google Play bundle response did not include a numeric versionCode.');
  }
  if (expectedVersionCode !== null && actualVersionCode !== expectedVersionCode) {
    throw new Error(
      `Google Play bundle versionCode mismatch: expected ${expectedVersionCode}, got ${actualVersionCode}.`,
    );
  }
  const rawSha256 = typeof bundle.sha256 === 'string' ? bundle.sha256.trim().toLowerCase() : '';
  if (!rawSha256) {
    if (requireSha256) {
      throw new Error(
        `Google Play bundle ${actualVersionCode} did not include a sha256 digest for reconciliation.`,
      );
    }
  } else {
    if (!/^[a-f0-9]{64}$/.test(rawSha256)) {
      throw new Error(`Google Play bundle returned malformed SHA-256 digest "${bundle.sha256}".`);
    }
    if (rawSha256 !== expectedSha256.toLowerCase()) {
      throw new Error(
        `Google Play bundle SHA-256 mismatch: expected ${expectedSha256}, got ${rawSha256}.`,
      );
    }
  }
  return actualVersionCode;
}

function sliceUploadBody(body: BodyInit, offset: number): BodyInit {
  if (offset === 0) return body;
  if (!Number.isInteger(offset) || offset < 0) {
    throw new Error(`Invalid resumable upload offset: ${offset}`);
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return body.slice(offset);
  }
  if (body instanceof Uint8Array) {
    return body.subarray(offset) as unknown as BodyInit;
  }
  if (body instanceof ArrayBuffer) {
    return body.slice(offset);
  }
  throw new Error('Cannot slice resumable upload body at non-zero offset.');
}

async function createResumableSession({
  initUrl,
  fileSize,
  accessToken,
  secrets,
  fetchImpl,
}: {
  initUrl: string;
  fileSize: number;
  accessToken: string;
  secrets: string[];
  fetchImpl: typeof fetch;
}): Promise<string> {
  const startResponse = await fetchImpl(initUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=utf-8',
      'X-Upload-Content-Type': 'application/octet-stream',
      'X-Upload-Content-Length': String(fileSize),
    },
    body: '{}',
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  const startText = await startResponse.text();
  if (!startResponse.ok) {
    const detail = sanitizeSecrets(startText, secrets);
    throw new GoogleHttpError(
      `Google Play resumable upload init failed (${startResponse.status})${detail ? `: ${detail}` : ''}`,
      startResponse.status,
      isRetryableStatus(startResponse.status),
    );
  }
  const uploadLocation = startResponse.headers.get('location')?.trim();
  if (!uploadLocation) {
    throw new GoogleHttpError(
      'Google Play resumable upload init did not return a Location header.',
      startResponse.status,
      false,
    );
  }
  return uploadLocation;
}

async function uploadBundleResumable({
  packageName,
  editId,
  artifactPath,
  fileSize,
  accessToken,
  secrets,
  fetchImpl,
  createFileBody,
  sleep,
}: {
  packageName: string;
  editId: string;
  artifactPath: string;
  fileSize: number;
  accessToken: string;
  secrets: string[];
  fetchImpl: typeof fetch;
  createFileBody: (filePath: string) => Promise<BodyInit>;
  sleep: (ms: number) => Promise<void>;
}): Promise<GooglePlayBundle> {
  const pkg = encodeURIComponent(packageName);
  const initUrl = `${UPLOAD_BASE}/applications/${pkg}/edits/${encodeURIComponent(editId)}/bundles?uploadType=resumable`;
  let lastError: Error | null = null;
  let uploadLocation: string | null = null;
  let offset = 0;

  for (let attempt = 1; attempt <= UPLOAD_ATTEMPTS; attempt++) {
    try {
      if (uploadLocation === null) {
        uploadLocation = await createResumableSession({
          initUrl,
          fileSize,
          accessToken,
          secrets,
          fetchImpl,
        });
        offset = 0;
      } else {
        const statusResponse = await fetchImpl(uploadLocation, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Length': '0',
            'Content-Range': `bytes */${fileSize}`,
          },
          signal: AbortSignal.timeout(API_TIMEOUT_MS),
        });
        const statusText = await statusResponse.text();
        if (statusResponse.status === 200 || statusResponse.status === 201) {
          return JSON.parse(statusText) as GooglePlayBundle;
        }
        if (statusResponse.status === 308) {
          const rangeHeader = statusResponse.headers.get('range')?.trim();
          if (rangeHeader) {
            const match = /^bytes=0-(\d+)$/i.exec(rangeHeader);
            if (!match) {
              throw new GoogleHttpError(
                `Unexpected Range header in Google Play 308 response: "${rangeHeader}".`,
                308,
                false,
              );
            }
            const nextOffset = Number.parseInt(match[1]!, 10) + 1;
            if (!Number.isSafeInteger(nextOffset) || nextOffset < 0 || nextOffset >= fileSize) {
              throw new GoogleHttpError(
                `Google Play resumable upload reported invalid offset ${nextOffset} for ${fileSize}-byte bundle.`,
                308,
                false,
              );
            }
            offset = nextOffset;
          } else {
            offset = 0;
          }
        } else if (statusResponse.status === 404 || statusResponse.status === 410) {
          uploadLocation = null;
          offset = 0;
          uploadLocation = await createResumableSession({
            initUrl,
            fileSize,
            accessToken,
            secrets,
            fetchImpl,
          });
        } else {
          const detail = sanitizeSecrets(statusText, secrets);
          throw new GoogleHttpError(
            `Google Play resumable upload status check failed (${statusResponse.status})${detail ? `: ${detail}` : ''}`,
            statusResponse.status,
            isRetryableStatus(statusResponse.status),
          );
        }
      }

      const fullBody = await createFileBody(artifactPath);
      const chunkBody = sliceUploadBody(fullBody, offset);
      const putHeaders: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(fileSize - offset),
      };
      if (offset > 0) {
        putHeaders['Content-Range'] = `bytes ${offset}-${fileSize - 1}/${fileSize}`;
      }
      const putResponse = await fetchImpl(uploadLocation, {
        method: 'PUT',
        headers: putHeaders,
        body: chunkBody,
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      });
      const putText = await putResponse.text();
      if (putResponse.status === 200 || putResponse.status === 201) {
        return JSON.parse(putText) as GooglePlayBundle;
      }
      if (putResponse.status === 308) {
        throw new GoogleHttpError('Google Play resumable upload incomplete (308)', 308, true);
      }
      if (putResponse.status === 404 || putResponse.status === 410) {
        uploadLocation = null;
        offset = 0;
        const detail = sanitizeSecrets(putText, secrets);
        throw new GoogleHttpError(
          `Google Play resumable upload session expired (${putResponse.status})${detail ? `: ${detail}` : ''}`,
          putResponse.status,
          true,
        );
      }
      const detail = sanitizeSecrets(putText, secrets);
      throw new GoogleHttpError(
        `Google Play bundle upload failed (${putResponse.status})${detail ? `: ${detail}` : ''}`,
        putResponse.status,
        isRetryableStatus(putResponse.status),
      );
    } catch (error) {
      const retryable =
        error instanceof GoogleHttpError ? error.retryable : !(error instanceof SyntaxError);
      lastError = error instanceof Error ? error : new Error(String(error));
      if (!retryable || attempt >= UPLOAD_ATTEMPTS) {
        throw new Error(sanitizeSecrets(lastError.message, secrets), { cause: error });
      }
      await sleep(RETRY_DELAY_MS * attempt);
    }
  }

  throw lastError ?? new Error('Google Play bundle upload failed after retries.');
}

/** Directly upload an AAB to Google Play and stage a draft release on the target track. */
export async function uploadGooglePlayBundleDirect({
  artifactPath,
  expectedSha256,
  packageName = DEFAULT_GOOGLE_PLAY_PACKAGE,
  track = DEFAULT_GOOGLE_PLAY_TRACK,
  releaseStatus = DEFAULT_GOOGLE_PLAY_RELEASE_STATUS,
  releaseName,
  nativeBuildVersion,
  serviceAccountJson,
  fetchImpl = fetch,
  createFileBody = defaultCreateFileBody,
  sleep = defaultSleep,
  now = () => new Date(),
}: {
  artifactPath: string;
  expectedSha256?: string;
  packageName?: string;
  track?: string;
  releaseStatus?: GooglePlayReleaseStatus;
  releaseName?: string;
  nativeBuildVersion?: string;
  serviceAccountJson: string;
  fetchImpl?: typeof fetch;
  createFileBody?: (filePath: string) => Promise<BodyInit>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}): Promise<UploadGooglePlayBundleResult> {
  if (releaseStatus !== 'draft' && releaseStatus !== 'completed') {
    throw new Error(
      `Invalid Google Play releaseStatus "${String(releaseStatus)}"; expected "draft" or "completed".`,
    );
  }
  if (!existsSync(artifactPath) || !statSync(artifactPath).isFile()) {
    throw new Error(`Google Play artifact does not exist: ${artifactPath}`);
  }
  const evidence = await fileEvidence(artifactPath);
  const resolvedExpectedSha256 = (expectedSha256 ?? evidence.sha256).trim().toLowerCase();
  if (evidence.sha256.toLowerCase() !== resolvedExpectedSha256) {
    throw new Error(
      `Archived AAB SHA-256 mismatch: expected ${resolvedExpectedSha256}, got ${evidence.sha256}.`,
    );
  }

  const expectedVersionCode = normalizeOptionalPositiveInt(
    nativeBuildVersion,
    '--native-build-version',
  );
  const credentials = parseGoogleServiceAccountJson(serviceAccountJson);
  const accessToken = await fetchGooglePlayAccessToken({ credentials, fetchImpl, sleep, now });
  const secrets = [...credentials.rawSecrets, accessToken];
  const pkg = encodeURIComponent(packageName);
  const encodedTrack = encodeURIComponent(track);

  return withGooglePlayEdit<UploadGooglePlayBundleResult>({
    packageName,
    accessToken,
    secrets,
    fetchImpl,
    sleep,
    fn: async (editId) => {
      const encodedEdit = encodeURIComponent(editId);
      const bundlesData = await googleJsonRequest<GooglePlayBundlesListResponse>({
        url: `${API_BASE}/applications/${pkg}/edits/${encodedEdit}/bundles`,
        accessToken,
        secrets,
        fetchImpl,
        label: 'Google Play list bundles',
        retryTransient: true,
        sleep,
      });
      const trackData = await googleJsonRequest<GooglePlayTrackResponse>({
        url: `${API_BASE}/applications/${pkg}/edits/${encodedEdit}/tracks/${encodedTrack}`,
        accessToken,
        secrets,
        fetchImpl,
        label: `Google Play read track ${track}`,
        retryTransient: true,
        sleep,
      });

      const existingBundle =
        expectedVersionCode === null
          ? undefined
          : (bundlesData.bundles ?? []).find((b) => b.versionCode === expectedVersionCode);

      if (existingBundle) {
        const versionCode = verifyReturnedBundleIntegrity({
          bundle: existingBundle,
          expectedVersionCode,
          expectedSha256: resolvedExpectedSha256,
          requireSha256: true,
        });
        const existingRelease = (trackData.releases ?? []).find((release) =>
          (release.versionCodes ?? []).includes(String(versionCode)),
        );
        if (
          existingRelease &&
          (releaseStatus === 'draft' || existingRelease.status === releaseStatus)
        ) {
          return {
            commit: false,
            result: {
              action: 'reconciled-succeeded',
              packageName,
              track,
              releaseStatus: existingRelease.status ?? releaseStatus,
              editId,
              deliveryId: `${packageName}:${editId}:${versionCode}`,
              versionCode,
              sha256: resolvedExpectedSha256,
            },
          };
        }

        const newerRelease = (trackData.releases ?? []).find(
          (release) =>
            (releaseStatus === 'draft' || release.status === releaseStatus) &&
            (release.versionCodes ?? []).some((code) => {
              const parsed = Number.parseInt(code, 10);
              return Number.isFinite(parsed) && parsed > versionCode;
            }),
        );
        if (newerRelease) {
          return {
            commit: false,
            result: {
              action: 'reconciled-succeeded',
              packageName,
              track,
              releaseStatus: newerRelease.status ?? releaseStatus,
              editId,
              deliveryId: `${packageName}:${editId}:${versionCode}`,
              versionCode,
              sha256: resolvedExpectedSha256,
            },
          };
        }

        const effectiveReleaseName = releaseName?.trim() || String(versionCode);
        await googleJsonRequest<GooglePlayTrackResponse>({
          url: `${API_BASE}/applications/${pkg}/edits/${encodedEdit}/tracks/${encodedTrack}`,
          method: 'PUT',
          accessToken,
          body: {
            track,
            releases: [
              {
                name: effectiveReleaseName,
                versionCodes: [String(versionCode)],
                status: releaseStatus,
              },
            ],
          },
          secrets,
          fetchImpl,
          label: `Google Play update track ${track}`,
          retryTransient: true,
          sleep,
        });
        return {
          commit: true,
          result: {
            action: 'reconciled-succeeded',
            packageName,
            track,
            releaseStatus,
            editId,
            deliveryId: `${packageName}:${editId}:${versionCode}`,
            versionCode,
            sha256: resolvedExpectedSha256,
          },
        };
      }

      const uploadedBundle = await uploadBundleResumable({
        packageName,
        editId,
        artifactPath,
        fileSize: evidence.size,
        accessToken,
        secrets,
        fetchImpl,
        createFileBody,
        sleep,
      });
      const versionCode = verifyReturnedBundleIntegrity({
        bundle: uploadedBundle,
        expectedVersionCode,
        expectedSha256: resolvedExpectedSha256,
      });
      const effectiveReleaseName = releaseName?.trim() || String(versionCode);
      await googleJsonRequest<GooglePlayTrackResponse>({
        url: `${API_BASE}/applications/${pkg}/edits/${encodedEdit}/tracks/${encodedTrack}`,
        method: 'PUT',
        accessToken,
        body: {
          track,
          releases: [
            {
              name: effectiveReleaseName,
              versionCodes: [String(versionCode)],
              status: releaseStatus,
            },
          ],
        },
        secrets,
        fetchImpl,
        label: `Google Play update track ${track}`,
        retryTransient: true,
        sleep,
      });
      return {
        commit: true,
        result: {
          action: 'uploaded',
          packageName,
          track,
          releaseStatus,
          editId,
          deliveryId: `${packageName}:${editId}:${versionCode}`,
          versionCode,
          sha256: resolvedExpectedSha256,
        },
      };
    },
  });
}
