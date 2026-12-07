import { loggerService } from '@logger';
import { resolveScheme } from 'expo-linking';

import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import type { BackgroundActivityEnvironment } from '@/backend/services/backgroundActivity/BackgroundActivityEnvironment';
import type { RemoteConnectionNotices } from '@/backend/services/backgroundActivity/presenter';
import type {
  KeepAliveCoordinator,
  KeepAliveLease,
} from '@/backend/services/keepAlive/KeepAliveCoordinator';

import type { DesktopConnectionManager } from './DesktopConnectionManager';

const logger = loggerService.withContext('RemoteConnectionNotification');

/**
 * One host owns connection demand; ending a route or remote task does not release it. Only a
 * platform with connection notices keeps connections past their page; elsewhere this is inert.
 */
@Injectable('RemoteConnectionNotificationRuntime')
// Listed last, past the injected arguments: the Android notice surface is ordering only, reached
// through the environment.
@DependsOn([
  'DesktopConnectionManager',
  'KeepAliveCoordinator',
  'BackgroundActivityEnvironment',
  'AndroidBackgroundActivityRuntime',
])
@ServicePhase(Phase.Gate)
@AppStatePolicy('continue')
export class RemoteConnectionNotificationRuntime extends BaseService {
  private lease?: KeepAliveLease;
  private disposed = false;
  private signature?: string;
  private hasPublishedNotices = false;
  private actionSubscribed = false;
  private notices?: RemoteConnectionNotices;

  constructor(
    private readonly connections: DesktopConnectionManager,
    private readonly keepAlive: KeepAliveCoordinator,
    private readonly environment: BackgroundActivityEnvironment,
  ) {
    super();
  }

  protected override onInit(): void {
    this.notices = this.environment.connectionNotices;
    if (!this.notices) return;
    this.connections.enablePersistentConnections();
    this.registerDisposable(this.connections.subscribeConnections(() => this.reconcile()));
    this.reconcile();
  }

  private ensureActionSubscription(): void {
    if (this.actionSubscribed || this.disposed) return;
    this.actionSubscribed = true;
    this.registerDisposable(
      this.environment.subscribeActions((response) => {
        if (this.disposed || response.actionId !== 'disconnect') return;
        const connection = this.connections
          .getPersistentConnections()
          .find((item) => item.token === response.token);
        if (connection) this.connections.disconnect(connection.id);
      }),
    );
  }

  private reconcile(): void {
    if (this.disposed) return;
    const connections = this.connections.getPersistentConnections();
    if (connections.length > 0) this.ensureActionSubscription();
    const notifications = connections.map((connection) => ({
      connectionId: connection.id,
      key: `remote-connection:${connection.id}`,
      title: connection.name,
      body: this.environment.translate(
        connection.status === 'connected'
          ? 'notifications.remote.connected'
          : 'remoteAgent.connecting',
      ),
      url: `${resolveScheme({})}://remote?connectionId=${encodeURIComponent(connection.id)}`,
      token: connection.token,
      disconnectLabel: this.environment.translate('notifications.remote.disconnect'),
    }));
    const signature = JSON.stringify(notifications);
    if (signature !== this.signature) {
      const isInitialEmpty = !this.hasPublishedNotices && notifications.length === 0;
      this.signature = signature;
      if (!isInitialEmpty) {
        this.hasPublishedNotices = true;
        void this.notices?.setRemoteConnections(notifications).catch((error: unknown) => {
          this.signature = undefined;
          logger.warn('Could not update connection notification', { error });
        });
      }
    }
    if (connections.length && !this.lease) {
      this.lease = this.keepAlive.acquire('remote.connection', () => {
        // A platform deadline suspends background transport without persisting user disconnect.
        for (const connection of this.connections.getPersistentConnections())
          this.connections.suspendPersistent(connection.id);
        this.lease = undefined;
      });
    } else if (!connections.length) {
      this.lease?.release();
      this.lease = undefined;
    }
  }

  protected override async onStop(): Promise<void> {
    this.disposed = true;
    this.lease?.release();
    this.lease = undefined;
    if (this.hasPublishedNotices) {
      await this.notices?.setRemoteConnections([]);
    }
  }
}
