import { randomUUID } from 'expo-crypto';

import { Emitter } from '@/backend/core/lifecycle/event';
import type { NotificationRecordService } from '@/backend/data/services/NotificationRecordService';
import type { NotificationsModule, NotificationSyncState } from '@/shared/contracts/notifications';
import type { PreferenceClient } from '@/shared/data/preference';
import { isDataCollectionConsented } from '@/shared/utils/privacyConsent';

import { getAnnouncements, type Audience } from './announcementClient';
import { getAccountNotifications, type NotificationAccount } from './cloudNotificationClient';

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
  pending?: Promise<void>;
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
      this.connection = {
        scope,
        account,
        audience,
        controller: new AbortController(),
        unavailable: false,
      };
      this.records.select(scope, {
        announcement: JSON.stringify([
          'announcement',
          audience.platform,
          audience.language,
          clientId,
        ]),
        ...(account && { cloud: 'cloud:' + account.scope }),
      });
      this.state = { ...idle, scope };
      void this.refresh();
    };
    const cleanup = [
      this.cloud.subscribe(bind),
      ...Object.values(audienceKeys).map((key) => this.preferences.subscribeChange(key)(bind)),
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

  readonly refresh = (): Promise<void> => {
    const connection = this.connection;
    if (!connection) return Promise.resolve();
    if (connection.pending) return connection.pending;
    this.records.refreshTime();
    this.state = { ...this.state, refreshing: true, failed: false };
    connection.pending = Promise.allSettled([
      this.syncAnnouncements(connection),
      this.syncCloud(connection),
    ]).then((results) => {
      if (this.connection !== connection) return;
      connection.pending = undefined;
      this.state = {
        scope: connection.scope,
        refreshing: false,
        failed: results.some((result) => result.status === 'rejected'),
      };
      this.changes.fire();
    });
    this.changes.fire();
    return connection.pending;
  };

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
