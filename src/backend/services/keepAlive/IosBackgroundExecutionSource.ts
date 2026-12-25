import { AppState, Platform, type AppStateStatus } from 'react-native';
import { v7 as uuidv7 } from 'uuid';

import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  Emitter,
  ErrorHandling,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import type { PreferenceService } from '@/backend/data/preference';
import type { BackgroundExecutionStatus } from '@/shared/contracts/backgroundExecution';
import { loggerService } from '@/shared/core/logger/LoggerService';

import {
  getSystemIntegration,
  type SystemIntegrationNativeModule,
} from '../../../../modules/system-integration';
import { KeepAliveInterruptionError } from './KeepAliveInterruptionError';
import type { KeepAliveLease, KeepAliveSource, KeepAliveTask } from './types';

type Holder = {
  onInterrupt?: (reason: Error) => void | Promise<void>;
  isInterrupted: boolean;
  task?: Omit<KeepAliveTask, 'deepLinkUrl'>;
};

type ContinuedTask = {
  deepLinkUrl?: string;
  holder: Holder;
  state: 'starting' | 'active' | 'unavailable' | 'expired';
  submitted: boolean;
  sent?: Holder['task'];
  success: boolean;
  retirement?: Promise<void>;
};

const logger = loggerService.withContext('IosBackgroundExecution');
let nextTaskId = 0;

/** Foreground user tasks prefer continued processing; consented audio is fallback only. */
@Injectable('IosBackgroundExecutionSource')
@ServicePhase(Phase.Gate)
@ErrorHandling('graceful')
@DependsOn(['PreferenceService'])
@AppStatePolicy('background-presentation')
export class IosBackgroundExecutionSource extends BaseService implements KeepAliveSource {
  private disposed = false;
  private blocked = false;
  private readonly holders = new Set<Holder>();
  private readonly continuedTasks = new Map<string, ContinuedTask>();
  private readonly listeners = new Set<() => void>();
  private readonly activityChanges = new Emitter<string | undefined>();
  private native: SystemIntegrationNativeModule | null = null;
  private taskId?: string;
  private audioId?: string;
  private audioActive = false;
  private audioBlocked = false;
  private audioNeedsRefresh = false;
  private audioRevision = 0;
  private starting = false;
  private operationTail: Promise<void> = Promise.resolve();

  constructor(
    private readonly preference: Pick<PreferenceService, 'readCached' | 'subscribeChange'>,
  ) {
    super();
  }

  protected override onInit(): void {
    if (Platform.OS !== 'ios') return;
    this.native = getSystemIntegration();
    if (this.native?.beginBackgroundExecution) {
      const subscription = this.native.addListener('onBackgroundExecutionExpired', ({ id }) => {
        if (this.disposed || id !== this.taskId) return;
        this.taskId = undefined;
        this.blocked = true;
        this.publishStatus();
        // An event queued before foreground return must not cancel foreground work.
        if (AppState.currentState !== 'active') this.interruptIfUnprotected();
        else this.handleAppStateChange('active');
        this.enqueueReconcile();
      });
      this.registerDisposable(() => subscription.remove());
    }
    if (this.native?.beginBackgroundAudioExecution) {
      const subscription = this.native.addListener('onBackgroundAudioStateChanged', (event) => {
        if (this.disposed || event.id !== this.audioId) return;
        this.audioRevision += 1;
        this.audioActive = event.active;
        this.interruptIfUnprotected();
        this.publishStatus();
        this.enqueueReconcile();
      });
      this.registerDisposable(() => subscription.remove());
    }
    if (this.native?.beginContinuedProcessingTask) {
      const subscription = this.native.addListener('onContinuedProcessingStateChanged', (event) => {
        const continued = this.continuedTasks.get(event.id);
        if (
          this.disposed ||
          !continued ||
          continued.retirement ||
          !this.holders.has(continued.holder) ||
          continued.state === 'unavailable' ||
          continued.state === 'expired'
        )
          return;
        continued.state = event.state;
        if (event.state === 'expired') {
          logger.info('Continued processing expired', {
            operation: 'background.continued_processing',
            reasonCode: 'continued-processing-expired',
            appState: AppState.currentState,
          });
          this.activityChanges.fire(continued.deepLinkUrl);
          this.interruptHolder(
            continued.holder,
            new KeepAliveInterruptionError('continued-processing-expired'),
          );
        } else {
          logger.info('Continued processing state changed', {
            operation: 'background.continued_processing',
            outcome: event.state,
          });
          this.activityChanges.fire(continued.deepLinkUrl);
        }
        // A failed request can use fallback. A revoked running task cannot.
        this.publishStatus();
        this.enqueueReconcile();
      });
      this.registerDisposable(() => subscription.remove());
      this.registerDisposable(
        this.preference.subscribeChange('app.ios_continued_processing.enabled')(
          this.handleContinuedProcessingPreferenceChange,
        ),
      );
    }
    this.registerDisposable(
      this.preference.subscribeChange('app.background_audio.consent')(() => {
        if (!this.disposed) this.enqueueReconcile();
      }),
    );
    this.registerAppStateListener(this.handleAppStateChange);
  }

