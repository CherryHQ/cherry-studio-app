import { AppState, Platform } from 'react-native';
import type BackgroundService from 'react-native-background-actions';

import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  ErrorHandling,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import type { KeepAliveLease, KeepAliveSource } from '@/backend/services/keepAlive';
import { KeepAliveInterruptionError } from '@/backend/services/keepAlive/KeepAliveInterruptionError';
import { devicePermissions } from '@/backend/services/permissions';
import type { BackgroundReplyActivityProps } from '@/shared/backgroundActivity/chatReply';
import type { PaintingActivityProps } from '@/shared/backgroundActivity/painting';
import { parseBackgroundTaskUrl } from '@/shared/backgroundActivity/taskLink';
import type { BackgroundExecutionStatus } from '@/shared/contracts/backgroundExecution';
import { loggerService } from '@/shared/core/logger/LoggerService';

import {
  getSystemIntegration,
  type SystemIntegrationNativeModule,
} from '../../../../modules/system-integration';
import type { BackgroundActivityEnvironment } from './BackgroundActivityEnvironment';
import type {
  BackgroundActivityPresenter,
  RemoteConnectionNotification,
  RemoteConnectionNotices,
} from './presenter';

// Android 15 gives dataSync six background hours, reset on foreground entry.
// Leave a minute for the domain's normal cancellation and notification drain.
const BACKGROUND_EXECUTION_LIMIT_MS = (6 * 60 - 1) * 60_000;
// Interrupted work drains under protection within that minute. A handler that never settles
// must not keep the service or block later admissions.
const INTERRUPT_DRAIN_GRACE_MS = 30_000;
const logger = loggerService.withContext('AndroidBackgroundActivity');

// background-actions owns the Headless JS task and wake lock until stop(). A
// pending promise avoids its automatic task-return -> stop() path racing a
// subsequent run. It holds no ApplicationHost or business-task references.
const holdBackgroundExecution = () => new Promise<void>(() => {});

type ActivityPropsByKind = {
  reply: BackgroundReplyActivityProps;
  painting: PaintingActivityProps;
};
type ActivityProps = ActivityPropsByKind[keyof ActivityPropsByKind];
type ActivityRecord = {
  kind: keyof ActivityPropsByKind;
  attention?: string;
  cancelled?: boolean;
  deepLinkUrl?: string;
  foregroundAttention?: string;
  id: number;
  lastDelivered?: ActivityProps | string;
  phaseStartedInBackground: boolean;
  latestProps: ActivityProps;
  props: ActivityProps;
  terminalAlertDelivered?: boolean;
};
type LeaseRecord = { onInterrupt?: (reason: Error) => void | Promise<void> };
type ServiceContent = {
  notificationId: number;
  taskOngoing: boolean;
  taskTitle: string;
  taskDesc: string;
  linkingURI?: string;
};
type ConnectionNotificationRecord = RemoteConnectionNotification & {
  id: number;
  delivered?: string;
};

