import {
  agentMethods,
  questionInputSchema,
  interactionFormSchema,
  type AgentResult,
  type AgentMessageListItem,
  type ContentRef,
  type AgentPart,
  type AgentProjection,
  type AgentSession,
  type CommandReceipt,
} from '@cherrystudio/remote-protocol/agent';
import { randomUUID } from 'expo-crypto';
import { AppState } from 'react-native';
import * as z from 'zod';

import type { RemoteAgentCommandJournal } from '@/backend/data/services/remoteAgentCommandJournal';
import type {
  BackgroundReplyLifecycle,
  BackgroundReplyTurn,
} from '@/backend/services/backgroundReply';
import type { DesktopConnections, DesktopDomainLease } from '@/backend/services/desktopConnections';
import type {
  DesktopAgentMethod,
  DesktopSession,
  DesktopParams,
  DesktopResult,
} from '@/backend/services/desktopConnections/DesktopSession';
import {
  extendedAgentMethods,
  getAdditiveExtensionParamCapability,
  getExtensionMethodCapability,
  isOptInAgentExtensionMethod,
  REMOTE_EXTENSION_CAPABILITIES,
  type RemoteExtensionCapability,
} from '@/backend/services/desktopConnections/remoteAgentProtocolExtensions';
import {
  DesktopUnreachableError,
  RemoteFailureError,
  RemoteTransportError,
} from '@/backend/services/desktopConnections/remoteErrors';
import type { KeepAliveSource } from '@/backend/services/keepAlive';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';
import type { JsonValue } from '@/shared/contracts/agent';
import type {
  RemoteAgentControlsPatch,
  RemoteAgentSource,
  RemoteAttentionKind,
  RemoteFollowupEditInput,
  RemoteFollowupEnqueueInput,
  RemoteHistoryIndexItem,
  RemoteModelSelection,
  RemoteSessionListOptions,
  RemoteSessionLivePreview,
  RemoteSessionSnapshot,
  RemoteSessionUpdatePatch,
  RemoteSessionView,
  RemoteSourceState,
  RemoteResourceValue,
  RemoteTaskQueries,
  RemoteWorkspaceSelection,
} from '@/shared/contracts/remoteAgent';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { formatConversationTurnPreview } from '@/shared/utils/conversationTurnPreview';
import { deepEqual } from '@/shared/utils/deepEqual';
import { safeParseJson } from '@/shared/utils/safeParseJson';

import { RemoteAgentActions } from './RemoteAgentActions';
import { RemoteAgentError } from './RemoteAgentError';
import {
  createMessageViewCache,
  projectAgentDetail,
  projectAgentPage,
  projectAttentionItem,
  projectFollowupItem,
  projectMessage,
  projectModelOption,
  projectSession,
  projectSnapshot,
  type MessageViewCache,
  type RemoteResourceDescriptor,
} from './remoteAgentViews';
import { RemoteAttachmentDrafts } from './RemoteAttachmentDrafts';
import { peekCachedRemoteAvatarUri, resolveRemoteAvatarUri } from './remoteAvatarCache';
import {
  decodeContent,
  integrity,
  readContent,
  readContentWithRetry,
  type AgentRequest,
} from './remoteContent';
import { createAttachmentDownloader } from './remoteDownloads';
import { isPresentationData, readPresentationPart } from './remotePresentation';
import { RemoteReadCoordinator } from './RemoteReadCoordinator';
import type { RemoteSessionReadCache } from './RemoteSessionReadCache';
import { RemoteTaskCatalog } from './RemoteTaskCatalog';
import {
  uploadAttachments,
  type RemoteUploadFiles,
  type GetUploadTransport,
} from './remoteUploads';
import { SessionSync } from './SessionSync';

const userTurnCountSchema = z.number().int().nonnegative();

export type SessionLivePreview = RemoteSessionLivePreview & {
  terminal?: { id: string; epoch?: string; version: string };
};

function activeExecution(snapshot: RemoteSessionSnapshot | undefined) {
  return snapshot?.executions.find(({ state }) =>
    ['running', 'awaiting-approval', 'finalizing'].includes(state),
  );
}

function terminalExecution(snapshot: RemoteSessionSnapshot | undefined, executionId?: string) {
  return snapshot?.executions.findLast(
    ({ id, state }) =>
      (!executionId || id === executionId) &&
      ['completed', 'cancelled', 'failed', 'interrupted'].includes(state),
  );
}

function matchesAdmittedSend(
  snapshot: RemoteSessionSnapshot,
  admittedExecutionId: string | undefined,
  previousTerminalId: string | undefined,
): boolean {
  const active = activeExecution(snapshot);
  const terminal = terminalExecution(snapshot, admittedExecutionId);
  const matchedActive = admittedExecutionId ? active?.id === admittedExecutionId : Boolean(active);
  const matchedTerminal = admittedExecutionId
    ? Boolean(terminal)
    : Boolean(terminal && terminal.id !== previousTerminalId);
  return matchedActive || matchedTerminal;
}

export type RemoteBackgroundExecution = {
  replies: BackgroundReplyLifecycle;
  keepAlive: KeepAliveSource;
  translate(key: string): string;
};

type Observation = {
  tracking?: boolean;
  awaitingCheckpoint?: boolean;
  awaitingAdmittedSend?: boolean;
  pendingSubmission?: boolean;
  pendingCommandId?: string;
  reply?: BackgroundReplyTurn;
  executionId?: string;
  admittedExecutionId?: string;
  admittedEpoch?: string;
  lastSettledExecutionId?: string;
  previousTerminalId?: string;
  backgroundInteractionKey?: string;
  listeners: Set<(snapshot: RemoteSessionSnapshot) => void>;
  subscription?: { connection: DesktopSession; sync: SessionSync };
  snapshot?: RemoteSessionSnapshot;
  projection?: AgentProjection;
  protocolProjection?: AgentProjection;
  /** Session summary read from desktop storage by a conflict resync. */
  stored?: AgentSession;
  /** Latest session returned directly by a mutation RPC, active until stream metadata advances past `base`. */
  directSession?: {
    base: AgentSession | undefined;
    session: AgentSession;
    cached?: { input: AgentSession; output: AgentSession };
  };
  retryTimer?: ReturnType<typeof setTimeout>;
  retries?: number;
};
const OPTIONAL_SESSION_OVERLAY_KEYS = [
  'workspaceKind',
  'pinned',
  'completedAt',
  'linkedSource',
  'lastActivityAt',
  'deletedAt',
  'pendingInteractionCount',
  'followups',
  'controls',
] as const;

function overlaySessionMetadata(session: AgentSession, source: AgentSession): AgentSession {
  const next: Record<string, unknown> = {
    ...session,
    title: source.title,
    workspaceId: source.workspaceId,
    updatedAt: source.updatedAt,
    ...(source.idleRevision ? { idleRevision: source.idleRevision } : {}),
  };
  for (const key of OPTIONAL_SESSION_OVERLAY_KEYS) {
    if (key in source && (source as Record<string, unknown>)[key] !== undefined) {
      next[key] = (source as Record<string, unknown>)[key];
    } else {
      delete next[key];
    }
  }
  return next as AgentSession;
}
/**
 * The desktop can serve a checkpoint from a cached session that missed an out-of-run change, such
 * as an automatic title, while send admission checks storage. A newer idle summary read from
 * storage therefore supplies the idle revision and metadata; history revision stays with the stream.
 */
function withStoredSession(session: AgentSession, stored: AgentSession | undefined) {
  if (
    !stored?.idleRevision ||
    !session.idleRevision ||
    stored.sessionId !== session.sessionId ||
    Date.parse(stored.updatedAt) <= Date.parse(session.updatedAt)
  )
    return session;
  return overlaySessionMetadata(session, stored);
}
const targetSchema = z.object({
  scope: z.string(),
  kind: z.string(),
  params: z.record(z.string(), z.string()),
});
// A replacement scope can reuse the same connection before the retired scope drains.
const subscriptionCleanups = new WeakMap<DesktopSession, Map<string, Promise<void>>>();

const DIRECT_COMMAND_POLL_DELAYS_MS = [150, 300, 500] as const;
const DIRECT_COMMAND_TIMEOUT_MS = 10_000;

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Agent-domain observation and command owner. The manager alone owns channel lifecycle. */
export class RemoteAgentScope implements RemoteAgentSource {
  readonly scope: string;
  readonly draftScope: string;
  readonly tasks: RemoteTaskQueries;
  private readonly reads = new RemoteReadCoordinator();
  private readonly taskCatalog: RemoteTaskCatalog;
  private state: RemoteSourceState;
  private readonly stateListeners = new Set<() => void>();
  private readonly liveListeners = new Map<string, Set<() => void>>();
  private readonly livePreviewCache = new Map<string, SessionLivePreview>();
  private readonly observations = new Map<string, Observation>();
  private readonly resources = new Map<
    string,
    { sessionId: string; value: RemoteResourceDescriptor }
  >();
  private readonly messageViews: MessageViewCache = createMessageViewCache();
  private readonly partResources = new WeakMap<AgentPart, { sessionId: string; id: string }>();
  private readonly work = new Set<Promise<unknown>>();
  private readonly actions: RemoteAgentActions;
  private readonly attachmentDrafts?: RemoteAttachmentDrafts;
  private readonly unsubscribe: () => void;
  private readonly appStateSubscription?: { remove(): void };
  private stopped = false;
  private avatarsSupported?: boolean;
  private readonly extensionCapabilities: Partial<Record<RemoteExtensionCapability, boolean>> = {};
  private preparing = 0;
  private readonly downloadAttachment = createAttachmentDownloader();
  private uploadAbort?: { id: string; controller: AbortController };
  private backgroundBlocked = false;
  private pendingCommandLease?: ReturnType<KeepAliveSource['acquire']>;
  private readonly pendingStarts = new Set<string>();
  private readonly pendingSends = new Set<string>();
  private readonly unoperations: () => void;
  private readonly executionListeners = new Set<() => void>();
  private recoveryTimer?: ReturnType<typeof setTimeout>;
  private getUploadTransport: GetUploadTransport = async (signal) => {
    const session = await this.ready(signal);
    if (session.agentUploadsVersion !== 1) throw new RemoteAgentError('UPGRADE_REQUIRED');
    return {
      checksumAlgorithm: session.agentUploadChecksum,
      write: async (input, caller) => {
        try {
          return await session.sendUploadChunk(input, caller);
        } catch (error) {
          if (error instanceof RemoteFailureError) {
            if (error.reason === 'FORBIDDEN' || error.reason === 'GRANT_REVOKED')
              await this.connections.revoke(this.lease.connectionId, 'agent', this.lease.grantId);
            throw new RemoteAgentError(
              error.reason,
              ['TOKEN_EXPIRED', 'RESOURCE_EXHAUSTED'].includes(error.reason),
              error.message,
            );
          }
          if (error instanceof RemoteTransportError || error instanceof DesktopUnreachableError)
            throw new RemoteAgentError('CONNECTION_LOST', true);
          throw error;
        }
      },
    };
  };

