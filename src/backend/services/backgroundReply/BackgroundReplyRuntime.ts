import type { BackgroundActivityIcon } from '@cherrystudio/ui/background-activity';
import { resolveScheme } from 'expo-linking';
import { AppState } from 'react-native';

import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  ErrorHandling,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import type { BackgroundActivityEnvironment } from '@/backend/services/backgroundActivity/BackgroundActivityEnvironment';
import type {
  BackgroundActivitySession,
  BackgroundActivitySessionInput,
} from '@/backend/services/backgroundActivity/BackgroundActivityManager';
import type { KeepAliveSource } from '@/backend/services/keepAlive/KeepAliveCoordinator';
import type {
  BackgroundActivityActions,
  BackgroundActivityActionResponse,
} from '@/shared/backgroundActivity/actions';
import type {
  BackgroundReplyActivityProps,
  BackgroundReplyContent,
  BackgroundReplyPhase,
} from '@/shared/backgroundActivity/chatReply';
import { createBackgroundTaskUrl } from '@/shared/backgroundActivity/taskLink';
import { loggerService } from '@/shared/core/logger/LoggerService';

import {
  createBackgroundReplyActions,
  respondBackgroundReplyInteraction,
} from './backgroundReplyActions';
import type {
  BackgroundReplyLifecycle,
  BackgroundReplyInteraction,
  BackgroundReplyMessage,
  BackgroundReplyOutcome,
  BackgroundReplyTurn,
  BackgroundReplyTurnInput,
  BackgroundReplyUpdateOptions,
} from './backgroundReplyTypes';
import {
  type BackgroundReplyTranslate,
  deriveBackgroundReplyContent,
  getTerminalBackgroundReplyContent,
  hasActiveToolOrAttentionPart,
} from './deriveBackgroundReplyContent';
import type { ReplyCompletionNotifier } from './replyCompletionNotifications';

const SESSION_TAG = 'chat.backgroundReply';
const FINISH_TITLE_GRACE_MS = 5_000;
const PREVIEW_UPDATE_INTERVAL_MS = 1_000;
const logger = loggerService.withContext('BackgroundReply');

type ChatActivitySession = BackgroundActivitySession<BackgroundReplyActivityProps>;

type TurnRecord = {
  actorName: string;
  content: BackgroundReplyContent;
  conversationTitle: string;
  deepLinkUrl: string;
  generation: number;
  key: string;
  latestMessage?: BackgroundReplyMessage;
  onInterrupt?: (reason: Error) => void | Promise<void>;
  keepAlive: boolean;
  session?: ChatActivitySession;
  startedAtEpochMs: number;
  updateTimer?: ReturnType<typeof setTimeout>;
  interaction?: BackgroundReplyInteraction;
  actions?: BackgroundActivityActions;
  interactionKey?: string;
  responding?: boolean;
};

type BackgroundActivityPort = {
  dismissTask(deepLinkUrl: string): void | Promise<void>;
  startSession<Props extends BackgroundReplyActivityProps>(
    input: BackgroundActivitySessionInput<Props>,
  ): BackgroundActivitySession<Props>;
};

type EnvironmentPort = {
  assistantPresenter: BackgroundActivityEnvironment['assistantPresenter'];
  /** Optional iOS completion and decision channel; Android delivers through its presenter. */
  replyNotifications?: ReplyCompletionNotifier;
  translate: BackgroundReplyTranslate;
  subscribeActions?: (listener: (response: BackgroundActivityActionResponse) => void) => () => void;
};

/**
 * Chat's domain adapter over the background-activity mechanism: it owns the
 * per-session turn state machine, derives presentable content from chat
 * messages, and delivers the final result. Local execution owns its protection.
 * Throttling, AppState handling, orphan sweeps, and platform keep-alive all live
 * behind the injected session manager. Platform availability is a presenter
 * and lease-source concern; this runtime never branches on it.
 */
@Injectable('BackgroundReplyRuntime')
@ServicePhase(Phase.Gate)
@ErrorHandling('graceful')
@DependsOn(['BackgroundActivityManager', 'BackgroundActivityEnvironment', 'KeepAliveCoordinator'])
@AppStatePolicy('background-presentation')
export class BackgroundReplyRuntime extends BaseService implements BackgroundReplyLifecycle {
  private disposed = false;
  private generation = 0;
  private actionSubscribed = false;
  private operationTail: Promise<void> = Promise.resolve();
  private turns = new Map<string, TurnRecord>();

