import { loggerService } from '@logger';
import { randomUUID } from 'expo-crypto';

import { Emitter } from '@/backend/core/lifecycle/event';
import type { NotificationRecordService } from '@/backend/data/services/notificationRecord';
import type { AppUpdateModule, AppUpdateResult } from '@/shared/contracts/appUpdate';
import type {
  NotificationRefreshOptions,
  NotificationsModule,
  NotificationSyncState,
} from '@/shared/contracts/notifications';
import type { PreferenceClient } from '@/shared/data/preference';
import { isDataCollectionConsented } from '@/shared/utils/privacyConsent';

import { getAnnouncements, type Audience } from './announcementClient';
import {
  applyAppUpdateResult,
  type InstalledAppBuild,
  reconcileInstalledAppUpdates,
} from './appUpdateNotification';
import { getAccountNotifications, type NotificationAccount } from './cloudNotificationClient';

const logger = loggerService.withContext('NotificationRuntime');
const APP_UPDATE_STALE_MS = 6 * 60 * 60 * 1000;
const audienceKeys = {
  enabled: 'app.privacy.data_collection.enabled',
  version: 'app.privacy.policy_version',
  id: 'app.user.id',
} as const;
const idle: NotificationSyncState = { scope: '', refreshing: false, failed: false };

type Cloud = {
  subscribe(listener: () => void): () => void;
  getNotificationAccount(): NotificationAccount | null;
  refresh(mode: 'background'): Promise<void>;
};

export type AppUpdateNotificationSource = Pick<
  AppUpdateModule,
  'channel' | 'isEnabled' | 'check' | 'releaseNotes'
> & {
  getInstalledVersion(): { version: string | null; buildNumber: number | null };
  getLastCheck(): { result: AppUpdateResult; checkedAt: number } | null;
  isChecking(): boolean;
  subscribeCheck(listener: (result: AppUpdateResult) => void): () => void;
};

type Connection = {
  scope: string;
  language: string;
  audience: Audience;
  account: NotificationAccount | null;
  controller: AbortController;
  unavailable: boolean;
  appUpdateGeneration: number;
  pendingAppUpdate?: Promise<void>;
  pending?: Promise<void>;
  pendingForcedAppUpdate?: boolean;
};

/** Lives with one bootstrap host. No other feature can publish into the inbox. */
export class NotificationRuntime implements NotificationsModule {
  private readonly changes = new Emitter<void>();
  private state = idle;
  private connection?: Connection;
  private disconnect?: () => void;

  constructor(
    readonly records: NotificationRecordService,
    private readonly cloud: Cloud,
    private readonly preferences: Pick<PreferenceClient, 'getMultipleCached' | 'subscribeChange'>,
    private readonly platform: string,
    private readonly getAppUpdate?: () => AppUpdateNotificationSource,
  ) {}

  private installedBuild(appUpdate: AppUpdateNotificationSource): InstalledAppBuild {
    return { channel: appUpdate.channel, ...appUpdate.getInstalledVersion() };
  }

  readonly getState = () => this.state;
  readonly subscribe = (listener: () => void) => {
    const subscription = this.changes.event(listener);
    return () => subscription.dispose();
  };

  connect(language: string) {
    this.disconnect?.();
    const { platform } = this;
    if (platform !== 'ios' && platform !== 'android') return () => {};
    const appUpdate = this.getAppUpdate?.();
    const bind = () => {
      const { id, enabled, version } = this.preferences.getMultipleCached(audienceKeys);
      const clientId = isDataCollectionConsented(enabled, version) && id ? id : undefined;
      const account = this.cloud.getNotificationAccount();
      if (
        this.connection &&
        this.connection.account?.signal === account?.signal &&
        this.connection.audience.clientId === clientId
      )
        return;
      this.connection?.controller.abort();
      const audience: Audience = {
        language: language.toLowerCase().startsWith('zh') ? 'zh' : 'en',
        platform,
        clientId,
      };
      const scope = randomUUID();
      const connection: Connection = {
        scope,
        language,
        account,
        audience,
        controller: new AbortController(),
        unavailable: false,
        appUpdateGeneration: 0,
      };
      this.connection = connection;
      this.records.select(scope, {
        announcement: JSON.stringify([
          'announcement',
          audience.platform,
          audience.language,
          clientId,
        ]),
        ...(account && { cloud: 'cloud:' + account.scope }),
        app_update: `app_update:${audience.platform}`,
      });
      if (appUpdate) {
        const existing = this.records.itemsFor(scope, 'app_update');
        if (existing.length > 0) {
          const reconciled = reconcileInstalledAppUpdates(existing, this.installedBuild(appUpdate));
          this.records.apply(scope, 'app_update', { items: reconciled });
        }
        const lastCheck = appUpdate.getLastCheck();
        if (lastCheck) {
          void this.queueAppUpdateResult(connection, appUpdate, lastCheck.result);
        }
      }
      this.state = { ...idle, scope };
      void this.refreshInternal('none');
    };
    const cleanup = [
      this.cloud.subscribe(bind),
      ...Object.values(audienceKeys).map((key) => this.preferences.subscribeChange(key)(bind)),
      ...(appUpdate
        ? [
            appUpdate.subscribeCheck((result) => {
              if (this.connection) {
                void this.queueAppUpdateResult(this.connection, appUpdate, result);
              }
            }),
          ]
        : []),
    ];
    const disconnect = () => {
      if (this.disconnect !== disconnect) return;
      this.disconnect = undefined;
      for (const remove of cleanup) remove();
      this.connection?.controller.abort();
      this.connection = undefined;
      this.records.select('', {});
      this.state = idle;
      this.changes.fire();
    };
    this.disconnect = disconnect;
    bind();
    return disconnect;
  }