  getStatus = (): BackgroundExecutionStatus => {
    if (this.holders.size > 0 && this.isUnprotected()) {
      return 'interrupted';
    }
    if (!this.hasDemand()) return 'idle';
    return this.starting ? 'starting' : 'limited';
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly systemActivities = {
    has: (deepLinkUrl: string) => {
      for (const task of this.continuedTasks.values()) {
        if (task.deepLinkUrl === deepLinkUrl && task.state !== 'unavailable') return true;
      }
      return false;
    },
    hasActive: () => {
      for (const task of this.continuedTasks.values()) {
        if (task.state === 'active' || task.state === 'expired') return true;
      }
      return false;
    },
    onChange: this.activityChanges.event,
  };

  acquire(_tag: string, onInterrupt?: Holder['onInterrupt'], task?: KeepAliveTask): KeepAliveLease {
    if (this.disposed) return { release: () => {} };
    const holder: Holder = { onInterrupt, isInterrupted: false };
    this.holders.add(holder);
    if (task) {
      const { deepLinkUrl, ...progress } = task;
      holder.task = progress;
      this.requestContinuedTask(holder, deepLinkUrl);
    }
    this.publishStatus();
    if (this.isUnprotected()) {
      // Let the caller install its cancellation ownership before notifying it.
      void Promise.resolve().then(() => {
        if (this.isUnprotected()) this.interruptHolder(holder);
      });
    }
    this.enqueueReconcile();
    return {
      release: (outcome) => {
        if (!this.holders.delete(holder)) return;
        for (const continued of this.continuedTasks.values())
          if (continued.holder === holder) continued.success = outcome === 'completed';
        this.publishStatus();
        this.enqueueReconcile();
      },
      update: (next) => {
        if (!holder.task || holder.isInterrupted || !this.holders.has(holder)) return;
        const previous = holder.task;
        const updated = { ...previous, ...next };
        if (
          previous.title === updated.title &&
          previous.subtitle === updated.subtitle &&
          previous.completedUnitCount === updated.completedUnitCount &&
          previous.totalUnitCount === updated.totalUnitCount
        )
          return;
        holder.task = updated;
        this.enqueueReconcile();
      },
    };
  }

  protected override async onStop(): Promise<void> {
    this.disposed = true;
    this.holders.clear();
    this.publishStatus();
    this.enqueueReconcile();
    await this.operationTail;
    this.listeners.clear();
    this.activityChanges.dispose();
  }

  private readonly handleAppStateChange = (state: AppStateStatus): void => {
    if (this.disposed) return;
    if (state === 'active') {
      this.blocked = false;
      this.audioBlocked = false;
      this.audioNeedsRefresh = true;
    } else {
      if (state === 'background' && !this.audioActive) this.audioNeedsRefresh = true;
      this.interruptIfUnprotected();
    }
    this.publishStatus();
    this.enqueueReconcile();
  };

  private readonly handleContinuedProcessingPreferenceChange = (): void => {
    if (this.disposed || this.preference.readCached('app.ios_continued_processing.enabled')) return;
    // Retire pending requests and active tasks even while other native work is in flight.
    for (const [id, continued] of this.continuedTasks)
      void this.retireContinuedTask(id, continued, false);
    this.enqueueReconcile();
  };

  private enqueueReconcile(): void {
    this.operationTail = this.operationTail
      .then(() => this.reconcile())
      .catch((error: unknown) => {
        logger.error('Background execution cleanup failed', error as Error);
      });
  }

  private hasActiveHolders(): boolean {
    return [...this.holders].some((holder) => !holder.isInterrupted);
  }

  private hasDemand(): boolean {
    return !this.disposed && this.hasActiveHolders();
  }

  private requestContinuedTask(holder: Holder, deepLinkUrl: string | undefined): void {
    // Only user-started foreground work may request official processing.
    const supported = Number.parseInt(String(Platform.Version), 10) >= 26;
    if (
      !supported ||
      AppState.currentState !== 'active' ||
      !this.native?.beginContinuedProcessingTask ||
      !this.preference.readCached('app.ios_continued_processing.enabled')
    )
      return;
    this.continuedTasks.set(`cherry-continued-${uuidv7()}`, {
      deepLinkUrl,
      holder,
      state: 'starting',
      submitted: false,
      success: false,
    });
    this.activityChanges.fire(deepLinkUrl);
  }

  private async reconcile(): Promise<void> {
    for (const [id, continued] of this.continuedTasks) {
      const task = continued.holder.task;
      if (continued.retirement || this.disposed || !this.holders.has(continued.holder)) {
        await this.retireContinuedTask(id, continued, continued.success);
      } else if (continued.holder.isInterrupted) {
        if (continued.state !== 'expired' && continued.state !== 'unavailable') {
          const previousState = continued.state;
          continued.state = 'expired';
          await this.native?.endContinuedProcessingTask?.(id, false);
          logger.info('Continued processing retired', {
            operation: 'background.continued_processing',
            outcome: 'interrupted_end_requested',
            reasonCode: previousState,
          });
        }
      } else if (!continued.submitted) {
        continued.submitted = true;
        continued.sent = task;
        let submitted: boolean | undefined;
        let submissionThrew = false;
        try {
          submitted = task && (await this.native?.beginContinuedProcessingTask?.(id, task));
        } catch {
          submissionThrew = true;
          logger.warn('Continued processing unavailable; using fallback', {
            operation: 'background.continued_processing',
            reasonCode: 'submission-error',
          });
        }
        // A launch or expiry event may already describe a newer state.
        if (!submitted && !continued.retirement && continued.state === 'starting') {
          if (!submissionThrew) {
            logger.warn('Continued processing unavailable; using fallback', {
              operation: 'background.continued_processing',
              reasonCode: 'submission-rejected',
            });
          }
          continued.state = 'unavailable';
          this.activityChanges.fire(continued.deepLinkUrl);
        }
      } else if (task && continued.state === 'active' && continued.sent !== task) {
        continued.sent = task;
        await this.native?.updateContinuedProcessingTask?.(id, task);
      }
    }
    if (!this.hasDemand()) {
      const id = this.taskId;
      this.taskId = undefined;
      try {
        await this.endAudio();
      } finally {
        if (id) await this.native?.endBackgroundExecution?.(id);
      }
      return;
    }
    const audioAllowed =
      this.preference.readCached('app.background_audio.consent') === true &&
      ![...this.continuedTasks.values()].some(
        // Revoked work retains this fence until its owner has settled interruption and released.
        (continued) => continued.state !== 'unavailable',
      );
    if (!audioAllowed || this.audioBlocked) await this.endAudio();
    else if (
      this.native?.beginBackgroundAudioExecution &&
      (!this.audioId || this.audioNeedsRefresh)
    ) {
      const audioId = (this.audioId ??= `cherry-audio-${++nextTaskId}`);
      const revision = this.audioRevision;
      this.audioNeedsRefresh = false;
      try {
        const active = await this.native.beginBackgroundAudioExecution(audioId);
        // An interruption event may already describe a newer native state.
        if (this.audioId === audioId && this.audioRevision === revision) this.audioActive = active;
      } catch (error) {
        if (this.audioRevision === revision) this.audioActive = false;
        logger.warn('Background audio unavailable; using the finite window', { error });
      }
      this.publishStatus();
    }
    this.interruptIfUnprotected();
    if (this.taskId || this.blocked) return;
    const id = `cherry-${++nextTaskId}`;
    this.taskId = id;
    this.starting = true;
    this.publishStatus();
    try {
      const admitted = await this.native?.beginBackgroundExecution?.(id);
      if (!admitted && this.taskId === id) {
        this.taskId = undefined;
        this.blocked = true;
        this.interruptIfUnprotected();
      }
    } catch (error) {
      this.taskId = undefined;
      this.blocked = true;
      logger.error('Background execution admission failed', error as Error);
      this.interruptIfUnprotected();
    } finally {
      this.starting = false;
      this.publishStatus();
    }
  }

  private retireContinuedTask(id: string, task: ContinuedTask, success: boolean): Promise<void> {
    return (task.retirement ??= Promise.resolve().then(async () => {
      try {
        if (task.submitted) {
          await this.native?.endContinuedProcessingTask?.(id, success);
          logger.info('Continued processing retired', {
            operation: 'background.continued_processing',
            outcome: success ? 'completion_requested' : 'incomplete_requested',
            reasonCode: task.state,
          });
        }
      } catch (error) {
        // Pass error in context so cleanup failures stay local and do not expand Sentry reporting.
        logger.error('Continued processing cleanup failed', {
          error,
          operation: 'background.continued_processing',
        });
      } finally {
        this.continuedTasks.delete(id);
        this.activityChanges.fire(task.deepLinkUrl);
      }
    }));
  }

  private async endAudio(): Promise<void> {
    const id = this.audioId;
    const wasActive = this.audioActive;
    this.audioId = undefined;
    this.audioActive = false;
    if (id || wasActive) this.publishStatus();
    if (id) await this.native?.endBackgroundAudioExecution?.(id);
  }

  private interruptIfUnprotected(): void {
    if (!this.hasActiveHolders() || !this.isUnprotected()) return;
    // The revoked owner is already settling interruption. Let it release before fallback demand.
    if ([...this.continuedTasks.values()].some((continued) => continued.state === 'expired'))
      return;
    // An exhausted finite window and lost audio cannot restart work in this background stay.
    if (!this.audioBlocked) {
      this.audioBlocked = true;
      this.enqueueReconcile();
    }
    this.interruptHolders();
  }

  private isUnprotected(): boolean {
    return (
      this.blocked &&
      !this.audioActive &&
      ![...this.continuedTasks.values()].some(
        (continued) =>
          continued.state === 'active' &&
          this.holders.has(continued.holder) &&
          !continued.holder.isInterrupted,
      ) &&
      AppState.currentState !== 'active'
    );
  }

  private interruptHolders(): void {
    for (const holder of [...this.holders]) this.interruptHolder(holder);
  }

  private interruptHolder(
    holder: Holder,
    reason = new Error('iOS background execution time expired'),
  ): void {
    if (this.disposed || !this.holders.has(holder) || holder.isInterrupted) return;
    holder.isInterrupted = true;
    try {
      void Promise.resolve(holder.onInterrupt?.(reason)).catch((error: unknown) =>
        logger.error('Background interruption cleanup failed', error as Error),
      );
    } catch (error) {
      logger.error('Background interruption cleanup failed', error as Error);
    }
  }

  private publishStatus(): void {
    for (const listener of this.listeners) listener();
  }
}
