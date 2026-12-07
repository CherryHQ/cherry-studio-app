import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  readSubmitReceipt,
  recordSubmitReceipt,
  submitStoreArtifactDirect,
  type RunStoreCommand,
} from '../release/storeSubmission';

const { privateKey: TEST_PRIVATE_KEY } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const { privateKey: TEST_EC_PRIVATE_KEY } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const TEST_SA_JSON = JSON.stringify({
  type: 'service_account',
  client_email: 'cherry-mobile-direct-release@cherry-studio-play-release.iam.gserviceaccount.com',
  private_key: TEST_PRIVATE_KEY,
  token_uri: 'https://oauth2.googleapis.com/token',
});

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cherry-store-submit-test-'));
  tempDirs.push(dir);
  return dir;
}

function makeEnv(vars: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { NODE_ENV: 'test', ...vars };
}

function makeArchiveFixture(
  filename: string,
  contents: string,
  localBuildId: string,
  appVersion?: string,
) {
  const dir = makeTempDir();
  const artifactPath = join(dir, filename);
  const bytes = Buffer.from(contents);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(artifactPath, bytes);
  writeFileSync(
    join(dir, 'build-manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      localBuildId,
      ...(appVersion ? { appVersion } : {}),
      artifact: { filename, sha256 },
    }),
  );
  return { dir, artifactPath, sha256 };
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