  constructor(
    private readonly lease: DesktopDomainLease,
    private readonly connections: DesktopConnections,
    journal: RemoteAgentCommandJournal,
    private readonly readCache: RemoteSessionReadCache,
    private readonly background?: RemoteBackgroundExecution,
    private readonly files?: RemoteUploadFiles,
    private readonly onTerminalPreview?: (sessionId: string, preview: SessionLivePreview) => void,
  ) {
    this.scope = `${lease.scope}:${randomUUID()}`;
    this.draftScope = lease.scope;
    this.state = lease.getSnapshot();
    this.taskCatalog = new RemoteTaskCatalog(this.reads, this.baseRequest);
    this.tasks = this.taskCatalog;
    this.actions = new RemoteAgentActions(
      `${lease.connectionId}:${lease.scope}`,
      journal,
      async (method, params) => {
        if (!Object.hasOwn(extendedAgentMethods, method))
          throw new RemoteAgentError('PROTOCOL_ERROR');
        const key = method as DesktopAgentMethod;
        return this.request(
          key,
          extendedAgentMethods[key].params.parse(params) as DesktopParams<typeof key>,
        );
      },
      () => this.scheduleRecovery(),
      async (attachments, saved, save, owner) => {
        if (this.uploadAbort) throw new RemoteAgentError('CONFLICT', true);
        if (!this.files) throw new RemoteAgentError('UPGRADE_REQUIRED');
        const abort = new AbortController();
        this.uploadAbort = { id: owner.id, controller: abort };
        const linked = linkAbortSignals([abort.signal, this.lease.signal]);
        try {
          const signal = linked.signal;
          return await uploadAttachments(
            attachments,
            this.files,
            this.baseRequest,
            signal,
            (sent, total) => {
              this.state = { ...this.state, upload: { sent, total, ...owner } };
              for (const listener of this.stateListeners) listener();
            },
            saved,
            save,
            this.getUploadTransport,
          );
        } catch (error) {
          if (abort.signal.aborted) throw new RemoteAgentError('UPLOAD_CANCELLED');
          if (error instanceof RemoteAgentError) throw error;
          throw new RemoteAgentError('RESOURCE_UNAVAILABLE');
        } finally {
          linked.dispose();
          this.uploadAbort = undefined;
          this.publishUpload();
        }
      },
    );
    let operationSessions = this.operationSessionIds();
    this.unoperations = this.actions.subscribe((settledDispatch) => {
      this.attachmentDrafts?.reconcile(this.actions.admittedAttachmentDrafts());
      this.publishUpload();
      for (const [id, observation] of this.observations) {
        if (!observation.pendingCommandId) continue;
        const command = this.actions
          .get()
          .find((command) => command.id === observation.pendingCommandId);
        if (command?.status === 'pending') continue;
        observation.pendingCommandId = undefined;
        observation.pendingSubmission = false;
        if (command?.status === 'applied')
          this.refreshExecutionCheckpoint(id, command.executionId, true);
        else this.settleUnadmittedSend(id, observation);
      }
      if (settledDispatch) {
        this.pendingStarts.delete(settledDispatch.id);
        if (
          settledDispatch.status === 'applied' &&
          settledDispatch.sessionId &&
          !this.observations.get(settledDispatch.sessionId)?.tracking
        )
          this.refreshExecutionCheckpoint(
            settledDispatch.sessionId,
            settledDispatch.executionId,
            true,
          );
      }
      this.reconcileCommandProtection();
      const previous = operationSessions;
      operationSessions = this.operationSessionIds();
      for (const id of new Set([...previous, ...operationSessions])) this.notifyLiveListeners(id);
    });
    if (files)
      this.attachmentDrafts = new RemoteAttachmentDrafts(
        `${lease.connectionId}:${lease.scope}:attachment-drafts`,
        journal,
        files,
        this.baseRequest,
        lease.signal,
        () => {
          this.state = { ...this.state, attachmentDrafts: this.attachmentDrafts?.get() };
          for (const listener of this.stateListeners) listener();
          this.reconcileCommandProtection();
          this.scheduleRecovery();
        },
        this.getUploadTransport,
      );
    this.attachmentDrafts?.reconcile(this.actions.admittedAttachmentDrafts());
    this.state = { ...this.state, attachmentDrafts: this.attachmentDrafts?.get() };
    this.publishUpload();
    this.reconcileCommandProtection();
    this.unsubscribe = lease.subscribe(() => this.onConnectionChanged());
    this.appStateSubscription = AppState.addEventListener?.('change', (nextState) => {
      if (nextState === 'active') this.resumeBackgroundProtection();
    });
    if (this.state.status === 'ready') {
      void this.actions.recover();
      this.attachmentDrafts?.recover();
    }
  }
  hasPendingExecution = () =>
    this.preparing > 0 ||
    Boolean(this.attachmentDrafts?.hasPending()) ||
    this.hasPendingCommands() ||
    [...this.observations.values()].some((observation) => observation.tracking);
  subscribeExecution = (listener: () => void) => {
    this.executionListeners.add(listener);
    return () => {
      this.executionListeners.delete(listener);
    };
  };
  private hasPendingCommands(): boolean {
    return (
      Boolean(this.attachmentDrafts?.hasPending()) ||
      this.actions.get().some((command) => command.status === 'pending') ||
      this.actions.getStarts().some((start) => start.status === 'pending')
    );
  }
  private reconcileCommandProtection(): void {
    for (const command of this.actions.get()) {
      if (command.kind !== 'send' || !command.sessionId) continue;
      if (command.status === 'pending') this.pendingSends.add(command.id);
      else if (this.pendingSends.delete(command.id)) {
        const observation = this.observations.get(command.sessionId);
        if (command.status === 'applied' && !observation?.tracking)
          this.refreshExecutionCheckpoint(command.sessionId, command.executionId, true);
        else if (
          command.status === 'rejected' &&
          command.error === 'CONFLICT' &&
          !observation?.pendingSubmission
        )
          void this.resync(command.sessionId).catch(() => undefined);
      }
    }
    // Recovery may confirm the first send after its route has gone away. Hand
    // protection to the session before releasing the uncertain-command lease.
    for (const start of this.actions.getStarts()) {
      if (start.status === 'pending') this.pendingStarts.add(start.id);
      else if (
        this.pendingStarts.delete(start.id) &&
        start.status === 'applied' &&
        start.sessionId &&
        !this.observations.get(start.sessionId)?.tracking
      )
        this.refreshExecutionCheckpoint(start.sessionId, start.executionId, true);
    }
    if (this.hasPendingCommands() && !this.pendingCommandLease && !this.backgroundBlocked) {
      this.pendingCommandLease = this.background?.keepAlive.acquire('remote.chat.command', () => {
        this.backgroundBlocked = true;
        this.pendingCommandLease = undefined;
        this.publishExecution();
      });
    } else if (!this.hasPendingCommands() || this.backgroundBlocked) {
      this.pendingCommandLease?.release();
      this.pendingCommandLease = undefined;
    }
    this.publishExecution();
  }
  private clearReply(
    observation: Observation,
    outcome?: 'completed' | 'failed' | 'cancelled',
  ): void {
    if (outcome) void observation.reply?.finish(outcome);
    else observation.reply?.retire();
    observation.reply = undefined;
    observation.backgroundInteractionKey = undefined;
  }
  private releaseBackgroundProtection(): void {
    this.backgroundBlocked = true;
    this.pendingCommandLease?.release();
    this.pendingCommandLease = undefined;
    // The desktop still owns execution. Retire only the phone's surfaces, without a terminal card.
    for (const observation of this.observations.values()) this.clearReply(observation);
    this.publishExecution();
  }
  private resumeBackgroundProtection(): void {
    if (this.stopped || !this.backgroundBlocked || this.state.status !== 'ready') return;
    this.backgroundBlocked = false;
    this.reconcileCommandProtection();
    for (const [sessionId, observation] of this.observations) {
      if (observation.snapshot?.current) this.updateExecution(sessionId, observation);
    }
    this.publishExecution();
  }
  private publishExecution(): void {
    this.lease.setBackgroundRequired?.(this.hasPendingExecution() && !this.backgroundBlocked);
    for (const listener of this.executionListeners) listener();
  }