  constructor(
    private readonly activities: BackgroundActivityPort,
    private readonly environment: EnvironmentPort,
    private readonly keepAlive: KeepAliveSource,
  ) {
    super();
  }

  private ensureActionSubscription(): void {
    if (this.actionSubscribed || this.disposed) return;
    const unsubscribe = this.environment.subscribeActions?.((response) => {
      void this.respondToAction(response).catch((error: unknown) =>
        logger.warn('Background decision failed', { error }),
      );
    });
    if (unsubscribe) {
      this.actionSubscribed = true;
      this.registerDisposable(() => {
        this.actionSubscribed = false;
        unsubscribe();
      });
    }
  }

  async respondToAction(response: BackgroundActivityActionResponse): Promise<boolean> {
    const record = [...this.turns.values()].find((turn) => turn.actions?.token === response.token);
    if (
      !record ||
      !this.isRecordCurrent(record) ||
      !record.interaction ||
      record.responding ||
      !replyAttentionKey(record.content) ||
      record.content.attentionId !== record.interaction.id
    )
      return false;
    record.responding = true;
    try {
      const applied = await respondBackgroundReplyInteraction(record.interaction, response);
      if (applied && this.isRecordCurrent(record) && record.actions?.token === response.token)
        this.setInteraction(record, undefined);
      return applied;
    } finally {
      record.responding = false;
    }
  }

  private cancelSessions(): void {
    for (const record of this.turns.values()) {
      this.environment.replyNotifications?.dismissAttention(record.deepLinkUrl);
      this.clearUpdateTimer(record);
      record.session?.cancel();
      record.session = undefined;
    }
  }

  prepareSession = (sessionId: string): (() => void) => {
    if (!this.isReady || this.disposed) return () => {};
    this.ensureActionSubscription();
    const prepared = this.prepareTurn(sessionId);
    if (prepared) {
      this.beginReplyDestination(prepared);
      this.ensureSession(prepared);
    }
    return () => {
      if (prepared && this.turns.get(sessionId) === prepared) this.clearTurn(sessionId);
    };
  };

  /**
   * Prepares presentation only. The execution owner acquires protection before calling this.
   */
  private prepareTurn(sessionId: string): TurnRecord | undefined {
    if (this.turns.has(sessionId)) return undefined;
    const record: TurnRecord = {
      // The turn replaces both labels as soon as it knows them.
      actorName: this.environment.translate('chat.backgroundReply.assistant'),
      content: deriveBackgroundReplyContent(undefined, this.environment.translate),
      conversationTitle: '',
      deepLinkUrl: sessionTaskUrl(sessionId),
      generation: ++this.generation,
      key: sessionId,
      keepAlive: false,
      startedAtEpochMs: Date.now(),
    };
    this.turns.set(sessionId, record);
    return record;
  }

