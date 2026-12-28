import { useSyncExternalStore } from 'react';

import { cacheService } from '@/frontend/data/CacheService';
import type { AppUpdateResult } from '@/shared/contracts/appUpdate';
import type { AppUpdateNotificationRecord } from '@/shared/data/cache/cacheSchemas';
import { compareReleaseVersions, tryParseReleaseVersion } from '@/shared/utils/releaseVersion';

const CACHE_KEY = 'app_update.notifications' as const;
const MAX_HISTORY = 20;

const subscribeRecords = (listener: () => void) => cacheService.subscribe(CACHE_KEY, listener);
const getRecordsSnapshot = () => cacheService.getPersist(CACHE_KEY);

function isAlreadyInstalled(
  record: AppUpdateNotificationRecord,
  installedVersion: string | null,
  installedBuild: string | null,
): boolean {
  if (record.discoveredOnBuild && installedBuild && record.discoveredOnBuild !== installedBuild) {
    return true;
  }
  if (record.version && installedVersion) {
    const target = tryParseReleaseVersion(record.version);
    const current = tryParseReleaseVersion(installedVersion);
    if (target && current && compareReleaseVersions(target, current) <= 0) return true;
  }
  return false;
}

function deactivate(record: AppUpdateNotificationRecord): AppUpdateNotificationRecord {
  return record.active ? { ...record, active: false } : record;
}

/**
 * Reconciles persisted app-update notifications against the installed binary and latest check
 * result while keeping upgraded or superseded entries quietly in history.
 */
export function reconcileAppUpdateNotifications(
  existing: readonly AppUpdateNotificationRecord[],
  options: {
    result?: AppUpdateResult;
    notes?: string | null;
    installedVersion: string | null;
    installedBuild: string | null;
    isEnabled: boolean;
    now: number;
  },
): AppUpdateNotificationRecord[] {
  const { result, notes, installedVersion, installedBuild, isEnabled, now } = options;

  if (!isEnabled) return existing.map(deactivate);

  const reconciled = existing.map((record) =>
    record.active && isAlreadyInstalled(record, installedVersion, installedBuild)
      ? deactivate(record)
      : record,
  );

  if (
    result?.status === 'upToDate' ||
    (result?.status === 'unavailable' &&
      (result.reason === 'noRelease' || result.reason === 'unsupported'))
  ) {
    return reconciled.map(deactivate);
  }
  if (result?.status !== 'available') return reconciled;

  const markdown =
    result.channel === 'apk' ||
    (result.channel === 'domestic-stores' && result.notesSource !== 'store');
  let matched = false;
  const next = reconciled.map((record) => {
    if (record.id !== result.id) return deactivate(record);
    matched = true;
    return {
      ...record,
      version: result.latestVersion,
      notes: notes ?? result.notes ?? record.notes,
      markdown,
      discoveredOnBuild: installedBuild,
      active: true,
    };
  });

  if (!matched) {
    next.unshift({
      id: result.id,
      version: result.latestVersion,
      notes: notes ?? result.notes,
      markdown,
      discoveredAt: now,
      discoveredOnBuild: installedBuild,
      read: false,
      active: true,
    });
  }

  if (next.length <= MAX_HISTORY) return next;
  return [...next]
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        b.discoveredAt - a.discoveredAt ||
        a.id.localeCompare(b.id),
    )
    .slice(0, MAX_HISTORY);
}

export function useAppUpdateNotificationRecords(): readonly AppUpdateNotificationRecord[] {
  return useSyncExternalStore(subscribeRecords, getRecordsSnapshot, getRecordsSnapshot);
}

export function useAppUpdateUnreadCount(): number {
  const records = useAppUpdateNotificationRecords();
  return records.reduce((total, record) => total + (record.active && !record.read ? 1 : 0), 0);
}

export function markAppUpdateNotificationsRead(releaseIds: readonly string[]): void {
  if (releaseIds.length === 0) return;
  const target = new Set(releaseIds);
  const current = cacheService.getPersist(CACHE_KEY);
  const next = current.map((record) =>
    !record.read && target.has(record.id) ? { ...record, read: true } : record,
  );
  cacheService.setPersist(CACHE_KEY, next);
}