  private publishUpload() {
    const pending = this.actions.pendingUploads();
    const current = pending.find((entry) => entry.id === this.state.upload?.id) ?? pending[0];
    const upload = current
      ? this.state.upload?.id === current.id
        ? this.state.upload
        : {
            id: current.id,
            sessionId: current.sessionId,
            draftId: current.draftId,
            sent: 0,
            total: current.uploads.reduce((sum, entry) => sum + entry.metadata.byteLength, 0),
          }
      : undefined;
    this.state = { ...this.state, upload };
    for (const listener of this.stateListeners) listener();
  }
  cancelUpload = (id: string) => {
    const active = this.uploadAbort;
    const uploads = this.actions.cancelUpload(id);
    if (!uploads) return;
    if (active?.id === id) active.controller.abort();
    void this.track(
      Promise.allSettled(
        uploads.map((entry) =>
          this.request(
            'agent.uploads.cancel',
            { uploadId: entry.metadata.uploadId },
            AbortSignal.timeout(3000),
          ),
        ),
      ),
    );
  };
  getState = () => this.state;
  subscribeState = (listener: () => void) => {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  };
  getCommands = () => this.actions.get();
  getStarts = () => this.actions.getStarts();
  getDispatch: RemoteAgentSource['getDispatch'] = (...args) =>
    this.state.status === 'retired' ? undefined : this.actions.getDispatch(...args);
  subscribeOperations = (listener: Parameters<RemoteAgentActions['subscribe']>[0]) =>
    this.actions.subscribe(listener);
  private operationSessionIds() {
    return new Set(
      [...this.actions.getStarts(), ...this.actions.get()].flatMap(({ sessionId }) =>
        sessionId ? [sessionId] : [],
      ),
    );
  }
  private notifyLiveListeners(sessionId?: string) {
    if (sessionId !== undefined) {
      for (const listener of this.liveListeners.get(sessionId) ?? []) listener();
      return;
    }
    for (const listeners of this.liveListeners.values())
      for (const listener of listeners) listener();
  }
  subscribeLiveSession(sessionId: string, listener: () => void): () => void {
    const listeners = this.liveListeners.get(sessionId) ?? new Set<() => void>();
    this.liveListeners.set(sessionId, listeners);
    listeners.add(listener);
    return () => {
      if (!listeners.delete(listener) || listeners.size) return;
      this.liveListeners.delete(sessionId);
      const observation = this.observations.get(sessionId);
      if (observation && !observation.tracking && !observation.listeners.size)
        this.removeObservation(sessionId);
    };
  }
  getLivePreviewSessionIds(): string[] {
    return [...new Set([...this.observations.keys(), ...this.liveListeners.keys()])];
  }
  getLiveSessionPreview(sessionId: string): SessionLivePreview | undefined {
    const observation = this.observations.get(sessionId);
    const start = this.actions.getStarts().findLast((item) => item.sessionId === sessionId);
    const command = this.actions.get().find((item) => item.sessionId === sessionId);
    if (!observation && !start && !command) {
      this.livePreviewCache.delete(sessionId);
      return undefined;
    }

    const snapshot = observation?.snapshot;
    const currentExecution = activeExecution(snapshot);
    const admitted = observation?.admittedExecutionId;
    const active =
      !admitted || !observation?.tracking || currentExecution?.id === admitted
        ? currentExecution
        : undefined;
    const pending =
      observation?.pendingSubmission ||
      start?.status === 'pending' ||
      this.actions
        .get()
        .some(
          (item) =>
            item.sessionId === sessionId && item.kind === 'send' && item.status === 'pending',
        );
    const terminal =
      !active && !pending && !observation?.awaitingCheckpoint && !observation?.awaitingAdmittedSend
        ? terminalExecution(snapshot, admitted ?? observation?.executionId)
        : undefined;
    const confirmed = terminal?.id === observation?.previousTerminalId ? undefined : terminal;
    const interaction = snapshot?.interactions.find((item) => item.state === 'pending');
    const preview: SessionLivePreview = {
      connectionStatus: this.state.status,
      current: Boolean(snapshot?.current),
      sessionTitle: snapshot?.session.title || start?.title || undefined,
      executionState:
        active?.state ??
        confirmed?.state ??
        (pending ? 'pending-confirm' : observation?.tracking ? 'running' : undefined),
      pendingInteraction: interaction && {
        id: interaction.id,
        title: interaction.title,
        kind: interaction.kind ?? 'decision',
      },
      ...(confirmed && snapshot
        ? {
            terminal: {
              id: confirmed.id,
              epoch: snapshot.historyEpoch,
              version: confirmed.history?.historyRevision ?? snapshot.session.historyVersion,
            },
          }
        : {}),
    };
    const cached = this.livePreviewCache.get(sessionId);
    if (cached && deepEqual(cached, preview)) return cached;
    this.livePreviewCache.set(sessionId, preview);
    return preview;
  }
  private publishTerminalPreview(sessionId: string) {
    if (!this.onTerminalPreview || this.state.status !== 'ready') return;
    const preview = this.getLiveSessionPreview(sessionId);
    if (preview?.current && preview.terminal) this.onTerminalPreview(sessionId, preview);
  }

