import { loggerService } from '@logger';

import type { NotificationFeedSource } from '@/backend/services/notifications';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';
import {
  APP_UPDATE_STALE_MS,
  isMarkdownReleaseNotes,
  type AppUpdateChannel,
  type AppUpdateModule,
  type AppUpdateRelease,
  type AppUpdateResult,
  type DomesticAppStore,
} from '@/shared/contracts/appUpdate';
import type { NotificationItem } from '@/shared/data/api/schemas/notifications';
import { compareReleaseVersions, tryParseReleaseVersion } from '@/shared/utils/releaseVersion';

const logger = loggerService.withContext('AppUpdateNotificationSource');
const MAX_HISTORY_ITEMS = 20;
const MAX_NOTES_CACHE_ENTRIES = 24;
const NOTIFICATION_ID_PREFIX = 'app_update:';

export type AppUpdateNotificationBackend = Pick<
  AppUpdateModule,
  'channel' | 'isEnabled' | 'check' | 'releaseNotes' | 'subscribeCheck'
> & {
  getDomesticStore(): DomesticAppStore | null;
  getInstalledVersion(): { version: string | null; buildNumber: number | null };
  getLastCheckSnapshot(): { result: AppUpdateResult; checkedAt: number } | null;
  getInFlightCheck(): Promise<AppUpdateResult> | null;
};

export type InstalledAppContext = Readonly<{
  channel: AppUpdateChannel | null;
  domesticStore: DomesticAppStore | null;
  version: string | null;
  buildNumber: number | null;
}>;

/**
 * Checks whether a persisted `app_update` release identity is still applicable to the currently
 * installed binary, matching channel, domestic store, and version or native build number.
 */
export function isAppUpdateReleaseApplicable(
  releaseId: string,
  installed: InstalledAppContext,
): boolean {
  if (!installed.channel) return false;
  if (releaseId.startsWith('apk:')) {
    if (installed.channel !== 'apk') return false;
    return isNewerVersion(releaseId.slice('apk:'.length), installed.version);
  }
  const appStoreMatch = /^app-store:\d+:(.+)$/.exec(releaseId);
  if (appStoreMatch) {
    if (installed.channel !== 'app-store') return false;
    return isNewerVersion(appStoreMatch[1]!, installed.version);
  }
  const playMatch = /^google-play:(\d+)$/.exec(releaseId);
  if (playMatch) {
    if (installed.channel !== 'google-play') return false;
    return isNewerBuild(Number(playMatch[1]), installed.buildNumber);
  }
  const oppoMatch = /^domestic-stores:oppo:apk:(.+)$/.exec(releaseId);
  if (oppoMatch) {
    if (installed.channel !== 'domestic-stores' || installed.domesticStore !== 'oppo') return false;
    return isNewerVersion(oppoMatch[1]!, installed.version);
  }
  const domesticBuildMatch = /^domestic-stores:[^:]+:([^:]+):(\d+)$/.exec(releaseId);
  if (domesticBuildMatch) {
    if (
      installed.channel !== 'domestic-stores' ||
      installed.domesticStore !== domesticBuildMatch[1]
    ) {
      return false;
    }
    return isNewerBuild(Number(domesticBuildMatch[2]), installed.buildNumber);
  }
  return false;
}

function isNewerVersion(target: string, installedVersion: string | null): boolean {
  if (!installedVersion) return true;
  const parsedTarget = tryParseReleaseVersion(target);
  if (!parsedTarget) return false;
  return compareReleaseVersions(parsedTarget, installedVersion) > 0;
}

function isNewerBuild(targetBuild: number, installedBuild: number | null): boolean {
  if (!Number.isSafeInteger(targetBuild) || targetBuild <= 0) return false;
  return installedBuild === null || installedBuild < targetBuild;
}

function isActiveUpdateItem(item: NotificationItem): boolean {
  return item.action === 'open_app_update' || item.expiresAt === undefined;
}

function deactivateItem(item: NotificationItem): NotificationItem {
  if (item.expiresAt === 0 && item.action === undefined && item.actionTarget === undefined) {
    return item;
  }
  const { action: _action, actionTarget: _target, ...rest } = item;
  return {
    ...rest,
    expiresAt: 0,
  };
}

function trimHistory(items: NotificationItem[]): NotificationItem[] {
  if (items.length <= MAX_HISTORY_ITEMS) return items;
  return [...items]
    .sort(
      (a, b) =>
        Number(b.action === 'open_app_update') - Number(a.action === 'open_app_update') ||
        b.createdAt - a.createdAt ||
        a.id.localeCompare(b.id),
    )
    .slice(0, MAX_HISTORY_ITEMS);
}

/** Deactivate persisted update entries that no longer apply to the installed binary. */
export function reconcileInstalledUpdateNotifications(
  existing: readonly NotificationItem[],
  installed: InstalledAppContext,
): NotificationItem[] {
  return existing.map((item) => {
    if (!isActiveUpdateItem(item)) return item;
    const releaseId =
      item.actionTarget ??
      (item.id.startsWith(NOTIFICATION_ID_PREFIX)
        ? item.id.slice(NOTIFICATION_ID_PREFIX.length)
        : '');
    return releaseId && isAppUpdateReleaseApplicable(releaseId, installed)
      ? item
      : deactivateItem(item);
  });
}

