import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import {
  DEFAULT_ASC_APP_ID,
  DEFAULT_IOS_BUNDLE_ID,
  type AppStoreAuthMode,
  type RunStoreCommand,
  uploadAppStoreIpaDirect,
} from './appStoreDirect';
import {
  DEFAULT_GOOGLE_PLAY_PACKAGE,
  DEFAULT_GOOGLE_PLAY_TRACK,
  uploadGooglePlayBundleDirect,
} from './googlePlayDirect';
import { sanitizeDiagnostic } from './shared';

export type { RunStoreCommand, StoreCommandResult } from './appStoreDirect';

export type SubmitReceiptStatus = 'submitted' | 'succeeded' | 'failed';
export type StorePlatform = 'android' | 'ios';
export type SubmitTransport = 'direct' | 'eas';

export interface SubmitReceipt {
  schemaVersion: number;
  transport: SubmitTransport | null;
  buildId: string | null;
  status: SubmitReceiptStatus;
  deliveryId: string | null;
  submissionId: string | null;
  platform: StorePlatform | null;
  profile: string | null;
  appVersion: string | null;
  nativeBuildVersion: string | null;
  artifactSha256: string | null;
  message: string | null;
  recordedAt: string;
}

export type DirectSubmitAction = 'already-succeeded' | 'reconciled-succeeded' | 'uploaded';

export interface DirectStoreSubmissionResult {
  action: DirectSubmitAction;
  transport: 'direct';
  platform: StorePlatform;
  authMode?: AppStoreAuthMode;
  deliveryId: string | null;
  submissionDurationMs: number;
  receipt: SubmitReceipt;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeNullableString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Read and normalize an existing submit receipt (v1, v2, or v3), returning null when absent or invalid. */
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
    const transport =
      parsed.transport === 'direct' || parsed.transport === 'eas' ? parsed.transport : null;
    const rawSubmissionId = normalizeNullableString(parsed.submissionId);
    return {
      schemaVersion: typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : 1,
      transport,
      buildId: normalizeNullableString(parsed.buildId),
      status: parsed.status,
      deliveryId: normalizeNullableString(parsed.deliveryId),
      submissionId:
        rawSubmissionId && UUID_RE.test(rawSubmissionId) ? rawSubmissionId.toLowerCase() : null,
      platform,
      profile: normalizeNullableString(parsed.profile),
      appVersion: normalizeNullableString(parsed.appVersion),
      nativeBuildVersion: normalizeNullableString(parsed.nativeBuildVersion),
      artifactSha256: normalizeNullableString(parsed.artifactSha256),
      message: typeof parsed.message === 'string' ? parsed.message : null,
      recordedAt: typeof parsed.recordedAt === 'string' ? parsed.recordedAt : '',
    };
  } catch {
    return null;
  }
}

