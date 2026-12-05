import { createSign } from 'node:crypto';
import { existsSync, openAsBlob, statSync } from 'node:fs';

import { fileEvidence, sanitizeSecrets } from './shared';

export const DEFAULT_GOOGLE_PLAY_PACKAGE = 'com.cherryai.cherrystudio_app';
export const DEFAULT_GOOGLE_PLAY_TRACK = 'production';

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ANDROID_PUBLISHER_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const API_BASE = 'https://androidpublisher.googleapis.com/androidpublisher/v3';
const UPLOAD_BASE = 'https://androidpublisher.googleapis.com/upload/androidpublisher/v3';
const UPLOAD_ATTEMPTS = 3;
const RETRY_DELAY_MS = 3_000;
const API_TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MS = 10 * 60_000;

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
  now = () => new Date(),
}: {
  credentials: GoogleServiceAccountCredentials;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}): Promise<string> {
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
      response.status >= 500 || response.status === 429,
    );
  }
  return parsed.access_token;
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
}: {
  url: string;
  method?: string;
  accessToken: string;
  body?: unknown;
  secrets: string[];
  fetchImpl: typeof fetch;
  label: string;
}): Promise<T> {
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
}

async function withGooglePlayEdit<T>({
  packageName,
  accessToken,
  secrets,
  fetchImpl,
  fn,
}: {
  packageName: string;
  accessToken: string;
  secrets: string[];
  fetchImpl: typeof fetch;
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
  });
  const editId = edit.id?.trim();
  if (!editId) {
    throw new Error('Google Play edits.insert response did not include an edit id.');
  }

  let committed = false;
  try {
    const { result, commit } = await fn(editId);
    if (commit) {
      const commitUrl = `${API_BASE}/applications/${pkg}/edits/${encodeURIComponent(editId)}:commit`;
      try {
        await googleJsonRequest<unknown>({
          url: commitUrl,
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
          /changesNotSentForReview/i.test(error.message)
        ) {
          await googleJsonRequest<unknown>({
            url: `${commitUrl}?changesNotSentForReview=true`,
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
    return result;
  } finally {
    if (!committed) {
      await fetchImpl(`${API_BASE}/applications/${pkg}/edits/${encodeURIComponent(editId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      }).catch(() => {});
    }
  }
}

/** Perform a read-only credential and track check without committing any Play edit. */
export async function verifyGooglePlayCredentials({
  serviceAccountJson,
  packageName = DEFAULT_GOOGLE_PLAY_PACKAGE,
  track = DEFAULT_GOOGLE_PLAY_TRACK,
  fetchImpl = fetch,
  now = () => new Date(),
}: {
  serviceAccountJson: string;
  packageName?: string;
  track?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}): Promise<VerifyGooglePlayCredentialsResult> {
  const credentials = parseGoogleServiceAccountJson(serviceAccountJson);
  const accessToken = await fetchGooglePlayAccessToken({ credentials, fetchImpl, now });
  const secrets = [...credentials.rawSecrets, accessToken];
  const pkg = encodeURIComponent(packageName);
  const encodedTrack = encodeURIComponent(track);

  return withGooglePlayEdit({
    packageName,
    accessToken,
    secrets,
    fetchImpl,
    fn: async (editId) => {
      const trackData = await googleJsonRequest<GooglePlayTrackResponse>({
        url: `${API_BASE}/applications/${pkg}/edits/${encodeURIComponent(editId)}/tracks/${encodedTrack}`,
        accessToken,
        secrets,
        fetchImpl,
        label: `Google Play read track ${track}`,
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
}: {
  bundle: GooglePlayBundle;
  expectedVersionCode: number | null;
  expectedSha256: string;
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
  if (typeof bundle.sha256 === 'string' && bundle.sha256.trim()) {
    const remoteSha256 = bundle.sha256.trim().toLowerCase();
    if (/^[a-f0-9]{64}$/.test(remoteSha256) && remoteSha256 !== expectedSha256.toLowerCase()) {
      throw new Error(
        `Google Play bundle SHA-256 mismatch: expected ${expectedSha256}, got ${remoteSha256}.`,
      );
    }
  }
  return actualVersionCode;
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

  for (let attempt = 1; attempt <= UPLOAD_ATTEMPTS; attempt++) {
    try {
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
        throw new Error('Google Play resumable upload init did not return a Location header.');
      }

      const body = await createFileBody(artifactPath);
      const putResponse = await fetchImpl(uploadLocation, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(fileSize),
        },
        body,
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      });
      const putText = await putResponse.text();
      if (!putResponse.ok) {
        const detail = sanitizeSecrets(putText, secrets);
        throw new GoogleHttpError(
          `Google Play bundle upload failed (${putResponse.status})${detail ? `: ${detail}` : ''}`,
          putResponse.status,
          isRetryableStatus(putResponse.status),
        );
      }
      return JSON.parse(putText) as GooglePlayBundle;
    } catch (error) {
      const retryable = error instanceof GoogleHttpError ? error.retryable : true;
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
  releaseName?: string;
  nativeBuildVersion?: string;
  serviceAccountJson: string;
  fetchImpl?: typeof fetch;
  createFileBody?: (filePath: string) => Promise<BodyInit>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}): Promise<UploadGooglePlayBundleResult> {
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
  const accessToken = await fetchGooglePlayAccessToken({ credentials, fetchImpl, now });
  const secrets = [...credentials.rawSecrets, accessToken];
  const pkg = encodeURIComponent(packageName);
  const encodedTrack = encodeURIComponent(track);

  return withGooglePlayEdit<UploadGooglePlayBundleResult>({
    packageName,
    accessToken,
    secrets,
    fetchImpl,
    fn: async (editId) => {
      const encodedEdit = encodeURIComponent(editId);
      const bundlesData = await googleJsonRequest<GooglePlayBundlesListResponse>({
        url: `${API_BASE}/applications/${pkg}/edits/${encodedEdit}/bundles`,
        accessToken,
        secrets,
        fetchImpl,
        label: 'Google Play list bundles',
      });
      const trackData = await googleJsonRequest<GooglePlayTrackResponse>({
        url: `${API_BASE}/applications/${pkg}/edits/${encodedEdit}/tracks/${encodedTrack}`,
        accessToken,
        secrets,
        fetchImpl,
        label: `Google Play read track ${track}`,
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
        });
        const existingRelease = (trackData.releases ?? []).find((release) =>
          (release.versionCodes ?? []).includes(String(versionCode)),
        );
        if (existingRelease) {
          return {
            commit: false,
            result: {
              action: 'reconciled-succeeded',
              packageName,
              track,
              releaseStatus: existingRelease.status ?? 'draft',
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
                status: 'draft',
              },
            ],
          },
          secrets,
          fetchImpl,
          label: `Google Play update track ${track}`,
        });
        return {
          commit: true,
          result: {
            action: 'reconciled-succeeded',
            packageName,
            track,
            releaseStatus: 'draft',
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
              status: 'draft',
            },
          ],
        },
        secrets,
        fetchImpl,
        label: `Google Play update track ${track}`,
      });
      return {
        commit: true,
        result: {
          action: 'uploaded',
          packageName,
          track,
          releaseStatus: 'draft',
          editId,
          deliveryId: `${packageName}:${editId}:${versionCode}`,
          versionCode,
          sha256: resolvedExpectedSha256,
        },
      };
    },
  });
}