  private removeObservation(sessionId: string) {
    this.publishTerminalPreview(sessionId);
    this.observations.delete(sessionId);
    if (this.livePreviewCache.has(sessionId)) this.getLiveSessionPreview(sessionId);
  }
  private track<T>(promise: Promise<T>): Promise<T> {
    this.work.add(promise);
    void promise.finally(() => this.work.delete(promise)).catch(() => undefined);
    return promise;
  }
  private assertActive() {
    if (this.stopped || this.lease.signal.aborted) throw new RemoteAgentError('CLOSED');
  }
  private onConnectionChanged() {
    const { reason: _previousReason, ...previousState } = this.state;
    const nextState: Record<string, unknown> = { ...previousState, ...this.lease.getSnapshot() };
    for (const capability of REMOTE_EXTENSION_CAPABILITIES) {
      delete this.extensionCapabilities[capability];
      delete nextState[capability];
    }
    this.state = nextState as RemoteSourceState;
    this.avatarsSupported = undefined;
    for (const [sessionId, observation] of this.observations) {
      this.stopObservation(observation);
      this.withdrawTargets(sessionId, observation);
    }
    clearTimeout(this.recoveryTimer);
    if (this.state.status === 'retired') this.actions.stop();
    for (const listener of this.stateListeners) listener();
    this.notifyLiveListeners();
    // The connection manager suspends background demand once the desktop stays
    // unreachable. Protection ends with it; foreground readiness resumes tracking.
    if (this.state.status === 'suspended' && !this.backgroundBlocked && this.hasPendingExecution())
      this.releaseBackgroundProtection();
    if (this.state.status === 'ready') {
      this.backgroundBlocked = false;
      this.reconcileCommandProtection();
      for (const [id, observation] of this.observations) this.startObservation(id, observation);
      void this.actions.recover();
      this.attachmentDrafts?.recover();
    }
  }
  private withdrawTargets(sessionId: string, observation: Observation) {
    if (!observation.snapshot) return;
    observation.snapshot = {
      ...observation.snapshot,
      current: false,
      sendTarget: undefined,
      executions: observation.snapshot.executions.map(
        ({ cancelTarget: _target, ...execution }) => execution,
      ),
      interactions: observation.snapshot.interactions.map(
        ({ respondTarget: _target, ...interaction }) => interaction,
      ),
    };
    for (const listener of observation.listeners) listener(observation.snapshot);
    this.notifyLiveListeners(sessionId);
  }
  private publishObservation(
    sessionId: string,
    observation: Observation,
    projection: AgentProjection,
    current: boolean,
  ) {
    if (observation.directSession && observation.directSession.base !== projection.session) {
      const base = observation.directSession.base;
      const onlyHistoryRevisionChanged =
        base !== undefined &&
        base.sessionId === projection.session.sessionId &&
        deepEqual({ ...base, historyRevision: '' }, { ...projection.session, historyRevision: '' });
      if (onlyHistoryRevisionChanged) {
        observation.directSession.base = projection.session;
      } else {
        observation.directSession = undefined;
      }
    }
    const storedApplied = withStoredSession(projection.session, observation.stored);
    let session: AgentSession;
    if (observation.directSession) {
      if (observation.directSession.cached?.input === storedApplied) {
        session = observation.directSession.cached.output;
      } else {
        session = overlaySessionMetadata(storedApplied, observation.directSession.session);
        observation.directSession.cached = { input: storedApplied, output: session };
      }
    } else {
      session = storedApplied;
    }
    const view = session === projection.session ? projection : { ...projection, session };
    const entry = this.cacheEntry(sessionId);
    this.readCache.setEpoch(entry, projection.cursor.streamEpoch);
    // Streamed batches keep the session object; rewriting it would re-project every history preview.
    if (this.readCache.get(entry, 'session') !== session)
      this.readCache.put(entry, entry.generation, 'session', session);
    observation.projection = projection;
    observation.snapshot = projectSnapshot(
      this.scope,
      view,
      current,
      this.issueResource,
      this.messageViews,
    );
    this.inferSessionCapabilities(observation.snapshot.session);
    if (
      current &&
      observation.awaitingAdmittedSend &&
      matchesAdmittedSend(
        observation.snapshot,
        observation.admittedExecutionId,
        observation.previousTerminalId,
      )
    ) {
      observation.awaitingAdmittedSend = false;
    }
    if (observation.awaitingAdmittedSend && observation.snapshot.sendTarget) {
      observation.snapshot = { ...observation.snapshot, sendTarget: undefined };
    }
    if (current && observation.reply)
      this.background?.replies.updateSessionTitle(
        sessionId,
        session.title,
        this.lease.connectionId,
      );
    this.updateExecution(sessionId, observation);
    if (this.observations.get(sessionId) === observation) this.publishTerminalPreview(sessionId);
    for (const listener of observation.listeners) listener(observation.snapshot);
    this.notifyLiveListeners(sessionId);
  }
  /**
   * A desktop CONFLICT proves this projection missed a session change: rebuild it from a checkpoint
   * and read the stored session summary, which admission checks even when the checkpoint is stale.
   */
  private async resync(sessionId: string) {
    this.assertActive();
    const observation = this.observations.get(sessionId);
    if (!observation || this.stopped || this.state.status !== 'ready') return;
    this.stopObservation(observation);
    this.withdrawTargets(sessionId, observation);
    this.startObservation(sessionId, observation, true);
    const { session } = await this.track(this.request('agent.sessions.get', { sessionId }));
    if (this.stopped || this.observations.get(sessionId) !== observation) return;
    observation.directSession = undefined;
    observation.stored = session;
    if (observation.projection && observation.snapshot?.current)
      this.publishObservation(sessionId, observation, observation.projection, true);
  }
  private async ready(signal: AbortSignal) {
    try {
      return await this.lease.ready(signal);
    } catch (error) {
      if (error instanceof DesktopUnreachableError)
        throw new RemoteAgentError('CONNECTION_LOST', true, error.message);
      throw error;
    }
  }
  private setExtensionCapability(capability: RemoteExtensionCapability, supported: boolean) {
    if (
      this.extensionCapabilities[capability] === supported &&
      this.state[capability] === supported
    ) {
      return;
    }
    this.extensionCapabilities[capability] = supported;
    this.state = { ...this.state, [capability]: supported };
    for (const listener of this.stateListeners) listener();
  }
  private inferSessionCapabilities(session: RemoteSessionView) {
    if (session.controls) this.setExtensionCapability('agentControls', true);
    if (
      session.pinned !== undefined ||
      session.completedAt !== undefined ||
      session.lastActivityAt !== undefined
    ) {
      this.setExtensionCapability('sessionManagement', true);
    }
    if (session.pendingInteractionCount !== undefined) {
      this.setExtensionCapability('attention', true);
    }
    if (session.followups) {
      this.setExtensionCapability('followups', true);
    }
  }
  private syncCapabilities(session: DesktopSession) {
    this.avatarsSupported = session.agentAvatarsVersion === 1;
    const preupload = session.agentAttachmentSelections === true;
    const attachments = preupload && session.agentUploadsVersion === 1;
    const sessionModelSelection = session.agentSessionModelSelection === true;
    if (
      this.state.attachments !== attachments ||
      this.state.preupload !== preupload ||
      this.state.sessionModelSelection !== sessionModelSelection
    ) {
      this.state = { ...this.state, attachments, preupload, sessionModelSelection };
      for (const listener of this.stateListeners) listener();
    }
  }
  private request = async <M extends DesktopAgentMethod>(
    method: M,
    params: DesktopParams<M>,
    caller?: AbortSignal,
  ): Promise<DesktopResult<M>> => {
    this.assertActive();
    caller?.throwIfAborted();
    const capability = getExtensionMethodCapability(method);
    if (capability && this.extensionCapabilities[capability] === false) {
      throw new RemoteAgentError('UPGRADE_REQUIRED');
    }
    const linked = caller ? linkAbortSignals([caller, this.lease.signal]) : undefined;
    const signal = linked?.signal ?? this.lease.signal;
    try {
      const session = await this.ready(signal);
      this.assertActive();
      signal.throwIfAborted();
      this.syncCapabilities(session);
      const negotiatedParams =
        method === 'agent.messages.list' && session.agentMessageSummariesVersion === 1
          ? { ...(params as Record<string, unknown>), partsMode: 'paged' as const }
          : params;
      const result = await this.call(session, method, negotiatedParams as DesktopParams<M>, signal);
      if (capability) this.setExtensionCapability(capability, true);
      return result;
    } finally {
      linked?.dispose();
    }
  };
  private baseRequest: AgentRequest = (method, params, signal) =>
    this.request(
      method,
      params as unknown as DesktopParams<typeof method>,
      signal,
    ) as unknown as Promise<AgentResult<typeof method>>;
  private async call<M extends DesktopAgentMethod>(
    session: DesktopSession,
    method: M,
    params: DesktopParams<M>,
    signal: AbortSignal,
  ) {
    this.assertActive();
    signal.throwIfAborted();
    try {
      const value = await this.track(raceAbort(session.request(method, params, signal), signal));
      // A subscribe reply can still supply the ID needed by a stopped observer's cleanup.
      if (method !== 'agent.sessions.subscribe') this.assertActive();
      signal.throwIfAborted();
      return value;
    } catch (error) {
      if (this.stopped || this.lease.signal.aborted || signal.aborted) throw error;
      // A lost reply is not a desktop verdict: the command stays uncertain and is recovered by receipt.
      if (error instanceof RemoteTransportError || error instanceof DesktopUnreachableError)
        throw new RemoteAgentError('CONNECTION_LOST', true, error.message);
      if (error instanceof RemoteFailureError) {
        if (
          error.reason === 'NOT_FOUND' &&
          (method === 'agent.sessions.get' || method === 'agent.messages.list') &&
          'sessionId' in params &&
          typeof params.sessionId === 'string'
        )
          this.readCache.remove(this.cacheEntry(params.sessionId));
        if (error.reason === 'UPGRADE_REQUIRED') {
          const additiveCapability = getAdditiveExtensionParamCapability(method, params);
          const capability = getExtensionMethodCapability(method) ?? additiveCapability;
          if (capability) this.setExtensionCapability(capability, false);
          if (
            !isOptInAgentExtensionMethod(method) &&
            !additiveCapability &&
            method !== 'agent.avatars.read' &&
            method !== 'agent.models.list' &&
            !(method === 'agent.sessions.create' && 'model' in params)
          ) {
            this.state = { ...this.state, reason: 'upgrade-required' };
            for (const listener of this.stateListeners) listener();
          }
        }
        if (error.reason === 'FORBIDDEN' || error.reason === 'GRANT_REVOKED')
          await this.connections.revoke(this.lease.connectionId, 'agent', this.lease.grantId);
        throw new RemoteAgentError(
          error.reason,
          error.failure.details?.retryable !== false &&
            ['RATE_LIMITED', 'TOKEN_EXPIRED', 'RESOURCE_EXHAUSTED'].includes(error.reason),
          error.message,
          method,
          error.failure.retryAfterMs,
        );
      }
      throw error;
    }
  }
  async listAgents(cursor: string | undefined, signal: AbortSignal) {
    const page = await this.request('agent.agents.list', { cursor }, signal);
    return projectAgentPage(page, this.avatarsSupported === true);
  }
  private applyUpdatedSession(sessionId: string, session: AgentSession) {
    const observation = this.observations.get(sessionId);
    if (observation) {
      observation.stored = session;
      observation.directSession = { base: observation.projection?.session, session };
      if (observation.projection) {
        this.publishObservation(
          sessionId,
          observation,
          observation.projection,
          Boolean(observation.snapshot?.current),
        );
      } else {
        const entry = this.cacheEntry(sessionId);
        this.readCache.put(entry, entry.generation, 'session', session);
      }
    } else {
      const entry = this.cacheEntry(sessionId);
      this.readCache.put(entry, entry.generation, 'session', session);
    }
    const projected = projectSession(session);
    this.inferSessionCapabilities(projected);
    return projected;
  }
  private executeDirectCommand<
    M extends Extract<
      DesktopAgentMethod,
      | 'agent.sessions.delete'
      | 'agent.sessions.restore'
      | 'agent.followups.enqueue'
      | 'agent.followups.steer'
      | 'agent.followups.edit'
      | 'agent.followups.reorder'
      | 'agent.followups.withdraw'
      | 'agent.followups.setPaused'
    >,
  >(method: M, params: Omit<DesktopParams<M>, 'commandId'>): Promise<CommandReceipt> {
    this.assertActive();
    return this.track(
      this.withPreparation(async () => {
        const commandId = randomUUID();
        const validateReceipt = (next: CommandReceipt): CommandReceipt => {
          if (next.commandId !== commandId || next.method !== method) {
            throw new RemoteAgentError(
              'PROTOCOL_ERROR',
              false,
              `Unexpected command receipt for ${method}`,
              method,
            );
          }
          return next;
        };
        let receipt = validateReceipt(
          await this.request(method, {
            ...params,
            commandId,
          } as DesktopParams<M>),
        );
        if (receipt.status === 'accepted') {
          const timeout = new AbortController();
          const timer = setTimeout(() => timeout.abort(), DIRECT_COMMAND_TIMEOUT_MS);
          const linked = linkAbortSignals([this.lease.signal, timeout.signal]);
          const deadline = Date.now() + DIRECT_COMMAND_TIMEOUT_MS;
          let attempt = 0;
          try {
            while (receipt.status === 'accepted') {
              this.assertActive();
              const remaining = deadline - Date.now();
              if (remaining <= 0 || timeout.signal.aborted) {
                throw new RemoteAgentError(
                  'COMMAND_TIMEOUT',
                  true,
                  `Command ${method} did not settle before timeout`,
                  method,
                );
              }
              const delay = Math.min(
                remaining,
                DIRECT_COMMAND_POLL_DELAYS_MS[
                  Math.min(attempt, DIRECT_COMMAND_POLL_DELAYS_MS.length - 1)
                ]!,
              );
              attempt += 1;
              await sleepWithAbort(delay, linked.signal);
              this.assertActive();
              if (timeout.signal.aborted) {
                throw new RemoteAgentError(
                  'COMMAND_TIMEOUT',
                  true,
                  `Command ${method} did not settle before timeout`,
                  method,
                );
              }
              try {
                receipt = validateReceipt(
                  await this.request('agent.commands.get', { commandId }, linked.signal),
                );
              } catch (error) {
                if (timeout.signal.aborted && !this.stopped && !this.lease.signal.aborted) {
                  throw new RemoteAgentError(
                    'COMMAND_TIMEOUT',
                    true,
                    `Command ${method} did not settle before timeout`,
                    method,
                  );
                }
                throw error;
              }
            }
          } finally {
            clearTimeout(timer);
            linked.dispose();
          }
        }
        if (receipt.status === 'rejected' || receipt.status === 'interrupted') {
          throw new RemoteAgentError(
            receipt.error?.reason ??
              (receipt.status === 'interrupted' ? 'COMMAND_INTERRUPTED' : 'CONFLICT'),
            false,
            receipt.error?.message,
            method,
          );
        }
        return receipt;
      }),
    );
  }
  async getAgent(agentId: string, sessionId: string | undefined, signal: AbortSignal) {
    const { agent } = await this.request(
      'agent.agents.get',
      { agentId, ...(sessionId ? { sessionId } : {}) },
      signal,
    );
    return projectAgentDetail(agent, this.avatarsSupported === true);
  }
  async updateAgentControls(patch: RemoteAgentControlsPatch) {
    const { agent } = await this.request('agent.agents.updateControls', patch);
    return projectAgentDetail(agent, this.avatarsSupported === true);
  }
  async setSessionModel(sessionId: string, model: RemoteModelSelection | null) {
    const { session } = await this.request('agent.sessions.setModel', { sessionId, model });
    return this.applyUpdatedSession(sessionId, session);
  }
  async setSessionEffort(input: {
    sessionId: string;
    controlId: string;
    value: string;
    modelId?: string;
  }) {
    const { session } = await this.request('agent.sessions.setEffort', input);
    return this.applyUpdatedSession(input.sessionId, session);
  }
  async setSessionConfigOption(input: {
    sessionId: string;
    configId: string;
    value: string | boolean;
    confirmedRisk?: boolean;
  }) {
    const { session } = await this.request('agent.sessions.setConfigOption', input);
    return this.applyUpdatedSession(input.sessionId, session);
  }
  async prepareSessionControls(sessionId: string, signal?: AbortSignal) {
    const { session } = await this.request('agent.sessions.prepareControls', { sessionId }, signal);
    return this.applyUpdatedSession(sessionId, session);
  }
  peekAvatarUri(digest: string) {
    if (this.stopped || this.lease.signal.aborted || this.avatarsSupported === false) {
      return undefined;
    }
    if (this.state.status === 'ready' && this.avatarsSupported !== true) {
      return undefined;
    }
    return peekCachedRemoteAvatarUri(digest);
  }
  async readAvatar(digest: string, caller?: AbortSignal): Promise<string | undefined> {
    const linked = caller ? linkAbortSignals([caller, this.lease.signal]) : undefined;
    const signal = linked?.signal ?? this.lease.signal;
    try {
      this.assertActive();
      signal.throwIfAborted();
      if (this.avatarsSupported === false) return undefined;
      if (this.avatarsSupported === undefined && this.state.status === 'ready') {
        const session = await this.ready(signal);
        this.assertActive();
        signal.throwIfAborted();
        this.avatarsSupported = session.agentAvatarsVersion === 1;
        if (session.agentAvatarsVersion !== 1) return undefined;
      }
      return await this.reads.share(JSON.stringify(['avatar', digest]), signal, (sharedSignal) =>
        resolveRemoteAvatarUri(
          digest,
          async (digest) => {
            this.assertActive();
            sharedSignal.throwIfAborted();
            const session = await this.ready(sharedSignal);
            this.assertActive();
            sharedSignal.throwIfAborted();
            this.avatarsSupported = session.agentAvatarsVersion === 1;
            if (session.agentAvatarsVersion !== 1) return undefined;
            return this.reads.run(sharedSignal, async () => {
              this.assertActive();
              sharedSignal.throwIfAborted();
              return this.call(session, 'agent.avatars.read', { digest }, sharedSignal);
            });
          },
          sharedSignal,
          { dedupe: false },
        ),
      );
    } catch {
      return undefined;
    } finally {
      linked?.dispose();
    }
  }
  async listModels(
    agentId: string,
    search: string,
    cursor: string | undefined,
    signal: AbortSignal,
  ) {
    const page = await this.request('agent.models.list', { agentId, search, cursor }, signal);
    return { items: page.items.map(projectModelOption), next: page.nextCursor ?? undefined };
  }
  async listWorkspaces(agentId: string, cursor: string | undefined, signal: AbortSignal) {
    const page = await this.request('agent.workspaces.list', { agentId, cursor }, signal);
    return {
      items: page.items.map((item) => ({ id: item.workspaceId, name: item.name })),
      systemWorkspace: page.systemWorkspace === true,
      next: page.nextCursor ?? undefined,
    };
  }
  async listSessions(
    agentId: string | undefined,
    cursor: string | undefined,
    signal: AbortSignal,
    options?: RemoteSessionListOptions,
  ) {
    const usesExtendedFilters = Boolean(options?.search || options?.inTrash);
    if (usesExtendedFilters && this.extensionCapabilities.sessionManagement === false) {
      throw new RemoteAgentError('UPGRADE_REQUIRED');
    }
    const page = await this.request(
      'agent.sessions.list',
      {
        agentId,
        cursor,
        ...(options?.search ? { search: options.search } : {}),
        ...(options?.inTrash ? { inTrash: true } : {}),
      },
      signal,
    );
    const items = page.items.map(projectSession);
    if (usesExtendedFilters) this.setExtensionCapability('sessionManagement', true);
    for (const item of items) this.inferSessionCapabilities(item);
    return { items, next: page.nextCursor ?? undefined };
  }
  async listAttention(
    input: { agentId?: string; kinds?: readonly RemoteAttentionKind[]; cursor?: string },
    signal: AbortSignal,
  ) {
    const page = await this.request(
      'agent.attention.list',
      {
        ...(input.agentId ? { agentId: input.agentId } : {}),
        ...(input.kinds?.length ? { kinds: [...input.kinds] } : {}),
        ...(input.cursor ? { cursor: input.cursor } : {}),
      },
      signal,
    );
    return {
      items: page.items.map(projectAttentionItem),
      next: page.nextCursor ?? undefined,
      catalogEpoch: page.catalogEpoch,
      catalogRevision: page.catalogRevision,
      attentionRevision: page.attentionRevision,
      ...(page.summary ? { summary: page.summary } : {}),
    };
  }
  async syncCatalog(
    input: { catalogEpoch?: string; sinceRevision?: string; agentId?: string },
    signal: AbortSignal,
  ) {
    const result = await this.request(
      'agent.catalog.sync',
      {
        ...(input.catalogEpoch ? { catalogEpoch: input.catalogEpoch } : {}),
        ...(input.sinceRevision ? { sinceRevision: input.sinceRevision } : {}),
        ...(input.agentId ? { agentId: input.agentId } : {}),
      },
      signal,
    );
    return {
      catalogEpoch: result.catalogEpoch,
      catalogRevision: result.catalogRevision,
      attentionRevision: result.attentionRevision,
      changed: result.changed,
      domains: result.domains,
      pendingInteractionCount: result.pendingInteractionCount,
      activeExecutionCount: result.activeExecutionCount,
      ...(result.changedSessionIds ? { changedSessionIds: result.changedSessionIds } : {}),
      ...(result.truncated ? { truncated: true } : {}),
    };
  }
  async updateSession(patch: RemoteSessionUpdatePatch) {
    const { session } = await this.request('agent.sessions.update', patch);
    return this.applyUpdatedSession(patch.sessionId, session);
  }
  async deleteSession(sessionId: string) {
    await this.executeDirectCommand('agent.sessions.delete', { sessionId });
    this.readCache.remove(this.cacheEntry(sessionId));
  }
  async restoreSession(sessionId: string) {
    await this.executeDirectCommand('agent.sessions.restore', { sessionId });
  }
  async setSessionWorkspace(sessionId: string, workspace: RemoteWorkspaceSelection) {
    const { session } = await this.request('agent.sessions.setWorkspace', {
      sessionId,
      workspace,
    });
    return this.applyUpdatedSession(sessionId, session);
  }
  async listFollowups(sessionId: string, cursor: string | undefined, signal: AbortSignal) {
    const page = await this.request('agent.followups.list', { sessionId, cursor }, signal);
    return {
      items: page.items.map(projectFollowupItem),
      next: page.nextCursor ?? undefined,
      queueRevision: page.queueRevision,
      paused: page.paused,
      persistence: page.persistence,
      canPause: page.canPause,
      canSteer: page.canSteer,
    };
  }
  enqueueFollowup(input: RemoteFollowupEnqueueInput) {
    this.assertActive();
    return this.track(
      this.withPreparation(async () => {
        let prepared: Awaited<ReturnType<RemoteAttachmentDrafts['prepare']>> | undefined;
        if (input.attachments?.length) {
          if (this.extensionCapabilities.followups === false) {
            throw new RemoteAgentError('UPGRADE_REQUIRED');
          }
          if (!this.state.preupload || !this.attachmentDrafts) {
            throw new RemoteAgentError(
              'ATTACHMENTS_UNSUPPORTED',
              false,
              'Desktop does not support attachment uploads for queued follow-ups',
              'agent.followups.enqueue',
            );
          }
          prepared = await this.attachmentDrafts.prepare(
            `session:${input.sessionId}`,
            { sessionId: input.sessionId },
            input.attachments,
          );
        }
        try {
          await this.executeDirectCommand('agent.followups.enqueue', {
            sessionId: input.sessionId,
            text: input.text,
            ...(prepared
              ? { attachments: prepared.uploaded, selectionId: prepared.selectionId }
              : {}),
            ...(input.mode ? { mode: input.mode } : {}),
            ...(input.expectedExecutionId
              ? { expectedExecutionId: input.expectedExecutionId }
              : {}),
          });
        } finally {
          if (prepared && !this.stopped && !this.lease.signal.aborted) {
            this.attachmentDrafts?.submitted(prepared.selectionId);
          }
        }
      }),
    );
  }
  async steerFollowup(input: {
    sessionId: string;
    followupId: string;
    expectedRevision: string;
    expectedExecutionId: string;
  }) {
    await this.executeDirectCommand('agent.followups.steer', input);
  }
  async editFollowup(input: RemoteFollowupEditInput) {
    await this.executeDirectCommand('agent.followups.edit', {
      sessionId: input.sessionId,
      followupId: input.followupId,
      expectedRevision: input.expectedRevision,
      text: input.text,
      ...(input.retainAttachmentIds ? { retainAttachmentIds: [...input.retainAttachmentIds] } : {}),
    });
  }
  async reorderFollowups(input: {
    sessionId: string;
    expectedOrder: readonly string[];
    order: readonly string[];
  }) {
    await this.executeDirectCommand('agent.followups.reorder', {
      sessionId: input.sessionId,
      expectedOrder: [...input.expectedOrder],
      order: [...input.order],
    });
  }
  async withdrawFollowup(input: {
    sessionId: string;
    followupId: string;
    expectedRevision?: string;
  }) {
    await this.executeDirectCommand('agent.followups.withdraw', input);
  }
  async setFollowupsPaused(input: {
    sessionId: string;
    paused: boolean;
    expectedQueueRevision?: string;
  }) {
    await this.executeDirectCommand('agent.followups.setPaused', input);
  }
  private cacheEntry(sessionId: string) {
    return this.readCache.entry(
      this.lease.connectionId,
      this.lease.scope,
      this.lease.grantId,
      sessionId,
    );
  }
  peekSession(sessionId: string) {
    this.assertActive();
    const entry = this.readCache.find(this.lease.scope, sessionId);
    const preview = entry && this.readCache.preview(entry);
    if (!preview) return;
    return {
      epoch: entry?.epoch,
      session: projectSession(preview.session),
      ...(preview.window
        ? {
            history: {
              items: preview.window.rows.map(({ message, parts }) =>
                projectMessage(sessionId, message, parts, this.issueResource),
              ),
              version: preview.window.version,
              readAt: preview.window.readAt,
              hasOlderMessages: preview.window.hasOlderMessages,
              complete: preview.window.complete,
            },
          }
        : {}),
    };
  }
  subscribeReads(sessionId: string, listener: () => void) {
    return this.readCache.subscribe(this.lease.scope, sessionId, listener);
  }
  async readSession(sessionId: string, signal: AbortSignal) {
    return this.reads.share(JSON.stringify(['session', sessionId]), signal, async (signal) => {
      const entry = this.cacheEntry(sessionId);
      const generation = entry.generation;
      const result = await this.request('agent.sessions.get', { sessionId }, signal);
      this.readCache.put(entry, generation, 'session', result.session);
      const projected = projectSession(result.session);
      this.inferSessionCapabilities(projected);
      return projected;
    });
  }
  private historyRequest: AgentRequest = (method, params, signal = this.lease.signal) =>
    this.reads.run(signal, () => this.baseRequest(method, params, signal));
  private content(sessionId: string, ref: ContentRef, signal: AbortSignal): Promise<Uint8Array> {
    const entry = this.cacheEntry(sessionId);
    const generation = entry.generation;
    const key = JSON.stringify([
      'content',
      ref.contentId,
      ref.revision,
      ref.sha256,
      ref.byteLength,
    ]);
    const cached = this.readCache.get<Uint8Array>(entry, key);
    if (cached) return Promise.resolve(cached);
    return this.reads.share(
      JSON.stringify([sessionId, generation, key]),
      signal,
      async (signal) => {
        const bytes = await readContent(this.historyRequest, sessionId, ref, signal);
        this.readCache.put(entry, generation, key, bytes);
        return bytes;
      },
    );
  }
  private readContentWithRetry(
    sessionId: string,
    ref: ContentRef,
    signal: AbortSignal,
  ): Promise<Uint8Array> {
    return readContentWithRetry(() => this.content(sessionId, ref, signal), signal);
  }
  private messageParts(sessionId: string, message: AgentMessageListItem, signal: AbortSignal) {
    const entry = this.cacheEntry(sessionId);
    const generation = entry.generation;
    const key = this.readCache.partsKey(message);
    const cached = this.readCache.get<AgentPart[]>(entry, key);
    if (cached) return Promise.resolve(cached);
    return this.reads.share(
      JSON.stringify([sessionId, generation, key]),
      signal,
      async (signal) => {
        const parts: AgentPart[] = [];
        let materialized = true;
        let next: string | undefined;
        const visited = new Set<string>();
        do {
          const page = await this.historyRequest(
            'agent.parts.list',
            {
              sessionId,
              messageId: message.messageId,
              messageRevision: message.revision,
              cursor: next,
            },
            signal,
          );
          parts.push(
            ...(await Promise.all(
              page.items.map(async (part): Promise<AgentPart> => {
                if (!(
                  (part.kind === 'text' || part.kind === 'reasoning' || isPresentationData(part)) &&
                  'content' in part &&
                  'ref' in part.content
                ))
                  return part;
                try {
                  return {
                    ...part,
                    content: {
                      text: decodeContent(
                        await this.readContentWithRetry(sessionId, part.content.ref, signal),
                      ),
                    },
                  };
                } catch (error) {
                  if (
                    error instanceof RemoteAgentError &&
                    (error.code === 'RESOURCE_UNAVAILABLE' || error.code === 'NOT_FOUND')
                  ) {
                    materialized = false;
                    return part;
                  }
                  throw error;
                }
              }),
            )),
          );
          next = page.nextCursor ?? undefined;
          if (next && visited.has(next)) throw new RemoteAgentError('PROTOCOL_ERROR');
          if (next) visited.add(next);
        } while (next);
        if (materialized) this.readCache.put(entry, generation, key, parts);
        return parts;
      },
    );
  }