/** Atomically persist a sanitized store submission receipt into the archived build directory. */
export function recordSubmitReceipt({
  buildDir,
  transport = 'direct',
  buildId,
  status,
  deliveryId,
  submissionId,
  platform,
  profile,
  appVersion,
  nativeBuildVersion,
  artifactSha256,
  message,
  secrets = [],
  env = process.env,
  now = () => new Date(),
}: {
  buildDir: string;
  transport?: SubmitTransport | null;
  buildId?: string;
  status: SubmitReceiptStatus;
  deliveryId?: string | null;
  submissionId?: string | null;
  platform?: StorePlatform | null;
  profile?: string | null;
  appVersion?: string | null;
  nativeBuildVersion?: string | null;
  artifactSha256?: string | null;
  message?: string;
  secrets?: Iterable<string>;
  env?: Record<string, string | undefined>;
  now?: () => Date;
}): SubmitReceipt {
  if (!existsSync(buildDir) || !statSync(buildDir).isDirectory()) {
    throw new Error(`Archived build directory does not exist: ${buildDir}`);
  }
  const normalizedSubmissionId =
    submissionId && UUID_RE.test(submissionId.trim()) ? submissionId.trim().toLowerCase() : null;
  if (submissionId && !normalizedSubmissionId) {
    throw new Error(`Invalid submission ID: ${submissionId}`);
  }
  const receipt: SubmitReceipt = {
    schemaVersion: 3,
    transport: transport ?? null,
    buildId: buildId ?? null,
    status,
    deliveryId: normalizeNullableString(deliveryId),
    submissionId: normalizedSubmissionId,
    platform: platform ?? null,
    profile: profile ?? null,
    appVersion: normalizeNullableString(appVersion),
    nativeBuildVersion: nativeBuildVersion ?? null,
    artifactSha256: artifactSha256 ?? null,
    message: message ? sanitizeDiagnostic(message, env, secrets) : null,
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

function validateArchiveManifest({
  buildDir,
  buildId,
  artifactPath,
  artifactSha256,
}: {
  buildDir: string;
  buildId: string;
  artifactPath: string;
  artifactSha256?: string;
}) {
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
    appVersion?: string;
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
  return parsedManifest;
}

/** Verify archive integrity/receipt and upload directly to Google Play or App Store Connect. */
export async function submitStoreArtifactDirect({
  buildDir,
  buildId,
  platform,
  profile,
  artifactPath,
  packageName = DEFAULT_GOOGLE_PLAY_PACKAGE,
  bundleId = DEFAULT_IOS_BUNDLE_ID,
  appVersion,
  nativeBuildVersion,
  artifactSha256,
  env,
  run,
  fetchImpl = fetch,
  createFileBody,
  sleep,
  tempRoot,
  now = () => new Date(),
}: {
  buildDir: string;
  buildId: string;
  platform: StorePlatform;
  profile: string;
  artifactPath: string;
  /** Android application ID; callers should pass `app.json` `expo.android.package`. */
  packageName?: string;
  /** iOS bundle identifier; callers should pass `app.json` `expo.ios.bundleIdentifier`. */
  bundleId?: string;
  appVersion?: string;
  nativeBuildVersion?: string;
  artifactSha256?: string;
  env: NodeJS.ProcessEnv;
  run: RunStoreCommand;
  fetchImpl?: typeof fetch;
  createFileBody?: (filePath: string) => Promise<BodyInit>;
  sleep?: (ms: number) => Promise<void>;
  tempRoot?: string;
  now?: () => Date;
}): Promise<DirectStoreSubmissionResult> {
  const startedAtMs = now().getTime();
  const manifest = validateArchiveManifest({ buildDir, buildId, artifactPath, artifactSha256 });
  const resolvedAppVersion = appVersion?.trim() || manifest.appVersion?.trim() || undefined;
  const resolvedSha256 = artifactSha256?.trim() || manifest.artifact?.sha256?.trim() || undefined;

  const existing = readSubmitReceipt(buildDir);
  if (existing && existing.transport === 'eas' && existing.status === 'submitted') {
    throw new Error(
      `Archive ${buildDir} has an in-flight legacy EAS submission (${existing.submissionId ?? 'unknown'}); confirm its final status before running direct store upload.`,
    );
  }
  if (
    existing &&
    existing.status === 'succeeded' &&
    (!existing.buildId || existing.buildId === buildId)
  ) {
    if (
      existing.artifactSha256 &&
      resolvedSha256 &&
      existing.artifactSha256.toLowerCase() !== resolvedSha256.toLowerCase()
    ) {
      throw new Error(
        `Refusing to reuse succeeded submit receipt in ${buildDir}: artifact SHA-256 (${resolvedSha256}) does not match recorded receipt SHA-256 (${existing.artifactSha256}).`,
      );
    }
    if (
      existing.nativeBuildVersion &&
      nativeBuildVersion?.trim() &&
      existing.nativeBuildVersion !== nativeBuildVersion.trim()
    ) {
      throw new Error(
        `Refusing to reuse succeeded submit receipt in ${buildDir}: nativeBuildVersion (${nativeBuildVersion.trim()}) does not match recorded receipt (${existing.nativeBuildVersion}).`,
      );
    }
    return {
      action: 'already-succeeded',
      transport: 'direct',
      platform,
      deliveryId: existing.deliveryId ?? existing.submissionId,
      submissionDurationMs: 0,
      receipt: existing,
    };
  }

  const secretCandidates = [
    env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON ?? '',
    env.ASC_API_KEY_P8 ?? '',
    env.ASC_APP_SPECIFIC_PASSWORD ?? '',
  ].filter(Boolean);

  try {
    if (platform === 'android') {
      const serviceAccountJson = env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim() ?? '';
      if (!serviceAccountJson) {
        throw new Error('Missing GOOGLE_PLAY_SERVICE_ACCOUNT_JSON for direct Google Play upload.');
      }
      const upload = await uploadGooglePlayBundleDirect({
        artifactPath,
        expectedSha256: resolvedSha256,
        packageName,
        track: DEFAULT_GOOGLE_PLAY_TRACK,
        releaseName: resolvedAppVersion,
        nativeBuildVersion,
        serviceAccountJson,
        fetchImpl,
        createFileBody,
        sleep,
        now,
      });
      const receipt = recordSubmitReceipt({
        buildDir,
        transport: 'direct',
        buildId,
        status: 'succeeded',
        deliveryId: upload.deliveryId,
        platform,
        profile,
        appVersion: resolvedAppVersion,
        nativeBuildVersion: String(upload.versionCode),
        artifactSha256: upload.sha256,
        message:
          upload.action === 'reconciled-succeeded'
            ? `Reconciled existing Google Play bundle ${upload.versionCode} (${upload.releaseStatus})`
            : `Uploaded AAB directly to Google Play ${upload.track} draft (${upload.versionCode})`,
        secrets: secretCandidates,
        env,
        now,
      });
      return {
        action: upload.action,
        transport: 'direct',
        platform,
        deliveryId: upload.deliveryId,
        submissionDurationMs: Math.max(0, now().getTime() - startedAtMs),
        receipt,
      };
    }

    if (!resolvedAppVersion) {
      throw new Error(
        'Missing --app-version (or build-manifest appVersion) for direct iOS upload.',
      );
    }
    const upload = await uploadAppStoreIpaDirect({
      ipaPath: artifactPath,
      expectedSha256: resolvedSha256,
      appId: DEFAULT_ASC_APP_ID,
      bundleId,
      bundleShortVersion: resolvedAppVersion,
      bundleVersion: nativeBuildVersion,
      env,
      run,
      fetchImpl,
      sleep,
      tempRoot,
      now,
    });
    const receipt = recordSubmitReceipt({
      buildDir,
      transport: 'direct',
      buildId,
      status: 'succeeded',
      deliveryId: upload.deliveryId,
      platform,
      profile,
      appVersion: resolvedAppVersion,
      nativeBuildVersion: upload.bundleVersion ?? nativeBuildVersion,
      artifactSha256: upload.sha256,
      message:
        upload.action === 'reconciled-succeeded'
          ? `Reconciled existing App Store Connect build ${upload.bundleVersion ?? ''}`.trim()
          : `Uploaded IPA directly to App Store Connect via xcrun altool (${upload.authMode})`,
      secrets: secretCandidates,
      env,
      now,
    });
    return {
      action: upload.action,
      transport: 'direct',
      platform,
      authMode: upload.authMode,
      deliveryId: upload.deliveryId,
      submissionDurationMs: Math.max(0, now().getTime() - startedAtMs),
      receipt,
    };
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    recordSubmitReceipt({
      buildDir,
      transport: 'direct',
      buildId,
      status: 'failed',
      platform,
      profile,
      appVersion: resolvedAppVersion,
      nativeBuildVersion,
      artifactSha256: resolvedSha256,
      message: rawMessage,
      secrets: secretCandidates,
      env,
      now,
    });
    throw new Error(sanitizeDiagnostic(rawMessage, env, secretCandidates), { cause: error });
  }
}