  startTurn = (input: BackgroundReplyTurnInput): BackgroundReplyTurn => {
    if (!this.isReady || this.disposed) return noOpTurn;
    this.ensureActionSubscription();

    const normalized = normalizeTurnInput(input);
    const existing = this.turns.get(normalized.key);
    if (existing) this.clearUpdateTimer(existing);
    const generation = ++this.generation;
    const content = deriveBackgroundReplyContent(undefined, this.environment.translate);
    const actorName =
      normalized.actorName.trim() || this.environment.translate('chat.backgroundReply.assistant');
    const record: TurnRecord = {
      actorName,
      content,
      conversationTitle: normalized.conversationTitle.trim(),
      deepLinkUrl: normalized.deepLinkUrl,
      generation,
      key: normalized.key,
      onInterrupt: input.onInterrupt,
      keepAlive: input.connectionId !== undefined,
      startedAtEpochMs: existing?.startedAtEpochMs ?? Date.now(),
      ...(existing?.session ? { session: existing.session } : {}),
    };
    this.turns.set(record.key, record);
    this.beginReplyDestination(record);
    this.ensureSession(record);

    return {
      setInteraction: (interaction) => {
        if (!this.isCurrent(record.key, generation)) return;
        this.setInteraction(record, interaction);
      },
      updateContent: (content) =>
        this.runTurnCallback(record.key, 'update remote turn', () => {
          if (!this.isCurrent(record.key, generation)) return;
          const current = this.turns.get(record.key);
          if (!current) return;
          this.setContent(current, content);
        }),
      awaitApproval: (message, reason, requestId) =>
        this.runTurnCallback(record.key, 'mark approval pending', () => {
          if (!this.isCurrent(record.key, generation)) return;
          const current = this.turns.get(record.key);
          if (!current) return;
          if (message) current.latestMessage = message;
          this.clearUpdateTimer(current);
          const latest = current.latestMessage
            ? deriveBackgroundReplyContent(current.latestMessage, this.environment.translate)
            : current.content;
          this.setContent(current, {
            detail: this.environment.translate(
              reason === 'question'
                ? 'chat.question.waiting'
                : 'chat.backgroundReply.awaitingApproval',
            ),
            phase: reason === 'question' ? 'awaiting-answer' : 'awaiting-approval',
            attentionId: requestId ?? latest.attentionId,
            ...(latest.preview ? { preview: latest.preview } : {}),
          });
        }),
      finish: (outcome, options) => {
        return this.finishTurn(record.key, generation, outcome, options?.waitFor).catch(
          (error: unknown) => {
            logger.error('Background reply failed to finish turn', error as Error, {
              key: record.key,
            });
          },
        );
      },
      retire: () =>
        this.runTurnCallback(record.key, 'retire turn', () => {
          if (!this.isCurrent(record.key, generation)) return;
          this.turns.delete(record.key);
          this.environment.replyNotifications?.dismissAttention(record.deepLinkUrl);
          this.clearUpdateTimer(record);
          // Cancellation leaves no settled card behind.
          record.session?.cancel();
          record.session = undefined;
        }),
      update: (message, options) =>
        this.runTurnCallback(record.key, 'update turn', () => {
          this.updateTurn(record.key, generation, message, options);
        }),
    };
  };

  clearSession = (sessionId: string): void => {
    this.clearTurn(sessionId);
  };

  updateSessionTitle = (sessionId: string, title: string, connectionId?: string): void => {
    const key = connectionId ? JSON.stringify([connectionId, sessionId]) : sessionId;
    this.runTurnCallback(key, 'update Agent Session title', () => {
      const record = this.turns.get(key);
      if (!record || record.conversationTitle === title.trim()) return;
      record.conversationTitle = title.trim();
      record.session?.update(this.toActivityProps(record), {
        keepAlive: record.keepAlive,
        urgent: true,
      });
    });
  };

  private clearTurn(key: string): void {
    const deepLinkUrl = sessionTaskUrl(key);
    // A settled surface outlives its turn: a deleted Session must not leave one.
    void this.activities.dismissTask(deepLinkUrl);
    // A delivered completion notice is retired with its destination.
    this.environment.replyNotifications?.dismissDestination(deepLinkUrl);
    const record = this.turns.get(key);
    if (!record) return;

    this.turns.delete(key);
    this.clearUpdateTimer(record);
    record.session?.cancel();
    record.session = undefined;
  }

  protected override async onStop(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;

    this.cancelSessions();
    this.turns.clear();
    await this.operationTail;
  }

  private updateTurn(
    key: string,
    generation: number,
    message: BackgroundReplyMessage,
    options: BackgroundReplyUpdateOptions | undefined,
  ) {
    if (!this.isCurrent(key, generation)) return;
    const record = this.turns.get(key);
    if (!record) return;

    record.latestMessage = message;
    if (!this.isReady) return;

    if (options?.deferPreview) {
      if (
        record.content.phase === 'thinking' &&
        !hasReplyText(message) &&
        !hasActiveToolOrAttentionPart(message.parts)
      ) {
        return;
      }
      if (record.content.phase === 'responding' || record.content.phase === 'using-tool') {
        this.scheduleContentUpdate(record, generation);
        return;
      }
    }

    this.clearUpdateTimer(record);
    this.refreshContent(record);
  }