  history(sessionId: string, version: string, cursor: string | undefined, signal: AbortSignal) {
    return this.reads.share(
      JSON.stringify(['history', sessionId, version, cursor]),
      signal,
      (signal) => this.readHistory(sessionId, version, cursor, signal),
    );
  }
  private listHistoryPage(
    sessionId: string,
    version: string,
    cursor: string | undefined,
    signal: AbortSignal,
  ) {
    return this.reads.share(
      JSON.stringify(['history-index', sessionId, version, cursor]),
      signal,
      (signal) =>
        this.historyRequest(
          'agent.messages.list',
          { sessionId, historyRevision: version, cursor },
          signal,
        ),
    );
  }

  async historyIndex(
    sessionId: string,
    version: string,
    cursor: string | undefined,
    signal: AbortSignal,
    includeTurnPreviews = false,
  ) {
    const entry = this.cacheEntry(sessionId);
    // Directory reads are fenced by stream epoch/session invalidation rather than the window's
    // monotonic `historyVersion` counter so directory and transcript reads never evict each other.
    const epochGeneration = entry.epochGeneration;
    const page = await this.listHistoryPage(sessionId, version, cursor, signal);
    const items = await Promise.all(
      page.items.map(async (message): Promise<RemoteHistoryIndexItem> => {
        const item = { id: message.messageId, role: message.role };
        if (!includeTurnPreviews || message.role !== 'user') return item;
        const parts = await this.messageParts(sessionId, message, signal);
        let scheduledTask: RemoteHistoryIndexItem['scheduledTask'];
        for (const part of parts) {
          if (part.kind === 'text' && 'text' in part.content && part.content.text.trim()) {
            return { ...item, preview: formatConversationTurnPreview(part.content.text) };
          }
          if (!scheduledTask) {
            const presentation = readPresentationPart(part);
            if (presentation?.type === 'data-scheduled-run-report') {
              scheduledTask = { name: presentation.data.taskName };
            }
          }
        }
        return scheduledTask ? { ...item, scheduledTask } : item;
      }),
    );
    signal.throwIfAborted();
    if (entry.invalidated || entry.epochGeneration !== epochGeneration)
      throw new RemoteAgentError('REVISION_EXPIRED');
    const userTurnCount = userTurnCountSchema.safeParse(page.userTurnCount);
    return {
      items,
      next: page.nextCursor ?? undefined,
      ...(userTurnCount.success ? { userTurnCount: userTurnCount.data } : {}),
    };
  }

