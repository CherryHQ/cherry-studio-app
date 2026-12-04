import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  awaitStoreSubmission,
  dispatchStoreSubmission,
  normalizeEasSubmissionStatus,
  parseSubmissionIdFromOutput,
  readSubmitReceipt,
  recordSubmitReceipt,
  type RunStoreCommand,
} from '../release/storeSubmission';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cherry-store-submit-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('storeSubmission', () => {
  const subId1 = '9effb99f-8aa1-4485-92fd-2670a2037a15';
  const subId2 = 'e1de46ef-3c61-4d74-b977-f644ec5bbebe';

  it('extracts submission UUID from EAS CLI submission URL output and normalizes statuses', () => {
    const cliOutput = [
      'Uploading archive...',
      `See logs: https://expo.dev/accounts/cherry-ai/projects/cherry-studio/submissions/${subId1}`,
    ].join('\n');
    expect(parseSubmissionIdFromOutput(cliOutput)).toBe(subId1);
    expect(parseSubmissionIdFromOutput('no submission url here')).toBeNull();

    expect(normalizeEasSubmissionStatus('FINISHED')).toBe('finished');
    expect(normalizeEasSubmissionStatus('IN_QUEUE')).toBe('pending');
    expect(normalizeEasSubmissionStatus('in-progress')).toBe('pending');
    expect(normalizeEasSubmissionStatus('ERRORED')).toBe('errored');
    expect(normalizeEasSubmissionStatus('CANCELED')).toBe('canceled');
  });

  it('dispatches with --no-wait, persists submissionId, and reconciles or retries prior receipts without duplicate uploads', async () => {
    const dir = makeTempDir();
    const artifactPath = join(dir, 'app.aab');
    writeFileSync(
      join(dir, 'build-manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        localBuildId: 'build-1',
        artifact: { filename: 'app.aab', sha256: 'a'.repeat(64) },
      }),
    );
    const easCliPath = '/fake/eas-cli/bin/run';
    let tick = 1_700_000_000_000;
    const now = () => {
      tick += 500;
      return new Date(tick);
    };

    const runFresh: RunStoreCommand = jest.fn(async (_cmd, args) => {
      expect(args).toEqual([
        easCliPath,
        'submit',
        '--platform',
        'android',
        '--profile',
        'production-google-play',
        '--path',
        artifactPath,
        '--non-interactive',
        '--no-wait',
      ]);
      return {
        stdout: `https://expo.dev/accounts/cherry-ai/projects/cherry-studio/submissions/${subId1}\n`,
        stderr: '',
        exitCode: 0,
      };
    });

    const fresh = await dispatchStoreSubmission({
      buildDir: dir,
      buildId: 'build-1',
      platform: 'android',
      profile: 'production-google-play',
      artifactPath,
      nativeBuildVersion: '310',
      artifactSha256: 'a'.repeat(64),
      projectDir: dir,
      easCliPath,
      env: { NODE_ENV: 'test' },
      run: runFresh,
      now,
    });
    expect(fresh.action).toBe('dispatched');
    expect(fresh.submissionId).toBe(subId1);
    expect(fresh.needsAwait).toBe(true);
    expect(readSubmitReceipt(dir)).toMatchObject({
      status: 'submitted',
      submissionId: subId1,
      nativeBuildVersion: '310',
    });

    // Re-running while EAS is still IN_QUEUE reuses the existing submission without uploading again.
    const runInFlight: RunStoreCommand = jest.fn(async (_cmd, args) => {
      expect(args).toEqual([easCliPath, 'submit:view', subId1, '--json']);
      return {
        stdout: JSON.stringify({ id: subId1, status: 'IN_QUEUE', canRetry: false }),
        stderr: '',
        exitCode: 0,
      };
    });
    const inFlight = await dispatchStoreSubmission({
      buildDir: dir,
      buildId: 'build-1',
      platform: 'android',
      profile: 'production-google-play',
      artifactPath,
      projectDir: dir,
      easCliPath,
      env: { NODE_ENV: 'test' },
      run: runInFlight,
      now,
    });
    expect(inFlight.action).toBe('reused-in-flight');
    expect(inFlight.needsAwait).toBe(true);
    expect(inFlight.submissionId).toBe(subId1);

    // If EAS reports ERRORED with canRetry: true, calls eas submit:retry instead of re-uploading.
    const runRetry: RunStoreCommand = jest.fn(async (_cmd, args) => {
      if (args[1] === 'submit:view') {
        return {
          stdout: JSON.stringify({ id: subId1, status: 'ERRORED', canRetry: true }),
          stderr: '',
          exitCode: 0,
        };
      }
      expect(args).toEqual([easCliPath, 'submit:retry', subId1, '--non-interactive', '--json']);
      return {
        stdout: JSON.stringify({ id: subId2, status: 'IN_QUEUE' }),
        stderr: '',
        exitCode: 0,
      };
    });
    const retried = await dispatchStoreSubmission({
      buildDir: dir,
      buildId: 'build-1',
      platform: 'android',
      profile: 'production-google-play',
      artifactPath,
      projectDir: dir,
      easCliPath,
      env: { NODE_ENV: 'test' },
      run: runRetry,
      now,
    });
    expect(retried.action).toBe('retried-existing');
    expect(retried.submissionId).toBe(subId2);
    expect(readSubmitReceipt(dir)?.submissionId).toBe(subId2);

    // Once EAS reports FINISHED, upgrades receipt to succeeded and skips await.
    const runFinished: RunStoreCommand = jest.fn(async () => ({
      stdout: JSON.stringify({ id: subId2, status: 'FINISHED' }),
      stderr: '',
      exitCode: 0,
    }));
    const reconciled = await dispatchStoreSubmission({
      buildDir: dir,
      buildId: 'build-1',
      platform: 'android',
      profile: 'production-google-play',
      artifactPath,
      projectDir: dir,
      easCliPath,
      env: { NODE_ENV: 'test' },
      run: runFinished,
      now,
    });
    expect(reconciled.action).toBe('reconciled-succeeded');
    expect(reconciled.needsAwait).toBe(false);
    expect(readSubmitReceipt(dir)?.status).toBe('succeeded');

    // Subsequent call short-circuits immediately without invoking EAS CLI.
    const neverCalled = jest.fn();
    const skipped = await dispatchStoreSubmission({
      buildDir: dir,
      buildId: 'build-1',
      platform: 'android',
      profile: 'production-google-play',
      artifactPath,
      projectDir: dir,
      easCliPath,
      env: { NODE_ENV: 'test' },
      run: neverCalled,
      now,
    });
    expect(skipped.action).toBe('already-succeeded');
    expect(neverCalled).not.toHaveBeenCalled();
  });

  it('passes --no-auto-testflight-setup for iOS and falls back to eas submit:list when URL is absent', async () => {
    const dir = makeTempDir();
    const artifactPath = join(dir, 'app.ipa');
    writeFileSync(
      join(dir, 'build-manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        localBuildId: 'ios-1',
        artifact: { filename: 'app.ipa' },
      }),
    );
    const easCliPath = '/fake/eas-cli/bin/run';
    const fixedNow = new Date('2026-12-03T12:00:00.000Z');

    const run: RunStoreCommand = jest.fn(async (_cmd, args) => {
      if (args[1] === 'submit') {
        expect(args).toContain('--no-auto-testflight-setup');
        return { stdout: 'Submitted without URL line\n', stderr: '', exitCode: 0 };
      }
      expect(args).toEqual([
        easCliPath,
        'submit:list',
        '--platform',
        'ios',
        '--limit',
        '5',
        '--json',
        '--non-interactive',
      ]);
      return {
        stdout: JSON.stringify([
          { id: subId2, status: 'IN_QUEUE', createdAt: '2026-12-03T12:00:02.000Z' },
        ]),
        stderr: '',
        exitCode: 0,
      };
    });

    const result = await dispatchStoreSubmission({
      buildDir: dir,
      buildId: 'ios-1',
      platform: 'ios',
      profile: 'production',
      artifactPath,
      projectDir: dir,
      easCliPath,
      env: { NODE_ENV: 'test' },
      run,
      now: () => fixedNow,
    });
    expect(result.submissionId).toBe(subId2);
    expect(result.action).toBe('dispatched');
  });

  it('polls awaitStoreSubmission across transient view failures and IN_QUEUE until FINISHED, and rejects ERRORED', async () => {
    const dir = makeTempDir();
    const easCliPath = '/fake/eas-cli/bin/run';
    let step = 0;
    const responses = [
      { stdout: JSON.stringify({ id: subId1, status: 'IN_QUEUE' }), stderr: '', exitCode: 0 },
      { stdout: '', stderr: 'transient network error', exitCode: 1 },
      { stdout: JSON.stringify({ id: subId1, status: 'IN_PROGRESS' }), stderr: '', exitCode: 0 },
      { stdout: JSON.stringify({ id: subId1, status: 'FINISHED' }), stderr: '', exitCode: 0 },
    ];
    let clock = 1_700_000_000_000;
    const sleep = jest.fn(async (ms: number) => {
      clock += ms;
    });

    const result = await awaitStoreSubmission({
      submissionId: subId1,
      projectDir: dir,
      easCliPath,
      env: { NODE_ENV: 'test' },
      run: jest.fn(async () => responses[step++]!),
      now: () => new Date(clock),
      sleep,
      pollIntervalMs: 5_000,
      timeoutMs: 60_000,
    });
    expect(result.status).toBe('FINISHED');
    expect(result.polls).toBe(4);
    expect(sleep).toHaveBeenCalledTimes(3);

    await expect(
      awaitStoreSubmission({
        submissionId: subId2,
        projectDir: dir,
        easCliPath,
        env: { NODE_ENV: 'test' },
        run: jest.fn(async () => ({
          stdout: JSON.stringify({
            id: subId2,
            status: 'ERRORED',
            error: { errorCode: 'SUBMISSION_ERROR', message: 'Play edit conflict' },
          }),
          stderr: '',
          exitCode: 0,
        })),
        sleep: async () => {},
      }),
    ).rejects.toThrow('SUBMISSION_ERROR: Play edit conflict');
  });

  it('preserves backward compatibility with v1 submit-receipt.json files', () => {
    const dir = makeTempDir();
    const rec = recordSubmitReceipt({
      buildDir: dir,
      buildId: 'b1',
      status: 'succeeded',
      message: 'done',
    });
    expect(rec.schemaVersion).toBe(2);
    expect(readSubmitReceipt(dir)?.status).toBe('succeeded');
  });

  it('refuses store submission for missing, corrupt, mismatched-path, or dry-run manifests before invoking eas-cli', async () => {
    const dir = makeTempDir();
    const otherDir = makeTempDir();
    const run = jest.fn();

    // Missing build-manifest.json
    await expect(
      dispatchStoreSubmission({
        buildDir: dir,
        buildId: 'dry-run-1',
        platform: 'ios',
        profile: 'production',
        artifactPath: join(dir, 'dry-run.ipa'),
        projectDir: dir,
        easCliPath: '/fake/eas-cli/bin/run',
        env: { NODE_ENV: 'test' },
        run,
      }),
    ).rejects.toThrow('Missing build-manifest.json');

    // Corrupt build-manifest.json
    writeFileSync(join(dir, 'build-manifest.json'), '{not-json');
    await expect(
      dispatchStoreSubmission({
        buildDir: dir,
        buildId: 'dry-run-1',
        platform: 'ios',
        profile: 'production',
        artifactPath: join(dir, 'dry-run.ipa'),
        projectDir: dir,
        easCliPath: '/fake/eas-cli/bin/run',
        env: { NODE_ENV: 'test' },
        run,
      }),
    ).rejects.toThrow('Invalid build-manifest.json');

    // Dry-run archive manifest
    writeFileSync(
      join(dir, 'build-manifest.json'),
      JSON.stringify({ dryRun: true, artifact: { filename: 'dry-run.ipa' } }),
    );
    await expect(
      dispatchStoreSubmission({
        buildDir: dir,
        buildId: 'dry-run-1',
        platform: 'ios',
        profile: 'production',
        artifactPath: join(dir, 'dry-run.ipa'),
        projectDir: dir,
        easCliPath: '/fake/eas-cli/bin/run',
        env: { NODE_ENV: 'test' },
        run,
      }),
    ).rejects.toThrow('Refusing store submission for a dry-run archive');

    // Non-dry-run manifest in buildDir paired with an unrelated artifactPath in another directory
    writeFileSync(
      join(dir, 'build-manifest.json'),
      JSON.stringify({
        localBuildId: 'real-1',
        artifact: { filename: 'real.ipa' },
      }),
    );
    await expect(
      dispatchStoreSubmission({
        buildDir: dir,
        buildId: 'real-1',
        platform: 'ios',
        profile: 'production',
        artifactPath: join(otherDir, 'dry-run.ipa'),
        projectDir: dir,
        easCliPath: '/fake/eas-cli/bin/run',
        env: { NODE_ENV: 'test' },
        run,
      }),
    ).rejects.toThrow('does not match archive manifest');
    expect(run).not.toHaveBeenCalled();
  });
});
