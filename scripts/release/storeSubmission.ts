import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { sanitizeDiagnostic, sanitizeSecrets } from './shared';

export type SubmitReceiptStatus = 'submitted' | 'succeeded' | 'failed';
export type EasSubmissionPlatform = 'android' | 'ios';

export interface SubmitReceipt {
  schemaVersion: number;
  buildId: string | null;
  status: SubmitReceiptStatus;
  submissionId: string | null;
  platform: EasSubmissionPlatform | null;
  profile: string | null;
  nativeBuildVersion: string | null;
  artifactSha256: string | null;
  message: string | null;
  recordedAt: string;
}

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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUBMISSION_URL_RE =
  /https?:\/\/[^\s"'<>]+\/submissions\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/gi;

export type NormalizedSubmissionState = 'finished' | 'pending' | 'errored' | 'canceled' | 'unknown';

export interface EasSubmissionView {
  id: string;
  status: string;
  canRetry?: boolean;
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string | null;
  error?: {
    errorCode?: string;
    message?: string;
  } | null;
  platform?: string;
}

export function isSubmissionId(value: string): boolean {
  return UUID_RE.test(value.trim());
}

export function parseSubmissionIdFromOutput(output: string): string | null {
  let lastMatch: string | null = null;
  for (const match of output.matchAll(SUBMISSION_URL_RE)) {
    if (match[1]) {
      lastMatch = match[1].toLowerCase();
    }
  }
  return lastMatch;
}

export function normalizeEasSubmissionStatus(rawStatus: string): NormalizedSubmissionState {
  const normalized = rawStatus.trim().toUpperCase().replace(/-/g, '_');
  if (normalized === 'FINISHED') return 'finished';
  if (
    normalized === 'IN_QUEUE' ||
    normalized === 'IN_PROGRESS' ||
    normalized === 'AWAITING_BUILD'
  ) {
    return 'pending';
  }
  if (normalized === 'ERRORED') return 'errored';
  if (normalized === 'CANCELED' || normalized === 'CANCELLED') return 'canceled';
  return 'unknown';
}

export function readSubmitReceipt(buildDir: string): SubmitReceipt | null {
  const receiptPath = join(buildDir, 'submit-receipt.json');
  if (!existsSync(receiptPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(receiptPath, 'utf8')) as Partial<SubmitReceipt>;
    if (
      parsed.status !== 'submitted' &&
      parsed.status !== 'succeeded' &&
      parsed.status !== 'failed'
    ) {
      return null;
    }
    const platform =
      parsed.platform === 'android' || parsed.platform === 'ios' ? parsed.platform : null;
    return {
      schemaVersion: typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : 1,
      buildId: typeof parsed.buildId === 'string' ? parsed.buildId : null,
      status: parsed.status,
      submissionId:
        typeof parsed.submissionId === 'string' && isSubmissionId(parsed.submissionId)
          ? parsed.submissionId.toLowerCase()
          : null,
      platform,
      profile: typeof parsed.profile === 'string' ? parsed.profile : null,
      nativeBuildVersion:
        typeof parsed.nativeBuildVersion === 'string' ? parsed.nativeBuildVersion : null,
      artifactSha256: typeof parsed.artifactSha256 === 'string' ? parsed.artifactSha256 : null,
      message: typeof parsed.message === 'string' ? parsed.message : null,
      recordedAt: typeof parsed.recordedAt === 'string' ? parsed.recordedAt : '',
    };
  } catch {
    return null;
  }
}

export function recordSubmitReceipt({
  buildDir,
  buildId,
  status,
  submissionId,
  platform,
  profile,
  nativeBuildVersion,
  artifactSha256,
  message,
  now = () => new Date(),
}: {
  buildDir: string;
  buildId?: string;
  status: SubmitReceiptStatus;
  submissionId?: string | null;
  platform?: EasSubmissionPlatform | null;
  profile?: string | null;
  nativeBuildVersion?: string | null;
  artifactSha256?: string | null;
  message?: string;
  now?: () => Date;
}): SubmitReceipt {
  if (!existsSync(buildDir) || !statSync(buildDir).isDirectory()) {
    throw new Error(`Archived build directory does not exist: ${buildDir}`);
  }
  const normalizedSubmissionId =
    submissionId && isSubmissionId(submissionId) ? submissionId.trim().toLowerCase() : null;
  if (submissionId && !normalizedSubmissionId) {
    throw new Error(`Invalid EAS submission ID: ${submissionId}`);
  }
  const receipt: SubmitReceipt = {
    schemaVersion: 2,
    buildId: buildId ?? null,
    status,
    submissionId: normalizedSubmissionId,
    platform: platform ?? null,
    profile: profile ?? null,
    nativeBuildVersion: nativeBuildVersion ?? null,
    artifactSha256: artifactSha256 ?? null,
    message: message ? sanitizeDiagnostic(message) : null,
    recordedAt: now().toISOString(),
  };
  const receiptPath = join(buildDir, 'submit-receipt.json');
  const tempPath = join(
    buildDir,
    `.submit-receipt-${process.pid}-${randomBytes(4).toString('hex')}.tmp`,
  );
  try {
    writeFileSync(tempPath, `${JSON.stringify(receipt, null, 2)}\n`);
    renameSync(tempPath, receiptPath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
  return receipt;
}

function parseJsonOutput<T>(raw: string, label: string): T {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`${label} returned empty JSON output.`);
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const startObject = trimmed.indexOf('{');
    const startArray = trimmed.indexOf('[');
    const start =
      startObject === -1
        ? startArray
        : startArray === -1
          ? startObject
          : Math.min(startObject, startArray);
    if (start > 0) {
      return JSON.parse(trimmed.slice(start)) as T;
    }
    throw new Error(`${label} returned malformed JSON output.`);
  }
}

async function viewEasSubmission({
  submissionId,
  easCliPath,
  projectDir,
  env,
  run,
  secrets,
}: {
  submissionId: string;
  easCliPath: string;
  projectDir: string;
  env: NodeJS.ProcessEnv;
  run: RunStoreCommand;
  secrets: string[];
}): Promise<EasSubmissionView> {
  const result = await run(process.execPath, [easCliPath, 'submit:view', submissionId, '--json'], {
    cwd: projectDir,
    env,
    secrets,
  });
  if (result.exitCode !== 0) {
    const detail = sanitizeSecrets(result.stderr || result.stdout, secrets, env);
    throw new Error(
      `eas submit:view ${submissionId} exited with ${result.exitCode}${detail ? `: ${detail}` : ''}`,
    );
  }
  const parsed = parseJsonOutput<EasSubmissionView>(result.stdout, 'eas submit:view');
  if (!parsed || typeof parsed.status !== 'string') {
    throw new Error(
      `eas submit:view ${submissionId} response did not include a submission status.`,
    );
  }
  return parsed;
}

async function retryEasSubmission({
  submissionId,
  easCliPath,
  projectDir,
  env,
  run,
  secrets,
}: {
  submissionId: string;
  easCliPath: string;
  projectDir: string;
  env: NodeJS.ProcessEnv;
  run: RunStoreCommand;
  secrets: string[];
}): Promise<string> {
  const result = await run(
    process.execPath,
    [easCliPath, 'submit:retry', submissionId, '--non-interactive', '--json'],
    { cwd: projectDir, env, secrets },
  );
  if (result.exitCode !== 0) {
    const detail = sanitizeSecrets(result.stderr || result.stdout, secrets, env);
    throw new Error(
      `eas submit:retry ${submissionId} exited with ${result.exitCode}${detail ? `: ${detail}` : ''}`,
    );
  }
  const parsed = parseJsonOutput<{ id?: string }>(result.stdout, 'eas submit:retry');
  if (!parsed?.id || !isSubmissionId(parsed.id)) {
    throw new Error(`eas submit:retry ${submissionId} did not return a valid submission ID.`);
  }
  return parsed.id.toLowerCase();
}

async function fallbackFindRecentSubmissionId({
  platform,
  startedAtMs,
  easCliPath,
  projectDir,
  env,
  run,
  secrets,
}: {
  platform: EasSubmissionPlatform;
  startedAtMs: number;
  easCliPath: string;
  projectDir: string;
  env: NodeJS.ProcessEnv;
  run: RunStoreCommand;
  secrets: string[];
}): Promise<string | null> {
  const result = await run(
    process.execPath,
    [
      easCliPath,
      'submit:list',
      '--platform',
      platform,
      '--limit',
      '5',
      '--json',
      '--non-interactive',
    ],
    { cwd: projectDir, env, secrets },
  );
  if (result.exitCode !== 0) return null;
  try {
    const entries = parseJsonOutput<EasSubmissionView[]>(result.stdout, 'eas submit:list');
    if (!Array.isArray(entries)) return null;
    const minTimestamp = startedAtMs - 60_000;
    const candidate = entries.find((entry) => {
      if (!entry?.id || !isSubmissionId(entry.id)) return false;
      const state = normalizeEasSubmissionStatus(entry.status ?? '');
      if (state !== 'pending' && state !== 'finished') return false;
      if (!entry.createdAt) return true;
      const createdMs = Date.parse(entry.createdAt);
      return Number.isNaN(createdMs) || createdMs >= minTimestamp;
    });
    return candidate ? candidate.id.toLowerCase() : null;
  } catch {
    return null;
  }
}

export type DispatchOutcomeAction =
  | 'already-succeeded'
  | 'reconciled-succeeded'
  | 'reused-in-flight'
  | 'retried-existing'
  | 'dispatched';

export interface DispatchStoreSubmissionResult {
  action: DispatchOutcomeAction;
  submissionId: string | null;
  needsAwait: boolean;
  dispatchDurationMs: number;
  receipt: SubmitReceipt;
}

export async function dispatchStoreSubmission({
  buildDir,
  buildId,
  platform,
  profile,
  artifactPath,
  nativeBuildVersion,
  artifactSha256,
  projectDir,
  easCliPath,
  env,
  run,
  secrets = [],
  now = () => new Date(),
}: {
  buildDir: string;
  buildId: string;
  platform: EasSubmissionPlatform;
  profile: string;
  artifactPath: string;
  nativeBuildVersion?: string;
  artifactSha256?: string;
  projectDir: string;
  easCliPath: string;
  env: NodeJS.ProcessEnv;
  run: RunStoreCommand;
  secrets?: string[];
  now?: () => Date;
}): Promise<DispatchStoreSubmissionResult> {
  const startedAtMs = now().getTime();
  const resolvedBuildDir = resolve(buildDir);
  const resolvedArtifactPath = resolve(artifactPath);
  const buildManifestPath = join(resolvedBuildDir, 'build-manifest.json');
  if (!existsSync(buildManifestPath) || !statSync(buildManifestPath).isFile()) {
    throw new Error(
      `Missing build-manifest.json in ${resolvedBuildDir}; refusing store submission.`,
    );
  }
  let parsedManifest: {
    dryRun?: boolean;
    localBuildId?: string;
    artifact?: { filename?: string; sha256?: string };
  };
  try {
    const raw: unknown = JSON.parse(readFileSync(buildManifestPath, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Manifest root is not a JSON object.');
    }
    parsedManifest = raw as typeof parsedManifest;
  } catch (error) {
    throw new Error(
      `Invalid build-manifest.json in ${resolvedBuildDir}; refusing store submission.`,
      { cause: error },
    );
  }
  if (parsedManifest.dryRun === true) {
    throw new Error(`Refusing store submission for a dry-run archive: ${resolvedBuildDir}`);
  }
  const expectedFilename = parsedManifest.artifact?.filename?.trim();
  if (!expectedFilename || basename(expectedFilename) !== expectedFilename) {
    throw new Error(
      `Invalid artifact.filename in ${buildManifestPath}; refusing store submission.`,
    );
  }
  const expectedArtifactPath = resolve(resolvedBuildDir, expectedFilename);
  if (resolvedArtifactPath !== expectedArtifactPath) {
    throw new Error(
      `Refusing store submission: artifactPath (${resolvedArtifactPath}) does not match archive manifest (${expectedArtifactPath}).`,
    );
  }
  if (parsedManifest.localBuildId && parsedManifest.localBuildId !== buildId) {
    throw new Error(
      `Refusing store submission: buildId (${buildId}) does not match archive manifest (${parsedManifest.localBuildId}).`,
    );
  }
  if (
    artifactSha256 &&
    parsedManifest.artifact?.sha256 &&
    parsedManifest.artifact.sha256.toLowerCase() !== artifactSha256.toLowerCase()
  ) {
    throw new Error(
      `Refusing store submission: artifactSha256 does not match archive manifest in ${resolvedBuildDir}.`,
    );
  }
  const existing = readSubmitReceipt(buildDir);

  if (existing && (!existing.buildId || existing.buildId === buildId)) {
    if (existing.status === 'succeeded') {
      return {
        action: 'already-succeeded',
        submissionId: existing.submissionId,
        needsAwait: false,
        dispatchDurationMs: 0,
        receipt: existing,
      };
    }

    if (existing.submissionId) {
      const remote = await viewEasSubmission({
        submissionId: existing.submissionId,
        easCliPath,
        projectDir,
        env,
        run,
        secrets,
      });
      const normalized = normalizeEasSubmissionStatus(remote.status);
      if (normalized === 'finished') {
        const receipt = recordSubmitReceipt({
          buildDir,
          buildId,
          status: 'succeeded',
          submissionId: existing.submissionId,
          platform,
          profile,
          nativeBuildVersion: nativeBuildVersion ?? existing.nativeBuildVersion,
          artifactSha256: artifactSha256 ?? existing.artifactSha256,
          message: 'Verified finished on EAS before re-upload',
          now,
        });
        return {
          action: 'reconciled-succeeded',
          submissionId: existing.submissionId,
          needsAwait: false,
          dispatchDurationMs: Math.max(0, now().getTime() - startedAtMs),
          receipt,
        };
      }
      if (normalized === 'pending') {
        const receipt = recordSubmitReceipt({
          buildDir,
          buildId,
          status: 'submitted',
          submissionId: existing.submissionId,
          platform,
          profile,
          nativeBuildVersion: nativeBuildVersion ?? existing.nativeBuildVersion,
          artifactSha256: artifactSha256 ?? existing.artifactSha256,
          message: `Existing submission still ${remote.status}`,
          now,
        });
        return {
          action: 'reused-in-flight',
          submissionId: existing.submissionId,
          needsAwait: true,
          dispatchDurationMs: Math.max(0, now().getTime() - startedAtMs),
          receipt,
        };
      }
      if (normalized === 'errored' && remote.canRetry === true) {
        const retriedId = await retryEasSubmission({
          submissionId: existing.submissionId,
          easCliPath,
          projectDir,
          env,
          run,
          secrets,
        });
        const receipt = recordSubmitReceipt({
          buildDir,
          buildId,
          status: 'submitted',
          submissionId: retriedId,
          platform,
          profile,
          nativeBuildVersion: nativeBuildVersion ?? existing.nativeBuildVersion,
          artifactSha256: artifactSha256 ?? existing.artifactSha256,
          message: `Retried failed submission ${existing.submissionId} via eas submit:retry`,
          now,
        });
        return {
          action: 'retried-existing',
          submissionId: retriedId,
          needsAwait: true,
          dispatchDurationMs: Math.max(0, now().getTime() - startedAtMs),
          receipt,
        };
      }
    }
  }

  const submitArgs = [
    easCliPath,
    'submit',
    '--platform',
    platform,
    '--profile',
    profile,
    '--path',
    artifactPath,
    '--non-interactive',
    '--no-wait',
    ...(platform === 'ios' ? ['--no-auto-testflight-setup'] : []),
  ];
  const submitResult = await run(process.execPath, submitArgs, {
    cwd: projectDir,
    env,
    streamOutput: true,
    logPrefix: `submit-${platform}`,
    secrets,
  });

  const combinedOutput = `${submitResult.stdout}\n${submitResult.stderr}`;
  let submissionId = parseSubmissionIdFromOutput(combinedOutput);

  if (submitResult.exitCode !== 0) {
    recordSubmitReceipt({
      buildDir,
      buildId,
      status: 'failed',
      submissionId,
      platform,
      profile,
      nativeBuildVersion,
      artifactSha256,
      message: `eas submit --no-wait exited with ${submitResult.exitCode}`,
      now,
    });
    const detail = sanitizeSecrets(submitResult.stderr || submitResult.stdout, secrets, env);
    throw new Error(
      `eas submit (${platform}) exited with ${submitResult.exitCode}${detail ? `: ${detail}` : ''}`,
    );
  }

  if (!submissionId) {
    submissionId = await fallbackFindRecentSubmissionId({
      platform,
      startedAtMs,
      easCliPath,
      projectDir,
      env,
      run,
      secrets,
    });
  }

  if (!submissionId) {
    recordSubmitReceipt({
      buildDir,
      buildId,
      status: 'failed',
      submissionId: null,
      platform,
      profile,
      nativeBuildVersion,
      artifactSha256,
      message: 'eas submit --no-wait exited 0 without returning a submission ID',
      now,
    });
    throw new Error(
      `eas submit (${platform}) exited 0 but no submission ID could be extracted from CLI output or eas submit:list.`,
    );
  }

  const receipt = recordSubmitReceipt({
    buildDir,
    buildId,
    status: 'submitted',
    submissionId,
    platform,
    profile,
    nativeBuildVersion,
    artifactSha256,
    message: 'Dispatched with --no-wait; awaiting Expo store transfer',
    now,
  });

  return {
    action: 'dispatched',
    submissionId,
    needsAwait: true,
    dispatchDurationMs: Math.max(0, now().getTime() - startedAtMs),
    receipt,
  };
}

export interface AwaitStoreSubmissionResult {
  submissionId: string;
  status: 'FINISHED';
  elapsedMs: number;
  polls: number;
}

export async function awaitStoreSubmission({
  submissionId,
  projectDir,
  easCliPath,
  env,
  run,
  secrets = [],
  now = () => new Date(),
  sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
  pollIntervalMs = 15_000,
  timeoutMs = 45 * 60_000,
  maxConsecutiveErrors = 5,
}: {
  submissionId: string;
  projectDir: string;
  easCliPath: string;
  env: NodeJS.ProcessEnv;
  run: RunStoreCommand;
  secrets?: string[];
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  timeoutMs?: number;
  maxConsecutiveErrors?: number;
}): Promise<AwaitStoreSubmissionResult> {
  if (!isSubmissionId(submissionId)) {
    throw new Error(`Invalid submission ID: ${submissionId}`);
  }
  const normalizedId = submissionId.trim().toLowerCase();
  const startedAtMs = now().getTime();
  const deadlineMs = startedAtMs + timeoutMs;
  let polls = 0;
  let consecutiveErrors = 0;

  while (true) {
    polls++;
    let view: EasSubmissionView | null = null;
    try {
      view = await viewEasSubmission({
        submissionId: normalizedId,
        easCliPath,
        projectDir,
        env,
        run,
        secrets,
      });
      consecutiveErrors = 0;
    } catch (error) {
      consecutiveErrors++;
      if (consecutiveErrors >= maxConsecutiveErrors) {
        throw new Error(
          `Failed to poll EAS submission ${normalizedId} after ${consecutiveErrors} consecutive attempts: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
    }

    if (view) {
      const state = normalizeEasSubmissionStatus(view.status);
      if (state === 'finished') {
        return {
          submissionId: normalizedId,
          status: 'FINISHED',
          elapsedMs: Math.max(0, now().getTime() - startedAtMs),
          polls,
        };
      }
      if (state === 'errored' || state === 'canceled') {
        const errorDetail = [view.error?.errorCode, view.error?.message]
          .filter(Boolean)
          .map((part) => sanitizeDiagnostic(part!, env, secrets))
          .join(': ');
        throw new Error(
          `EAS submission ${normalizedId} ended with ${view.status}${errorDetail ? ` (${errorDetail})` : ''}.`,
        );
      }
    }

    const remainingMs = deadlineMs - now().getTime();
    if (remainingMs <= 0) {
      throw new Error(
        `Timed out waiting for EAS submission ${normalizedId} after ${Math.round(timeoutMs / 1000)}s.`,
      );
    }
    await sleep(Math.min(pollIntervalMs, remainingMs));
  }
}