  private async readHistory(
    sessionId: string,
    version: string,
    cursor: string | undefined,
    signal: AbortSignal,
  ) {
    const entry = this.cacheEntry(sessionId);
    if (!this.readCache.beginHistory(entry, version))
      throw new RemoteAgentError('REVISION_EXPIRED');
    const generation = entry.generation;
    const page = await this.listHistoryPage(sessionId, version, cursor, signal);
    const window = {
      messages: page.items,
      version,
      readAt: Date.now(),
      hasOlderMessages: !!page.nextCursor,
    };
    // Cold history can reveal completed rows while slower bodies are still loading.
    // A warm window remains intact until its replacement is fully validated.
    if (!cursor && !this.readCache.get(entry, 'window'))
      this.readCache.put(entry, generation, 'window', window);
    const items = await Promise.all(
      page.items.map(async (message) =>
        projectMessage(
          sessionId,
          message,
          await this.messageParts(sessionId, message, signal),
          this.issueResource,
        ),
      ),
    );
    signal.throwIfAborted();
    if (entry.invalidated || entry.generation !== generation)
      throw new RemoteAgentError('REVISION_EXPIRED');
    if (!cursor) this.readCache.put(entry, generation, 'window', window);
    return { items, next: page.nextCursor ?? undefined };
  }
  private issueResource = (sessionId: string, value: RemoteResourceDescriptor): string => {
    // Hashing a part serializes its whole payload; an unchanged part object keeps its id.
    const part = value.kind === 'part' ? value.part : undefined;
    const issued = part && this.partResources.get(part);
    const id =
      issued?.sessionId === sessionId
        ? issued.id
        : `${this.scope}:resource:${integrity.sha256(new TextEncoder().encode(JSON.stringify({ scope: this.scope, sessionId, value })))}`;
    if (part && issued?.id !== id) this.partResources.set(part, { sessionId, id });
    if (!this.resources.has(id)) {
      this.resources.set(id, { sessionId, value });
      // Old live-input revisions may expire; no payload is copied into frontend query keys.
      if (this.resources.size > 2048) this.resources.delete(this.resources.keys().next().value!);
    }
    return id;
  };
  async readResource(ref: string, signal: AbortSignal): Promise<RemoteResourceValue> {
    this.assertActive();
    signal.throwIfAborted();
    const resource = this.resources.get(ref);
    if (!resource) throw new RemoteAgentError('RESOURCE_UNAVAILABLE');
    const { value, sessionId } = resource;
    if (value.kind === 'interaction') {
      const { interaction } = await this.request(
        'agent.interactions.get',
        { sessionId, interactionId: value.id },
        signal,
      );
      if (interaction.revision !== value.revision || interaction.inputDigest !== value.inputDigest)
        throw new RemoteAgentError('REVISION_EXPIRED');
      const { form } = interaction;
      if (form) {
        let definition: unknown = form;
        if (!('version' in form)) {
          const json = safeParseJson(
            decodeContent(await this.content(sessionId, form.ref, signal)),
          );
          if (!json.ok) throw new RemoteAgentError('PROTOCOL_ERROR');
          definition = json.value;
        }
        const parsed = interactionFormSchema.safeParse(definition);
        if (!parsed.success) throw new RemoteAgentError('PROTOCOL_ERROR');
        return { kind: 'interaction-form', form: parsed.data };
      }
      const text =
        'text' in interaction.input
          ? interaction.input.text
          : decodeContent(await this.content(sessionId, interaction.input.ref, signal));
      if (integrity.sha256(new TextEncoder().encode(text)) !== interaction.inputDigest)
        throw new RemoteAgentError('PROTOCOL_ERROR');
      const json = safeParseJson(text);
      if (!json.ok) throw new RemoteAgentError('PROTOCOL_ERROR');
      if (interaction.kind === 'question') {
        const parsed = questionInputSchema.safeParse(json.value);
        if (!parsed.success) throw new RemoteAgentError('PROTOCOL_ERROR');
        return {
          kind: 'question',
          questions: parsed.data.questions.map((question) => ({
            question: question.question,
            header: question.header,
            options: question.options,
            multiple: question.multiSelect ?? false,
          })),
        };
      }
      return { kind: 'json', value: json.value as JsonValue };
    }
    const part = value.part;
    if (part.kind === 'data' && part.name === 'file') {
      const text =
        'text' in part.content
          ? part.content.text
          : decodeContent(await this.content(sessionId, part.content.ref, signal));
      const json = safeParseJson(text);
      if (!json.ok) throw new RemoteAgentError('PROTOCOL_ERROR');
      const parsed = z
        .object({ filename: z.string().nullable().optional(), mediaType: z.string().optional() })
        .safeParse(json.value);
      if (!parsed.success) throw new RemoteAgentError('PROTOCOL_ERROR');
      const { filename, mediaType } = parsed.data;
      return { kind: 'metadata', name: filename || 'file', mediaType };
    }
    if (part.kind === 'file') {
      const linked = linkAbortSignals([signal, this.lease.signal]);
      try {
        return {
          kind: 'file',
          uri: await this.downloadAttachment(
            this.lease.scope,
            this.historyRequest,
            sessionId,
            part.ref,
            part.name,
            linked.signal,
          ),
          name: part.name,
          mediaType: part.ref.mediaType,
          byteLength: part.ref.byteLength,
        };
      } finally {
        linked.dispose();
      }
    }
    const text =
      'text' in part.content
        ? part.content.text
        : decodeContent(await this.content(sessionId, part.content.ref, signal));
    if (
      !('text' in part.content) &&
      (part.kind === 'text' || part.kind === 'reasoning' || isPresentationData(part))
    )
      this.observations.get(sessionId)?.subscription?.sync.refreshContent();
    return { kind: 'text', text };
  }
  observe(sessionId: string, listener: (value: RemoteSessionSnapshot) => void) {
    this.assertActive();
    let observation = this.observations.get(sessionId);
    if (!observation) {
      observation = { listeners: new Set() };
      this.observations.set(sessionId, observation);
    }
    const retained = observation;
    const releaseCache = this.readCache.retain(this.cacheEntry(sessionId));
    retained.listeners.add(listener);
    if (retained.snapshot) listener(retained.snapshot);
    this.startObservation(sessionId, retained);
    return () => {
      releaseCache();
      retained.listeners.delete(listener);
      if (!retained.listeners.size && !retained.tracking) {
        this.stopObservation(retained);
        if (this.observations.get(sessionId) === retained) {
          if (this.liveListeners.has(sessionId)) this.withdrawTargets(sessionId, retained);
          else this.removeObservation(sessionId);
        }
      }
    };
  }
  private trackExecution(sessionId: string): Observation {
    let observation = this.observations.get(sessionId);
    if (!observation) {
      observation = { listeners: new Set() };
      this.observations.set(sessionId, observation);
    }
    observation.tracking = true;
    observation.awaitingCheckpoint = true;
    if (!observation.reply && this.background && !this.backgroundBlocked) {
      observation.reply = this.background.replies.startTurn({
        connectionId: this.lease.connectionId,
        agentId: observation.snapshot?.session.agentId ?? '',
        agentName: '',
        sessionId,
        sessionTitle: observation.snapshot?.session.title ?? '',
        onInterrupt: () => {
          this.backgroundBlocked = true;
          // The desktop still owns execution. Retire only the phone's surface, without a terminal card.
          this.clearReply(observation!);
          this.publishExecution();
        },
      });
    }
    this.publishExecution();
    return observation;
  }

