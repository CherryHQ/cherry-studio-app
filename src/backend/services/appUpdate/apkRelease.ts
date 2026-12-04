import { z } from 'zod';

import { createHttpClient, isHttpError } from '@/backend/services/http';
import type { ApkUpdateRelease, AppUpdateResult } from '@/shared/contracts/appUpdate';

import { normalizeReleaseNotes } from './releaseNotes';
import { compareReleaseVersions } from './releaseVersion';

const REPOSITORY = 'CherryHQ/cherry-studio-app';
const MAX_RETRY_AFTER_MS = 60 * 60_000;
const IMF_FIXDATE =
  /^(?<weekday>[A-Z][a-z]{2}), (?<day>\d{2}) (?<month>[A-Z][a-z]{2}) (?<year>\d{4}) (?<time>\d{2}:\d{2}:\d{2}) GMT$/;
const RFC850_DATE =
  /^(?<weekday>[A-Z][a-z]+), (?<day>\d{2})-(?<month>[A-Z][a-z]{2})-(?<year>\d{2}) (?<time>\d{2}:\d{2}:\d{2}) GMT$/;
const ASCTIME_DATE =
  /^(?<weekday>[A-Z][a-z]{2}) (?<month>[A-Z][a-z]{2}) (?<day>\d{2}| \d) (?<time>\d{2}:\d{2}:\d{2}) (?<year>\d{4})$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export type ApkReleaseSource = 'gitcode' | 'github';
type ApkReleaseResult =
  | ({ status: 'available' } & ApkUpdateRelease)
  | Exclude<AppUpdateResult, { status: 'available' }>;
type FetchApkRelease = () => ReturnType<typeof fetchReleaseFromSource>;
type RunApkReleaseCheck = (
  source: ApkReleaseSource,
  fetchRelease: FetchApkRelease,
) => ReturnType<FetchApkRelease>;
const ReleaseSchema = z.object({
  tag_name: z.string().regex(/^v?\d+\.\d+\.\d+$/),
  prerelease: z.boolean(),
  release_status: z.string().optional(),
  draft: z.boolean().optional(),
  body: z.string().nullish(),
  assets: z.array(
    z.object({ name: z.string(), type: z.string().optional(), browser_download_url: z.string() }),
  ),
});
const sources = {
  gitcode: {
    api: createHttpClient({
      serviceName: 'AppUpdate',
      operation: 'apk.release',
      baseUrl: 'https://api.gitcode.com/api/v5',
      headers: { Accept: 'application/json' },
      timeoutMs: 10_000,
    }),
    attachments: createHttpClient({
      serviceName: 'AppUpdate',
      operation: 'apk.checksum',
      baseUrl: 'https://gitcode.com',
      timeoutMs: 15_000,
    }),
    origin: 'https://gitcode.com',
  },
  github: {
    api: createHttpClient({
      serviceName: 'AppUpdate',
      operation: 'apk.release',
      baseUrl: 'https://api.github.com',
      headers: { Accept: 'application/vnd.github+json' },
      timeoutMs: 10_000,
    }),
    attachments: createHttpClient({
      serviceName: 'AppUpdate',
      operation: 'apk.checksum',
      baseUrl: 'https://github.com',
      timeoutMs: 15_000,
    }),
    origin: 'https://github.com',
  },
} as const;

export async function checkApkRelease(
  currentVersion: string,
  source: ApkReleaseSource,
  signal?: AbortSignal,
): Promise<AppUpdateResult> {
  return (await checkApkReleaseWithSource(currentVersion, source, signal)).result;
}