  readonly refresh = (options?: NotificationRefreshOptions): Promise<void> =>
    this.refreshInternal(options?.forceAppUpdate ? 'force' : 'stale');

  private refreshInternal(appUpdateMode: 'none' | 'stale' | 'force'): Promise<void> {
    const connection = this.connection;
    if (!connection) return Promise.resolve();
    if (connection.pending) {
      if (appUpdateMode !== 'force' || connection.pendingForcedAppUpdate) {
        return connection.pending;
      }
      return connection.pending.then(() =>
        this.connection === connection ? this.refreshInternal('force') : undefined,
      );
    }
    this.records.refreshTime();
    this.state = { ...this.state, refreshing: true, failed: false };
    connection.pendingForcedAppUpdate = appUpdateMode === 'force';
    const appUpdateTask =
      appUpdateMode === 'none'
        ? (connection.pendingAppUpdate ?? Promise.resolve())
        : this.syncAppUpdate(connection, appUpdateMode === 'force');
    connection.pending = Promise.all([
      Promise.allSettled([this.syncAnnouncements(connection), this.syncCloud(connection)]),
      appUpdateTask,
    ]).then(([results]) => {
      if (this.connection !== connection) return;
      connection.pending = undefined;
      connection.pendingForcedAppUpdate = false;
      this.state = {
        scope: connection.scope,
        refreshing: false,
        failed: results.some((result) => result.status === 'rejected'),
      };
      this.changes.fire();
    });
    this.changes.fire();
    return connection.pending;
  }

  private async syncAnnouncements({ scope, audience, controller }: Connection) {
    const page = await getAnnouncements(audience, controller.signal);
    controller.signal.throwIfAborted();
    this.records.apply(scope, 'announcement', page);
  }

  private async syncCloud(connection: Connection) {
    const { scope, account, controller } = connection;
    if (!account || connection.unavailable) return;
    const result = await getAccountNotifications(account, this.records.cursor, controller.signal);
    controller.signal.throwIfAborted();
    account.signal.throwIfAborted();
    if (!result) {
      connection.unavailable = true;
      this.records.hideCloud(scope);
      return;
    }
    let cursor = this.records.cursor;
    try {
      if (result.refreshAccount) await this.cloud.refresh('background');
      cursor = result.feed.cursor;
    } finally {
      // The messages remain readable if account/model refresh fails. Replay them on the next pull.
      if (!controller.signal.aborted && !account.signal.aborted) {
        this.records.apply(scope, 'cloud', { items: result.feed.items, cursor }, result.append);
      }
    }
  }

  private async syncAppUpdate(connection: Connection, force: boolean) {
    const appUpdate = this.getAppUpdate?.();
    if (!appUpdate?.isEnabled) return;
    if (!force) {
      if (appUpdate.isChecking()) return;
      const lastCheck = appUpdate.getLastCheck();
      if (lastCheck && Date.now() - lastCheck.checkedAt < APP_UPDATE_STALE_MS) return;
    }
    const beforeGeneration = connection.appUpdateGeneration;
    try {
      const result = await appUpdate.check(connection.controller.signal, { force });
      if (this.connection !== connection || connection.controller.signal.aborted) return;
      if (connection.appUpdateGeneration === beforeGeneration) {
        await this.queueAppUpdateResult(connection, appUpdate, result);
      } else {
        await connection.pendingAppUpdate;
      }
    } catch (error) {
      if (connection.controller.signal.aborted) return;
      logger.warn('App update notification sync failed', { error });
    }
  }

  private queueAppUpdateResult(
    connection: Connection,
    appUpdate: AppUpdateNotificationSource,
    result: AppUpdateResult,
  ): Promise<void> {
    const generation = ++connection.appUpdateGeneration;
    const work = (async () => {
      let notes: string | null = null;
      if (result.status === 'available') {
        try {
          notes = await appUpdate.releaseNotes(result, connection.language);
        } catch {
          notes = result.notes;
        }
        if (
          this.connection !== connection ||
          connection.controller.signal.aborted ||
          connection.appUpdateGeneration !== generation
        ) {
          return;
        }
      }
      const existing = this.records.itemsFor(connection.scope, 'app_update');
      const next = applyAppUpdateResult(
        existing,
        result,
        notes,
        this.installedBuild(appUpdate),
        Date.now(),
      );
      this.records.apply(connection.scope, 'app_update', { items: next });
    })().catch((error) => {
      if (!connection.controller.signal.aborted) {
        logger.warn('Failed to apply app update notification', { error });
      }
    });
    connection.pendingAppUpdate = work;
    return work;
  }

  dispose() {
    this.disconnect?.();
    this.changes.dispose();
  }
}