  private setInteraction(
    record: TurnRecord,
    interaction: BackgroundReplyInteraction | undefined,
  ): void {
    const key = interaction
      ? JSON.stringify([
          interaction.kind,
          interaction.id,
          interaction.kind === 'question' ? interaction.question : interaction.title,
        ])
      : undefined;
    record.interaction = interaction;
    if (key === record.interactionKey) return;
    record.interactionKey = key;
    record.actions = interaction
      ? createBackgroundReplyActions(interaction, this.environment.translate)
      : undefined;
    if (!interaction) this.environment.replyNotifications?.dismissAttention(record.deepLinkUrl);
    // A different answer may have owned the decision. Restore the local reply's latest content
    // now, without waiting for its owner to stream another update. Remote sources supply content.
    if (!interaction && record.latestMessage) this.refreshContent(record);
    else
      record.session?.update(this.toActivityProps(record), {
        keepAlive: record.keepAlive,
        urgent: true,
      });
    if (record.actions && record.content.attentionId === interaction?.id)
      this.deliverAttention(record, false);
  }

  private refreshContent(record: TurnRecord): void {
    if (!record.latestMessage) return;

    const nextContent = deriveBackgroundReplyContent(
      record.latestMessage,
      this.environment.translate,
    );
    this.setContent(record, nextContent);
  }

  private setContent(record: TurnRecord, content: BackgroundReplyContent): void {
    // The Host/source's bound pending request takes precedence over a streamed
    // tool part that may still show another parallel approval or stale phase.
    if (record.interaction)
      content = {
        ...content,
        phase: record.interaction.kind === 'approval' ? 'awaiting-approval' : 'awaiting-answer',
        attentionId: record.interaction.id,
        detail: this.environment.translate(
          record.interaction.kind === 'approval'
            ? 'chat.backgroundReply.awaitingApproval'
            : 'chat.question.waiting',
        ),
      };
    const previousAttention = replyAttentionKey(record.content);
    const attention = replyAttentionKey(content);
    const urgent = record.content.phase !== content.phase || previousAttention !== attention;
    record.content = content;
    record.session?.update(this.toActivityProps(record), {
      keepAlive: record.keepAlive,
      urgent,
    });
    const notifications = this.environment.replyNotifications;
    if (!notifications || attention === previousAttention) return;
    if (!attention) {
      notifications.dismissAttention(record.deepLinkUrl);
      return;
    }
    if (content.phase !== 'awaiting-approval' && content.phase !== 'awaiting-answer') return;
    this.deliverAttention(record);
  }

  private deliverAttention(record: TurnRecord, alert = true): void {
    const notifications = this.environment.replyNotifications;
    const content = record.content;
    const attention = replyAttentionKey(content);
    if (
      !notifications ||
      !attention ||
      (content.phase !== 'awaiting-approval' && content.phase !== 'awaiting-answer')
    )
      return;
    const phase = content.phase;
    void this.enqueue(async () => {
      try {
        await notifications.notifyAttention({
          deepLinkUrl: record.deepLinkUrl,
          detail: content.detail,
          phase,
          ...(alert ? {} : { alert: false }),
          title: record.conversationTitle || record.actorName,
          ...(record.actions ? { actions: record.actions } : {}),
          isCurrent: () =>
            this.isRecordCurrent(record) && replyAttentionKey(record.content) === attention,
        });
      } catch (error) {
        logger.warn('Could not deliver session attention', error as Error);
      }
    });
  }

  private scheduleContentUpdate(record: TurnRecord, generation: number): void {
    if (record.updateTimer !== undefined) return;

    record.updateTimer = setTimeout(() => {
      record.updateTimer = undefined;
      if (!this.isReady || !this.isCurrent(record.key, generation)) return;
      this.runTurnCallback(record.key, 'update deferred preview', () => {
        this.refreshContent(record);
      });
    }, PREVIEW_UPDATE_INTERVAL_MS);
  }

  private clearUpdateTimer(record: TurnRecord): void {
    if (record.updateTimer === undefined) return;
    clearTimeout(record.updateTimer);
    record.updateTimer = undefined;
  }