export async function checkApkReleaseWithSource(
  currentVersion: string,
  source: ApkReleaseSource,
  signal?: AbortSignal,
  runCheck: RunApkReleaseCheck = (_source, fetchRelease) => fetchRelease(),
): Promise<{ source: ApkReleaseSource; result: ApkReleaseResult }> {
  const { source: resolvedSource, release } = await fetchReleaseWithFallback(
    source,
    runCheck,
    signal,
  );
  let result: ApkReleaseResult;
  if (!release) {
    result = { status: 'unavailable', reason: 'noRelease' };
  } else if (compareReleaseVersions(release.latestVersion, currentVersion) <= 0) {
    result = { status: 'upToDate', currentVersion };
  } else {
    result = {
      status: 'available',
      channel: 'apk',
      id: `apk:${release.latestVersion}`,
      currentVersion,
      ...release,
    };
  }
  return { source: resolvedSource, result };
}

export function apkRetryAfterDeadline(error: unknown, now: number): number | undefined {
  if (!isHttpError(error) || error.status !== 429) return undefined;
  const value = error.retryAfter?.replace(/^[ \t]+|[ \t]+$/g, '');
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return now + Math.min(Number(value) * 1000, MAX_RETRY_AFTER_MS);
  const retryAt = parseHttpDate(value, now);
  if (retryAt === undefined) return undefined;
  return Math.min(Math.max(retryAt, now), now + MAX_RETRY_AFTER_MS);
}

function parseHttpDate(value: string, now: number): number | undefined {
  const parts = (IMF_FIXDATE.exec(value) ?? RFC850_DATE.exec(value) ?? ASCTIME_DATE.exec(value))
    ?.groups;
  if (!parts) return undefined;
  const { weekday, day, month, year, time } = parts;
  const monthIndex = MONTHS.indexOf(month);
  const dayOfMonth = Number(day);
  const [hour, minute, second] = time.split(':').map(Number);
  if (hour > 23 || minute > 59 || second > 60) return undefined;
  if (second === 60 && (hour !== 23 || minute !== 59)) return undefined;

  const date = new Date(0);
  date.setUTCHours(hour, minute, Math.min(second, 59));
  const leapSecondMs = second === 60 ? 1000 : 0;
  let fullYear = Number(year);
  if (year.length === 2) {
    // RFC 9110 resolves RFC 850 years within the 100-year window ending 50 years from now.
    const upperLimit = new Date(now);
    upperLimit.setUTCFullYear(upperLimit.getUTCFullYear() + 50);
    fullYear += Math.floor((upperLimit.getUTCFullYear() - fullYear) / 100) * 100;
    const candidate = date.setUTCFullYear(fullYear, monthIndex, dayOfMonth) + leapSecondMs;
    if (candidate > upperLimit.getTime()) {
      fullYear -= 100;
    }
  }
  date.setUTCFullYear(fullYear, monthIndex, dayOfMonth);
  const expectedWeekday = WEEKDAYS[date.getUTCDay()];
  if (
    fullYear < 1900 ||
    date.getUTCMonth() !== monthIndex ||
    date.getUTCDate() !== dayOfMonth ||
    weekday !== (year.length === 2 ? expectedWeekday : expectedWeekday.slice(0, 3))
  ) {
    return undefined;
  }
  return date.getTime() + leapSecondMs;
}

async function fetchReleaseWithFallback(
  source: ApkReleaseSource,
  runCheck: RunApkReleaseCheck,
  signal?: AbortSignal,
) {
  const fetchFrom = async (mirror: ApkReleaseSource) => ({
    source: mirror,
    release: await runCheck(mirror, () => fetchReleaseFromSource(mirror, signal)),
  });
  signal?.throwIfAborted();
  try {
    return await fetchFrom(source);
  } catch (primaryError) {
    signal?.throwIfAborted();
    if (!isHttpError(primaryError) || primaryError.status !== 429) throw primaryError;

    const alternate = source === 'gitcode' ? 'github' : 'gitcode';
    try {
      return await fetchFrom(alternate);
    } catch (alternateError) {
      signal?.throwIfAborted();
      // The module records each mirror's cooldown before the fallback selects the reported error.
      if (isHttpError(alternateError) && alternateError.status === 429) {
        const now = Date.now();
        const primaryRetryAt = apkRetryAfterDeadline(primaryError, now);
        const alternateRetryAt = apkRetryAfterDeadline(alternateError, now);
        if (
          primaryRetryAt !== undefined &&
          (alternateRetryAt === undefined || primaryRetryAt > alternateRetryAt)
        ) {
          throw primaryError;
        }
      }
      throw alternateError;
    }
  }
}

