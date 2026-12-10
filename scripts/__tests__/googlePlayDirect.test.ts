import { createHash, createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DEFAULT_GOOGLE_PLAY_PACKAGE,
  DEFAULT_GOOGLE_PLAY_TRACK,
  fetchGooglePlayAccessToken,
  parseGoogleServiceAccountJson,
  uploadGooglePlayBundleDirect,
  verifyGooglePlayCredentials,
} from '../release/googlePlayDirect';

const { privateKey: TEST_PRIVATE_KEY, publicKey: TEST_PUBLIC_KEY } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const TEST_CLIENT_EMAIL =
  'cherry-mobile-direct-release@cherry-studio-play-release.iam.gserviceaccount.com';
const TEST_TOKEN_URI = 'https://oauth2.googleapis.com/token';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cherry-gp-direct-test-'));
  tempDirs.push(dir);
  return dir;
}

function makeServiceAccountJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'service_account',
    client_email: TEST_CLIENT_EMAIL,
    private_key: TEST_PRIVATE_KEY,
    token_uri: TEST_TOKEN_URI,
    ...overrides,
  });
}

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  const serialized = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(serialized, {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('googlePlayDirect', () => {
  describe('parseGoogleServiceAccountJson', () => {
    it('parses raw JSON, base64 JSON, and escaped newlines in private_key', () => {
      const raw = makeServiceAccountJson();
      const parsedRaw = parseGoogleServiceAccountJson(raw);
      expect(parsedRaw.clientEmail).toBe(TEST_CLIENT_EMAIL);
      expect(parsedRaw.tokenUri).toBe(TEST_TOKEN_URI);
      expect(parsedRaw.privateKey).toBe(TEST_PRIVATE_KEY.trim());

      const base64Raw = Buffer.from(raw, 'utf8').toString('base64');
      const parsedBase64 = parseGoogleServiceAccountJson(base64Raw);
      expect(parsedBase64.clientEmail).toBe(TEST_CLIENT_EMAIL);
      expect(parsedBase64.privateKey).toBe(TEST_PRIVATE_KEY.trim());

      const escapedJson = JSON.stringify({
        type: 'service_account',
        client_email: TEST_CLIENT_EMAIL,
        private_key: TEST_PRIVATE_KEY.replace(/\n/g, '\\n'),
      });
      const parsedEscaped = parseGoogleServiceAccountJson(escapedJson);
      expect(parsedEscaped.privateKey).toBe(TEST_PRIVATE_KEY.trim());
      expect(parsedEscaped.tokenUri).toBe(TEST_TOKEN_URI);
    });

    it('rejects empty, malformed, wrong-type, or incomplete service account JSON', () => {
      expect(() => parseGoogleServiceAccountJson('   ')).toThrow('empty');
      expect(() => parseGoogleServiceAccountJson('not-json-or-base64!')).toThrow(
        'valid JSON or base64-encoded JSON',
      );
      expect(() =>
        parseGoogleServiceAccountJson(makeServiceAccountJson({ type: 'authorized_user' })),
      ).toThrow('Unsupported Google credential type');
      expect(() =>
        parseGoogleServiceAccountJson(makeServiceAccountJson({ client_email: 'invalid' })),
      ).toThrow('client_email');
      expect(() =>
        parseGoogleServiceAccountJson(makeServiceAccountJson({ private_key: 'not-a-pem-key' })),
      ).toThrow('private_key');
    });
  });

  describe('fetchGooglePlayAccessToken', () => {
    it('signs a valid RS256 JWT assertion and exchanges it for an OAuth access token', async () => {
      const credentials = parseGoogleServiceAccountJson(makeServiceAccountJson());
      const fixedNow = new Date('2026-12-05T01:00:00.000Z');
      const expectedIat = Math.floor(fixedNow.getTime() / 1000);

      let capturedAssertion = '';
      const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
        expect(String(input)).toBe(TEST_TOKEN_URI);
        expect(init?.method).toBe('POST');
        const params = new URLSearchParams(String(init?.body ?? ''));
        expect(params.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
        capturedAssertion = params.get('assertion') ?? '';
        return jsonResponse(200, { access_token: 'gp-access-token-123' });
      });

      const token = await fetchGooglePlayAccessToken({
        credentials,
        fetchImpl,
        now: () => fixedNow,
      });
      expect(token).toBe('gp-access-token-123');

      const [encodedHeader, encodedClaims, encodedSig] = capturedAssertion.split('.');
      expect(encodedHeader).toBeTruthy();
      expect(encodedClaims).toBeTruthy();
      expect(encodedSig).toBeTruthy();

      const header = JSON.parse(Buffer.from(encodedHeader!, 'base64url').toString('utf8'));
      const claims = JSON.parse(Buffer.from(encodedClaims!, 'base64url').toString('utf8'));
      expect(header).toEqual({ alg: 'RS256', typ: 'JWT' });
      expect(claims).toEqual({
        iss: TEST_CLIENT_EMAIL,
        scope: 'https://www.googleapis.com/auth/androidpublisher',
        aud: TEST_TOKEN_URI,
        iat: expectedIat,
        exp: expectedIat + 3600,
      });

      const verifier = createVerify('RSA-SHA256');
      verifier.update(`${encodedHeader}.${encodedClaims}`);
      expect(verifier.verify(TEST_PUBLIC_KEY, Buffer.from(encodedSig!, 'base64url'))).toBe(true);
    });

    it('redacts raw private key material when OAuth token exchange fails', async () => {
      const saJson = makeServiceAccountJson();
      const credentials = parseGoogleServiceAccountJson(saJson);
      const fetchImpl: typeof fetch = jest.fn(async () =>
        jsonResponse(401, {
          error: 'invalid_grant',
          echoedKey: TEST_PRIVATE_KEY.trim(),
          echoedJson: saJson,
        }),
      );

      let caught: Error | undefined;
      try {
        await fetchGooglePlayAccessToken({ credentials, fetchImpl });
      } catch (error) {
        caught = error as Error;
      }
      expect(caught).toBeDefined();
      expect(caught!.message).toContain('Google OAuth2 token exchange failed (401)');
      expect(caught!.message).not.toContain(TEST_PRIVATE_KEY.trim());
      expect(caught!.message).not.toContain('BEGIN PRIVATE KEY');
    });
  });

  describe('verifyGooglePlayCredentials', () => {
    it('creates a read-only edit, reads production track, and deletes the edit without committing', async () => {
      const requests: Array<{ method: string; url: string }> = [];
      const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        requests.push({ method, url });

        if (url === TEST_TOKEN_URI) {
          return jsonResponse(200, { access_token: 'gp-token-verify' });
        }
        if (method === 'POST' && url.endsWith('/edits')) {
          return jsonResponse(200, { id: 'edit-ro-1' });
        }
        if (method === 'GET' && url.endsWith('/edits/edit-ro-1/tracks/production')) {
          return jsonResponse(200, {
            track: 'production',
            releases: [{ name: '0.7.0', status: 'completed', versionCodes: ['318'] }],
          });
        }
        if (method === 'DELETE' && url.endsWith('/edits/edit-ro-1')) {
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const result = await verifyGooglePlayCredentials({
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl,
      });

      expect(result).toEqual({
        ok: true,
        clientEmail: TEST_CLIENT_EMAIL,
        packageName: DEFAULT_GOOGLE_PLAY_PACKAGE,
        track: DEFAULT_GOOGLE_PLAY_TRACK,
        releaseCount: 1,
        latestReleaseName: '0.7.0',
        latestReleaseStatus: 'completed',
      });
      expect(requests.some((r) => r.url.includes(':commit'))).toBe(false);
      expect(requests[requests.length - 1]).toMatchObject({
        method: 'DELETE',
        url: `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(DEFAULT_GOOGLE_PLAY_PACKAGE)}/edits/edit-ro-1`,
      });
    });

    it('always deletes the edit in finally even when reading the track fails', async () => {
      const requests: Array<{ method: string; url: string }> = [];
      const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        requests.push({ method, url });

        if (url === TEST_TOKEN_URI) {
          return jsonResponse(200, { access_token: 'gp-token-fail' });
        }
        if (method === 'POST' && url.endsWith('/edits')) {
          return jsonResponse(200, { id: 'edit-ro-err' });
        }
        if (method === 'GET' && url.endsWith('/edits/edit-ro-err/tracks/production')) {
          return jsonResponse(403, { error: { message: 'Forbidden' } });
        }
        if (method === 'DELETE' && url.endsWith('/edits/edit-ro-err')) {
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      await expect(
        verifyGooglePlayCredentials({
          serviceAccountJson: makeServiceAccountJson(),
          fetchImpl,
          sleep: async () => {},
        }),
      ).rejects.toThrow('Google Play read track production failed (403)');

      expect(
        requests.some((r) => r.method === 'DELETE' && r.url.endsWith('/edits/edit-ro-err')),
      ).toBe(true);
      expect(requests.some((r) => r.url.includes(':commit'))).toBe(false);
    });

    it('surfaces cleanup errors on success, allows 404 on DELETE, and never masks primary track-read failures', async () => {
      const fetchDelete500: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok' });
        if (method === 'POST' && url.endsWith('/edits'))
          return jsonResponse(200, { id: 'edit-d500' });
        if (method === 'GET' && url.endsWith('/edits/edit-d500/tracks/production')) {
          return jsonResponse(200, { track: 'production', releases: [] });
        }
        if (method === 'DELETE' && url.endsWith('/edits/edit-d500')) {
          return jsonResponse(500, { error: { message: 'Delete failed' } });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      await expect(
        verifyGooglePlayCredentials({
          serviceAccountJson: makeServiceAccountJson(),
          fetchImpl: fetchDelete500,
          sleep: async () => {},
        }),
      ).rejects.toThrow('Google Play delete edit failed (500)');

      const fetchDelete404: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok' });
        if (method === 'POST' && url.endsWith('/edits'))
          return jsonResponse(200, { id: 'edit-d404' });
        if (method === 'GET' && url.endsWith('/edits/edit-d404/tracks/production')) {
          return jsonResponse(200, { track: 'production', releases: [] });
        }
        if (method === 'DELETE' && url.endsWith('/edits/edit-d404')) {
          return new Response(null, { status: 404 });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      await expect(
        verifyGooglePlayCredentials({
          serviceAccountJson: makeServiceAccountJson(),
          fetchImpl: fetchDelete404,
          sleep: async () => {},
        }),
      ).resolves.toMatchObject({ ok: true, releaseCount: 0 });

      const fetchPrimaryAndDeleteFail: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok' });
        if (method === 'POST' && url.endsWith('/edits'))
          return jsonResponse(200, { id: 'edit-both' });
        if (method === 'GET' && url.endsWith('/edits/edit-both/tracks/production')) {
          return jsonResponse(403, { error: { message: 'Forbidden primary' } });
        }
        if (method === 'DELETE' && url.endsWith('/edits/edit-both')) {
          return jsonResponse(500, { error: { message: 'Delete also failed' } });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      await expect(
        verifyGooglePlayCredentials({
          serviceAccountJson: makeServiceAccountJson(),
          fetchImpl: fetchPrimaryAndDeleteFail,
          sleep: async () => {},
        }),
      ).rejects.toThrow('Google Play read track production failed (403)');
    });

    it('retries transient HTTP 503 on OAuth token exchange and GET track metadata', async () => {
      let tokenCalls = 0;
      let trackCalls = 0;
      const sleep = jest.fn(async () => {});

      const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === TEST_TOKEN_URI) {
          tokenCalls += 1;
          if (tokenCalls === 1) return jsonResponse(503, { error: 'backend_unavailable' });
          return jsonResponse(200, { access_token: 'gp-tok-retry' });
        }
        if (method === 'POST' && url.endsWith('/edits'))
          return jsonResponse(200, { id: 'edit-rt' });
        if (method === 'GET' && url.endsWith('/edits/edit-rt/tracks/production')) {
          trackCalls += 1;
          if (trackCalls === 1) return jsonResponse(503, { error: { message: 'Transient read' } });
          return jsonResponse(200, {
            track: 'production',
            releases: [{ name: '0.7.0', status: 'completed', versionCodes: ['318'] }],
          });
        }
        if (method === 'DELETE' && url.endsWith('/edits/edit-rt')) {
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const result = await verifyGooglePlayCredentials({
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl,
        sleep,
      });

      expect(result.ok).toBe(true);
      expect(tokenCalls).toBe(2);
      expect(trackCalls).toBe(2);
      expect(sleep).toHaveBeenCalledTimes(2);
    });
  });

  describe('uploadGooglePlayBundleDirect', () => {
    function makeAabFixture(bytes = Buffer.from('synthetic-aab-payload')) {
      const dir = makeTempDir();
      const aabPath = join(dir, 'app-release.aab');
      writeFileSync(aabPath, bytes);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      return { dir, aabPath, sha256 };
    }

    it('refuses missing artifact or local SHA-256 mismatch before making network calls', async () => {
      const fetchImpl = jest.fn() as unknown as typeof fetch;
      const missingPath = join(makeTempDir(), 'missing.aab');
      await expect(
        uploadGooglePlayBundleDirect({
          artifactPath: missingPath,
          serviceAccountJson: makeServiceAccountJson(),
          fetchImpl,
        }),
      ).rejects.toThrow('does not exist');

      const { aabPath } = makeAabFixture();
      await expect(
        uploadGooglePlayBundleDirect({
          artifactPath: aabPath,
          expectedSha256: 'b'.repeat(64),
          serviceAccountJson: makeServiceAccountJson(),
          fetchImpl,
        }),
      ).rejects.toThrow('Archived AAB SHA-256 mismatch');
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('performs resumable upload, writes ONLY the new draft release to production track, and commits', async () => {
      const { aabPath, sha256 } = makeAabFixture();
      const calls: Array<{ method: string; url: string; body?: unknown }> = [];
      let trackPutBody: Record<string, unknown> | undefined;

      const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push({ method, url, body: init?.body });

        if (url === TEST_TOKEN_URI) {
          return jsonResponse(200, { access_token: 'gp-access-upload' });
        }
        if (method === 'POST' && url.endsWith('/edits')) {
          return jsonResponse(200, { id: 'edit-319' });
        }
        if (method === 'GET' && url.endsWith('/edits/edit-319/bundles')) {
          return jsonResponse(200, { bundles: [] });
        }
        if (method === 'GET' && url.endsWith('/edits/edit-319/tracks/production')) {
          return jsonResponse(200, {
            track: 'production',
            releases: [{ name: '0.7.0', status: 'completed', versionCodes: ['318'] }],
          });
        }
        if (method === 'POST' && url.includes('/bundles?uploadType=resumable')) {
          return new Response('', {
            status: 200,
            headers: { Location: 'https://upload.example.test/resumable-session-319' },
          });
        }
        if (method === 'PUT' && url === 'https://upload.example.test/resumable-session-319') {
          expect(init?.body).toBeInstanceOf(Blob);
          return jsonResponse(200, { versionCode: 319, sha256 });
        }
        if (method === 'PUT' && url.endsWith('/edits/edit-319/tracks/production')) {
          trackPutBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          return jsonResponse(200, trackPutBody);
        }
        if (
          method === 'POST' &&
          url.endsWith('/edits/edit-319:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW')
        ) {
          return jsonResponse(200, { id: 'edit-319' });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const result = await uploadGooglePlayBundleDirect({
        artifactPath: aabPath,
        expectedSha256: sha256,
        releaseName: '0.7.1',
        nativeBuildVersion: '319',
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl,
        sleep: async () => {},
      });

      expect(result).toEqual({
        action: 'uploaded',
        packageName: DEFAULT_GOOGLE_PLAY_PACKAGE,
        track: 'production',
        releaseStatus: 'draft',
        editId: 'edit-319',
        deliveryId: `${DEFAULT_GOOGLE_PLAY_PACKAGE}:edit-319:319`,
        versionCode: 319,
        sha256,
      });

      expect(trackPutBody).toEqual({
        track: 'production',
        releases: [
          {
            name: '0.7.1',
            versionCodes: ['319'],
            status: 'draft',
          },
        ],
      });
      expect(JSON.stringify(trackPutBody)).not.toContain('318');
      expect(JSON.stringify(trackPutBody)).not.toContain('completed');
      expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    });

    it('resumes partial upload via Content-Range status query, handles 308/200/404, and cleans up on HTTP 400', async () => {
      const payload = Buffer.from('synthetic-aab-payload');
      const { aabPath, sha256 } = makeAabFixture(payload);
      let sessionPosts = 0;
      let chunkPutAttempts = 0;
      const retrySleep = jest.fn(async () => {});
      const receivedSlices: Buffer[] = [];
      const seenContentRanges: Array<string | null> = [];

      // Case 1: Initial PUT fails with 503 -> status query returns 308 Range: bytes=0-4 ->
      // next PUT sends remaining slice with Content-Range: bytes 5-20/21 -> returns 308 ->
      // status query returns 200 with completed bundle without re-sending bytes.
      const createFileBody = jest.fn(async () => Buffer.from(payload));
      const resumeFetch: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const headers = new Headers(init?.headers);
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok' });
        if (method === 'POST' && url.endsWith('/edits'))
          return jsonResponse(200, { id: 'edit-r1' });
        if (method === 'GET' && url.endsWith('/bundles')) return jsonResponse(200, { bundles: [] });
        if (method === 'GET' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, { track: 'production', releases: [] });
        }
        if (method === 'POST' && url.includes('uploadType=resumable')) {
          sessionPosts += 1;
          return new Response(null, {
            status: 200,
            headers: { Location: `https://upload.example.test/session-${sessionPosts}` },
          });
        }
        if (method === 'PUT' && url === 'https://upload.example.test/session-1') {
          if (headers.get('content-range') === `bytes */${payload.length}`) {
            expect(headers.get('content-length')).toBe('0');
            if (chunkPutAttempts === 1) {
              return new Response(null, { status: 308, headers: { Range: 'bytes=0-4' } });
            }
            return jsonResponse(200, { versionCode: 320, sha256 });
          }
          chunkPutAttempts += 1;
          seenContentRanges.push(headers.get('content-range'));
          receivedSlices.push(Buffer.from(init?.body as Uint8Array));
          if (chunkPutAttempts === 1) {
            return jsonResponse(503, { error: { message: 'Temporary backend error' } });
          }
          return new Response(null, { status: 308 });
        }
        if (method === 'PUT' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, {});
        }
        if (
          method === 'POST' &&
          url.endsWith('/edits/edit-r1:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW')
        ) {
          return jsonResponse(200, { id: 'edit-r1' });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const okResult = await uploadGooglePlayBundleDirect({
        artifactPath: aabPath,
        nativeBuildVersion: '320',
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl: resumeFetch,
        createFileBody,
        sleep: retrySleep,
      });
      expect(okResult.action).toBe('uploaded');
      expect(sessionPosts).toBe(1);
      expect(chunkPutAttempts).toBe(2);
      expect(createFileBody).toHaveBeenCalledTimes(2);
      expect(seenContentRanges).toEqual([null, `bytes 5-${payload.length - 1}/${payload.length}`]);
      expect(receivedSlices[0]?.equals(payload)).toBe(true);
      expect(receivedSlices[1]?.equals(payload.subarray(5))).toBe(true);
      expect(retrySleep).toHaveBeenCalledTimes(2);

      // Case 2: Status query returns 410 (expired session) -> creates fresh session and uploads from 0.
      let expiredSessionPosts = 0;
      let expiredUploadCount = 0;
      const expiredFetch: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const headers = new Headers(init?.headers);
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok' });
        if (method === 'POST' && url.endsWith('/edits'))
          return jsonResponse(200, { id: 'edit-exp' });
        if (method === 'GET' && url.endsWith('/bundles')) return jsonResponse(200, { bundles: [] });
        if (method === 'GET' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, { track: 'production', releases: [] });
        }
        if (method === 'POST' && url.includes('uploadType=resumable')) {
          expiredSessionPosts += 1;
          return new Response(null, {
            status: 200,
            headers: { Location: `https://upload.example.test/exp-${expiredSessionPosts}` },
          });
        }
        if (method === 'PUT' && url === 'https://upload.example.test/exp-1') {
          if (headers.get('content-range') === `bytes */${payload.length}`) {
            return new Response(null, { status: 410 });
          }
          expiredUploadCount += 1;
          return jsonResponse(503, { error: { message: 'Interrupted' } });
        }
        if (method === 'PUT' && url === 'https://upload.example.test/exp-2') {
          expiredUploadCount += 1;
          expect(headers.get('content-range')).toBeNull();
          expect(headers.get('content-length')).toBe(String(payload.length));
          return jsonResponse(200, { versionCode: 320, sha256 });
        }
        if (method === 'PUT' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, {});
        }
        if (
          method === 'POST' &&
          url.endsWith('/edits/edit-exp:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW')
        ) {
          return jsonResponse(200, { id: 'edit-exp' });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const expiredRecovered = await uploadGooglePlayBundleDirect({
        artifactPath: aabPath,
        nativeBuildVersion: '320',
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl: expiredFetch,
        createFileBody: async () => Buffer.from(payload),
        sleep: async () => {},
      });
      expect(expiredRecovered.action).toBe('uploaded');
      expect(expiredSessionPosts).toBe(2);
      expect(expiredUploadCount).toBe(2);

      let nonRetryUploadCount = 0;
      const deletes: string[] = [];
      const failFetch: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok' });
        if (method === 'POST' && url.endsWith('/edits'))
          return jsonResponse(200, { id: 'edit-400' });
        if (method === 'GET' && url.endsWith('/bundles')) return jsonResponse(200, { bundles: [] });
        if (method === 'GET' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, { track: 'production', releases: [] });
        }
        if (method === 'POST' && url.includes('uploadType=resumable')) {
          return new Response(null, {
            status: 200,
            headers: { Location: 'https://upload.example.test/bad-400' },
          });
        }
        if (method === 'PUT' && url === 'https://upload.example.test/bad-400') {
          nonRetryUploadCount += 1;
          return jsonResponse(400, { error: { message: 'Invalid AAB signature' } });
        }
        if (method === 'DELETE' && url.endsWith('/edits/edit-400')) {
          deletes.push(url);
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      await expect(
        uploadGooglePlayBundleDirect({
          artifactPath: aabPath,
          nativeBuildVersion: '320',
          serviceAccountJson: makeServiceAccountJson(),
          fetchImpl: failFetch,
          createFileBody: async () => Buffer.from('synthetic-aab-payload'),
          sleep: retrySleep,
        }),
      ).rejects.toThrow('Google Play bundle upload failed (400)');

      expect(nonRetryUploadCount).toBe(1);
      expect(deletes).toHaveLength(1);
    });

    it('rejects remote versionCode or SHA-256 mismatch and deletes the edit', async () => {
      const { aabPath, sha256 } = makeAabFixture();

      for (const remoteBundle of [
        { versionCode: 999, sha256 },
        { versionCode: 321, sha256: 'f'.repeat(64) },
      ]) {
        let deleted = false;
        const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
          const url = String(input);
          const method = init?.method ?? 'GET';
          if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok' });
          if (method === 'POST' && url.endsWith('/edits'))
            return jsonResponse(200, { id: 'edit-bad' });
          if (method === 'GET' && url.endsWith('/bundles'))
            return jsonResponse(200, { bundles: [] });
          if (method === 'GET' && url.endsWith('/tracks/production')) {
            return jsonResponse(200, { track: 'production', releases: [] });
          }
          if (method === 'POST' && url.includes('uploadType=resumable')) {
            return new Response('', {
              status: 200,
              headers: { Location: 'https://upload.example.test/s1' },
            });
          }
          if (method === 'PUT' && url === 'https://upload.example.test/s1') {
            return jsonResponse(200, remoteBundle);
          }
          if (method === 'DELETE' && url.endsWith('/edits/edit-bad')) {
            deleted = true;
            return new Response(null, { status: 204 });
          }
          throw new Error(`Unexpected request: ${method} ${url}`);
        });

        await expect(
          uploadGooglePlayBundleDirect({
            artifactPath: aabPath,
            expectedSha256: sha256,
            nativeBuildVersion: '321',
            serviceAccountJson: makeServiceAccountJson(),
            fetchImpl,
            createFileBody: async () => Buffer.from('synthetic-aab-payload'),
            sleep: async () => {},
          }),
        ).rejects.toThrow(
          remoteBundle.versionCode === 999
            ? 'Google Play bundle versionCode mismatch'
            : 'Google Play bundle SHA-256 mismatch',
        );
        expect(deleted).toBe(true);
      }
    });

    it('retries commit with changesNotSentForReview=true when Play rejects auto-review commit with HTTP 400', async () => {
      const { aabPath, sha256 } = makeAabFixture();
      const commitUrls: string[] = [];

      const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok' });
        if (method === 'POST' && url.endsWith('/edits'))
          return jsonResponse(200, { id: 'edit-cn' });
        if (method === 'GET' && url.endsWith('/bundles')) return jsonResponse(200, { bundles: [] });
        if (method === 'GET' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, { track: 'production', releases: [] });
        }
        if (method === 'POST' && url.includes('uploadType=resumable')) {
          return new Response('', {
            status: 200,
            headers: { Location: 'https://upload.example.test/s-cn' },
          });
        }
        if (method === 'PUT' && url === 'https://upload.example.test/s-cn') {
          return jsonResponse(200, { versionCode: 322, sha256 });
        }
        if (method === 'PUT' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, {});
        }
        if (method === 'POST' && url.includes(':commit')) {
          commitUrls.push(url);
          if (!url.includes('changesNotSentForReview=true')) {
            return jsonResponse(400, {
              error: {
                message:
                  'Changes cannot be sent for review automatically. Please set the query parameter changesNotSentForReview to true.',
              },
            });
          }
          return jsonResponse(200, { id: 'edit-cn' });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const result = await uploadGooglePlayBundleDirect({
        artifactPath: aabPath,
        expectedSha256: sha256,
        nativeBuildVersion: '322',
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl,
        createFileBody: async () => Buffer.from('synthetic-aab-payload'),
        sleep: async () => {},
      });

      expect(result.action).toBe('uploaded');
      expect(commitUrls).toEqual([
        `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(DEFAULT_GOOGLE_PLAY_PACKAGE)}/edits/edit-cn:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`,
        `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(DEFAULT_GOOGLE_PLAY_PACKAGE)}/edits/edit-cn:commit?changesNotSentForReview=true&changesInReviewBehavior=ERROR_IF_IN_REVIEW`,
      ]);
    });

    it('fails without retrying changesNotSentForReview when Play reports CHANGES_ALREADY_IN_REVIEW', async () => {
      const { aabPath, sha256 } = makeAabFixture();
      const commitUrls: string[] = [];
      let deleted = false;

      const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok' });
        if (method === 'POST' && url.endsWith('/edits'))
          return jsonResponse(200, { id: 'edit-inrev' });
        if (method === 'GET' && url.endsWith('/bundles')) return jsonResponse(200, { bundles: [] });
        if (method === 'GET' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, { track: 'production', releases: [] });
        }
        if (method === 'POST' && url.includes('uploadType=resumable')) {
          return new Response(null, {
            status: 200,
            headers: { Location: 'https://upload.example.test/s-inrev' },
          });
        }
        if (method === 'PUT' && url === 'https://upload.example.test/s-inrev') {
          return jsonResponse(200, { versionCode: 322, sha256 });
        }
        if (method === 'PUT' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, {});
        }
        if (method === 'POST' && url.includes(':commit')) {
          commitUrls.push(url);
          return jsonResponse(400, {
            error: {
              status: 'FAILED_PRECONDITION',
              message: 'CHANGES_ALREADY_IN_REVIEW: Cancel the active review before committing.',
            },
          });
        }
        if (method === 'DELETE' && url.endsWith('/edits/edit-inrev')) {
          deleted = true;
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      await expect(
        uploadGooglePlayBundleDirect({
          artifactPath: aabPath,
          expectedSha256: sha256,
          nativeBuildVersion: '322',
          serviceAccountJson: makeServiceAccountJson(),
          fetchImpl,
          createFileBody: async () => Buffer.from('synthetic-aab-payload'),
          sleep: async () => {},
        }),
      ).rejects.toThrow('CHANGES_ALREADY_IN_REVIEW');

      expect(commitUrls).toEqual([
        `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(DEFAULT_GOOGLE_PLAY_PACKAGE)}/edits/edit-inrev:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`,
      ]);
      expect(deleted).toBe(true);
    });

    it('reconciles idempotently when bundle is already on track or uploaded without track assignment', async () => {
      const { aabPath, sha256 } = makeAabFixture();

      // Case A: bundle exists AND is already on production track -> no upload, no commit, delete edit.
      const caseARequests: Array<{ method: string; url: string }> = [];
      const fetchCaseA: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        caseARequests.push({ method, url });
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok' });
        if (method === 'POST' && url.endsWith('/edits')) return jsonResponse(200, { id: 'edit-a' });
        if (method === 'GET' && url.endsWith('/bundles')) {
          return jsonResponse(200, { bundles: [{ versionCode: 323, sha256 }] });
        }
        if (method === 'GET' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, {
            track: 'production',
            releases: [{ name: '0.7.2', status: 'draft', versionCodes: ['323'] }],
          });
        }
        if (method === 'DELETE' && url.endsWith('/edits/edit-a')) {
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const resA = await uploadGooglePlayBundleDirect({
        artifactPath: aabPath,
        expectedSha256: sha256,
        nativeBuildVersion: '323',
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl: fetchCaseA,
      });
      expect(resA).toMatchObject({
        action: 'reconciled-succeeded',
        versionCode: 323,
        releaseStatus: 'draft',
      });
      expect(caseARequests.some((r) => r.url.includes('uploadType=resumable'))).toBe(false);
      expect(caseARequests.some((r) => r.url.includes(':commit'))).toBe(false);
      expect(caseARequests.some((r) => r.method === 'DELETE')).toBe(true);

      // Case B: bundle exists in edits.bundles, NOT yet assigned to production track -> assigns track + commits without re-uploading.
      const caseBRequests: Array<{ method: string; url: string }> = [];
      const fetchCaseB: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        caseBRequests.push({ method, url });
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok' });
        if (method === 'POST' && url.endsWith('/edits')) return jsonResponse(200, { id: 'edit-b' });
        if (method === 'GET' && url.endsWith('/bundles')) {
          return jsonResponse(200, { bundles: [{ versionCode: 324, sha256 }] });
        }
        if (method === 'GET' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, {
            track: 'production',
            releases: [{ name: '0.7.0', status: 'completed', versionCodes: ['318'] }],
          });
        }
        if (method === 'PUT' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, {});
        }
        if (
          method === 'POST' &&
          url.endsWith('/edits/edit-b:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW')
        ) {
          return jsonResponse(200, { id: 'edit-b' });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const resB = await uploadGooglePlayBundleDirect({
        artifactPath: aabPath,
        expectedSha256: sha256,
        releaseName: '0.7.2',
        nativeBuildVersion: '324',
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl: fetchCaseB,
      });
      expect(resB).toMatchObject({
        action: 'reconciled-succeeded',
        versionCode: 324,
        releaseStatus: 'draft',
      });
      expect(caseBRequests.some((r) => r.url.includes('uploadType=resumable'))).toBe(false);
      expect(caseBRequests.some((r) => r.url.includes(':commit'))).toBe(true);
      expect(caseBRequests.some((r) => r.method === 'DELETE')).toBe(false);

      // Case C: reconciliation must reject missing or malformed remote sha256 digests.
      for (const badBundle of [
        { versionCode: 326 },
        { versionCode: 326, sha256: 'not-a-sha256' },
      ]) {
        let deletedBad = false;
        const fetchBadReconcile: typeof fetch = jest.fn(async (input, init) => {
          const url = String(input);
          const method = init?.method ?? 'GET';
          if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok' });
          if (method === 'POST' && url.endsWith('/edits'))
            return jsonResponse(200, { id: 'edit-bad-digest' });
          if (method === 'GET' && url.endsWith('/bundles')) {
            return jsonResponse(200, { bundles: [badBundle] });
          }
          if (method === 'GET' && url.endsWith('/tracks/production')) {
            return jsonResponse(200, {
              track: 'production',
              releases: [{ name: '0.7.2', status: 'draft', versionCodes: ['326'] }],
            });
          }
          if (method === 'DELETE' && url.endsWith('/edits/edit-bad-digest')) {
            deletedBad = true;
            return new Response(null, { status: 204 });
          }
          throw new Error(`Unexpected request: ${method} ${url}`);
        });

        await expect(
          uploadGooglePlayBundleDirect({
            artifactPath: aabPath,
            expectedSha256: sha256,
            nativeBuildVersion: '326',
            serviceAccountJson: makeServiceAccountJson(),
            fetchImpl: fetchBadReconcile,
          }),
        ).rejects.toThrow(
          badBundle.sha256 ? 'malformed SHA-256 digest' : 'did not include a sha256 digest',
        );
        expect(deletedBad).toBe(true);
      }
    });

    it('redacts private keys and access tokens echoed by error responses', async () => {
      const { aabPath, sha256 } = makeAabFixture();
      const accessToken = 'secret-gp-oauth-token-xyz-999';

      const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: accessToken });
        if (method === 'POST' && url.endsWith('/edits'))
          return jsonResponse(200, { id: 'edit-sec' });
        if (method === 'GET' && url.endsWith('/bundles')) return jsonResponse(200, { bundles: [] });
        if (method === 'GET' && url.endsWith('/tracks/production')) {
          return jsonResponse(200, { track: 'production', releases: [] });
        }
        if (method === 'POST' && url.includes('uploadType=resumable')) {
          return new Response(`token=${accessToken} key=${TEST_PRIVATE_KEY.trim()}`, {
            status: 403,
          });
        }
        if (method === 'DELETE' && url.endsWith('/edits/edit-sec')) {
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      let caught: Error | undefined;
      try {
        await uploadGooglePlayBundleDirect({
          artifactPath: aabPath,
          expectedSha256: sha256,
          nativeBuildVersion: '325',
          serviceAccountJson: makeServiceAccountJson(),
          fetchImpl,
          createFileBody: async () => Buffer.from('synthetic-aab-payload'),
          sleep: async () => {},
        });
      } catch (error) {
        caught = error as Error;
      }

      expect(caught).toBeDefined();
      expect(caught!.message).not.toContain(accessToken);
      expect(caught!.message).not.toContain('BEGIN PRIVATE KEY');
      expect(caught!.message).toContain('[redacted]');
    });

    it('supports completed releaseStatus on internal track for fresh and reconciled uploads', async () => {
      const { aabPath, sha256 } = makeAabFixture();

      // Fresh upload on internal track with completed status
      let freshTrackPayload: unknown;
      const fetchFresh: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok-internal' });
        if (method === 'POST' && url.endsWith('/edits')) {
          return jsonResponse(200, { id: 'edit-internal-1' });
        }
        if (method === 'GET' && url.endsWith('/bundles')) {
          return jsonResponse(200, { bundles: [] });
        }
        if (method === 'GET' && url.endsWith('/tracks/internal')) {
          return jsonResponse(200, { track: 'internal', releases: [] });
        }
        if (method === 'POST' && url.includes('uploadType=resumable')) {
          return new Response(null, {
            status: 200,
            headers: { Location: 'https://upload.example.test/session-internal' },
          });
        }
        if (method === 'PUT' && url === 'https://upload.example.test/session-internal') {
          return jsonResponse(200, { versionCode: 401, sha256 });
        }
        if (method === 'PUT' && url.endsWith('/tracks/internal')) {
          freshTrackPayload = JSON.parse(String(init?.body ?? '{}'));
          return jsonResponse(200, {});
        }
        if (
          method === 'POST' &&
          url.endsWith('/edits/edit-internal-1:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW')
        ) {
          return jsonResponse(200, { id: 'edit-internal-1' });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const freshResult = await uploadGooglePlayBundleDirect({
        artifactPath: aabPath,
        expectedSha256: sha256,
        track: 'internal',
        releaseStatus: 'completed',
        releaseName: '0.7.0 (abc1234)',
        nativeBuildVersion: '401',
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl: fetchFresh,
        createFileBody: async () => Buffer.from('synthetic-aab-payload'),
        sleep: async () => {},
      });

      expect(freshResult).toMatchObject({
        action: 'uploaded',
        track: 'internal',
        releaseStatus: 'completed',
        versionCode: 401,
      });
      expect(freshTrackPayload).toEqual({
        track: 'internal',
        releases: [
          {
            name: '0.7.0 (abc1234)',
            versionCodes: ['401'],
            status: 'completed',
          },
        ],
      });

      // Reconciled existing bundle without track assignment -> assigns completed on internal track
      let reconciledTrackPayload: unknown;
      const fetchReconciled: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok-internal-2' });
        if (method === 'POST' && url.endsWith('/edits')) {
          return jsonResponse(200, { id: 'edit-internal-2' });
        }
        if (method === 'GET' && url.endsWith('/bundles')) {
          return jsonResponse(200, { bundles: [{ versionCode: 402, sha256 }] });
        }
        if (method === 'GET' && url.endsWith('/tracks/internal')) {
          return jsonResponse(200, { track: 'internal', releases: [] });
        }
        if (method === 'PUT' && url.endsWith('/tracks/internal')) {
          reconciledTrackPayload = JSON.parse(String(init?.body ?? '{}'));
          return jsonResponse(200, {});
        }
        if (
          method === 'POST' &&
          url.endsWith('/edits/edit-internal-2:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW')
        ) {
          return jsonResponse(200, { id: 'edit-internal-2' });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const reconciledResult = await uploadGooglePlayBundleDirect({
        artifactPath: aabPath,
        expectedSha256: sha256,
        track: 'internal',
        releaseStatus: 'completed',
        nativeBuildVersion: '402',
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl: fetchReconciled,
        sleep: async () => {},
      });

      expect(reconciledResult).toMatchObject({
        action: 'reconciled-succeeded',
        track: 'internal',
        releaseStatus: 'completed',
        versionCode: 402,
      });
      expect(reconciledTrackPayload).toEqual({
        track: 'internal',
        releases: [
          {
            name: '402',
            versionCodes: ['402'],
            status: 'completed',
          },
        ],
      });

      // Reconciled existing bundle with an existing draft release -> promotes to completed and commits
      let promotedPayload: unknown;
      let promotedCommitted = false;
      const fetchPromoteDraft: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok-internal-3' });
        if (method === 'POST' && url.endsWith('/edits')) {
          return jsonResponse(200, { id: 'edit-internal-3' });
        }
        if (method === 'GET' && url.endsWith('/bundles')) {
          return jsonResponse(200, { bundles: [{ versionCode: 403, sha256 }] });
        }
        if (method === 'GET' && url.endsWith('/tracks/internal')) {
          return jsonResponse(200, {
            track: 'internal',
            releases: [{ name: '0.7.0', status: 'draft', versionCodes: ['403'] }],
          });
        }
        if (method === 'PUT' && url.endsWith('/tracks/internal')) {
          promotedPayload = JSON.parse(String(init?.body ?? '{}'));
          return jsonResponse(200, {});
        }
        if (
          method === 'POST' &&
          url.endsWith('/edits/edit-internal-3:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW')
        ) {
          promotedCommitted = true;
          return jsonResponse(200, { id: 'edit-internal-3' });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const promotedResult = await uploadGooglePlayBundleDirect({
        artifactPath: aabPath,
        expectedSha256: sha256,
        track: 'internal',
        releaseStatus: 'completed',
        releaseName: '0.7.0',
        nativeBuildVersion: '403',
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl: fetchPromoteDraft,
        sleep: async () => {},
      });

      expect(promotedResult).toMatchObject({
        action: 'reconciled-succeeded',
        track: 'internal',
        releaseStatus: 'completed',
        versionCode: 403,
      });
      expect(promotedCommitted).toBe(true);
      expect(promotedPayload).toEqual({
        track: 'internal',
        releases: [{ name: '0.7.0', versionCodes: ['403'], status: 'completed' }],
      });

      // Reconciled existing bundle already in completed status -> skips PUT and commit
      const alreadyCompletedRequests: Array<{ method: string; url: string }> = [];
      const fetchAlreadyCompleted: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        alreadyCompletedRequests.push({ method, url });
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok-internal-4' });
        if (method === 'POST' && url.endsWith('/edits')) {
          return jsonResponse(200, { id: 'edit-internal-4' });
        }
        if (method === 'GET' && url.endsWith('/bundles')) {
          return jsonResponse(200, { bundles: [{ versionCode: 404, sha256 }] });
        }
        if (method === 'GET' && url.endsWith('/tracks/internal')) {
          return jsonResponse(200, {
            track: 'internal',
            releases: [{ name: '0.7.0', status: 'completed', versionCodes: ['404'] }],
          });
        }
        if (method === 'DELETE' && url.endsWith('/edits/edit-internal-4')) {
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const alreadyCompletedResult = await uploadGooglePlayBundleDirect({
        artifactPath: aabPath,
        expectedSha256: sha256,
        track: 'internal',
        releaseStatus: 'completed',
        nativeBuildVersion: '404',
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl: fetchAlreadyCompleted,
        sleep: async () => {},
      });

      expect(alreadyCompletedResult).toMatchObject({
        action: 'reconciled-succeeded',
        track: 'internal',
        releaseStatus: 'completed',
        versionCode: 404,
      });
      expect(alreadyCompletedRequests.some((r) => r.method === 'PUT')).toBe(false);
      expect(alreadyCompletedRequests.some((r) => r.url.includes(':commit'))).toBe(false);
      expect(alreadyCompletedRequests.some((r) => r.method === 'DELETE')).toBe(true);

      // Retrying older bundle when track already holds a newer completed version -> skips PUT and commit
      const staleRetryRequests: Array<{ method: string; url: string }> = [];
      const fetchStaleRetry: typeof fetch = jest.fn(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        staleRetryRequests.push({ method, url });
        if (url === TEST_TOKEN_URI) return jsonResponse(200, { access_token: 'gp-tok-internal-5' });
        if (method === 'POST' && url.endsWith('/edits')) {
          return jsonResponse(200, { id: 'edit-internal-5' });
        }
        if (method === 'GET' && url.endsWith('/bundles')) {
          return jsonResponse(200, { bundles: [{ versionCode: 404, sha256 }] });
        }
        if (method === 'GET' && url.endsWith('/tracks/internal')) {
          return jsonResponse(200, {
            track: 'internal',
            releases: [{ name: '0.7.0', status: 'completed', versionCodes: ['405'] }],
          });
        }
        if (method === 'DELETE' && url.endsWith('/edits/edit-internal-5')) {
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      const staleRetryResult = await uploadGooglePlayBundleDirect({
        artifactPath: aabPath,
        expectedSha256: sha256,
        track: 'internal',
        releaseStatus: 'completed',
        nativeBuildVersion: '404',
        serviceAccountJson: makeServiceAccountJson(),
        fetchImpl: fetchStaleRetry,
        sleep: async () => {},
      });

      expect(staleRetryResult).toMatchObject({
        action: 'reconciled-succeeded',
        track: 'internal',
        releaseStatus: 'completed',
        versionCode: 404,
      });
      expect(staleRetryRequests.some((r) => r.method === 'PUT')).toBe(false);
      expect(staleRetryRequests.some((r) => r.url.includes(':commit'))).toBe(false);
      expect(staleRetryRequests.some((r) => r.method === 'DELETE')).toBe(true);
    });

    it('rejects unsupported releaseStatus values', async () => {
      const { aabPath, sha256 } = makeAabFixture();
      await expect(
        uploadGooglePlayBundleDirect({
          artifactPath: aabPath,
          expectedSha256: sha256,
          // @ts-expect-error verifying runtime validation of invalid status
          releaseStatus: 'inProgress',
          serviceAccountJson: makeServiceAccountJson(),
        }),
      ).rejects.toThrow('Invalid Google Play releaseStatus');
    });
  });
});