  private async finishTurn(
    key: string,
    generation: number,
    outcome: BackgroundReplyOutcome,
    waitFor?: Promise<unknown>,
  ): Promise<void> {
    if (!this.isCurrent(key, generation)) return;
    const record = this.turns.get(key);
    if (!record) return;

    // Captured at the logical terminal moment, before any finish grace waits.
    const occurredInBackground = AppState.currentState === 'background';
    const hasDeferredPreview = record.updateTimer !== undefined;
    this.clearUpdateTimer(record);
    const preview =
      outcome === 'completed' && hasDeferredPreview && record.latestMessage
        ? deriveBackgroundReplyContent(record.latestMessage, this.environment.translate).preview
        : record.content.preview;
    this.environment.replyNotifications?.dismissAttention(record.deepLinkUrl);
    record.content = getTerminalBackgroundReplyContent(
      outcome,
      preview,
      this.environment.translate,
    );
    // The local execution owner awaits delivery before completing its task.
    record.session?.update(this.toActivityProps(record), {
      keepAlive: record.keepAlive,
      urgent: true,
    });
    // Remote sessions retain their existing notification handoff protection.
    const deliveryLease =
      record.keepAlive && this.environment.replyNotifications
        ? this.keepAlive.acquire('chat.replyNotice')
        : undefined;
    try {
      if (waitFor) await this.waitForFinishDependency(key, waitFor);
      await this.enqueue(async () => {
        if (!this.isRecordCurrent(record)) return;
        const session = record.session;
        record.session = undefined;
        await session?.finish(this.toActivityProps(record));
        if (!this.isRecordCurrent(record)) return;
        await this.notifyReplyFinished(record, outcome, occurredInBackground);
        if (this.turns.get(key) === record) this.turns.delete(key);
      });
    } finally {
      deliveryLease?.release();
    }
  }

  /** A new reply on a destination retires its previous completion notice; the
   *  iOS permission prompt follows the user action that started the reply. */
  private beginReplyDestination(record: TurnRecord): void {
    const notifications = this.environment.replyNotifications;
    notifications?.dismissDestination(record.deepLinkUrl);
    notifications?.requestPermissionOnce();
  }

  private async notifyReplyFinished(
    record: TurnRecord,
    outcome: BackgroundReplyOutcome,
    occurredInBackground: boolean,
  ): Promise<boolean> {
    const notify = this.environment.replyNotifications?.notifyTurnFinished;
    if (!notify) return false;
    try {
      return await notify({
        beforeDelivery: () => Promise.resolve(this.activities.dismissTask(record.deepLinkUrl)),
        isCurrent: () => this.isRecordCurrent(record),
        deepLinkUrl: record.deepLinkUrl,
        detail: record.content.detail,
        occurredInBackground,
        outcome,
        ...(record.content.preview ? { preview: record.content.preview } : {}),
        title: record.conversationTitle || record.actorName,
      });
    } catch (error) {
      // A delivery failure must never break the turn's own settlement.
      logger.warn('Reply completion notification failed', error as Error, { key: record.key });
      return false;
    }
  }

  private async waitForFinishDependency(key: string, dependency: Promise<unknown>): Promise<void> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const settled = dependency.then(
      () => undefined,
      (error: unknown) => {
        logger.warn('Background reply finish dependency failed', error as Error, { key });
      },
    );
    const graceExpired = new Promise<void>((resolve) => {
      timeout = setTimeout(() => {
        timeout = undefined;
        logger.warn('Background reply finish dependency timed out', {
          graceMs: FINISH_TITLE_GRACE_MS,
          key,
        });
        resolve();
      }, FINISH_TITLE_GRACE_MS);
    });

