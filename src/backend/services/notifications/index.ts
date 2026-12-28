import { randomUUID } from 'expo-crypto';

import { Emitter } from '@/backend/core/lifecycle/event';
import type { NotificationRecordService } from '@/backend/data/services/notificationRecord';
import type {
  NotificationRefreshOptions,
  NotificationsModule,
  NotificationSyncState,
} from '@/shared/contracts/notifications';
import type { NotificationSource } from '@/shared/data/api/schemas/notifications';
import type { PreferenceClient } from '@/shared/data/preference';
import { isDataCollectionConsented } from '@/shared/utils/privacyConsent';

import { getAnnouncements, type Audience } from './announcementClient';
import { getAccountNotifications, type NotificationAccount } from './cloudNotificationClient';
import type { NotificationFeedSource, NotificationFeedSourceSession } from './feedSource';

export type {
  NotificationFeedSource,
  NotificationFeedSourceContext,
  NotificationFeedSourceSession,
} from './feedSource';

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

type Connection = {
  scope: string;
  audience: Audience;
  account: NotificationAccount | null;
  controller: AbortController;
  unavailable: boolean;
  pendingRemote?: Promise<boolean>;
  pendingForcedSources?: Promise<void>;
  pending?: Promise<void>;
};

/** Lives with one bootstrap host. External feeds integrate only through NotificationFeedSource. */
export class NotificationRuntime implements NotificationsModule {
  private readonly changes = new Emitter<void>();
  private state = idle;
  private connection?: Connection;
  private sessions: NotificationFeedSourceSession[] = [];
  private disconnect?: () => void;

  constructor(
    readonly records: NotificationRecordService,
    private readonly cloud: Cloud,
    private readonly preferences: Pick<PreferenceClient, 'getMultipleCached' | 'subscribeChange'>,
    private readonly platform: string,
    private readonly externalSources: readonly NotificationFeedSource[] = [],
  ) {}

  readonly getState = () => this.state;
  readonly subscribe = (listener: () => void) => {
    const subscription = this.changes.event(listener);
    return () => subscription.dispose();
  };

  connect(language: string) {
    this.disconnect?.();
    const { platform } = this;
    if (platform !== 'ios' && platform !== 'android') return () => {};
    const externalKeys: Partial<Record<NotificationSource, string>> = {};
    for (const entry of this.externalSources) {
      externalKeys[entry.source] = entry.storageKey(platform);
    }

    const bind = (startRefresh: boolean) => {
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
        account,
        audience,
        controller: new AbortController(),
        unavailable: false,
      };
      this.connection = connection;
      this.records.select(scope, {
        ...externalKeys,
        announcement: JSON.stringify([
          'announcement',
          audience.platform,
          audience.language,
          clientId,
        ]),
        ...(account && { cloud: 'cloud:' + account.scope }),
      });
      this.state = { ...idle, scope };
      if (startRefresh) {
        void this.startRefresh(connection, { includeSources: false, force: false });
      }
    };

    const cleanup = [
      this.cloud.subscribe(() => bind(true)),
      ...Object.values(audienceKeys).map((key) =>
        this.preferences.subscribeChange(key)(() => bind(true)),
      ),
    ];

    const disconnect = () => {
      if (this.disconnect !== disconnect) return;
      this.disconnect = undefined;
      for (const remove of cleanup) remove();
      const activeSessions = this.sessions;
      this.sessions = [];
      for (const session of activeSessions) session.dispose();
      this.connection?.controller.abort();
      this.connection = undefined;
      this.records.select('', {});
      this.state = idle;
      this.changes.fire();
    };
    this.disconnect = disconnect;

    // Bind initial scope first so device-scoped external sources can read and reconcile immediately.
    bind(false);
    this.sessions = this.externalSources.map((entry) =>
      entry.connect({
        platform,
        language,
        read: () =>
          this.connection ? this.records.itemsFor(this.connection.scope, entry.source) : [],
        write: (items) => {
          if (this.connection) this.records.apply(this.connection.scope, entry.source, { items });
        },
      }),
    );
    if (this.connection) {
      void this.startRefresh(this.connection, { includeSources: false, force: false });
    }
    return disconnect;
  }

  readonly refresh = (options?: NotificationRefreshOptions): Promise<void> => {
    const connection = this.connection;
    if (!connection) return Promise.resolve();
    const force = Boolean(options?.force);
    if (connection.pending && !force) return connection.pending;
    if (connection.pendingForcedSources && force) return connection.pending ?? Promise.resolve();
    return this.startRefresh(connection, { includeSources: true, force });
  };

  private startRefresh(
    connection: Connection,
    { includeSources, force }: { includeSources: boolean; force: boolean },
  ): Promise<void> {
    this.records.refreshTime();
    this.state = { ...this.state, refreshing: true, failed: false };
    const remote = (connection.pendingRemote ??= Promise.allSettled([
      this.syncAnnouncements(connection),
      this.syncCloud(connection),
    ])
      .then((results) => results.some((result) => result.status === 'rejected'))
      .finally(() => {
        if (connection.pendingRemote === remote) connection.pendingRemote = undefined;
      }));

    const sources = includeSources
      ? this.syncExternalSources(connection, force)
      : Promise.allSettled(
          this.sessions.map((session) => session.whenReady?.() ?? Promise.resolve()),
        );

    const pending = Promise.all([remote, sources]).then(([failed]) => {
      if (this.connection !== connection || connection.pending !== pending) return;
      connection.pending = undefined;
      this.state = {
        scope: connection.scope,
        refreshing: false,
        failed,
      };
      this.changes.fire();
    });
    connection.pending = pending;
    this.changes.fire();
    return pending;
  }

  private syncExternalSources(connection: Connection, force: boolean): Promise<void> {
    if (this.sessions.length === 0) return Promise.resolve();
    if (force && connection.pendingForcedSources) return connection.pendingForcedSources;
    const work = Promise.allSettled(
      this.sessions.map((session) =>
        session.refresh({ force, signal: connection.controller.signal }),
      ),
    )
      .then(() => undefined)
      .finally(() => {
        if (force && connection.pendingForcedSources === work) {
          connection.pendingForcedSources = undefined;
        }
      });
    if (force) connection.pendingForcedSources = work;
    return work;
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

  dispose() {
    this.disconnect?.();
    this.changes.dispose();
  }
}