async function fetchReleaseFromSource(source: ApkReleaseSource, signal?: AbortSignal) {
  let data: unknown;
  try {
    const response = await sources[source].api.request<unknown>({
      method: 'GET',
      path: `/repos/${REPOSITORY}/releases/latest`,
      ...(source === 'gitcode' ? { query: { type: 'latest' } } : {}),
      maxResponseBytes: 512_000,
      signal,
    });
    data = response.data;
  } catch (error) {
    if (isHttpError(error) && error.status === 404) return null;
    throw error;
  }
  const release = ReleaseSchema.parse(data);
  const latestVersion = release.tag_name.replace(/^v/, '');
  const urls = apkReleaseUrls(release.tag_name, source);
  const hasAttachment = (name: string, url: string) =>
    release.assets.some(
      (asset) =>
        asset.name === name &&
        (source !== 'gitcode' || asset.type === 'attach') &&
        asset.browser_download_url === url,
    );
  if (
    release.prerelease ||
    (source === 'gitcode' ? release.release_status !== 'latest' : release.draft !== false) ||
    !hasAttachment(`cherry-studio-${latestVersion}-android.apk`, urls.downloadUrl) ||
    !hasAttachment('SHA256SUMS', urls.checksumUrl)
  ) {
    return null;
  }
  return { latestVersion, notes: normalizeReleaseNotes(release.body), ...urls };
}

export function assertApkRelease(release: ApkUpdateRelease, currentVersion: string): void {
  getApkReleaseSource(release);
  if (compareReleaseVersions(release.latestVersion, currentVersion) <= 0)
    throw new Error('Invalid APK release');
}

function getApkReleaseSource(release: ApkUpdateRelease): ApkReleaseSource {
  const tag =
    /^https:\/\/(?:gitcode\.com|github\.com)\/CherryHQ\/cherry-studio-app\/releases\/download\/(v?\d+\.\d+\.\d+)\//.exec(
      release.downloadUrl,
    )?.[1];
  if (!tag) throw new Error('Invalid APK download URL');
  const source = new URL(release.downloadUrl).hostname === 'gitcode.com' ? 'gitcode' : 'github';
  const urls = apkReleaseUrls(tag, source);
  const version = tag.replace(/^v/, '');
  if (
    release.downloadUrl !== urls.downloadUrl ||
    release.checksumUrl !== urls.checksumUrl ||
    release.latestVersion !== version ||
    release.id !== `apk:${version}`
  )
    throw new Error('Invalid APK release');
  return source;
}

export async function readApkChecksum(
  release: ApkUpdateRelease,
  signal: AbortSignal,
): Promise<string> {
  const source = getApkReleaseSource(release);
  const { data } = await sources[source].attachments.request<string>({
    method: 'GET',
    path: new URL(release.checksumUrl).pathname,
    responseType: 'text',
    maxResponseBytes: 16_384,
    signal,
  });
  const filename = `cherry-studio-${release.latestVersion}-android.apk`;
  const matches = data.split(/\r?\n/).flatMap((line) => {
    const match = /^([a-fA-F0-9]{64}) [ *](\S+)$/.exec(line);
    return match?.[2] === filename ? [match[1]!.toLowerCase()] : [];
  });
  if (matches.length !== 1) throw new Error('Missing or ambiguous APK checksum');
  return matches[0]!;
}

function apkReleaseUrls(tag: string, source: ApkReleaseSource) {
  const base = `${sources[source].origin}/${REPOSITORY}/releases/download/${tag}`;
  return {
    downloadUrl: `${base}/cherry-studio-${tag.replace(/^v/, '')}-android.apk`,
    checksumUrl: `${base}/SHA256SUMS`,
  };
}