describe('storeSubmission', () => {
  it('uploads Android AAB directly, persists v3 receipt, skips duplicate submit, and records sanitized failures', async () => {
    const { dir, artifactPath, sha256 } = makeArchiveFixture(
      'app.aab',
      'aab-bytes-310',
      'build-1',
      '0.7.1',
    );
    let tick = 1_700_000_000_000;
    const now = () => {
      tick += 500;
      return new Date(tick);
    };

    const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === 'https://oauth2.googleapis.com/token') {
        return jsonResponse(200, { access_token: 'gp-direct-token' });
      }
      if (method === 'POST' && url.endsWith('/edits')) {
        return jsonResponse(200, { id: 'edit-310' });
      }
      if (method === 'GET' && url.endsWith('/bundles')) {
        return jsonResponse(200, { bundles: [] });
      }
      if (method === 'GET' && url.endsWith('/tracks/production')) {
        return jsonResponse(200, { track: 'production', releases: [] });
      }
      if (method === 'POST' && url.includes('uploadType=resumable')) {
        return new Response('', {
          status: 200,
          headers: { Location: 'https://upload.example.test/aab-310' },
        });
      }
      if (method === 'PUT' && url === 'https://upload.example.test/aab-310') {
        return jsonResponse(200, { versionCode: 310, sha256 });
      }
      if (method === 'PUT' && url.endsWith('/tracks/production')) {
        return jsonResponse(200, {});
      }
      if (method === 'POST' && url.endsWith(':commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW')) {
        return jsonResponse(200, { id: 'edit-310' });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const unusedRun = jest.fn() as unknown as RunStoreCommand;
    const fresh = await submitStoreArtifactDirect({
      buildDir: dir,
      buildId: 'build-1',
      platform: 'android',
      profile: 'production-google-play',
      artifactPath,
      appVersion: '0.7.1',
      nativeBuildVersion: '310',
      artifactSha256: sha256,
      env: makeEnv({ GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: TEST_SA_JSON }),
      run: unusedRun,
      fetchImpl,
      createFileBody: async () => Buffer.from('aab-bytes-310'),
      sleep: async () => {},
      now,
    });

    expect(fresh.action).toBe('uploaded');
    expect(fresh.transport).toBe('direct');
    expect(fresh.deliveryId).toBe('com.cherryai.cherrystudio_app:edit-310:310');
    expect(unusedRun).not.toHaveBeenCalled();
    expect(readSubmitReceipt(dir)).toMatchObject({
      schemaVersion: 3,
      transport: 'direct',
      status: 'succeeded',
      buildId: 'build-1',
      deliveryId: 'com.cherryai.cherrystudio_app:edit-310:310',
      nativeBuildVersion: '310',
      artifactSha256: sha256,
    });

    // Subsequent run short-circuits immediately without hitting Google API.
    const neverFetch = jest.fn() as unknown as typeof fetch;
    const skipped = await submitStoreArtifactDirect({
      buildDir: dir,
      buildId: 'build-1',
      platform: 'android',
      profile: 'production-google-play',
      artifactPath,
      nativeBuildVersion: '310',
      artifactSha256: sha256,
      env: makeEnv({ GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: TEST_SA_JSON }),
      run: unusedRun,
      fetchImpl: neverFetch,
      now,
    });
    expect(skipped.action).toBe('already-succeeded');
    expect(neverFetch).not.toHaveBeenCalled();

    // Succeeded receipt must refuse mismatched artifactSha256 or nativeBuildVersion without overwriting receipt.
    await expect(
      submitStoreArtifactDirect({
        buildDir: dir,
        buildId: 'build-1',
        platform: 'android',
        profile: 'production-google-play',
        artifactPath,
        nativeBuildVersion: '311',
        artifactSha256: sha256,
        env: makeEnv({ GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: TEST_SA_JSON }),
        run: unusedRun,
        fetchImpl: neverFetch,
        now,
      }),
    ).rejects.toThrow('nativeBuildVersion (311) does not match recorded receipt (310)');
    expect(readSubmitReceipt(dir)?.status).toBe('succeeded');

    const { dir: mismatchDir, artifactPath: mismatchPath } = makeArchiveFixture(
      'app.aab',
      'aab-bytes-mismatch',
      'build-mismatch',
      '0.7.1',
    );
    recordSubmitReceipt({
      buildDir: mismatchDir,
      buildId: 'build-mismatch',
      status: 'succeeded',
      artifactSha256: 'f'.repeat(64),
      nativeBuildVersion: '312',
    });
    await expect(
      submitStoreArtifactDirect({
        buildDir: mismatchDir,
        buildId: 'build-mismatch',
        platform: 'android',
        profile: 'production-google-play',
        artifactPath: mismatchPath,
        nativeBuildVersion: '312',
        env: makeEnv({ GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: TEST_SA_JSON }),
        run: unusedRun,
        fetchImpl: neverFetch,
        now,
      }),
    ).rejects.toThrow('does not match recorded receipt SHA-256');
    expect(readSubmitReceipt(mismatchDir)?.status).toBe('succeeded');

    // In-flight legacy EAS submitted receipt must block direct upload without overwriting receipt.
    const {
      dir: easDir,
      artifactPath: easPath,
      sha256: easSha,
    } = makeArchiveFixture('app.aab', 'aab-bytes-eas', 'build-eas', '0.7.1');
    const legacyEasSubId = 'e1de46ef-3c61-4d74-b977-f644ec5bbebe';
    recordSubmitReceipt({
      buildDir: easDir,
      transport: 'eas',
      buildId: 'build-eas',
      status: 'submitted',
      submissionId: legacyEasSubId,
      nativeBuildVersion: '313',
      artifactSha256: easSha,
    });
    await expect(
      submitStoreArtifactDirect({
        buildDir: easDir,
        buildId: 'build-eas',
        platform: 'android',
        profile: 'production-google-play',
        artifactPath: easPath,
        nativeBuildVersion: '313',
        artifactSha256: easSha,
        env: makeEnv({ GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: TEST_SA_JSON }),
        run: unusedRun,
        fetchImpl: neverFetch,
        now,
      }),
    ).rejects.toThrow('in-flight legacy EAS submission');
    expect(readSubmitReceipt(easDir)).toMatchObject({
      transport: 'eas',
      status: 'submitted',
      submissionId: legacyEasSubId,
    });

    // Failure case writes sanitized failed receipt without leaking Google private key.
    const failFixture = makeArchiveFixture('app.aab', 'aab-bytes-fail', 'build-fail', '0.7.1');
    const failFetch: typeof fetch = jest.fn(async () =>
      jsonResponse(401, {
        error: 'unauthorized_client',
        detail: TEST_PRIVATE_KEY.trim(),
      }),
    );

    let caught: Error | undefined;
    try {
      await submitStoreArtifactDirect({
        buildDir: failFixture.dir,
        buildId: 'build-fail',
        platform: 'android',
        profile: 'production-google-play',
        artifactPath: failFixture.artifactPath,
        appVersion: '0.7.1',
        nativeBuildVersion: '311',
        env: makeEnv({ GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: TEST_SA_JSON }),
        run: unusedRun,
        fetchImpl: failFetch,
        sleep: async () => {},
        now,
      });
    } catch (error) {
      caught = error as Error;
    }

    expect(caught).toBeDefined();
    expect(caught!.message).not.toContain('BEGIN PRIVATE KEY');
    const failedReceipt = readSubmitReceipt(failFixture.dir);
    expect(failedReceipt).toMatchObject({
      schemaVersion: 3,
      transport: 'direct',
      buildId: 'build-fail',
      status: 'failed',
    });
    expect(failedReceipt!.message).not.toContain('BEGIN PRIVATE KEY');
  });

  it('uploads iOS IPA directly, handles reconciled builds, requires appVersion, and redacts Apple secrets', async () => {
    const { dir, artifactPath, sha256 } = makeArchiveFixture(
      'app.ipa',
      'ipa-bytes-72',
      'ios-1',
      '0.7.1',
    );
    const password = 'secret-app-specific-password-999';
    const deliveryUuid = '9effb99f-8aa1-4485-92fd-2670a2037a15';
    const ascApiEnv = makeEnv({
      ASC_API_KEY_ID: 'CZQ2PV63C3',
      ASC_API_ISSUER_ID: '1829bcb0-1e70-4cd2-b931-4eb6db0a1b20',
      ASC_API_KEY_P8: TEST_EC_PRIVATE_KEY,
    });

    const fetchMissingBuild: typeof fetch = jest.fn(async () => jsonResponse(200, { data: [] }));
    const runUpload: RunStoreCommand = jest.fn(async (_cmd, args) => {
      expect(args[1]).toBe('--upload-package');
      expect(args[args.indexOf('--bundle-id') + 1]).toBe('com.cherryai.app-json-bundle');
      return {
        stdout: JSON.stringify({
          'delivery-uuid': deliveryUuid,
          'success-message': 'Uploaded cleanly',
        }),
        stderr: '',
        exitCode: 0,
      };
    });

    const uploaded = await submitStoreArtifactDirect({
      buildDir: dir,
      buildId: 'ios-1',
      platform: 'ios',
      profile: 'production',
      artifactPath,
      bundleId: 'com.cherryai.app-json-bundle',
      nativeBuildVersion: '72',
      artifactSha256: sha256,
      env: ascApiEnv,
      run: runUpload,
      fetchImpl: fetchMissingBuild,
      tempRoot: dir,
    });

    expect(uploaded.action).toBe('uploaded');
    expect(uploaded.authMode).toBe('api-key');
    expect(uploaded.deliveryId).toBe(deliveryUuid);
    expect(readSubmitReceipt(dir)).toMatchObject({
      schemaVersion: 3,
      transport: 'direct',
      status: 'succeeded',
      deliveryId: deliveryUuid,
      appVersion: '0.7.1',
      nativeBuildVersion: '72',
    });

    // Reconciled via ASC REST API when build already exists (altool never invoked).
    const reconcileFixture = makeArchiveFixture('app.ipa', 'ipa-bytes-73', 'ios-2', '0.7.1');
    const unusedRunReconciled = jest.fn() as unknown as RunStoreCommand;
    const fetchFoundBuild: typeof fetch = jest.fn(async () =>
      jsonResponse(200, {
        data: [
          {
            type: 'builds',
            id: 'reconciled-73',
            attributes: { version: '73', processingState: 'VALID' },
          },
        ],
      }),
    );
    const reconciled = await submitStoreArtifactDirect({
      buildDir: reconcileFixture.dir,
      buildId: 'ios-2',
      platform: 'ios',
      profile: 'production',
      artifactPath: reconcileFixture.artifactPath,
      nativeBuildVersion: '73',
      env: ascApiEnv,
      run: unusedRunReconciled,
      fetchImpl: fetchFoundBuild,
      tempRoot: reconcileFixture.dir,
    });
    expect(unusedRunReconciled).not.toHaveBeenCalled();
    expect(reconciled.action).toBe('reconciled-succeeded');
    expect(reconciled.deliveryId).toBe('reconciled-73');
    expect(readSubmitReceipt(reconcileFixture.dir)?.status).toBe('succeeded');

    // Missing appVersion (both param and manifest) fails cleanly and records failed receipt.
    const noVersionFixture = makeArchiveFixture('app.ipa', 'ipa-bytes-noversion', 'ios-3');
    const neverRun = jest.fn() as unknown as RunStoreCommand;
    await expect(
      submitStoreArtifactDirect({
        buildDir: noVersionFixture.dir,
        buildId: 'ios-3',
        platform: 'ios',
        profile: 'production',
        artifactPath: noVersionFixture.artifactPath,
        env: makeEnv({
          ASC_APPLE_ID: 'jdzhang225@gmail.com',
          ASC_APP_SPECIFIC_PASSWORD: password,
        }),
        run: neverRun,
      }),
    ).rejects.toThrow('Missing --app-version');
    expect(neverRun).not.toHaveBeenCalled();
    expect(readSubmitReceipt(noVersionFixture.dir)?.status).toBe('failed');

    // Error redacts ASC_APP_SPECIFIC_PASSWORD from thrown error and persisted receipt.
    const failFixture = makeArchiveFixture('app.ipa', 'ipa-bytes-fail', 'ios-4', '0.7.1');
    const runFail: RunStoreCommand = jest.fn(async () => ({
      stdout: '',
      stderr: `Authentication rejected password=${password}`,
      exitCode: 1,
    }));
    let caught: Error | undefined;
    try {
      await submitStoreArtifactDirect({
        buildDir: failFixture.dir,
        buildId: 'ios-4',
        platform: 'ios',
        profile: 'production',
        artifactPath: failFixture.artifactPath,
        nativeBuildVersion: '74',
        env: makeEnv({
          ASC_APPLE_ID: 'jdzhang225@gmail.com',
          ASC_APP_SPECIFIC_PASSWORD: password,
        }),
        run: runFail,
        sleep: async () => {},
        tempRoot: failFixture.dir,
      });
    } catch (error) {
      caught = error as Error;
    }
    expect(caught).toBeDefined();
    expect(caught!.message).not.toContain(password);
    const receiptRaw = readFileSync(join(failFixture.dir, 'submit-receipt.json'), 'utf8');
    expect(receiptRaw).not.toContain(password);
    expect(readSubmitReceipt(failFixture.dir)?.status).toBe('failed');
  });

  it('refuses missing, corrupt, dry-run, or mismatched-manifest submissions before touching store APIs', async () => {
    const dir = makeTempDir();
    const otherDir = makeTempDir();
    const run = jest.fn() as unknown as RunStoreCommand;
    const fetchImpl = jest.fn() as unknown as typeof fetch;

    await expect(
      submitStoreArtifactDirect({
        buildDir: dir,
        buildId: 'b-missing',
        platform: 'ios',
        profile: 'production',
        artifactPath: join(dir, 'app.ipa'),
        appVersion: '0.7.1',
        env: makeEnv(),
        run,
        fetchImpl,
      }),
    ).rejects.toThrow('Missing build-manifest.json');

    writeFileSync(join(dir, 'build-manifest.json'), '{not-json');
    await expect(
      submitStoreArtifactDirect({
        buildDir: dir,
        buildId: 'b-corrupt',
        platform: 'ios',
        profile: 'production',
        artifactPath: join(dir, 'app.ipa'),
        appVersion: '0.7.1',
        env: makeEnv(),
        run,
        fetchImpl,
      }),
    ).rejects.toThrow('Invalid build-manifest.json');

    writeFileSync(
      join(dir, 'build-manifest.json'),
      JSON.stringify({ dryRun: true, artifact: { filename: 'app.ipa' } }),
    );
    await expect(
      submitStoreArtifactDirect({
        buildDir: dir,
        buildId: 'b-dryrun',
        platform: 'ios',
        profile: 'production',
        artifactPath: join(dir, 'app.ipa'),
        appVersion: '0.7.1',
        env: makeEnv(),
        run,
        fetchImpl,
      }),
    ).rejects.toThrow('Refusing store submission for a dry-run archive');

    writeFileSync(
      join(dir, 'build-manifest.json'),
      JSON.stringify({
        localBuildId: 'real-1',
        appVersion: '0.7.1',
        artifact: { filename: 'real.ipa', sha256: 'a'.repeat(64) },
      }),
    );

    await expect(
      submitStoreArtifactDirect({
        buildDir: dir,
        buildId: 'real-1',
        platform: 'ios',
        profile: 'production',
        artifactPath: join(otherDir, 'real.ipa'),
        env: makeEnv(),
        run,
        fetchImpl,
      }),
    ).rejects.toThrow('does not match archive manifest');

    await expect(
      submitStoreArtifactDirect({
        buildDir: dir,
        buildId: 'other-build-id',
        platform: 'ios',
        profile: 'production',
        artifactPath: join(dir, 'real.ipa'),
        env: makeEnv(),
        run,
        fetchImpl,
      }),
    ).rejects.toThrow('buildId (other-build-id) does not match archive manifest');

    await expect(
      submitStoreArtifactDirect({
        buildDir: dir,
        buildId: 'real-1',
        platform: 'ios',
        profile: 'production',
        artifactPath: join(dir, 'real.ipa'),
        artifactSha256: 'b'.repeat(64),
        env: makeEnv(),
        run,
        fetchImpl,
      }),
    ).rejects.toThrow('artifactSha256 does not match archive manifest');

    expect(run).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reads legacy v1 and v2 submit-receipt.json files while writing schemaVersion 3 receipts', () => {
    const dirV1 = makeTempDir();
    const legacyUuid = 'e1de46ef-3c61-4d74-b977-f644ec5bbebe';
    writeFileSync(
      join(dirV1, 'submit-receipt.json'),
      JSON.stringify({
        buildId: 'legacy-b1',
        status: 'succeeded',
        submissionId: legacyUuid,
        recordedAt: '2026-10-01T00:00:00.000Z',
      }),
    );
    expect(readSubmitReceipt(dirV1)).toEqual({
      schemaVersion: 1,
      transport: null,
      buildId: 'legacy-b1',
      status: 'succeeded',
      deliveryId: null,
      submissionId: legacyUuid,
      platform: null,
      profile: null,
      appVersion: null,
      nativeBuildVersion: null,
      artifactSha256: null,
      message: null,
      recordedAt: '2026-10-01T00:00:00.000Z',
    });

    const dirV2 = makeTempDir();
    writeFileSync(
      join(dirV2, 'submit-receipt.json'),
      JSON.stringify({
        schemaVersion: 2,
        transport: 'eas',
        buildId: 'legacy-b2',
        status: 'submitted',
        submissionId: legacyUuid.toUpperCase(),
        platform: 'ios',
        profile: 'production',
        nativeBuildVersion: '71',
        message: 'submitted via eas',
        recordedAt: '2026-12-04T00:00:00.000Z',
      }),
    );
    expect(readSubmitReceipt(dirV2)).toMatchObject({
      schemaVersion: 2,
      transport: 'eas',
      buildId: 'legacy-b2',
      status: 'submitted',
      submissionId: legacyUuid,
      platform: 'ios',
    });

    const dirV3 = makeTempDir();
    const written = recordSubmitReceipt({
      buildDir: dirV3,
      buildId: 'direct-b3',
      status: 'succeeded',
      deliveryId: 'deliv-123',
      appVersion: '0.7.1',
      message: 'done',
    });
    expect(written.schemaVersion).toBe(3);
    expect(written.transport).toBe('direct');
    expect(readSubmitReceipt(dirV3)).toMatchObject({
      schemaVersion: 3,
      transport: 'direct',
      deliveryId: 'deliv-123',
      appVersion: '0.7.1',
      status: 'succeeded',
    });
  });
});