  private updateExecution(sessionId: string, observation: Observation): void {
    const snapshot = observation.snapshot;
    if (!snapshot?.current) return;
    const active = activeExecution(snapshot);
    const admitted = observation.tracking ? observation.admittedExecutionId : undefined;
    const execution = !admitted || active?.id === admitted ? active : undefined;
    if (execution) {
      if (!observation.tracking) observation.admittedExecutionId = undefined;
      if (observation.executionId && observation.executionId !== execution.id) {
        this.clearReply(observation, 'completed');
      }
      if (!observation.tracking || (!observation.reply && !this.backgroundBlocked))
        this.trackExecution(sessionId);
      observation.awaitingCheckpoint = false;
      observation.awaitingAdmittedSend = false;
      observation.executionId = execution.id;
      const message = snapshot.messages.find((message) => message.id === execution.messageId);
      const pending = snapshot.interactions.find((interaction) => interaction.state === 'pending');
      const tool = message?.parts.find(
        (part) => part.kind === 'tool' && ['streaming', 'input-ready'].includes(part.state),
      );
      const text = message?.parts
        .flatMap((part) => (part.kind === 'text' ? [part.text] : []))
        .join('\n');
      const phase =
        pending?.kind === 'question'
          ? 'awaiting-answer'
          : pending || execution.state === 'awaiting-approval'
            ? 'awaiting-approval'
            : tool
              ? 'using-tool'
              : text
                ? 'responding'
                : 'thinking';
      this.updateBackgroundInteraction(observation, pending);
      const detail =
        this.background?.translate(
          execution.state === 'finalizing'
            ? 'remoteAgent.finalizing'
            : pending?.kind === 'question'
              ? 'chat.question.waiting'
              : `chat.backgroundReply.${phase === 'awaiting-approval' ? 'awaitingApproval' : phase === 'using-tool' ? 'tool.generic' : phase}`,
        ) ?? '';
      observation.reply?.updateContent({
        ...(pending ? { attentionId: pending.id } : {}),
        phase,
        detail,
        ...(text ? { preview: text.slice(-160) } : {}),
      });
      this.publishExecution();
    } else if (
      observation.tracking &&
      !observation.awaitingCheckpoint &&
      !observation.awaitingAdmittedSend &&
      !observation.pendingSubmission
    ) {
      const executionId = admitted ?? observation.executionId;
      // A checkpoint may still contain the prior turn while the admitted run is arriving.
      const terminal = terminalExecution(snapshot, executionId);
      if (executionId && !terminal) {
        const desktopIdleWithoutJournal = this.isDesktopIdleWithoutJournal(observation, snapshot);
        if (active || observation.executionId || desktopIdleWithoutJournal)
          this.endTracking(sessionId, observation, undefined, executionId);
        return;
      }
      if (
        !executionId &&
        observation.previousTerminalId === terminal?.id &&
        observation.previousTerminalId !== undefined
      )
        return;
      this.endTracking(
        sessionId,
        observation,
        terminal?.state === 'cancelled'
          ? 'cancelled'
          : terminal?.state === 'failed' ||
              terminal?.state === 'interrupted' ||
              terminal?.persistenceFailure
            ? 'failed'
            : 'completed',
        terminal?.id ?? executionId,
      );
    }
  }

  private updateBackgroundInteraction(
    observation: Observation,
    pending: RemoteSessionSnapshot['interactions'][number] | undefined,
  ): void {
    const key =
      pending?.respondTarget && !pending.hasForm
        ? JSON.stringify([observation.executionId, pending.id, pending.input])
        : undefined;
    if (key === observation.backgroundInteractionKey) return;
    observation.backgroundInteractionKey = key;
    observation.reply?.setInteraction(undefined);
    if (!pending || !key) return;
    const currentTarget = () => {
      const current = observation.snapshot?.interactions.find(
        (item) =>
          item.id === pending.id && item.state === 'pending' && item.input === pending.input,
      );
      if (
        !observation.snapshot?.current ||
        !current?.respondTarget ||
        observation.backgroundInteractionKey !== key
      )
        throw new RemoteAgentError('REVISION_EXPIRED');
      return current.respondTarget;
    };
    if (pending.kind !== 'question') {
      observation.reply?.setInteraction({
        kind: 'approval',
        id: pending.id,
        title: pending.title,
        respond: async (decision) => {
          const result = await this.respond(currentTarget(), { kind: decision });
          if (result.status === 'rejected' || result.status === 'interrupted')
            throw new RemoteAgentError(result.error ?? 'COMMAND_INTERRUPTED');
        },
      });
      return;
    }
    void this.readResource(pending.input, new AbortController().signal)
      .then((value) => {
        if (
          observation.backgroundInteractionKey !== key ||
          !observation.snapshot?.current ||
          value.kind !== 'question' ||
          value.questions.length !== 1
        )
          return;
        const [question] = value.questions;
        if (!question || question.multiple) return;
        observation.reply?.setInteraction({
          kind: 'question',
          id: pending.id,
          question: {
            questions: [
              {
                id: 'question',
                question: question.question,
                selection: 'single',
                options: question.options.map((option, index) => ({
                  id: String(index),
                  label: option.label,
                })),
              },
            ],
          },
          respond: async ({ answers }) => {
            const answer = answers[0]!;
            const selected = answer.selectedOptionIds.map(
              (id) => question.options[Number(id)]!.label,
            );
            const result = await this.respond(currentTarget(), {
              kind: 'answer',
              answers: {
                [question.question]: [...selected, ...(answer.text ? [answer.text] : [])].join(
                  ', ',
                ),
              },
            });
            if (result.status === 'rejected' || result.status === 'interrupted')
              throw new RemoteAgentError(result.error ?? 'COMMAND_INTERRUPTED');
          },
        });
      })
      .catch(() => {
        /* An unreadable or expired interaction retains the in-app recovery path. */
      });
  }

  /** A send the desktop never admitted must not settle as the previous turn's outcome. */
  private settleUnadmittedSend(sessionId: string, observation: Observation): void {
    observation.awaitingCheckpoint = false;
    observation.awaitingAdmittedSend = false;
    observation.admittedExecutionId = undefined;
    observation.admittedEpoch = undefined;
    observation.previousTerminalId = undefined;
    if (observation.tracking && !observation.executionId && !observation.pendingSubmission)
      this.endTracking(sessionId, observation, 'failed');
    else this.updateExecution(sessionId, observation);
  }

  private endTracking(
    sessionId: string,
    observation: Observation,
    outcome?: 'completed' | 'failed' | 'cancelled',
    settledExecutionId?: string,
  ): void {
    this.clearReply(observation, outcome);
    if (settledExecutionId) observation.lastSettledExecutionId = settledExecutionId;
    observation.tracking = false;
    observation.awaitingCheckpoint = false;
    observation.awaitingAdmittedSend = false;
    observation.admittedEpoch = undefined;
    observation.executionId = undefined;
    observation.previousTerminalId = undefined;
    this.publishExecution();
    if (!observation.listeners.size) {
      this.stopObservation(observation);
      if (this.observations.get(sessionId) === observation && !this.liveListeners.has(sessionId))
        this.removeObservation(sessionId);
    }
  }

  private async withPreparation<T>(work: () => Promise<T>): Promise<T> {
    this.preparing++;
    const lease = this.background?.keepAlive.acquire('remote.chat.preparation', () => {
      this.backgroundBlocked = true;
      this.publishExecution();
    });
    this.publishExecution();
    try {
      return await work();
    } finally {
      this.preparing--;
      lease?.release();
      this.publishExecution();
    }
  }

  private isDesktopIdleWithoutJournal(
    observation: Observation,
    snapshot: RemoteSessionSnapshot,
  ): boolean {
    const session = observation.projection?.session;
    if (!session?.idleRevision || session.activeExecutionId) return false;
    const currentEpoch = observation.projection?.cursor.streamEpoch;
    return (
      snapshot.executions.length === 0 ||
      (observation.admittedEpoch !== undefined &&
        currentEpoch !== undefined &&
        currentEpoch !== observation.admittedEpoch)
    );
  }

  private refreshExecutionCheckpoint(
    sessionId: string,
    executionId?: string,
    recovered = false,
  ): void {
    const existing = this.observations.get(sessionId);
    if (executionId && existing?.lastSettledExecutionId === executionId) return;
    const observation = this.trackExecution(sessionId);
    observation.admittedExecutionId = executionId;
    if (!recovered) observation.admittedEpoch = observation.projection?.cursor.streamEpoch;
    if (
      this.state.status === 'ready' &&
      observation.subscription &&
      observation.snapshot?.current
    ) {
      observation.awaitingCheckpoint = false;
      if (
        matchesAdmittedSend(observation.snapshot, executionId, observation.previousTerminalId) ||
        (recovered && this.isDesktopIdleWithoutJournal(observation, observation.snapshot))
      ) {
        observation.awaitingAdmittedSend = false;
        this.updateExecution(sessionId, observation);
      } else {
        observation.awaitingAdmittedSend = true;
        if (observation.snapshot.sendTarget) {
          observation.snapshot = { ...observation.snapshot, sendTarget: undefined };
          for (const listener of observation.listeners) listener(observation.snapshot);
        }
      }
      this.notifyLiveListeners(sessionId);
      return;
    }
    this.stopObservation(observation);
    this.withdrawTargets(sessionId, observation);
    this.startObservation(sessionId, observation);
    if (!observation.snapshot) this.notifyLiveListeners(sessionId);
  }