/** Owns execution demand and conversation cards; background-actions owns the native service. */
@Injectable('AndroidBackgroundActivityRuntime')
@ServicePhase(Phase.Gate)
@ErrorHandling('graceful')
@DependsOn(['BackgroundActivityEnvironment'])
@AppStatePolicy('background-presentation')
export class AndroidBackgroundActivityRuntime
  extends BaseService
  implements KeepAliveSource, RemoteConnectionNotices
{
  private readonly activities = new Set<ActivityRecord>();
  private connections: ConnectionNotificationRecord[] = [];
  private readonly leases = new Set<LeaseRecord>();
  private background?: typeof BackgroundService;
  private backgroundStartedAt?: number;
  private backgroundLimitReached = false;
  private deadlineTimer?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private interrupting = false;
  private nextId = 0;
  private operationTail: Promise<void> = Promise.resolve();
  private permissionRequested = false;
  private admissionGeneration = 0;
  private deniedGeneration?: number;
  private interrupted = false;
  private allReadyController?: AbortController;
  private native?: SystemIntegrationNativeModule | null;
  private readonly nativeDisposables: { dispose(): void }[] = [];
  private readonly statusListeners = new Set<() => void>();
  private lastServiceContent?: ServiceContent;

  constructor(
    private readonly environment: Pick<
      BackgroundActivityEnvironment,
      | 'getNotificationMode'
      | 'isAndroidBackgroundServiceEnabled'
      | 'subscribeAndroidSettings'
      | 'translate'
      | 'onForegroundAttention'
    >,
  ) {
    super();
  }

  getStatus = (): BackgroundExecutionStatus => {
    if (!this.environment.isAndroidBackgroundServiceEnabled()) return 'disabled';
    if (this.interrupted) return 'interrupted';
    if (this.leases.size === 0) return 'idle';
    if (this.deniedGeneration === this.admissionGeneration) return 'limited';
    if (!this.background?.isRunning()) return 'starting';
    return this.background.isProtected() && this.native?.showBackgroundTaskNotification
      ? 'active'
      : 'limited';
  };

  subscribe = (listener: () => void) => {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  };

  private publishStatus(): void {
    for (const listener of this.statusListeners) listener();
  }

  /** Connection demand is held through KeepAliveCoordinator; this owns presentation only. */
  setRemoteConnections(notifications: readonly RemoteConnectionNotification[]): Promise<void> {
    return this.enqueue(async () => {
      if (this.disposed) return;
      this.ensureNativeLoaded();
      const previous = this.connections;
      this.connections = notifications.map((notification) => {
        const existing = previous.find((record) => record.key === notification.key);
        return {
          ...notification,
          id:
            existing?.id ??
            this.native?.getBackgroundTaskNotificationId?.(notification.key) ??
            92902 + this.nextId++,
          delivered: existing?.delivered,
        };
      });
      const removed = previous.filter(
        (record) => !this.connections.some((next) => next.id === record.id),
      );
      // Switch the service anchor before retiring its previous connection identity.
      await this.reconcile();
      for (const record of removed)
        await this.native?.dismissBackgroundTaskNotification?.(record.id);
    });
  }

  dismissCompletedTask = async (deepLinkUrl: string): Promise<void> => {
    if ([...this.activities].some((record) => record.deepLinkUrl === deepLinkUrl)) return;
    await this.native?.dismissCompletedBackgroundTaskNotification?.(deepLinkUrl);
  };

  protected override async onInit(signal?: AbortSignal): Promise<void> {
    if (Platform.OS !== 'android') return;
    signal?.throwIfAborted();
    this.registerDisposable(
      this.environment.subscribeAndroidSettings(() => {
        this.publishStatus();
        this.scheduleReconcile();
        if (this.environment.getNotificationMode() === 'off') {
          // Move the service to its generic notification before clearing old task identities.
          void this.enqueue(async () => {
            if (!this.disposed && this.environment.getNotificationMode() === 'off')
              await this.native?.dismissAllBackgroundTaskNotifications?.();
          }).catch((error: unknown) =>
            logger.warn('Failed to clear task notifications', error as Error),
          );
        }
      }),
    );
  }

  protected override async onAllReady(): Promise<void> {
    if (Platform.OS !== 'android' || this.disposed) return;
    const controller = new AbortController();
    this.allReadyController = controller;
    this.ensureNativeLoaded();
    try {
      // Never restore a dead process's stream or replay paid work. The notification bridge
      // posts every Android task notice, so its sweep covers them; channels are created at
      // delivery, after locale initialization.
      if (
        this.environment.getNotificationMode() === 'off' &&
        this.native?.dismissAllBackgroundTaskNotifications
      )
        await this.native.dismissAllBackgroundTaskNotifications();
      else await this.native?.clearBackgroundTaskNotifications?.();
    } finally {
      if (this.allReadyController === controller) {
        this.allReadyController = undefined;
      }
    }
  }

  private ensureNativeLoaded(): void {
    if (Platform.OS !== 'android' || this.disposed || this.background) return;
    // Match the other native services' lazy loading so iOS never evaluates
    // these modules and CommonJS test environments can use the native mocks.
    const { default: background } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy native-module load
      require('react-native-background-actions') as typeof import('react-native-background-actions');
    this.background = background;
    this.native = getSystemIntegration();
    const handleProtectionChanged = () => this.publishStatus();
    background.on('protectionChanged', handleProtectionChanged);
    this.nativeDisposables.push(
      this.registerDisposable(() => background.off('protectionChanged', handleProtectionChanged)),
    );
    const handleServiceStopped = (reason?: 'start-denied' | 'timeout' | null) => {
      this.clearDeadline();
      this.lastServiceContent = undefined;
      // The system can deny the wake lock after accepting the service start.
      if (reason === 'start-denied') {
        this.continueUnprotected(this.admissionGeneration);
        return;
      }
      const timedOut = reason === 'timeout';
      if (timedOut && AppState.currentState !== 'active') {
        this.backgroundLimitReached = true;
      }
      void this.interruptLeases(
        new KeepAliveInterruptionError(timedOut ? 'execution-limit' : 'service-stopped'),
      ).catch((error: unknown) =>
        logger.warn('Background service interruption failed', error as Error, {
          operation: 'background.interrupt.service_stopped',
          appState: AppState.currentState,
          leaseCount: this.leases.size,
        }),
      );
    };
    background.on('stopped', handleServiceStopped);
    this.nativeDisposables.push(
      this.registerDisposable(() => background.off('stopped', handleServiceStopped)),
    );
    this.nativeDisposables.push(
      this.registerAppStateListener((state) => {
        if (state === 'active') {
          this.backgroundStartedAt = undefined;
          this.backgroundLimitReached = false;
          this.clearDeadline();
          this.scheduleReconcile(true);
        } else {
          this.backgroundStartedAt ??= Date.now();
          this.armDeadline();
        }
      }),
    );
  }

  private disposeNativeRegistrations(): void {
    this.clearDeadline();
    while (this.nativeDisposables.length > 0) {
      this.nativeDisposables.pop()?.dispose();
    }
    // Retire global registrations so a cancelled or stopped instance cannot touch a replacement's native service.
    this.background = undefined;
    this.native = undefined;
  }

  acquire(_tag: string, onInterrupt?: (reason: Error) => void | Promise<void>): KeepAliveLease {
    if (this.disposed) return { release() {} };
    this.ensureNativeLoaded();
    if (!this.background || this.disposed) return { release() {} };
    if (
      this.environment.isAndroidBackgroundServiceEnabled() &&
      this.backgroundLimitReached &&
      AppState.currentState !== 'active'
    ) {
      void Promise.resolve()
        .then(() => onInterrupt?.(new KeepAliveInterruptionError('execution-limit')))
        .catch((error: unknown) =>
          logger.warn('Background task interruption failed', error as Error, {
            operation: 'background.interrupt.limit',
            appState: AppState.currentState,
            leaseCount: this.leases.size,
          }),
        );
      return { release() {} };
    }
    this.interrupted = false;
    const lease: LeaseRecord = { onInterrupt };
    this.leases.add(lease);
    this.publishStatus();
    this.scheduleReconcile();
    return {
      release: () => {
        if (!this.leases.delete(lease)) return;
        // Later work gets its own admission attempt once the unprotected work has ended.
        this.scheduleReconcile(this.leases.size === 0);
        this.publishStatus();
      },
    };
  }

  createPresenter<Kind extends keyof ActivityPropsByKind>(
    kind: Kind,
  ): BackgroundActivityPresenter<ActivityPropsByKind[Kind]> {
    return {
      // A notification represents a task the execution runtime already admitted,
      // whether or not the user can see the app, and a queued task can join an
      // already-running service in the background. Hold protection only through
      // notification submission, never through presentation.
      presentWhile: 'always',
      shouldHoldLeaseUntilDelivery: true,
      clearOrphans: async () => 0,
      start: (props, deepLinkUrl) => {
        this.ensureNativeLoaded();
        const record: ActivityRecord = {
          kind,
          deepLinkUrl,
          id:
            this.native?.getBackgroundTaskNotificationId?.(
              deepLinkUrl ?? `activity:${this.nextId++}`,
            ) ?? 100000 + this.nextId++,
          phaseStartedInBackground: AppState.currentState === 'background',
          latestProps: props,
          props,
        };
        if (!this.disposed) {
          // A new generation owns this identity. Queued predecessors may no
          // longer post a terminal update over its ongoing notification.
          for (const previous of this.activities) {
            if (previous.id === record.id) this.activities.delete(previous);
          }
          this.activities.add(record);
        }
        this.scheduleReconcile();
        return {
          // The posted notification outlives its task record; a focused surface
          // clears it here as well as through App Shell's own acknowledgement.
          dismiss: () =>
            this.enqueue(async () => {
              if ([...this.activities].some((current) => current.id === record.id)) return;
              await this.native?.dismissBackgroundTaskNotification?.(record.id);
            }),
          update: (nextProps, context) => {
            record.latestProps = nextProps;
            const occurredInBackground =
              context?.phaseStartedInBackground ?? AppState.currentState === 'background';
            return this.enqueue(async () => {
              if (!this.activities.has(record) || this.disposed) return;
              const previousPhase = record.props.phase;
              record.props = nextProps;
              if (previousPhase !== nextProps.phase)
                record.phaseStartedInBackground = occurredInBackground;
              if (isTerminal(previousPhase) && !isTerminal(nextProps.phase)) {
                record.attention = undefined;
                record.foregroundAttention = undefined;
                record.terminalAlertDelivered = false;
              }
              if (
                (previousPhase === 'awaiting-approval' || previousPhase === 'awaiting-answer') &&
                nextProps.phase !== previousPhase
              ) {
                record.attention = undefined;
                record.foregroundAttention = undefined;
              }
              // Even superseded phases must reset the previous turn's notification state.
              if (record.latestProps !== nextProps) return;
              await this.reconcile();
            });
          },
          end: (policy, finalProps, context) => {
            record.latestProps = finalProps;
            record.cancelled = policy !== 'default' || finalProps.phase === 'cancelled';
            const occurredInBackground =
              context?.phaseStartedInBackground ?? AppState.currentState === 'background';
            return this.enqueue(async () => {
              if (!this.activities.has(record) || this.disposed) return;
              if (record.props.phase !== finalProps.phase)
                record.phaseStartedInBackground = occurredInBackground;
              record.props = finalProps;
              if (record.cancelled) {
                this.activities.delete(record);
                await this.reconcile();
                await this.native?.dismissBackgroundTaskNotification?.(record.id);
              } else {
                // Settle the service notification in place first. Native code detaches a
                // settled identity before handing service ownership to a survivor or
                // stopping, so Android never cancels the result.
                await this.settleAnchor(record);
                await this.reconcile();
                this.activities.delete(record);
              }
            });
          },
        };
      },
    };
  }

  protected override async onStop(): Promise<void> {
    if (this.disposed) return;
    const cancellingAllReady = this.allReadyController !== undefined;
    this.disposed = true;
    this.allReadyController?.abort(new Error('AndroidBackgroundActivityRuntime stopped'));
    this.clearDeadline();
    this.leases.clear();
    this.publishStatus();
    if (cancellingAllReady && this.activities.size === 0 && this.connections.length === 0) {
      this.disposeNativeRegistrations();
    }
    await this.enqueue(async () => {
      await this.stopService();
      await Promise.all(
        [...this.activities].map(({ id }) => this.native?.dismissBackgroundTaskNotification?.(id)),
      );
      this.activities.clear();
      for (const record of this.connections)
        await this.native?.dismissBackgroundTaskNotification?.(record.id);
      this.connections = [];
      this.disposeNativeRegistrations();
    });
  }

  private scheduleReconcile(retryAdmission = false): void {
    if (this.disposed) return;
    if (retryAdmission) this.admissionGeneration++;
    void this.enqueue(() => this.reconcile()).catch((error: unknown) => {
      logger.warn('Background service update failed', error as Error, {
        operation: 'background.reconcile',
        appState: AppState.currentState,
        leaseCount: this.leases.size,
      });
    });
  }

  private async reconcile(): Promise<void> {
    const background = this.background;
    if (!background || this.interrupting) return;
    if (this.disposed || this.leases.size === 0) {
      await this.stopService();
      if (!this.disposed) await this.publishNotifications();
      return;
    }
    try {
      // Demand survives opting out of protection. Toggling it must never cancel business work.
      if (!this.environment.isAndroidBackgroundServiceEnabled()) {
        this.deniedGeneration = undefined;
        if (background.isRunning()) await this.stopService();
        return;
      }
      const content = this.runningContent();
      if (!background.isRunning()) {
        // A refusal only applies to the eligibility that existed when this attempt began.
        const generation = this.admissionGeneration;
        if (this.deniedGeneration === generation) return;
        // Android 12+: start only from a visible Activity, never from a background retry.
        if (AppState.currentState !== 'active' || this.backgroundLimitReached) {
          this.continueUnprotected(generation);
          return;
        }
        try {
          await background.start(holdBackgroundExecution, {
            ...content,
            // Native execution stays foreground until the last task releases it.
            taskName: 'CherryBackgroundGeneration',
            taskIcon: { name: 'notification_icon', type: 'drawable' },
            // Same notification brand red as the native notification bridge (DESIGN.md).
            color: '#C74444',
            // The notification bridge names the same channel; task content never does.
            channelName: this.environment.translate('notifications.android.runningTitle'),
            foregroundServiceType: ['dataSync'],
            progressBar: { max: 1, value: 0, indeterminate: true },
          });
        } catch (error) {
          this.continueUnprotected(generation, error);
          return;
        }
      }
      if (JSON.stringify(content) !== JSON.stringify(this.lastServiceContent)) {
        await background.updateNotification(content);
        this.lastServiceContent = content;
      }
      this.publishStatus();
      this.armDeadline();
    } finally {
      if (!this.disposed) await this.publishNotifications();
      // Request after admission, including a failed attempt or a return while running.
      // The permission sheet must not race admission or depend on its success.
      const canRequest = () =>
        !this.disposed && this.leases.size > 0 && this.environment.getNotificationMode() !== 'off';
      if (!this.permissionRequested && AppState.currentState === 'active' && canRequest()) {
        this.permissionRequested = true;
        void devicePermissions
          .requestNotificationPermissionIfUndetermined(canRequest)
          .then((result) => {
            if (result === 'deferred') this.permissionRequested = false;
          })
          .catch((error: unknown) => {
            this.permissionRequested = false;
            logger.warn('Notification permission request failed', error as Error, {
              operation: 'background.notification.permission',
              appState: AppState.currentState,
              leaseCount: this.leases.size,
            });
          });
      }
    }
  }

  /**
   * Protection is best effort: work that could not get it keeps running and ends through its
   * own result or a real platform revocation. Returning to the foreground retries admission.
   */
  private continueUnprotected(generation: number, cause?: unknown): void {
    this.deniedGeneration = generation;
    this.publishStatus();
    const context = {
      operation: 'background.start',
      appState: AppState.currentState,
      leaseCount: this.leases.size,
    };
    // Record both expected platform limits and failed native starts in local diagnostics only.
    if (cause === undefined) logger.warn('Background execution is unprotected', context);
    else logger.error('Background execution is unprotected', cause as Error, context);
  }

  private async stopService(): Promise<void> {
    this.clearDeadline();
    if (this.background?.isRunning()) {
      await this.background.stop();
      // Stopping removes the ongoing service card. A still-live task may post it independently.
      const anchor = this.lastServiceContent;
      if (anchor?.taskOngoing && this.leases.size > 0) {
        for (const record of this.activities)
          if (record.id === anchor.notificationId) record.lastDelivered = undefined;
        for (const connection of this.connections)
          if (connection.id === anchor.notificationId) connection.delivered = undefined;
      }
    }
    this.lastServiceContent = undefined;
    this.publishStatus();
  }

  private genericServiceContent(): ServiceContent {
    // Android requires an ongoing notification even when the user has disabled task alerts.
    // Clear the previous deep link too, since background-actions merges options on updates.
    return {
      notificationId: 92901,
      taskOngoing: true,
      taskTitle: this.environment.translate('notifications.android.runningTitle'),
      taskDesc: '',
      linkingURI: undefined,
    };
  }

  private getActivityNotificationMode({ kind, props }: ActivityRecord) {
    // The reply completion switch only applies to chat. Painting failures still use the failure switch.
    if (kind === 'painting' && props.phase === 'completed')
      return this.environment.getNotificationMode();
    return this.environment.getNotificationMode(props.phase);
  }

  private runningContent(): ServiceContent {
    if (this.environment.getNotificationMode() === 'off') return this.genericServiceContent();
    const connection = this.connections[0];
    if (connection)
      return {
        notificationId: connection.id,
        taskOngoing: true,
        taskTitle: connection.title,
        taskDesc: this.connectionBody(connection),
        linkingURI: connection.url,
      };
    const records = [...this.activities].filter(
      (record) => !record.cancelled && this.getActivityNotificationMode(record) !== 'off',
    );
    const first = records.find(({ props }) => !isTerminal(props.phase)) ?? records[0];
    if (first) return this.serviceContent(first);
    // Preserve a finished result while its lease drains, never restore a hidden task's content.
    if (this.activities.size === 0 && this.lastServiceContent?.taskOngoing === false)
      return this.lastServiceContent;
    return this.genericServiceContent();
  }

  private serviceContent(record: ActivityRecord): ServiceContent {
    return {
      notificationId: record.id,
      taskOngoing: !isTerminal(record.props.phase),
      taskTitle: record.props.title.slice(0, 120),
      taskDesc: [record.props.detail, record.props.preview]
        .filter(Boolean)
        .join('\n')
        .slice(0, 600),
      linkingURI: record.deepLinkUrl,
    };
  }

  private async settleAnchor(record: ActivityRecord): Promise<void> {
    if (
      this.interrupting ||
      !this.environment.isAndroidBackgroundServiceEnabled() ||
      this.getActivityNotificationMode(record) === 'off' ||
      !this.background?.isRunning() ||
      this.lastServiceContent?.notificationId !== record.id
    )
      return;
    const content = this.serviceContent(record);
    if (JSON.stringify(content) === JSON.stringify(this.lastServiceContent)) return;
    try {
      await this.background.updateNotification(content);
      this.lastServiceContent = content;
    } catch (error) {
      logger.warn('Background service update failed', error as Error, {
        operation: 'background.settle_anchor',
        appState: AppState.currentState,
        leaseCount: this.leases.size,
      });
    }
  }

  private async publishNotifications(): Promise<void> {
    for (const connection of this.connections) {
      try {
        if (this.environment.getNotificationMode() === 'off') {
          if (connection.delivered) {
            await this.native?.dismissBackgroundTaskNotification?.(connection.id);
            connection.delivered = undefined;
          }
          continue;
        }
        const body = this.connectionBody(connection);
        const content = JSON.stringify({ ...connection, body, delivered: undefined });
        if (connection.delivered === content) continue;
        await this.native?.showBackgroundTaskNotification?.(
          connection.id,
          connection.title,
          '',
          connection.url,
          true,
          false,
          this.environment.translate('notifications.android.runningTitle'),
          {
            subText: body,
            connection: true,
            actions: {
              promoted: false,
              token: connection.token,
              prompt: '',
              buttons: [{ id: 'disconnect', label: connection.disconnectLabel }],
            },
          },
        );
        connection.delivered = content;
      } catch (error) {
        logger.warn('Connection notification delivery failed', error as Error, {
          operation: 'background.notification.connection',
          appState: AppState.currentState,
          leaseCount: this.leases.size,
        });
      }
    }
    for (const record of this.activities) {
      try {
        await this.publishNotification(record);
      } catch (error) {
        logger.warn('Task notification delivery failed', error as Error, {
          operation: 'background.notification.task',
          appState: AppState.currentState,
          leaseCount: this.leases.size,
        });
      }
    }
  }

  private connectionBody(connection: ConnectionNotificationRecord): string {
    const scheme = connection.url.split('://')[0] ?? '';
    const hasRunningSession = [...this.activities].some((record) => {
      if (record.cancelled || isTerminal(record.props.phase)) return false;
      const task = parseBackgroundTaskUrl(record.deepLinkUrl, scheme);
      return task?.kind === 'remote-chat' && task.connectionId === connection.connectionId;
    });
    return hasRunningSession
      ? this.environment.translate('session.status.running')
      : connection.body;
  }

  private async publishNotification(record: ActivityRecord): Promise<void> {
    if (this.disposed || record.cancelled || record.latestProps !== record.props) return;
    const { props } = record;
    const phase = props.phase;
    const mode = this.getActivityNotificationMode(record);
    if (mode === 'off') {
      if (record.lastDelivered !== undefined) {
        await this.native?.dismissBackgroundTaskNotification?.(record.id);
        record.lastDelivered = undefined;
      }
      return;
    }
    if (record.lastDelivered === props) return;
    const terminal = isTerminal(phase);
    const kind = terminal
      ? 'terminal'
      : phase === 'awaiting-approval' || phase === 'awaiting-answer'
        ? JSON.stringify([phase, 'attentionId' in props ? props.attentionId : ''])
        : undefined;
    const requiresAttention =
      phase === 'awaiting-approval' || phase === 'awaiting-answer' || phase === 'failed';
    const shouldNotify =
      kind !== undefined &&
      record.attention !== kind &&
      (requiresAttention || phase === 'completed') &&
      (requiresAttention || record.phaseStartedInBackground) &&
      AppState.currentState === 'background';
    const shouldAlert = shouldNotify && mode === 'sound';
    if (
      kind &&
      record.foregroundAttention !== kind &&
      requiresAttention &&
      AppState.currentState === 'active'
    ) {
      record.foregroundAttention = kind;
      this.environment.onForegroundAttention({
        detail: props.detail,
        phase,
        title: props.title,
        url: record.deepLinkUrl,
      });
    }
    const { taskTitle, taskDesc, taskOngoing } = this.serviceContent(record);
    const url = record.deepLinkUrl ?? null;
    // The title names the task; the header marks whether it runs on the PC or this phone.
    const subText = this.environment.translate(
      parseBackgroundTaskUrl(record.deepLinkUrl, record.deepLinkUrl?.split('://')[0] ?? '')
        ?.kind === 'remote-chat'
        ? 'notifications.source.desktop'
        : 'notifications.source.phone',
    );
    const terminalSignature = terminal
      ? JSON.stringify([taskTitle, taskDesc, url, subText])
      : undefined;
    if (
      terminalSignature !== undefined &&
      !shouldNotify &&
      record.lastDelivered === terminalSignature
    )
      return;
    const preserveAttention = terminal && !shouldNotify && record.terminalAlertDelivered === true;
    await this.native?.showBackgroundTaskNotification?.(
      record.id,
      taskTitle,
      taskDesc,
      url,
      taskOngoing,
      shouldAlert,
      this.environment.translate(
        shouldAlert
          ? 'notifications.android.attentionChannel'
          : 'notifications.android.runningTitle',
      ),
      {
        subText,
        ...(shouldNotify && mode === 'silent'
          ? {
              silentAttentionChannel: this.environment.translate(
                'notifications.android.attentionChannel',
              ),
            }
          : {}),
        ...(preserveAttention ? { preserveAttention: true } : {}),
        ...('actions' in props && props.actions ? { actions: props.actions } : {}),
      },
    );
    if (kind) record.attention = kind;
    if (terminal && shouldNotify) record.terminalAlertDelivered = true;
    record.lastDelivered = terminalSignature ?? props;
  }

  private armDeadline(): void {
    if (
      Number(Platform.Version) < 35 ||
      !this.environment.isAndroidBackgroundServiceEnabled() ||
      !this.background?.isRunning() ||
      AppState.currentState === 'active' ||
      this.deadlineTimer
    )
      return;
    this.backgroundStartedAt ??= Date.now();
    const remaining = BACKGROUND_EXECUTION_LIMIT_MS - (Date.now() - this.backgroundStartedAt);
    this.deadlineTimer = setTimeout(
      () => {
        this.deadlineTimer = undefined;
        void this.interruptAtDeadline().catch((error: unknown) => {
          logger.warn('Background execution deadline cleanup failed', error as Error, {
            operation: 'background.deadline.cleanup',
            appState: AppState.currentState,
            leaseCount: this.leases.size,
          });
        });
      },
      Math.max(0, remaining),
    );
  }

  private async interruptAtDeadline(): Promise<void> {
    if (
      this.disposed ||
      !this.environment.isAndroidBackgroundServiceEnabled() ||
      AppState.currentState === 'active'
    )
      return;
    this.backgroundLimitReached = true;
    await this.interruptLeases(new KeepAliveInterruptionError('execution-limit'));
  }

  private async interruptLeases(reason: KeepAliveInterruptionError): Promise<void> {
    if (this.disposed || this.interrupting) return;
    this.clearDeadline();
    this.interrupting = true;
    this.interrupted = true;
    this.publishStatus();
    const leases = [...this.leases];
    this.leases.clear();
    if (leases.length > 0) {
      // Platform budget and service revocations are expected cancellation paths; keep them
      // visible in development diagnostics without sending them to Sentry as errors.
      logger.warn('Background execution interrupted', reason, {
        operation: 'background.execution.interrupt',
        reasonCode: reason.reason,
        appState: AppState.currentState,
        leaseCount: leases.length,
      });
    }
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const drained = Promise.allSettled(
        leases.map((lease) => Promise.resolve().then(() => lease.onInterrupt?.(reason))),
      ).then((results) => {
        for (const result of results) {
          if (result.status === 'rejected') {
            logger.warn('Background task interruption failed', result.reason, {
              operation: 'background.interrupt.handler',
              reasonCode: reason.reason,
              appState: AppState.currentState,
              leaseCount: leases.length,
            });
          }
        }
      });
      const expired = new Promise<void>((resolve) => {
        graceTimer = setTimeout(() => {
          logger.warn('Background task interruption exceeded its grace', {
            operation: 'background.interrupt.grace',
            durationMs: INTERRUPT_DRAIN_GRACE_MS,
            reasonCode: reason.reason,
            appState: AppState.currentState,
            leaseCount: leases.length,
          });
          resolve();
        }, INTERRUPT_DRAIN_GRACE_MS);
      });
      await Promise.race([drained, expired]);
    } finally {
      clearTimeout(graceTimer);
      await this.enqueue(async () => {
        this.interrupting = false;
        // Foreground entry may reset the budget and admit new leases while
        // old domain cancellation drains. Keep their existing service alive.
        await this.reconcile();
      });
    }
  }

  private clearDeadline(): void {
    if (this.deadlineTimer) clearTimeout(this.deadlineTimer);
    this.deadlineTimer = undefined;
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const result = this.operationTail.then(operation);
    this.operationTail = result.catch(() => {});
    return result;
  }
}

function isTerminal(phase: ActivityProps['phase']): boolean {
  return phase === 'completed' || phase === 'failed' || phase === 'cancelled';
}