/** Project a settled AppUpdateResult onto the persisted notification history. */
export function projectAppUpdateNotificationItems(
  existing: readonly NotificationItem[],
  result: AppUpdateResult,
  notes: string | null,
  installed: InstalledAppContext,
  now: number,
): NotificationItem[] {
  if (
    result.status === 'upToDate' ||
    (result.status === 'unavailable' && result.reason === 'noRelease')
  ) {
    return existing.map(deactivateItem);
  }
  if (result.status === 'unavailable') {
    return reconcileInstalledUpdateNotifications(existing, installed);
  }

  const targetId = `${NOTIFICATION_ID_PREFIX}${result.id}`;
  const bodyFormat = isMarkdownReleaseNotes(result) ? 'markdown' : 'plain';
  const title = result.latestVersion ? `v${result.latestVersion}` : '';
  let matched = false;
  const next = existing.map((item) => {
    if (item.id !== targetId) return deactivateItem(item);
    matched = true;
    const { expiresAt: _expired, version: _oldVersion, ...rest } = item;
    return {
      ...rest,
      title,
      body: notes ?? item.body,
      bodyFormat,
      action: 'open_app_update' as const,
      actionTarget: result.id,
      ...(result.latestVersion ? { version: result.latestVersion } : {}),
    };
  });

  if (!matched) {
    next.push({
      id: targetId,
      source: 'app_update',
      title,
      body: notes ?? '',
      bodyFormat,
      createdAt: now,
      read: false,
      action: 'open_app_update',
      actionTarget: result.id,
      ...(result.latestVersion ? { version: result.latestVersion } : {}),
    });
  }

  return trimHistory(next);
}

/** Adapts AppUpdateModule into a decoupled NotificationFeedSource owned by appUpdate. */
export function createAppUpdateNotificationSource(
  getAppUpdate: () => AppUpdateNotificationBackend,
): NotificationFeedSource {
  const notesCache = new Map<string, string | null>();

  async function resolveNotes(
    appUpdate: AppUpdateNotificationBackend,
    release: AppUpdateRelease,
    language: string,
  ): Promise<string | null> {
    const cacheKey = `${release.id}\0${language}`;
    if (notesCache.has(cacheKey)) return notesCache.get(cacheKey) ?? null;
    try {
      const notes = await appUpdate.releaseNotes(release, language);
      if (notesCache.size >= MAX_NOTES_CACHE_ENTRIES) {
        const oldest = notesCache.keys().next().value;
        if (oldest !== undefined) notesCache.delete(oldest);
      }
      notesCache.set(cacheKey, notes);
      return notes;
    } catch {
      return release.notes;
    }
  }

  return {
    source: 'app_update',
    storageKey: (platform) => `app_update:${platform}`,
    connect(context) {
      const appUpdate = getAppUpdate();
      const sessionController = new AbortController();
      let generation = 0;
      let pendingApply: Promise<void> = Promise.resolve();

      const installedContext = (): InstalledAppContext => ({
        channel: appUpdate.channel,
        domesticStore: appUpdate.getDomesticStore(),
        ...appUpdate.getInstalledVersion(),
      });

      const applyResult = (result: AppUpdateResult): Promise<void> => {
        const currentGeneration = ++generation;
        const work = (async () => {
          const notes =
            result.status === 'available'
              ? await resolveNotes(appUpdate, result, context.language)
              : null;
          if (sessionController.signal.aborted || generation !== currentGeneration) return;
          const next = projectAppUpdateNotificationItems(
            context.read(),
            result,
            notes,
            installedContext(),
            Date.now(),
          );
          context.write(next);
        })().catch((error) => {
          if (!sessionController.signal.aborted) {
            logger.warn('Failed to reconcile app update notification', { error });
          }
        });
        pendingApply = work;
        return work;
      };

      const persisted = context.read();
      if (persisted.length > 0) {
        context.write(reconcileInstalledUpdateNotifications(persisted, installedContext()));
      }

      const unsubscribe = appUpdate.subscribeCheck((result) => {
        if (!sessionController.signal.aborted) {
          void applyResult(result);
        }
      });

      const existingCheck = appUpdate.getLastCheckSnapshot();
      if (existingCheck) {
        void applyResult(existingCheck.result);
      }

      return {
        whenReady: () => pendingApply,
        async refresh({ force, signal }) {
          if (!appUpdate.isEnabled || sessionController.signal.aborted || signal.aborted) return;
          const linked = linkAbortSignals([sessionController.signal, signal]);
          try {
            if (force) {
              notesCache.clear();
            } else {
              const inFlight = appUpdate.getInFlightCheck();
              if (inFlight) {
                await raceAbort(
                  inFlight.catch(() => undefined),
                  linked.signal,
                );
                await pendingApply;
                return;
              }
              const snapshot = appUpdate.getLastCheckSnapshot();
              if (snapshot && Date.now() - snapshot.checkedAt < APP_UPDATE_STALE_MS) {
                await pendingApply;
                return;
              }
            }
            const beforeGeneration = generation;
            const result = await appUpdate.check(linked.signal, { force });
            if (linked.signal.aborted) return;
            if (generation === beforeGeneration) {
              await applyResult(result);
            } else {
              await pendingApply;
            }
          } catch (error) {
            if (linked.signal.aborted) return;
            logger.warn('App update notification refresh failed', { error });
          } finally {
            linked.dispose();
          }
        },
        dispose() {
          sessionController.abort();
          unsubscribe();
        },
      };
    },
  };
}