    await Promise.race([settled, graceExpired]);
    if (timeout !== undefined) clearTimeout(timeout);
  }

  /** Local execution is independent of presentation; remote sessions retain their existing lease. */
  private ensureSession(record: TurnRecord): void {
    if (!this.isReady || this.disposed) return;

    const keepAlive = record.keepAlive;
    if (record.session) {
      record.session.update(this.toActivityProps(record), { keepAlive, urgent: true });
      return;
    }
    record.session = this.activities.startSession({
      deepLinkUrl: record.deepLinkUrl,
      keepAlive,
      onInterrupt: (reason) => this.turns.get(record.key)?.onInterrupt?.(reason),
      presenter: this.environment.assistantPresenter,
      props: this.toActivityProps(record),
      tag: SESSION_TAG,
    });
  }

  private toActivityProps(record: TurnRecord): BackgroundReplyActivityProps {
    return {
      ...record.content,
      ...(replyAttentionKey(record.content) &&
      record.content.attentionId === record.interaction?.id &&
      record.actions
        ? { actions: record.actions }
        : {}),
      ...(record.conversationTitle ? { attribution: record.actorName } : {}),
      compactIcon: replyAttentionKey(record.content) ? 'bubble-exclamation' : 'bubble-ellipsis',
      ...(replyAttentionKey(record.content)
        ? { compactLabel: record.content.detail }
        : record.content.phase === 'completed'
          ? { compactLabel: this.environment.translate('backgroundActivity.completed') }
          : record.content.phase === 'cancelled'
            ? { compactLabel: this.environment.translate('backgroundActivity.cancelled') }
            : record.content.phase === 'failed'
              ? { compactLabel: record.content.detail }
              : {}),
      detail: record.content.detail,
      icon: backgroundReplyIcon(record.content.phase),
      startedAtEpochMs: record.startedAtEpochMs,
      title: record.conversationTitle || record.actorName,
    };
  }

  private isCurrent(key: string, generation: number): boolean {
    return !this.disposed && this.turns.get(key)?.generation === generation;
  }

  private isRecordCurrent(record: TurnRecord): boolean {
    return !this.disposed && this.turns.get(record.key) === record;
  }

  private runTurnCallback(key: string, operation: string, callback: () => void): void {
    try {
      callback();
    } catch (error) {
      logger.error(`Background reply failed to ${operation}`, error as Error, { key });
    }
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const run = this.operationTail.then(operation, operation);
    this.operationTail = run.catch(() => {});
    return run;
  }
}

function normalizeTurnInput(input: BackgroundReplyTurnInput): {
  actorName: string;
  conversationTitle: string;
  deepLinkUrl: string;
  key: string;
} {
  return {
    actorName: input.agentName,
    conversationTitle: input.sessionTitle,
    deepLinkUrl: input.sshProfileId
      ? createBackgroundTaskUrl(resolveScheme({}), {
          kind: 'ssh-agent-chat',
          profileId: input.sshProfileId,
          sessionId: input.sessionId,
        })
      : input.connectionId
        ? createBackgroundTaskUrl(resolveScheme({}), {
            kind: 'remote-chat',
            connectionId: input.connectionId,
            sessionId: input.sessionId,
          })
        : sessionTaskUrl(input.sessionId),
    key: input.sshProfileId
      ? JSON.stringify(['ssh-agent', input.sshProfileId, input.sessionId])
      : input.connectionId
        ? JSON.stringify([input.connectionId, input.sessionId])
        : input.sessionId,
  };
}

function sessionTaskUrl(sessionId: string): string {
  return createBackgroundTaskUrl(resolveScheme({}), { kind: 'chat', sessionId });
}

const noOpTurn: BackgroundReplyTurn = {
  setInteraction: () => {},
  updateContent: () => {},
  awaitApproval: () => {},
  finish: () => {},
  retire: () => {},
  update: () => {},
};

function hasReplyText(message: BackgroundReplyMessage): boolean {
  return message.parts.some((part) => part.type === 'text' && part.text.length > 0);
}

function backgroundReplyIcon(phase: BackgroundReplyPhase): BackgroundActivityIcon {
  switch (phase) {
    case 'awaiting-approval':
    case 'awaiting-answer':
      return 'bubble-exclamation';
    case 'cancelled':
      return 'x-circle';
    case 'completed':
      return 'check-circle';
    case 'failed':
      return 'warning-triangle';
    case 'preparing':
      return 'hourglass';
    case 'responding':
      return 'bubble-ellipsis';
    case 'thinking':
      return 'brain';
    case 'using-tool':
      return 'wrench';
  }
}

function replyAttentionKey(content: BackgroundReplyContent): string | undefined {
  return content.phase === 'awaiting-approval' || content.phase === 'awaiting-answer'
    ? JSON.stringify([content.phase, content.attentionId ?? ''])
    : undefined;
}