  private startObservation(sessionId: string, observation: Observation, forceCheckpoint = false) {
    if (
      this.stopped ||
      observation.subscription ||
      this.state.status !== 'ready' ||
      (!observation.tracking && !observation.listeners.size)
    )
      return;
    this.track(
      this.lease.ready(this.lease.signal).then((session) => {
        if (
          this.stopped ||
          observation.subscription ||
          this.observations.get(sessionId) !== observation ||
          this.state.status !== 'ready' ||
          (!observation.tracking && !observation.listeners.size)
        )
          return;
        const sync = new SessionSync(
          sessionId,
          {
            request: (method, params, signal) =>
              this.call(
                session,
                method,
                params as DesktopParams<typeof method>,
                signal ?? this.lease.signal,
              ),
            disconnect: () => session.close(),
            // The connection can outlive this scope and still hold its subscriptions.
            closeSubscription: (subscriptionId, signal) =>
              raceAbort(
                session.request('agent.subscriptions.close', { subscriptionId }, signal),
                signal,
              ),
            refresh: session.refresh ? (signal) => session.refresh(signal) : undefined,
            onNotification: session.onNotification.bind(session),
            readContent: (ref, signal) => this.content(sessionId, ref, signal),
          },
          (projection, current) => {
            if (this.lease.signal.aborted || observation.subscription?.sync !== sync) return;
            if (current) observation.retries = 0;
            if (current) observation.awaitingCheckpoint = false;
            observation.protocolProjection = sync.current;
            this.publishObservation(sessionId, observation, projection, current);
          },
          (error) => {
            if (observation.subscription?.sync !== sync) return;
            if (!this.stopped && !this.lease.signal.aborted) {
              loggerService
                .withContext('RemoteAgent')
                .warn('Remote agent session sync failed', error as Error, {
                  operation: 'remote_agent.sync',
                  sessionId,
                  code: error instanceof RemoteAgentError ? error.code : undefined,
                  retryAttempt: observation.retries ?? 0,
                });
            }
            this.stopObservation(observation);
            const sessionUnavailable =
              error instanceof RemoteAgentError &&
              !error.retryable &&
              (error.code === 'FORBIDDEN' ||
                error.code === 'GRANT_REVOKED' ||
                error.code === 'UPGRADE_REQUIRED' ||
                (error.code === 'NOT_FOUND' && error.method === 'agent.sessions.subscribe'));
            // Read failures describe synchronization. Only an execution or command receipt
            // can report the outcome of a reply.
            observation.awaitingCheckpoint = observation.tracking;
            this.withdrawTargets(sessionId, observation);
            if (sessionUnavailable && observation.tracking) {
              this.endTracking(sessionId, observation);
              this.notifyLiveListeners(sessionId);
            }
            if (
              !this.stopped &&
              !sessionUnavailable &&
              this.state.status === 'ready' &&
              (observation.tracking || observation.listeners.size)
            ) {
              const attempt = observation.retries ?? 0;
              observation.retries = attempt + 1;
              const resetBaseline =
                error instanceof RemoteAgentError && error.code === 'PROTOCOL_ERROR';
              observation.retryTimer = setTimeout(
                () => this.startObservation(sessionId, observation, resetBaseline),
                Math.min(20_000, 1000 * 2 ** Math.min(attempt, 5)),
              );
            }
          },
          forceCheckpoint ? undefined : observation.protocolProjection,
        );
        observation.subscription = { connection: session, sync };
        return this.track(sync.start(subscriptionCleanups.get(session)?.get(sessionId)));
      }),
    ).catch(() => undefined);
  }
  private stopObservation(observation: Observation) {
    clearTimeout(observation.retryTimer);
    observation.awaitingAdmittedSend = false;
    const active = observation.subscription;
    observation.subscription = undefined;
    if (!active) return;
    const { connection, sync } = active;
    sync.stop();
    const cleanup = this.track(sync.drain());
    let cleanups = subscriptionCleanups.get(connection);
    if (!cleanups) {
      cleanups = new Map();
      subscriptionCleanups.set(connection, cleanups);
    }
    const { sessionId } = sync;
    cleanups.set(sessionId, cleanup);
    void cleanup.then(() => {
      if (cleanups.get(sessionId) === cleanup) cleanups.delete(sessionId);
    });
  }
  private target(value: string, kind: 'send' | 'cancel' | 'respond') {
    this.assertActive();
    const target = targetSchema.parse(JSON.parse(value));
    const snapshot = this.observations.get(target.params.sessionId)?.snapshot;
    const valid =
      kind === 'send'
        ? snapshot?.sendTarget === value
        : kind === 'cancel'
          ? snapshot?.executions.some((execution) => execution.cancelTarget === value)
          : snapshot?.interactions.some((interaction) => interaction.respondTarget === value);
    const pending = this.actions
      .get()
      .some(
        (command) =>
          command.status === 'pending' &&
          command.kind === kind &&
          command.sessionId === target.params.sessionId &&
          (kind !== 'respond' || command.interactionId === target.params.interactionId),
      );
    if (
      pending ||
      target.scope !== this.scope ||
      target.kind !== kind ||
      !snapshot?.current ||
      !valid ||
      this.state.status !== 'ready'
    )
      throw new RemoteAgentError('CONFLICT');
    return target.params;
  }
  stageAttachments: NonNullable<RemoteAgentSource['stageAttachments']> = (key, target, files) => {
    this.assertActive();
    if (!this.state.preupload || !this.attachmentDrafts)
      throw new RemoteAgentError('UPGRADE_REQUIRED');
    this.attachmentDrafts.stage(key, target, files);
  };
  start(input: Parameters<RemoteAgentSource['start']>[0]) {
    this.assertActive();
    return this.track(
      this.withPreparation(async () => {
        const previous = input.replaceStartId
          ? this.actions.getStarts().find((start) => start.id === input.replaceStartId)
          : undefined;
        if (input.replaceStartId && !previous) throw new RemoteAgentError('CONFLICT');
        const attachmentKey =
          previous && !previous.inputDraftId
            ? `retry:${previous.id}`
            : `draft:${previous?.inputDraftId ?? input.draftId}`;
        // Titled handoffs create the session through the journal together with the first send.
        const prepared =
          !input.dispatch && !input.title && input.attachments?.length && this.state.preupload
            ? await this.attachmentDrafts!.prepare(
                attachmentKey,
                {
                  agentId: input.agentId,
                  workspace: input.workspace ?? { kind: 'registered', id: input.workspaceId! },
                  ...(input.model && { model: input.model }),
                  ...(input.effort && { effort: input.effort }),
                },
                input.attachments,
              )
            : undefined;
        if (
          prepared &&
          input.effort?.controlId &&
          !deepEqual(prepared.createdWithEffort, input.effort) &&
          this.extensionCapabilities.agentControls !== false
        ) {
          try {
            await this.setSessionEffort({
              sessionId: prepared.sessionId,
              controlId: input.effort.controlId,
              value: input.effort.value,
              ...(input.effort.modelId ? { modelId: input.effort.modelId } : {}),
            });
          } catch (error) {
            if (!(
              error instanceof RemoteAgentError &&
              ['UPGRADE_REQUIRED', 'CONFLICT', 'TARGET_UNAVAILABLE'].includes(error.code)
            )) {
              throw error;
            }
          }
        }
        const result = await this.actions.start(
          input,
          prepared
            ? {
                sessionId: prepared.sessionId,
                selectionId: prepared.selectionId,
                uploaded: prepared.uploaded,
              }
            : undefined,
        );
        if (prepared) this.attachmentDrafts!.submitted(prepared.selectionId);
        if (
          !input.dispatch &&
          result.status === 'applied' &&
          result.sessionId &&
          !this.observations.get(result.sessionId)?.tracking
        )
          this.refreshExecutionCheckpoint(result.sessionId, result.executionId);
        return result;
      }),
    );
  }
  send(target: string, text: string, attachments?: Parameters<RemoteAgentSource['send']>[2]) {
    const params = this.target(target, 'send');
    agentMethods['agent.messages.send'].params.parse({
      ...params,
      commandId: 'validation',
      text,
      ...(attachments?.length
        ? { attachments: attachments.map((file) => ({ uploadId: file.fileEntryId })) }
        : {}),
    });
    const observation = this.trackExecution(params.sessionId);
    observation.previousTerminalId = terminalExecution(observation.snapshot)?.id;
    observation.admittedExecutionId = undefined;
    observation.admittedEpoch = observation.projection?.cursor.streamEpoch;
    observation.pendingSubmission = true;
    this.notifyLiveListeners(params.sessionId);
    return this.track(
      this.withPreparation(async () => {
        try {
          const prepared =
            attachments?.length && this.state.preupload
              ? await this.attachmentDrafts!.prepare(
                  `session:${params.sessionId}`,
                  { sessionId: params.sessionId },
                  attachments,
                )
              : undefined;
          const commandId = randomUUID();
          const command = await this.actions.create(
            'send',
            'agent.messages.send',
            {
              ...params,
              text,
              ...(prepared
                ? { attachments: prepared.uploaded, selectionId: prepared.selectionId }
                : {}),
            },
            text,
            commandId,
            attachments,
          );
          if (prepared) this.attachmentDrafts!.submitted(prepared.selectionId);
          if (command.status === 'pending') observation.pendingCommandId = command.id;
          else observation.pendingSubmission = false;
          if (command.status === 'applied')
            this.refreshExecutionCheckpoint(params.sessionId, command.executionId);
          else if (command.status === 'rejected' || command.status === 'interrupted') {
            this.settleUnadmittedSend(params.sessionId, observation);
            if (command.error === 'CONFLICT')
              void this.resync(params.sessionId).catch(() => undefined);
          }
          return command;
        } catch (error) {
          observation.pendingSubmission = false;
          this.settleUnadmittedSend(params.sessionId, observation);
          throw error;
        }
      }),
    );
  }

  cancel(target: string) {
    return this.track(
      this.actions.create('cancel', 'agent.executions.cancel', this.target(target, 'cancel')),
    );
  }
  respond(target: string, input: Parameters<RemoteAgentSource['respond']>[1]) {
    return this.track(this.actions.respond(this.target(target, 'respond'), input));
  }
  discard(id: string) {
    this.assertActive();
    this.actions.discard(id);
  }
  release(id: string) {
    this.assertActive();
    this.actions.release(id);
  }
  private scheduleRecovery() {
    clearTimeout(this.recoveryTimer);
    if (
      !this.stopped &&
      this.state.status === 'ready' &&
      (this.actions.get().some((action) => action.status === 'pending') ||
        this.actions.getStarts().some((start) => start.status === 'pending') ||
        this.attachmentDrafts?.hasPending())
    )
      this.recoveryTimer = setTimeout(() => {
        void this.actions.recover();
        this.attachmentDrafts?.recover();
      }, 5000);
  }
  dispose() {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.recoveryTimer);
    this.unsubscribe();
    this.appStateSubscription?.remove();
    this.unoperations();
    this.pendingCommandLease?.release();
    this.pendingCommandLease = undefined;
    this.actions.stop();
    this.attachmentDrafts?.stop();
    for (const observation of this.observations.values()) {
      this.clearReply(observation);
      this.stopObservation(observation);
    }
    this.lease.setBackgroundRequired?.(false);
    this.observations.clear();
    this.liveListeners.clear();
    this.livePreviewCache.clear();
    this.resources.clear();
    this.lease.release();
  }
  async drain() {
    while (this.work.size) await Promise.allSettled([...this.work]);
    await this.actions.drain();
    await this.attachmentDrafts?.drain();
  }
}
