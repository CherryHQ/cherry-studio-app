import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  checkAppStoreBuildStatus,
  createAppStoreConnectJwt,
  DEFAULT_ASC_APP_ID,
  DEFAULT_IOS_BUNDLE_ID,
  resolveAppStoreAuth,
  uploadAppStoreIpaDirect,
  verifyAppStoreCredentials,
  type RunStoreCommand,
} from '../release/appStoreDirect';

const { privateKey: TEST_EC_PRIVATE_KEY, publicKey: TEST_EC_PUBLIC_KEY } = generateKeyPairSync(
  'ec',
  {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  },
);

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cherry-asc-direct-test-'));
  tempDirs.push(dir);
  return dir;
}

function makeEnv(vars: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { NODE_ENV: 'test', ...vars };
}

function makeIpaFixture(bytes = Buffer.from('synthetic-ipa-archive')) {
  const dir = makeTempDir();
  const ipaPath = join(dir, 'CherryStudio.ipa');
  writeFileSync(ipaPath, bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { dir, ipaPath, sha256 };
}

function jsonResponse(status: number, body: unknown): Response {
  const serialized = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(serialized, {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('appStoreDirect', () => {
  describe('resolveAppStoreAuth', () => {
    it('resolves Team API Key auth (raw and base64 PEM) and prioritizes it over Apple ID auth', () => {
      const apiKeyAuth = resolveAppStoreAuth(
        makeEnv({
          ASC_API_KEY_ID: 'KEY12345',
          ASC_API_ISSUER_ID: '11111111-2222-3333-4444-555555555555',
          ASC_API_KEY_P8: Buffer.from(TEST_EC_PRIVATE_KEY, 'utf8').toString('base64'),
          ASC_APPLE_ID: 'dev@cherry-ai.com',
          ASC_APP_SPECIFIC_PASSWORD: 'abcd-efgh-ijkl-mnop',
        }),
      );
      expect(apiKeyAuth).toMatchObject({
        mode: 'api-key',
        apiKeyId: 'KEY12345',
        apiIssuerId: '11111111-2222-3333-4444-555555555555',
        privateKeyPem: TEST_EC_PRIVATE_KEY,
      });

      const escapedPemAuth = resolveAppStoreAuth(
        makeEnv({
          ASC_API_KEY_ID: 'KEY999',
          ASC_API_ISSUER_ID: 'issuer-999',
          ASC_API_KEY_P8: TEST_EC_PRIVATE_KEY.replace(/\n/g, '\\n'),
        }),
      );
      expect(escapedPemAuth).toMatchObject({
        mode: 'api-key',
        privateKeyPem: TEST_EC_PRIVATE_KEY,
      });
    });

    it('resolves Apple ID + App-Specific Password with optional providerPublicId', () => {
      const withProvider = resolveAppStoreAuth(
        makeEnv({
          ASC_APPLE_ID: 'jdzhang225@gmail.com',
          ASC_APP_SPECIFIC_PASSWORD: 'app-pass-secret-value',
          ASC_PROVIDER_PUBLIC_ID: 'W7XUTX63BX',
        }),
      );
      expect(withProvider).toEqual({
        mode: 'apple-id',
        appleId: 'jdzhang225@gmail.com',
        password: 'app-pass-secret-value',
        providerPublicId: 'W7XUTX63BX',
        secrets: ['app-pass-secret-value'],
      });

      const withoutProvider = resolveAppStoreAuth(
        makeEnv({
          ASC_APPLE_ID: 'jdzhang225@gmail.com',
          ASC_APP_SPECIFIC_PASSWORD: 'app-pass-secret-value',
        }),
      );
      expect(withoutProvider).toEqual({
        mode: 'apple-id',
        appleId: 'jdzhang225@gmail.com',
        password: 'app-pass-secret-value',
        providerPublicId: undefined,
        secrets: ['app-pass-secret-value'],
      });
    });

    it('rejects incomplete, malformed, or missing App Store credentials', () => {
      expect(() =>
        resolveAppStoreAuth(makeEnv({ ASC_API_KEY_ID: 'KEY1', ASC_API_ISSUER_ID: 'ISS1' })),
      ).toThrow('Incomplete App Store Connect API Key configuration');

      expect(() =>
        resolveAppStoreAuth(
          makeEnv({
            ASC_API_KEY_ID: 'KEY1',
            ASC_API_ISSUER_ID: 'ISS1',
            ASC_API_KEY_P8: Buffer.from('not-a-valid-key').toString('base64'),
          }),
        ),
      ).toThrow('ASC_API_KEY_P8 must contain a PEM private key');

      expect(() => resolveAppStoreAuth(makeEnv({ ASC_APPLE_ID: 'user@example.com' }))).toThrow(
        'Incomplete App Store Apple ID configuration',
      );

      expect(() => resolveAppStoreAuth(makeEnv())).toThrow('Missing App Store Connect credentials');
    });
  });

  describe('temporary .p8 key directory lifecycle and verifyAppStoreCredentials', () => {
    it('writes AuthKey_<id>.p8 with 0600 permissions, validates matching Xcode 27 array response, and cleans up', async () => {
      const root = makeTempDir();
      let capturedKeyDir = '';
      let capturedKeyContent = '';
      let capturedMode = 0;

      const runOk: RunStoreCommand = jest.fn(async (cmd, args, opts) => {
        expect(cmd).toBe('xcrun');
        expect(args).toEqual([
          'altool',
          '--list-apps',
          '--filter-apple-id',
          DEFAULT_ASC_APP_ID,
          '--output-format',
          'json',
          '--api-key',
          'KEY777',
          '--api-issuer',
          'ISSUER777',
        ]);
        capturedKeyDir = opts?.env?.API_PRIVATE_KEYS_DIR ?? '';
        const keyFile = join(capturedKeyDir, 'AuthKey_KEY777.p8');
        expect(existsSync(keyFile)).toBe(true);
        capturedMode = statSync(keyFile).mode & 0o777;
        capturedKeyContent = readFileSync(keyFile, 'utf8');
        return {
          stdout: [
            "Running altool at path '/Applications/Xcode.app/Contents/SharedFrameworks/ContentDelivery.framework/Resources/altool'...",
            '',
            JSON.stringify([
              {
                id: DEFAULT_ASC_APP_ID,
                bundleId: DEFAULT_IOS_BUNDLE_ID,
                name: 'Cherry Studio - 全能 AI 工作站',
              },
            ]),
          ].join('\n'),
          stderr: '',
          exitCode: 0,
        };
      });

      const verified = await verifyAppStoreCredentials({
        env: makeEnv({
          ASC_API_KEY_ID: 'KEY777',
          ASC_API_ISSUER_ID: 'ISSUER777',
          ASC_API_KEY_P8: TEST_EC_PRIVATE_KEY,
        }),
        run: runOk,
        tempRoot: root,
      });

      expect(verified).toEqual({
        ok: true,
        authMode: 'api-key',
        appId: DEFAULT_ASC_APP_ID,
        message:
          'Verified Cherry Studio - 全能 AI 工作站 (com.cherryai.cherrystudio-app) via api-key',
      });
      expect(capturedMode).toBe(0o600);
      expect(capturedKeyContent).toBe(TEST_EC_PRIVATE_KEY);
      expect(existsSync(capturedKeyDir)).toBe(false);

      // Empty array (authenticated key without access to appId) must fail clearly.
      const runEmptyApps: RunStoreCommand = jest.fn(async () => ({
        stdout: '[]',
        stderr: '',
        exitCode: 0,
      }));
      await expect(
        verifyAppStoreCredentials({
          env: makeEnv({
            ASC_API_KEY_ID: 'KEY777',
            ASC_API_ISSUER_ID: 'ISSUER777',
            ASC_API_KEY_P8: TEST_EC_PRIVATE_KEY,
          }),
          run: runEmptyApps,
          tempRoot: root,
        }),
      ).rejects.toThrow(
        `Apple ID ${DEFAULT_ASC_APP_ID} was not returned by xcrun altool --list-apps`,
      );

      // Verify RUNNER_TEMP is used when tempRoot is omitted and key directory is cleaned up.
      const runnerTempRoot = makeTempDir();
      let runnerTempKeyDir = '';
      const runRunnerTemp: RunStoreCommand = jest.fn(async (_cmd, _args, opts) => {
        runnerTempKeyDir = opts?.env?.API_PRIVATE_KEYS_DIR ?? '';
        expect(runnerTempKeyDir.startsWith(runnerTempRoot)).toBe(true);
        expect(existsSync(join(runnerTempKeyDir, 'AuthKey_KEY777.p8'))).toBe(true);
        return {
          stdout: [
            JSON.stringify(
              [
                {
                  id: DEFAULT_ASC_APP_ID,
                  bundleId: DEFAULT_IOS_BUNDLE_ID,
                  name: 'Cherry Studio',
                },
              ],
              null,
              2,
            ),
            '2026-12-05 01:18:22.100 INFO: [altool.main] Completed list-apps',
          ].join('\n'),
          stderr: '',
          exitCode: 0,
        };
      });

      const runnerVerified = await verifyAppStoreCredentials({
        env: makeEnv({
          ASC_API_KEY_ID: 'KEY777',
          ASC_API_ISSUER_ID: 'ISSUER777',
          ASC_API_KEY_P8: TEST_EC_PRIVATE_KEY,
          RUNNER_TEMP: runnerTempRoot,
        }),
        run: runRunnerTemp,
      });
      expect(runnerVerified.ok).toBe(true);
      expect(existsSync(runnerTempKeyDir)).toBe(false);

      // The Apple ID must belong to the bundle identifier declared in app.json.
      await expect(
        verifyAppStoreCredentials({
          env: makeEnv({
            ASC_API_KEY_ID: 'KEY777',
            ASC_API_ISSUER_ID: 'ISSUER777',
            ASC_API_KEY_P8: TEST_EC_PRIVATE_KEY,
          }),
          run: runOk,
          expectedBundleId: 'com.cherryai.renamed-app',
          tempRoot: root,
        }),
      ).rejects.toThrow('but app.json declares com.cherryai.renamed-app');

      // Unsupported or empty responses ({}, empty stdout, non-JSON) must fail even with exitCode 0.
      for (const badStdout of ['{}', '   ', 'Authenticated without JSON payload']) {
        const runUnsupported: RunStoreCommand = jest.fn(async () => ({
          stdout: badStdout,
          stderr: '',
          exitCode: 0,
        }));
        await expect(
          verifyAppStoreCredentials({
            env: makeEnv({
              ASC_API_KEY_ID: 'KEY777',
              ASC_API_ISSUER_ID: 'ISSUER777',
              ASC_API_KEY_P8: TEST_EC_PRIVATE_KEY,
            }),
            run: runUnsupported,
            tempRoot: root,
          }),
        ).rejects.toThrow('unsupported or empty response');
      }

      // Verify cleanup still runs when altool fails, ignoring [altool.main] bracket prefix when parsing stderr JSON.
      let failedKeyDir = '';
      const runFail: RunStoreCommand = jest.fn(async (_cmd, _args, opts) => {
        failedKeyDir = opts?.env?.API_PRIVATE_KEYS_DIR ?? '';
        expect(existsSync(join(failedKeyDir, 'AuthKey_KEY777.p8'))).toBe(true);
        return {
          stdout: '',
          stderr: [
            '2026-12-05 01:18:20.029 ERROR: [altool.main] Auth failure',
            JSON.stringify({
              'product-errors': [{ code: 401, message: `Auth error for ${TEST_EC_PRIVATE_KEY}` }],
            }),
          ].join('\n'),
          exitCode: 1,
        };
      });

      let caught: Error | undefined;
      try {
        await verifyAppStoreCredentials({
          env: makeEnv({
            ASC_API_KEY_ID: 'KEY777',
            ASC_API_ISSUER_ID: 'ISSUER777',
            ASC_API_KEY_P8: TEST_EC_PRIVATE_KEY,
          }),
          run: runFail,
          tempRoot: root,
        });
      } catch (error) {
        caught = error as Error;
      }

      expect(caught).toBeDefined();
      expect(caught!.message).toContain('401: Auth error');
      expect(caught!.message).not.toContain('BEGIN PRIVATE KEY');
      expect(existsSync(failedKeyDir)).toBe(false);
    });

    it('passes Apple ID credentials via child env without exposing password in CLI args', async () => {
      const password = 'secret-app-specific-password';
      const run: RunStoreCommand = jest.fn(async (cmd, args, opts) => {
        expect(cmd).toBe('xcrun');
        expect(args).toEqual([
          'altool',
          '--list-apps',
          '--filter-apple-id',
          DEFAULT_ASC_APP_ID,
          '--output-format',
          'json',
          '-u',
          'jdzhang225@gmail.com',
          '-p',
          '@env:ASC_APP_SPECIFIC_PASSWORD',
          '--provider-public-id',
          'W7XUTX63BX',
        ]);
        expect(args.join(' ')).not.toContain(password);
        expect(opts?.env?.ASC_APP_SPECIFIC_PASSWORD).toBe(password);
        return {
          stdout: JSON.stringify([
            { id: DEFAULT_ASC_APP_ID, bundleId: DEFAULT_IOS_BUNDLE_ID, name: 'Cherry Studio' },
          ]),
          stderr: '',
          exitCode: 0,
        };
      });

      const res = await verifyAppStoreCredentials({
        env: makeEnv({
          ASC_APPLE_ID: 'jdzhang225@gmail.com',
          ASC_APP_SPECIFIC_PASSWORD: password,
          ASC_PROVIDER_PUBLIC_ID: 'W7XUTX63BX',
        }),
        run,
      });
      expect(res.authMode).toBe('apple-id');
      expect(res.message).toContain('Cherry Studio');
    });
  });

  describe('createAppStoreConnectJwt and checkAppStoreBuildStatus', () => {
    it('mints a valid ES256 JWT and queries ASC REST API v1 builds endpoint for api-key auth', async () => {
      const fixedNow = new Date('2026-12-05T01:20:00.000Z');
      const expectedIat = Math.floor(fixedNow.getTime() / 1000);
      const authEnv = makeEnv({
        ASC_API_KEY_ID: 'CZQ2PV63C3',
        ASC_API_ISSUER_ID: '1829bcb0-1e70-4cd2-b931-4eb6db0a1b20',
        ASC_API_KEY_P8: TEST_EC_PRIVATE_KEY,
      });

      const standaloneJwt = createAppStoreConnectJwt({
        apiKeyId: 'CZQ2PV63C3',
        apiIssuerId: '1829bcb0-1e70-4cd2-b931-4eb6db0a1b20',
        privateKeyPem: TEST_EC_PRIVATE_KEY,
        now: () => fixedNow,
      });
      const [hB64, pB64, sB64] = standaloneJwt.split('.');
      expect(JSON.parse(Buffer.from(hB64!, 'base64url').toString('utf8'))).toEqual({
        alg: 'ES256',
        kid: 'CZQ2PV63C3',
        typ: 'JWT',
      });
      expect(JSON.parse(Buffer.from(pB64!, 'base64url').toString('utf8'))).toEqual({
        iss: '1829bcb0-1e70-4cd2-b931-4eb6db0a1b20',
        iat: expectedIat,
        exp: expectedIat + 600,
        aud: 'appstoreconnect-v1',
      });
      expect(
        verify(
          'sha256',
          Buffer.from(`${hB64}.${pB64}`),
          { key: TEST_EC_PUBLIC_KEY, dsaEncoding: 'ieee-p1363' },
          Buffer.from(sB64!, 'base64url'),
        ),
      ).toBe(true);

      const fetchFound: typeof fetch = jest.fn(async (input, init) => {
        expect(String(input)).toBe(
          'https://api.appstoreconnect.apple.com/v1/builds?filter[app]=6809783714&filter[version]=72&filter[preReleaseVersion.platform]=IOS&filter[preReleaseVersion.version]=0.7.1&sort=-uploadedDate&fields[builds]=version,processingState,uploadedDate',
        );
        expect(init?.method).toBe('GET');
        const authHeader = (init?.headers as Record<string, string>)?.Authorization ?? '';
        expect(authHeader.startsWith('Bearer ')).toBe(true);
        const token = authHeader.slice('Bearer '.length);
        const [tokH, tokP, tokS] = token.split('.');
        expect(
          verify(
            'sha256',
            Buffer.from(`${tokH}.${tokP}`),
            { key: TEST_EC_PUBLIC_KEY, dsaEncoding: 'ieee-p1363' },
            Buffer.from(tokS!, 'base64url'),
          ),
        ).toBe(true);
        return jsonResponse(200, {
          data: [
            {
              type: 'builds',
              id: 'asc-build-uuid-72',
              attributes: { version: '72', processingState: 'VALID' },
            },
          ],
        });
      });

      await expect(
        checkAppStoreBuildStatus({
          env: authEnv,
          bundleShortVersion: '0.7.1',
          bundleVersion: '72',
          fetchImpl: fetchFound,
          now: () => fixedNow,
        }),
      ).resolves.toEqual({
        found: true,
        disposition: 'accepted',
        buildStatus: 'VALID',
        deliveryId: 'asc-build-uuid-72',
      });

      // Multi-entry prioritization: VALID > PROCESSING > INVALID/FAILED; unknown state classified separately.
      const fetchPrioritized: typeof fetch = jest.fn(async () =>
        jsonResponse(200, {
          data: [
            {
              type: 'builds',
              id: 'inv-1',
              attributes: { version: '72', processingState: 'INVALID' },
            },
            {
              type: 'builds',
              id: 'proc-1',
              attributes: { version: '72', processingState: 'PROCESSING' },
            },
            {
              type: 'builds',
              id: 'val-1',
              attributes: { version: '72', processingState: 'VALID' },
            },
          ],
        }),
      );
      await expect(
        checkAppStoreBuildStatus({
          env: authEnv,
          bundleShortVersion: '0.7.1',
          bundleVersion: '72',
          fetchImpl: fetchPrioritized,
          now: () => fixedNow,
        }),
      ).resolves.toEqual({
        found: true,
        disposition: 'accepted',
        buildStatus: 'VALID',
        deliveryId: 'val-1',
      });

      for (const state of ['INVALID', 'FAILED'] as const) {
        const fetchTerminal: typeof fetch = jest.fn(async () =>
          jsonResponse(200, {
            data: [
              {
                type: 'builds',
                id: `term-${state}`,
                attributes: { version: '72', processingState: state },
              },
            ],
          }),
        );
        await expect(
          checkAppStoreBuildStatus({
            env: authEnv,
            bundleVersion: '72',
            fetchImpl: fetchTerminal,
            now: () => fixedNow,
          }),
        ).resolves.toEqual({
          found: true,
          disposition: 'terminal-failed',
          buildStatus: state,
          deliveryId: `term-${state}`,
        });
      }

      const fetchUnknownState: typeof fetch = jest.fn(async () =>
        jsonResponse(200, {
          data: [
            {
              type: 'builds',
              id: 'unk-1',
              attributes: { version: '72', processingState: 'NEW_APPLE_STATE' },
            },
          ],
        }),
      );
      await expect(
        checkAppStoreBuildStatus({
          env: authEnv,
          bundleVersion: '72',
          fetchImpl: fetchUnknownState,
          now: () => fixedNow,
        }),
      ).resolves.toEqual({
        found: true,
        disposition: 'unknown',
        buildStatus: 'NEW_APPLE_STATE',
        deliveryId: 'unk-1',
      });

      const fetchEmpty: typeof fetch = jest.fn(async () => jsonResponse(200, { data: [] }));
      await expect(
        checkAppStoreBuildStatus({
          env: authEnv,
          bundleVersion: '999999',
          fetchImpl: fetchEmpty,
          now: () => fixedNow,
        }),
      ).resolves.toEqual({
        found: false,
        disposition: 'missing',
        buildStatus: null,
        deliveryId: null,
      });

      let sentJwt = '';
      const fetchErr: typeof fetch = jest.fn(async (_input, init) => {
        const authHeader = (init?.headers as Record<string, string>)?.Authorization ?? '';
        sentJwt = authHeader.slice('Bearer '.length);
        return jsonResponse(401, {
          errors: [
            {
              status: '401',
              detail: `Invalid Bearer ${sentJwt} for ${TEST_EC_PRIVATE_KEY.trim()}`,
            },
          ],
        });
      });
      let caught: Error | undefined;
      try {
        await checkAppStoreBuildStatus({
          env: authEnv,
          bundleVersion: '72',
          fetchImpl: fetchErr,
          now: () => fixedNow,
        });
      } catch (error) {
        caught = error as Error;
      }
      expect(caught).toBeDefined();
      expect(caught!.message).toContain('App Store Connect builds lookup (72) failed (401)');
      expect(sentJwt).not.toBe('');
      expect(caught!.message).not.toContain(sentJwt);
      expect(caught!.message).not.toContain('BEGIN PRIVATE KEY');
      expect(caught!.message).toContain('[redacted]');
    });

    it('skips ASC REST API lookup cleanly in apple-id mode without making network calls', async () => {
      const unusedFetch = jest.fn() as unknown as typeof fetch;
      await expect(
        checkAppStoreBuildStatus({
          env: makeEnv({
            ASC_APPLE_ID: 'jdzhang225@gmail.com',
            ASC_APP_SPECIFIC_PASSWORD: 'app-pass-xyz',
          }),
          bundleVersion: '72',
          fetchImpl: unusedFetch,
        }),
      ).resolves.toEqual({
        found: false,
        disposition: 'missing',
        buildStatus: null,
        deliveryId: null,
      });
      expect(unusedFetch).not.toHaveBeenCalled();
    });
  });

  describe('uploadAppStoreIpaDirect', () => {
    const authEnv = makeEnv({
      ASC_API_KEY_ID: 'KEY123',
      ASC_API_ISSUER_ID: 'ISSUER123',
      ASC_API_KEY_P8: TEST_EC_PRIVATE_KEY,
    });

    it('refuses missing IPA or SHA-256 mismatch before invoking network or xcrun altool', async () => {
      const run = jest.fn() as unknown as RunStoreCommand;
      const fetchImpl = jest.fn() as unknown as typeof fetch;
      await expect(
        uploadAppStoreIpaDirect({
          ipaPath: join(makeTempDir(), 'missing.ipa'),
          bundleShortVersion: '0.7.1',
          env: authEnv,
          run,
          fetchImpl,
        }),
      ).rejects.toThrow('does not exist');

      const { ipaPath } = makeIpaFixture();
      await expect(
        uploadAppStoreIpaDirect({
          ipaPath,
          expectedSha256: 'c'.repeat(64),
          bundleShortVersion: '0.7.1',
          env: authEnv,
          run,
          fetchImpl,
        }),
      ).rejects.toThrow('Archived IPA SHA-256 mismatch');
      expect(run).not.toHaveBeenCalled();
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('reconciles immediately without invoking altool when ASC API already finds the build', async () => {
      const { ipaPath, sha256 } = makeIpaFixture();
      const unusedRun = jest.fn() as unknown as RunStoreCommand;
      const fetchImpl: typeof fetch = jest.fn(async () =>
        jsonResponse(200, {
          data: [
            {
              type: 'builds',
              id: '22222222-3333-4444-5555-666666666666',
              attributes: { version: '72', processingState: 'PROCESSING' },
            },
          ],
        }),
      );

      const result = await uploadAppStoreIpaDirect({
        ipaPath,
        expectedSha256: sha256,
        bundleShortVersion: '0.7.1',
        bundleVersion: '72',
        env: authEnv,
        run: unusedRun,
        fetchImpl,
        tempRoot: makeTempDir(),
      });

      expect(unusedRun).not.toHaveBeenCalled();
      expect(result).toEqual({
        action: 'reconciled-succeeded',
        authMode: 'api-key',
        appId: DEFAULT_ASC_APP_ID,
        bundleId: DEFAULT_IOS_BUNDLE_ID,
        bundleVersion: '72',
        deliveryId: '22222222-3333-4444-5555-666666666666',
        buildStatus: 'PROCESSING',
        sha256,
      });
    });

    it('uploads fresh IPA via --upload-package when ASC API returns no matching build', async () => {
      const { dir, ipaPath, sha256 } = makeIpaFixture();
      const fetchImpl: typeof fetch = jest.fn(async () => jsonResponse(200, { data: [] }));
      const recordedArgs: string[][] = [];

      const run: RunStoreCommand = jest.fn(async (_cmd, args) => {
        recordedArgs.push(args);
        expect(args).toEqual([
          'altool',
          '--upload-package',
          ipaPath,
          '--type',
          'ios',
          '--apple-id',
          DEFAULT_ASC_APP_ID,
          '--bundle-id',
          DEFAULT_IOS_BUNDLE_ID,
          '--bundle-short-version-string',
          '0.7.1',
          '--bundle-version',
          '72',
          '--output-format',
          'json',
          '--api-key',
          'KEY123',
          '--api-issuer',
          'ISSUER123',
        ]);
        return {
          stdout: JSON.stringify({
            'success-message': 'No errors uploading archive',
            'delivery-uuid': 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
          }),
          stderr: '',
          exitCode: 0,
        };
      });

      const result = await uploadAppStoreIpaDirect({
        ipaPath,
        expectedSha256: sha256,
        bundleShortVersion: '0.7.1',
        bundleVersion: '72',
        env: authEnv,
        run,
        fetchImpl,
        tempRoot: dir,
      });

      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(recordedArgs).toHaveLength(1);
      expect(result).toEqual({
        action: 'uploaded',
        authMode: 'api-key',
        appId: DEFAULT_ASC_APP_ID,
        bundleId: DEFAULT_IOS_BUNDLE_ID,
        bundleVersion: '72',
        deliveryId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        buildStatus: 'No errors uploading archive',
        sha256,
      });
    });

    it('retries once on transient NSURLErrorDomain / timeout failures and succeeds on attempt 2', async () => {
      const { dir, ipaPath, sha256 } = makeIpaFixture();
      const fetchImpl: typeof fetch = jest.fn(async () => jsonResponse(200, { data: [] }));
      let uploadCalls = 0;
      const sleep = jest.fn(async () => {});

      const run: RunStoreCommand = jest.fn(async () => {
        uploadCalls += 1;
        if (uploadCalls === 1) {
          return {
            stdout: '',
            stderr: 'NSURLErrorDomain code -1001: The request timed out.',
            exitCode: 1,
          };
        }
        return {
          stdout: JSON.stringify({ 'delivery-uuid': 'retry-uuid-1234' }),
          stderr: '',
          exitCode: 0,
        };
      });

      const res = await uploadAppStoreIpaDirect({
        ipaPath,
        expectedSha256: sha256,
        bundleShortVersion: '0.7.1',
        bundleVersion: '72',
        env: authEnv,
        run,
        fetchImpl,
        sleep,
        tempRoot: dir,
      });
      expect(res.action).toBe('uploaded');
      expect(res.deliveryId).toBe('retry-uuid-1234');
      expect(uploadCalls).toBe(2);
      expect(sleep).toHaveBeenCalledTimes(1);
    });

    it('reconciles redundant binary upload errors via ASC REST API and redacts echoed secrets', async () => {
      const { dir, ipaPath, sha256 } = makeIpaFixture();
      let lookupCount = 0;
      const fetchReconcile: typeof fetch = jest.fn(async () => {
        lookupCount += 1;
        if (lookupCount === 1) {
          return jsonResponse(200, { data: [] });
        }
        return jsonResponse(200, {
          data: [
            {
              type: 'builds',
              id: 'reconciled-uuid-72',
              attributes: { version: '72', processingState: 'VALID' },
            },
          ],
        });
      });

      const runReconcile: RunStoreCommand = jest.fn(async () => ({
        stdout: '',
        stderr: JSON.stringify({
          'product-errors': [{ code: -19064, message: 'Redundant Binary Upload for 72' }],
        }),
        exitCode: 1,
      }));

      const reconciled = await uploadAppStoreIpaDirect({
        ipaPath,
        expectedSha256: sha256,
        bundleShortVersion: '0.7.1',
        bundleVersion: '72',
        env: authEnv,
        run: runReconcile,
        fetchImpl: fetchReconcile,
        tempRoot: dir,
      });
      expect(lookupCount).toBe(2);
      expect(reconciled.action).toBe('reconciled-succeeded');
      expect(reconciled.deliveryId).toBe('reconciled-uuid-72');

      // Refuses INVALID, FAILED, and unknown processingState without marking reconciled-succeeded.
      for (const badState of ['INVALID', 'FAILED', 'UNEXPECTED_STATE']) {
        const runUnused = jest.fn() as unknown as RunStoreCommand;
        const fetchBadState: typeof fetch = jest.fn(async () =>
          jsonResponse(200, {
            data: [
              {
                type: 'builds',
                id: `bad-${badState}`,
                attributes: { version: '72', processingState: badState },
              },
            ],
          }),
        );
        await expect(
          uploadAppStoreIpaDirect({
            ipaPath,
            expectedSha256: sha256,
            bundleShortVersion: '0.7.1',
            bundleVersion: '72',
            env: authEnv,
            run: runUnused,
            fetchImpl: fetchBadState,
            tempRoot: dir,
          }),
        ).rejects.toThrow('refusing to mark upload succeeded');
        expect(runUnused).not.toHaveBeenCalled();
      }

      // Transient timeout on attempt 1 checks /v1/builds before re-uploading and reconciles if already received.
      let timeoutLookupCount = 0;
      const timeoutSleep = jest.fn(async () => {});
      const runTimeoutOnce: RunStoreCommand = jest.fn(async () => ({
        stdout: '',
        stderr: 'NSURLErrorDomain code -1001: The request timed out.',
        exitCode: 1,
      }));
      const fetchTimeoutReconcile: typeof fetch = jest.fn(async () => {
        timeoutLookupCount += 1;
        if (timeoutLookupCount === 1) {
          return jsonResponse(200, { data: [] });
        }
        return jsonResponse(200, {
          data: [
            {
              type: 'builds',
              id: 'post-timeout-uuid',
              attributes: { version: '72', processingState: 'PROCESSING' },
            },
          ],
        });
      });
      const timeoutReconciled = await uploadAppStoreIpaDirect({
        ipaPath,
        expectedSha256: sha256,
        bundleShortVersion: '0.7.1',
        bundleVersion: '72',
        env: authEnv,
        run: runTimeoutOnce,
        fetchImpl: fetchTimeoutReconcile,
        sleep: timeoutSleep,
        tempRoot: dir,
      });
      expect(runTimeoutOnce).toHaveBeenCalledTimes(1);
      expect(timeoutSleep).toHaveBeenCalledTimes(1);
      expect(timeoutReconciled.action).toBe('reconciled-succeeded');
      expect(timeoutReconciled.deliveryId).toBe('post-timeout-uuid');

      // Redundant binary error polls bounded retries when first lookup is empty, then fails if still empty.
      let pollLookupCount = 0;
      const pollSleep = jest.fn(async () => {});
      const runRedundant: RunStoreCommand = jest.fn(async () => ({
        stdout: '',
        stderr: JSON.stringify({
          'product-errors': [{ code: -19064, message: 'Redundant Binary Upload for 72' }],
        }),
        exitCode: 1,
      }));
      const fetchDelayedPoll: typeof fetch = jest.fn(async () => {
        pollLookupCount += 1;
        if (pollLookupCount <= 2) {
          return jsonResponse(200, { data: [] });
        }
        return jsonResponse(200, {
          data: [
            {
              type: 'builds',
              id: 'delayed-poll-uuid',
              attributes: { version: '72', processingState: 'PROCESSING' },
            },
          ],
        });
      });
      const delayedReconciled = await uploadAppStoreIpaDirect({
        ipaPath,
        expectedSha256: sha256,
        bundleShortVersion: '0.7.1',
        bundleVersion: '72',
        env: authEnv,
        run: runRedundant,
        fetchImpl: fetchDelayedPoll,
        sleep: pollSleep,
        tempRoot: dir,
      });
      expect(pollLookupCount).toBe(3);
      expect(pollSleep).toHaveBeenCalledTimes(1);
      expect(pollSleep).toHaveBeenCalledWith(15_000);
      expect(delayedReconciled.action).toBe('reconciled-succeeded');

      const fetchAlwaysEmpty: typeof fetch = jest.fn(async () => jsonResponse(200, { data: [] }));
      const emptySleep = jest.fn(async (_ms: number) => {});
      await expect(
        uploadAppStoreIpaDirect({
          ipaPath,
          expectedSha256: sha256,
          bundleShortVersion: '0.7.1',
          bundleVersion: '72',
          env: authEnv,
          run: runRedundant,
          fetchImpl: fetchAlwaysEmpty,
          sleep: emptySleep,
          tempRoot: dir,
        }),
      ).rejects.toThrow('has not yet surfaced the build after 6 check(s)');
      expect(emptySleep.mock.calls.map(([ms]) => ms)).toEqual([
        15_000, 30_000, 45_000, 60_000, 75_000,
      ]);

      // Apple ID mode fails clearly on redundant binary error without retrying or marking succeeded.
      const runAppleIdRedundant: RunStoreCommand = jest.fn(async () => ({
        stdout: '',
        stderr: 'Redundant Binary Upload: build 72 already exists',
        exitCode: 1,
      }));
      await expect(
        uploadAppStoreIpaDirect({
          ipaPath,
          expectedSha256: sha256,
          bundleShortVersion: '0.7.1',
          bundleVersion: '72',
          env: makeEnv({
            ASC_APPLE_ID: 'jdzhang225@gmail.com',
            ASC_APP_SPECIFIC_PASSWORD: 'app-pass-redundant',
          }),
          run: runAppleIdRedundant,
          sleep: async () => {},
          tempRoot: dir,
        }),
      ).rejects.toThrow('Apple ID authentication cannot query /v1/builds');
      expect(runAppleIdRedundant).toHaveBeenCalledTimes(1);

      const password = 'secret-app-specific-password-leak';
      const runSecretFail: RunStoreCommand = jest.fn(async () => ({
        stdout: '',
        stderr: `Validation failed with ${password} and ${TEST_EC_PRIVATE_KEY.trim()}`,
        exitCode: 1,
      }));
      let caught: Error | undefined;
      try {
        await uploadAppStoreIpaDirect({
          ipaPath,
          expectedSha256: sha256,
          bundleShortVersion: '0.7.1',
          env: makeEnv({
            ASC_APPLE_ID: 'jdzhang225@gmail.com',
            ASC_APP_SPECIFIC_PASSWORD: password,
          }),
          run: runSecretFail,
          sleep: async () => {},
          tempRoot: dir,
        });
      } catch (error) {
        caught = error as Error;
      }
      expect(caught).toBeDefined();
      expect(caught!.message).not.toContain(password);
      expect(caught!.message).not.toContain('BEGIN PRIVATE KEY');
      expect(caught!.message).toContain('[redacted]');
    });
  });
});
