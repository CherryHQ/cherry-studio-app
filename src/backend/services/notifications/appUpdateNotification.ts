import type { AppUpdateChannel, AppUpdateResult } from '@/shared/contracts/appUpdate';
import type { NotificationItem } from '@/shared/data/api/schemas/notifications';
import { compareReleaseVersions, tryParseReleaseVersion } from '@/shared/utils/releaseVersion';

const MAX_APP_UPDATE_HISTORY = 20;

export type InstalledAppBuild = Readonly<{
  channel: AppUpdateChannel | null;
  version: string | null;
  buildNumber: number | null;
}>;

function parseReleaseBuildNumber(releaseId: string): number | null {
  const match = /^(?:google-play|domestic-stores:[^:]+:(?:honor|xiaomi|vivo)):(\d+)$/.exec(
    releaseId,
  );
  if (!match) return null;
  const build = Number(match[1]);
  return Number.isSafeInteger(build) && build > 0 ? build : null;
}

export function isAppUpdateStillApplicable(
  item: NotificationItem,
  installed: InstalledAppBuild,
): boolean {
  const meta = item.appUpdate;
  if (!meta || !meta.active) return false;
  if (!installed.channel || meta.channel !== installed.channel) return false;
  const targetBuild = parseReleaseBuildNumber(meta.releaseId);
  if (targetBuild !== null) {
    if (installed.buildNumber !== null && installed.buildNumber >= targetBuild) return false;
    return true;
  }
  if (meta.version && installed.version) {
    const parsedTarget = tryParseReleaseVersion(meta.version);
    if (parsedTarget && compareReleaseVersions(parsedTarget, installed.version) <= 0) return false;
  }
  return true;
}

function deactivateAppUpdate(item: NotificationItem): NotificationItem {
  if (!item.appUpdate) return item;
  const { action: _removed, ...rest } = item;
  return {
    ...rest,
    appUpdate: { ...item.appUpdate, active: false },
  };
}

function trimAppUpdateHistory(items: NotificationItem[]): NotificationItem[] {
  if (items.length <= MAX_APP_UPDATE_HISTORY) return items;
  return [...items]
    .sort(
      (a, b) =>
        Number(Boolean(b.appUpdate?.active)) - Number(Boolean(a.appUpdate?.active)) ||
        b.createdAt - a.createdAt ||
        a.id.localeCompare(b.id),
    )
    .slice(0, MAX_APP_UPDATE_HISTORY);
}

/** Deactivate persisted update alerts that are already installed or belong to another channel. */
export function reconcileInstalledAppUpdates(
  existing: readonly NotificationItem[],
  installed: InstalledAppBuild,
): NotificationItem[] {
  return existing.map((item) => {
    if (item.source !== 'app_update' || !item.appUpdate?.active) return item;
    return isAppUpdateStillApplicable(item, installed) ? item : deactivateAppUpdate(item);
  });
}

/** Reconcile an app update check result while keeping historical records quiet in the inbox. */
export function applyAppUpdateResult(
  existing: readonly NotificationItem[],
  result: AppUpdateResult,
  notes: string | null,
  installed: InstalledAppBuild,
  now: number,
): NotificationItem[] {
  if (
    result.status === 'upToDate' ||
    (result.status === 'unavailable' && result.reason === 'noRelease')
  ) {
    return existing.map(deactivateAppUpdate);
  }
  if (result.status === 'unavailable') {
    return reconcileInstalledAppUpdates(existing, installed);
  }

  const targetId = `app_update:${result.id}`;
  const bodyFormat =
    result.channel === 'apk' ||
    (result.channel === 'domestic-stores' && result.notesSource !== 'store')
      ? 'markdown'
      : 'plain';
  let matched = false;
  const next = existing.map((item) => {
    if (item.id !== targetId) return deactivateAppUpdate(item);
    matched = true;
    return {
      ...item,
      body: notes ?? item.body,
      action: 'open_app_update' as const,
      appUpdate: {
        releaseId: result.id,
        channel: result.channel,
        version: result.latestVersion,
        bodyFormat,
        active: true,
      },
    };
  });

  if (!matched) {
    next.push({
      id: targetId,
      source: 'app_update',
      title: '',
      body: notes ?? '',
      createdAt: now,
      read: false,
      action: 'open_app_update',
      appUpdate: {
        releaseId: result.id,
        channel: result.channel,
        version: result.latestVersion,
        bodyFormat,
        active: true,
      },
    });
  }

  return trimAppUpdateHistory(next);
}
