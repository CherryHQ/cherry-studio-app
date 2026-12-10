import { createScheduledFlush, type ScheduledFlush } from '@/frontend/utils/scheduling';
import type {
  AgentApprovalView,
  AgentEditUserMessageInput,
  AgentEvent,
  AgentPendingQuestion,
  AgentUserAnswers,
  AgentMessageDelta,
  AgentMessageView,
  AgentProtocol,
  AgentQueuedInput,
  AgentRetryMessageInput,
  AgentSessionObservation,
  AgentSessionSnapshot,
  AgentSessionView,
  AgentStartSessionInput,
  AgentSubmitMessageInput,
  AgentTurnView,
} from '@/shared/contracts/agent';
import { AgentProtocolError } from '@/shared/contracts/agent';

import { ToolInputPreviewStore } from './ToolInputPreviewStore';

export type AgentSessionChatStatus = 'idle' | 'observing' | 'ready' | 'error';

export type AgentSessionChatState = {
  isSubmitting?: boolean;
  /** Unfinished answer displayed as pending until its replacement is reserved. */
  pendingRetryMessageId?: string;
  pendingDeletedMessageIds?: readonly string[];
  activeTurn: AgentTurnView | null;
  queuedInputs: readonly AgentQueuedInput[];
  enteringUserMessageId?: string;
  error?: Error;
  hasHistoryBeforeActiveTurn?: boolean;
  liveMessages: readonly AgentMessageView[];
  pendingApprovals: readonly AgentApprovalView[];
  pendingQuestion: AgentPendingQuestion | null;
  sessionId: string;
  snapshot?: AgentSessionSnapshot;
  contextStatus?: AgentSessionSnapshot['contextStatus'];
  contextUsages?: AgentSessionSnapshot['contextUsages'];
  transcriptRevision?: number;
  citationHistoryRevision?: number;
  status: AgentSessionChatStatus;
};

type AgentSessionChatClientOptions = {
  onSessionChanged?: (sessionId: string) => void;
  onBranchSelected?: (sessionId: string) => void;
  onTranscriptChanged?: (sessionId: string) => void;
  onSnapshotInstalled?: (
    sessionId: string,
    snapshot: AgentSessionSnapshot,
    context: { isRefresh: boolean },
  ) => void;
};

type SessionEntry = {
  generation: number;
  listeners: Set<() => void>;
  liveMessages: Map<string, AgentMessageView>;
  liveMessagesFlush: ScheduledFlush;
  observation?: AgentSessionObservation;
  observationPromise?: Promise<void>;
  pendingDeletions: Map<string, { token: symbol; status: 'pending' | 'committed' }>;
  pendingTextDeltas: Map<string, { chunks: string[]; messageId: string; partId: string }>;
  state: AgentSessionChatState;
  /** The submission or retry awaiting admission; stopping it has no turn id to name. */
  submission?: { isCancelled: boolean };
};

// Like Desktop's streaming overlay, space out full-message render commits as
// content grows. Deltas remain lossless; terminal events still flush immediately.
const MIN_LIVE_MESSAGE_FLUSH_INTERVAL_MS = 100;
const MAX_LIVE_MESSAGE_FLUSH_INTERVAL_MS = 3000;
const LIVE_MESSAGE_CHARS_PER_MS = 150;

const TERMINAL_TURN_STATUSES = new Set<AgentTurnView['status']>([
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]);

/**
 * A Session is busy from the moment a submission or retry is admitted until its
 * turn settles. Derived by exclusion so a future non-terminal turn status is
 * treated as busy rather than silently unlocking the composer and retry action.
 */
export function isAgentSessionBusy(state: AgentSessionChatState): boolean {
  return Boolean(state.isSubmitting || state.queuedInputs.length || isAgentSessionExecuting(state));
}

export function isAgentSessionExecuting(state: AgentSessionChatState): boolean {
  return Boolean(
    (state.activeTurn && !TERMINAL_TURN_STATUSES.has(state.activeTurn.status)) ||
    // The latest turn event can be terminal while another model still answers.
    state.liveMessages.some(
      (message) =>
        message.role === 'assistant' &&
        (message.status === 'pending' || message.status === 'streaming'),
    ),
  );
}

const IDLE_SESSION_STATE: AgentSessionChatState = Object.freeze({
  activeTurn: null,
  queuedInputs: Object.freeze([]),
  liveMessages: Object.freeze([]),
  pendingApprovals: Object.freeze([]),
  pendingQuestion: null,
  sessionId: '',
  transcriptRevision: 0,
  citationHistoryRevision: 0,
  status: 'idle',
});

function createSessionState(sessionId: string): AgentSessionChatState {
  return {
    activeTurn: null,
    queuedInputs: [],
    liveMessages: [],
    pendingApprovals: [],
    pendingQuestion: null,
    sessionId,
    transcriptRevision: 0,
    citationHistoryRevision: 0,
    status: 'idle',
  };
}

function applyMessageDelta(message: AgentMessageView, delta: AgentMessageDelta): AgentMessageView {
  switch (delta.op) {
    case 'part.add': {
      const parts = [...message.parts];
      parts.splice(Math.min(delta.index, parts.length), 0, delta.part);
      return { ...message, parts };
    }
    case 'text.append': {
      let changed = false;
      const parts = message.parts.map((part) => {
        if (part.id !== delta.partId || (part.type !== 'text' && part.type !== 'reasoning')) {
          return part;
        }

        changed = true;
        return { ...part, text: `${part.text}${delta.text}` };
      });
      return changed ? { ...message, parts } : message;
    }
    case 'part.replace': {
      let changed = false;
      const parts = message.parts.map((part) => {
        if (part.id !== delta.part.id) {
          return part;
        }

        changed = true;
        return delta.part;
      });
      return changed ? { ...message, parts } : message;
    }
    case 'tool.input.preview':
      return message;
  }
}

function throwIfSubmissionCancelled(submission: { isCancelled: boolean }): void {
  if (submission.isCancelled) {
    throw new AgentProtocolError({
      code: 'CANCELLED',
      message: 'The submission was cancelled.',
      retryable: false,
    });
  }
}

function isTerminalMessage(message: AgentMessageView): boolean {
  return message.status !== 'pending' && message.status !== 'streaming';
}

export class AgentSessionChatClient {
  readonly toolInputPreviews = new ToolInputPreviewStore();
  private readonly sessions = new Map<string, SessionEntry>();
  private isObservationPaused = false;

  constructor(
    private readonly protocol: AgentProtocol,
    private readonly options: AgentSessionChatClientOptions = {},
  ) {}

  isHostAccepting = (): boolean => this.protocol.isAccepting?.() ?? true;

  subscribeHostAccepting = (listener: () => void): (() => void) =>
    this.protocol.subscribeAccepting?.(listener) ?? (() => {});

  getState(sessionId: string): AgentSessionChatState {
    return this.sessions.get(sessionId)?.state ?? IDLE_SESSION_STATE;
  }

  subscribe(sessionId: string, listener: () => void): () => void {
    const entry = this.getEntry(sessionId);
    entry.listeners.add(listener);
    void this.observe(sessionId).catch(() => undefined);

    return () => {
      entry.listeners.delete(listener);
      // The pending operation still owns this entry and its cancellation token.
      // Its finally block releases it if no screen has returned by then.
      if (entry.listeners.size === 0 && !entry.submission) {
        this.stopObservation(entry);
        if (this.sessions.get(sessionId) === entry) {
          this.sessions.delete(sessionId);
        }
      }
    };
  }

  async observe(sessionId: string, force = false): Promise<void> {
    if (this.isObservationPaused) {
      return;
    }
    const entry = this.getEntry(sessionId);
    if (entry.observationPromise) {
      return entry.observationPromise;
    }
    if (entry.observation && !force) {
      return;
    }

    const isRefresh = force || entry.state.snapshot !== undefined;
    this.stopObservation(entry);
    const generation = entry.generation;
    this.updateState(entry, {
      ...entry.state,
      error: undefined,
      status: 'observing',
    });

    const queuedEvents: AgentEvent[] = [];
    let isSnapshotInstalled = false;
    const observationPromise = this.protocol
      .observeSession(sessionId, (event) => {
        if (entry.generation !== generation) {
          return;
        }
        if (!isSnapshotInstalled) {
          queuedEvents.push(event);
          return;
        }
        this.applyEvent(entry, event);
      })
      .then((observation) => {
        if (entry.generation !== generation) {
          observation.unsubscribe();
          return;
        }

        entry.observation = observation;
        this.installSnapshot(entry, observation.snapshot, isRefresh);
        isSnapshotInstalled = true;
        for (const event of queuedEvents) {
          this.applyEvent(entry, event);
        }
        if (entry.liveMessagesFlush.isScheduled()) {
          this.commitLiveMessages(entry);
        }
      })
      .catch((error: unknown) => {
        if (entry.generation !== generation) {
          return;
        }

        const observationError = error instanceof Error ? error : new Error(String(error));
        this.updateState(entry, {
          ...entry.state,
          error: observationError,
          status: 'error',
        });
        throw observationError;
      })
      .finally(() => {
        if (entry.observationPromise === observationPromise) {
          entry.observationPromise = undefined;
        }
      });
    entry.observationPromise = observationPromise;
    return observationPromise;
  }

  async refresh(sessionId: string): Promise<void> {
    await this.observe(sessionId, true);
  }

  pauseObservedSessions(): void {
    if (this.isObservationPaused) {
      return;
    }
    this.isObservationPaused = true;
    for (const entry of this.sessions.values()) {
      this.stopObservation(entry);
    }
  }

  async resumeObservedSessions(): Promise<void> {
    if (!this.isObservationPaused) {
      return;
    }
    this.isObservationPaused = false;
    await Promise.allSettled(
      [...this.sessions.entries()]
        .filter(([, entry]) => entry.listeners.size > 0)
        .map(([sessionId]) => this.refresh(sessionId)),
    );
  }

  async startSession(input: AgentStartSessionInput): Promise<AgentSessionView> {
    const entry = this.getEntry(input.sessionId);
    const submission = this.beginSubmission(entry);
    try {
      // A draft already has its reserved session ID, but there is no durable
      // session to observe yet. Stop targets the pending admission by that ID.
      return await this.protocol.startSession(input);
    } finally {
      this.endSubmission(entry, submission);
      this.updateState(entry, { ...entry.state, isSubmitting: false });
      // The destination route owns observation after navigation.
      if (entry.listeners.size === 0 && this.sessions.get(input.sessionId) === entry) {
        this.stopObservation(entry);
        this.sessions.delete(input.sessionId);
      }
    }
  }

  async forkSession(
    sessionId: string,
    fromMessageId: string,
    title?: string,
  ): Promise<AgentSessionView> {
    const session = await this.protocol.forkSession({
      fromMessageId,
      sessionId,
      ...(title ? { name: title } : {}),
    });
    // As with a new Session, the destination route owns observation.
    return session;
  }

  /** Shows the branch containing `messageId`; work on other branches keeps running. */
  async selectMessage(sessionId: string, messageId: string): Promise<AgentSessionView> {
    const session = await this.protocol.selectMessage({ sessionId, messageId });
    this.options.onBranchSelected?.(sessionId);
    this.options.onSessionChanged?.(sessionId);
    this.invalidateTranscript(sessionId);
    return session;
  }

  /** Hide the requested answer until the deletion reaches the displayed transcript. */
  async deleteTurn(sessionId: string, turnId: string, messageId?: string): Promise<void> {
    const input = { sessionId, turnId, ...(messageId ? { messageId } : {}) };
    const entry = this.sessions.get(sessionId);
    if (!messageId || !entry?.listeners.size) return this.protocol.deleteTurn(input);

    const token = Symbol();
    entry.pendingDeletions.set(messageId, { token, status: 'pending' });
    this.publishPendingDeletions(entry);
    try {
      await this.protocol.deleteTurn(input);
      const deletion = entry.pendingDeletions.get(messageId);
      if (deletion?.token === token && deletion.status === 'pending') {
        deletion.status = 'committed';
      }
    } catch (error) {
      if (entry.pendingDeletions.get(messageId)?.token === token) {
        entry.pendingDeletions.delete(messageId);
        this.publishPendingDeletions(entry);
      }
      throw error;
    }
  }

  async submitMessage(input: AgentSubmitMessageInput) {
    const { sessionId } = input;
    const entry = this.getEntry(sessionId);
    const submission = this.beginSubmission(entry, { allowQueue: true });
    try {
      await this.observe(sessionId);
      throwIfSubmissionCancelled(submission);
      return await this.protocol.submitMessage(input);
    } finally {
      this.endSubmission(entry, submission);
      this.updateState(entry, { ...entry.state, isSubmitting: false });
      // Non-React callers may submit without ever installing a subscriber. The
      // Host snapshot makes a later observation lossless, so do not retain an
      // ownerless listener or SessionEntry after admission completes.
      if (entry.listeners.size === 0 && this.sessions.get(sessionId) === entry) {
        this.stopObservation(entry);
        this.sessions.delete(sessionId);
      }
    }
  }

  compactContext(input: Parameters<AgentProtocol['compactContext']>[0]) {
    return this.runTranscriptSubmission(input.sessionId, () => this.protocol.compactContext(input));
  }

  async retryMessage(input: AgentRetryMessageInput): Promise<AgentSessionView | void> {
    // A retry without a model replaces the displayed answer; explicit model selection adds
    // another answer and keeps its source visible. A returned Session also needs invalidation.
    return this.runTranscriptSubmission(input.sessionId, () => this.protocol.retryMessage(input), {
      pendingRetryMessageId: input.modelId === undefined ? input.messageId : undefined,
      changesCitationHistory: input.modelId === undefined,
      applied: (session) => {
        if (session) {
          this.options.onSessionChanged?.(session.id);
          this.invalidateTranscript(session.id);
        }
      },
    });
  }

  async editUserMessage(input: AgentEditUserMessageInput): Promise<void> {
    // Editing adds a sibling question; it never hides or rewrites the original exchange.
    return this.runTranscriptSubmission(
      input.sessionId,
      () => this.protocol.editUserMessage(input),
      {
        changesCitationHistory: true,
      },
    );
  }

  /** One idle-only admission/observation lifecycle, with operation semantics kept by callers. */
  private async runTranscriptSubmission<Result>(
    sessionId: string,
    submit: () => Promise<Result>,
    options: {
      pendingRetryMessageId?: string;
      changesCitationHistory?: boolean;
      applied?: (result: Result) => void;
    } = {},
  ): Promise<Result> {
    const entry = this.getEntry(sessionId);
    const submission = this.beginSubmission(entry, {
      pendingRetryMessageId: options.pendingRetryMessageId,
    });
    try {
      await this.observe(sessionId);
      throwIfSubmissionCancelled(submission);
      const result = await submit();
      this.options.onSessionChanged?.(sessionId);
      this.invalidateTranscript(sessionId, options.changesCitationHistory ?? false);
      options.applied?.(result);
      return result;
    } finally {
      // Preparation never mutates a source row; retire only its pending display overlay.
      this.endSubmission(entry, submission);
      this.updateState(entry, {
        ...entry.state,
        isSubmitting: false,
        pendingRetryMessageId: undefined,
      });
      if (entry.listeners.size === 0 && this.sessions.get(sessionId) === entry) {
        this.stopObservation(entry);
        this.sessions.delete(sessionId);
      }
    }
  }

  private beginSubmission(
    entry: SessionEntry,
    options: { allowQueue?: boolean; pendingRetryMessageId?: string } = {},
  ): NonNullable<SessionEntry['submission']> {
    if (
      entry.state.isSubmitting ||
      (!options.allowQueue &&
        entry.state.activeTurn &&
        !TERMINAL_TURN_STATUSES.has(entry.state.activeTurn.status))
    ) {
      throw new AgentProtocolError({
        code: 'SESSION_BUSY',
        message: 'The session is busy.',
        retryable: false,
      });
    }
    entry.submission = { isCancelled: false };
    this.updateState(entry, {
      ...entry.state,
      isSubmitting: true,
      pendingRetryMessageId: options.pendingRetryMessageId,
    });
    return entry.submission;
  }

  private endSubmission(entry: SessionEntry, submission: SessionEntry['submission']): void {
    if (entry.submission === submission) {
      entry.submission = undefined;
    }
  }

  reconcilePersistedMessages(
    sessionId: string,
    persistedMessages: readonly AgentMessageView[],
  ): void {
    const entry = this.sessions.get(sessionId);
    if (!entry) return;
    if (entry.pendingDeletions.size) {
      const persistedIds = new Set(persistedMessages.map(({ id }) => id));
      const previousCount = entry.pendingDeletions.size;
      for (const [id, deletion] of entry.pendingDeletions) {
        if (
          deletion.status === 'committed' &&
          !persistedIds.has(id) &&
          !entry.liveMessages.has(id)
        ) {
          entry.pendingDeletions.delete(id);
        }
      }
      if (entry.pendingDeletions.size !== previousCount) this.publishPendingDeletions(entry);
    }

    if (entry.liveMessages.size === 0 || persistedMessages.length === 0) {
      return;
    }

    const persistedById = new Map(persistedMessages.map((message) => [message.id, message]));
    // Keep the question and its answer versions while any answer runs: settled history omits
    // their whole turn, even when a page read just before regeneration still holds those rows.
    const answeredLive = new Set(
      [...entry.liveMessages.values()].flatMap((message) =>
        message.role === 'assistant' && message.parentId && !isTerminalMessage(message)
          ? [message.parentId]
          : [],
      ),
    );
    let changed = false;
    for (const [messageId, liveMessage] of entry.liveMessages) {
      const persistedMessage = persistedById.get(messageId);
      if (
        persistedMessage &&
        !answeredLive.has(messageId) &&
        !(liveMessage.parentId && answeredLive.has(liveMessage.parentId)) &&
        persistedMessage.role === liveMessage.role &&
        isTerminalMessage(liveMessage) &&
        isTerminalMessage(persistedMessage) &&
        persistedMessage.turnId === liveMessage.turnId &&
        persistedMessage.status === liveMessage.status &&
        // User input is immutable within a turn. Its live projection carries
        // the execution's timestamp, which can outlive the stored user row.
        (liveMessage.role === 'user' ||
          Date.parse(persistedMessage.updatedAt) >= Date.parse(liveMessage.updatedAt))
      ) {
        // Late usage can advance a terminal row beyond the finalized event.
        entry.liveMessages.delete(messageId);
        changed = true;
      }
    }

    if (changed) {
      this.commitLiveMessages(entry);
    }
  }

  /** Stops the active turn, or the named live answer on its own turn. */
  async cancelTurn(sessionId: string, messageId?: string): Promise<void> {
    const entry = this.sessions.get(sessionId);
    if (!entry) return;
    const turn = entry.state.activeTurn;
    if (messageId) {
      const message = entry.liveMessages.get(messageId);
      if (message) {
        if (!message.turnId || isTerminalMessage(message)) return;
        await this.protocol.cancelTurn({ sessionId, turnId: message.turnId, messageId });
        return;
      }
      if (turn?.assistantMessageId !== messageId) return;
    }
    if (turn && !TERMINAL_TURN_STATUSES.has(turn.status)) {
      await this.protocol.cancelTurn({
        sessionId,
        turnId: turn.id,
        ...(messageId ? { messageId } : {}),
      });
      return;
    }
    if (messageId) return;
    // Stop before the Host reserves the turn: the pending call rejects with
    // CANCELLED, whether it is still observing here or preparing in the Host.
    if (entry.submission && !entry.submission.isCancelled) {
      entry.submission.isCancelled = true;
      await this.protocol.cancelSubmission({ sessionId });
    }
  }

  async cancelQueuedInput(sessionId: string, turnId: string) {
    const result = await this.protocol.cancelQueuedInput({ sessionId, turnId });
    await this.refresh(sessionId);
    return result;
  }

  async steerQueuedInput(sessionId: string, turnId: string) {
    return this.protocol.steerQueuedInput({ sessionId, turnId });
  }

  async respondQuestion(
    sessionId: string,
    toolCallId: string,
    answer: AgentUserAnswers,
  ): Promise<void> {
    const question = this.sessions.get(sessionId)?.state.pendingQuestion;
    if (!question || question.toolCallId !== toolCallId) {
      throw new Error('This question is no longer pending.');
    }
    await this.protocol.respondQuestion({ sessionId, turnId: question.turnId, toolCallId, answer });
  }

  async respondApproval(
    sessionId: string,
    approvalId: string,
    decision: 'approve' | 'deny',
  ): Promise<void> {
    const approval = this.sessions
      .get(sessionId)
      ?.state.pendingApprovals.find((candidate) => candidate.id === approvalId);
    if (!approval) {
      return;
    }

    await this.protocol.respondApproval({
      approvalId,
      decision,
      sessionId,
      turnId: approval.turnId,
    });
  }

  dispose(): void {
    for (const entry of this.sessions.values()) {
      this.stopObservation(entry);
      entry.listeners.clear();
    }
    this.sessions.clear();
    this.toolInputPreviews.clear();
  }

  private getEntry(sessionId: string): SessionEntry {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      return existing;
    }

    const entry: SessionEntry = {
      generation: 0,
      listeners: new Set(),
      liveMessages: new Map(),
      liveMessagesFlush: createScheduledFlush(() => this.commitLiveMessages(entry)),
      pendingDeletions: new Map(),
      pendingTextDeltas: new Map(),
      state: createSessionState(sessionId),
    };
    this.sessions.set(sessionId, entry);
    return entry;
  }

  private stopObservation(entry: SessionEntry): void {
    entry.generation += 1;
    this.cancelLiveMessagesFlush(entry);
    entry.pendingTextDeltas.clear();
    entry.observation?.unsubscribe();
    entry.observation = undefined;
    entry.observationPromise = undefined;
    for (const messageId of entry.liveMessages.keys())
      this.toolInputPreviews.clearMessage(messageId);
  }

  private installSnapshot(
    entry: SessionEntry,
    snapshot: AgentSessionSnapshot,
    isRefresh: boolean,
  ): void {
    entry.liveMessages.clear();
    if (snapshot.activeUserMessage) {
      entry.liveMessages.set(snapshot.activeUserMessage.id, snapshot.activeUserMessage);
    }
    for (const message of [
      ...(snapshot.streamingMessage ? [snapshot.streamingMessage] : []),
      ...(snapshot.additionalMessages ?? []),
    ].sort(
      (left, right) =>
        Date.parse(left.createdAt) - Date.parse(right.createdAt) || left.id.localeCompare(right.id),
    )) {
      entry.liveMessages.set(message.id, message);
      this.installToolInputPreviews(message);
    }
    this.updateState(entry, {
      isSubmitting: entry.state.isSubmitting,
      pendingRetryMessageId:
        snapshot.streamingMessage &&
        snapshot.streamingMessage.id === entry.state.pendingRetryMessageId &&
        !isTerminalMessage(snapshot.streamingMessage)
          ? undefined
          : entry.state.pendingRetryMessageId,
      pendingDeletedMessageIds: entry.state.pendingDeletedMessageIds,
      activeTurn: snapshot.activeTurn,
      queuedInputs: snapshot.queuedInputs,
      ...(snapshot.activeUserMessage
        ? { enteringUserMessageId: snapshot.activeUserMessage.id }
        : {}),
      hasHistoryBeforeActiveTurn: snapshot.hasHistoryBeforeActiveTurn ?? undefined,
      liveMessages: [...entry.liveMessages.values()],
      pendingApprovals: snapshot.pendingApprovals,
      pendingQuestion: snapshot.pendingQuestion,
      contextStatus: snapshot.contextStatus,
      contextUsages: snapshot.contextUsages,
      // Re-observing after pause or recovery can see missed transcript mutations; an initial
      // observation keeps the current revision so newly loaded citation lookups do not restart.
      transcriptRevision: isRefresh
        ? (entry.state.transcriptRevision ?? 0) + 1
        : (entry.state.transcriptRevision ?? 0),
      citationHistoryRevision: (entry.state.citationHistoryRevision ?? 0) + Number(isRefresh),
      sessionId: snapshot.session.id,
      snapshot,
      status: 'ready',
    });
    if (this.options.onSnapshotInstalled) {
      this.options.onSnapshotInstalled(snapshot.session.id, snapshot, { isRefresh });
    } else {
      this.options.onTranscriptChanged?.(snapshot.session.id);
    }
  }

  private applyEvent(entry: SessionEntry, event: AgentEvent): void {
    switch (event.type) {
      case 'queue.updated': {
        // An unplaced steer can return from the live transcript to the ordinary queue.
        const change: Partial<AgentSessionChatState> = { queuedInputs: event.inputs };
        let removed = false;
        for (const input of event.inputs) {
          for (const id of [input.userMessage.id, input.assistantMessageId]) {
            if (!entry.liveMessages.delete(id)) continue;
            this.toolInputPreviews.clearMessage(id);
            if (entry.state.enteringUserMessageId === id) change.enteringUserMessageId = undefined;
            removed = true;
          }
        }
        if (removed) this.commitLiveMessages(entry, change);
        else this.updateState(entry, { ...entry.state, ...change });
        return;
      }
      case 'context.updated':
        this.updateState(entry, { ...entry.state, contextStatus: event.status });
        return;
      case 'context.usage.updated':
        this.updateState(entry, { ...entry.state, contextUsages: event.usages });
        return;
      case 'runtime.failed':
        entry.observation?.unsubscribe();
        entry.observation = undefined;
        this.commitLiveMessages(entry, {
          contextStatus: null,
          contextUsages: [],
          pendingApprovals: [],
          pendingQuestion: null,
          status: 'error',
          error: new AgentProtocolError({
            code:
              event.reason === 'session-isolated'
                ? 'SESSION_RECOVERY_FAILED'
                : 'EXECUTION_UNAVAILABLE',
            message: 'Agent runtime observation failed.',
            retryable: event.reason === undefined,
          }),
        });
        return;
      case 'runtime.recovered': {
        const generation = entry.generation;
        void Promise.resolve(entry.observationPromise)
          .then(() => {
            if (entry.generation === generation) return this.refresh(entry.state.sessionId);
          })
          .catch(() => {});
        return;
      }
      case 'question.updated':
        this.updateState(entry, { ...entry.state, pendingQuestion: event.question });
        return;
      case 'session.updated':
        this.updateState(entry, {
          ...entry.state,
          ...(entry.state.snapshot
            ? {
                snapshot: {
                  ...entry.state.snapshot,
                  session: event.session,
                },
              }
            : {}),
        });
        this.options.onSessionChanged?.(event.session.id);
        return;
      case 'turn.updated': {
        const terminal = TERMINAL_TURN_STATUSES.has(event.turn.status);
        const previous = entry.state.activeTurn;
        // Streaming deltas repeat the same turn status. Preserve the external
        // store snapshot so those events cannot bypass the text flush interval.
        if (
          !terminal &&
          previous &&
          (Object.keys(event.turn) as (keyof AgentTurnView)[]).every(
            (key) => previous[key] === event.turn[key],
          )
        ) {
          return;
        }
        this.updateState(entry, {
          ...entry.state,
          activeTurn: event.turn,
          pendingQuestion: terminal ? null : entry.state.pendingQuestion,
          pendingApprovals: terminal ? [] : entry.state.pendingApprovals,
        });
        if (terminal) {
          this.options.onSessionChanged?.(entry.state.sessionId);
          this.reconcileTurnCompletion(entry);
        }
        return;
      }
      case 'message.created':
        entry.liveMessages.set(event.message.id, event.message);
        this.installToolInputPreviews(event.message);
        this.commitLiveMessages(entry, {
          ...(event.message.id === entry.state.pendingRetryMessageId &&
          !isTerminalMessage(event.message)
            ? { pendingRetryMessageId: undefined }
            : {}),
          ...(event.message.role === 'user' ? { enteringUserMessageId: event.message.id } : {}),
        });
        if (event.message.role === 'user') {
          this.options.onSessionChanged?.(entry.state.sessionId);
        }
        // The live overlay already shows a created row; finalization refreshes
        // the durable transcript once the turn's rows have settled.
        return;
      case 'message.delta': {
        if (event.delta.op === 'tool.input.preview') {
          const partId = event.delta.partId;
          const part = entry.liveMessages
            .get(event.messageId)
            ?.parts.find((part) => part.id === partId);
          if (part?.type === 'dynamic-tool' && part.state === 'input-streaming') {
            this.toolInputPreviews.set(event.messageId, part.toolCallId, event.delta.preview);
          }
          return;
        }
        if (event.delta.op === 'text.append') {
          if (!this.queueTextDelta(entry, event.messageId, event.delta)) {
            return;
          }
          this.scheduleLiveMessagesFlush(entry);
          return;
        }

        this.applyPendingTextDeltas(entry);
        const message = entry.liveMessages.get(event.messageId);
        if (!message) {
          return;
        }
        const nextMessage = applyMessageDelta(message, event.delta);
        if (nextMessage === message) {
          return;
        }
        entry.liveMessages.set(event.messageId, nextMessage);
        if (event.delta.op === 'part.replace' && event.delta.part.type === 'dynamic-tool') {
          this.toolInputPreviews.set(
            event.messageId,
            event.delta.part.toolCallId,
            event.delta.part.inputPreview,
          );
        }
        this.commitLiveMessages(entry);
        return;
      }
      case 'message.edited':
      case 'message.finalized': {
        // Parallel answers keep streaming: drop only this message's unflushed text.
        for (const [key, pending] of entry.pendingTextDeltas)
          if (pending.messageId === event.message.id) entry.pendingTextDeltas.delete(key);
        entry.liveMessages.set(event.message.id, event.message);
        this.toolInputPreviews.clearMessage(event.message.id);
        // Settled history omits a turn while any of its answers runs; only the last answer to
        // finish changes what it reads.
        const transcriptChanged =
          !event.message.turnId ||
          ![...entry.liveMessages.values()].some(
            (message) =>
              message.role === 'assistant' &&
              message.turnId === event.message.turnId &&
              !isTerminalMessage(message),
          );
        this.commitLiveMessages(entry, {
          ...(transcriptChanged
            ? { transcriptRevision: (entry.state.transcriptRevision ?? 0) + 1 }
            : {}),
          ...(event.type === 'message.edited'
            ? { citationHistoryRevision: (entry.state.citationHistoryRevision ?? 0) + 1 }
            : {}),
        });
        if (transcriptChanged) this.options.onTranscriptChanged?.(entry.state.sessionId);
        if (event.type === 'message.finalized') this.reconcileTurnCompletion(entry);
        return;
      }
      case 'turn.deleted':
      case 'messages.deleted': {
        for (const messageId of event.messageIds) {
          const deletion = entry.pendingDeletions.get(messageId);
          if (deletion?.status === 'pending') deletion.status = 'committed';
          entry.liveMessages.delete(messageId);
          this.toolInputPreviews.clearMessage(messageId);
        }
        // The last turn this generation ran may be the one that just left the
        // transcript; keeping its view would report a turn nothing can show.
        const isActiveTurnDeleted = Boolean(
          entry.state.activeTurn &&
          (event.type === 'turn.deleted'
            ? entry.state.activeTurn.id === event.turnId
            : event.messageIds.includes(entry.state.activeTurn.assistantMessageId)),
        );
        this.commitLiveMessages(entry, {
          transcriptRevision: (entry.state.transcriptRevision ?? 0) + 1,
          citationHistoryRevision: (entry.state.citationHistoryRevision ?? 0) + 1,
          ...(isActiveTurnDeleted
            ? { activeTurn: null, pendingApprovals: [], pendingQuestion: null }
            : {}),
          ...(entry.state.enteringUserMessageId &&
          event.messageIds.includes(entry.state.enteringUserMessageId)
            ? { enteringUserMessageId: undefined }
            : {}),
        });
        this.options.onTranscriptChanged?.(entry.state.sessionId);
        this.options.onSessionChanged?.(entry.state.sessionId);
        return;
      }
      case 'approval.requested':
        // Ignore a late approval request for an active turn that has already settled.
        if (
          entry.state.activeTurn &&
          entry.state.activeTurn.id === event.approval.turnId &&
          TERMINAL_TURN_STATUSES.has(entry.state.activeTurn.status)
        ) {
          return;
        }
        this.updateState(entry, {
          ...entry.state,
          pendingApprovals: [
            ...entry.state.pendingApprovals.filter((approval) => approval.id !== event.approval.id),
            event.approval,
          ],
        });
        return;
      case 'approval.resolved':
        this.updateState(entry, {
          ...entry.state,
          pendingApprovals: entry.state.pendingApprovals.filter(
            (approval) => approval.id !== event.approval.id,
          ),
        });
    }
  }

  private reconcileTurnCompletion(entry: SessionEntry): void {
    const turn = entry.state.activeTurn;
    if (!turn) return;
    const terminal = TERMINAL_TURN_STATUSES.has(turn.status);
    const needsRefresh = () => {
      if (terminal) return isAgentSessionExecuting(entry.state);
      const answer = entry.liveMessages.get(turn.assistantMessageId);
      return answer?.turnId === turn.id && isTerminalMessage(answer);
    };
    if (!needsRefresh()) return;

    // The Host normally delivers both updates together. Reobserve if one still disagrees.
    const generation = entry.generation;
    void Promise.resolve(entry.observationPromise)
      .then(() => {
        if (
          entry.generation === generation &&
          entry.state.status === 'ready' &&
          entry.state.activeTurn === turn &&
          needsRefresh()
        )
          return this.refresh(entry.state.sessionId);
      })
      .catch(() => undefined);
  }

  private cancelLiveMessagesFlush(entry: SessionEntry): void {
    entry.liveMessagesFlush.cancel();
  }

  private installToolInputPreviews(message: AgentMessageView): void {
    for (const part of message.parts) {
      if (part.type === 'dynamic-tool' && part.inputPreview) {
        this.toolInputPreviews.set(message.id, part.toolCallId, part.inputPreview);
      }
    }
  }

  private commitLiveMessages(
    entry: SessionEntry,
    statePatch: Partial<AgentSessionChatState> = {},
  ): void {
    this.applyPendingTextDeltas(entry);
    this.cancelLiveMessagesFlush(entry);
    this.updateState(entry, {
      ...entry.state,
      ...statePatch,
      liveMessages: [...entry.liveMessages.values()],
    });
  }

  private scheduleLiveMessagesFlush(entry: SessionEntry): void {
    if (entry.liveMessagesFlush.isScheduled()) {
      return;
    }
    let chars = 0;
    for (const message of entry.liveMessages.values()) {
      if (isTerminalMessage(message)) continue;
      for (const part of message.parts) {
        if (part.type === 'text' || part.type === 'reasoning') chars += part.text.length;
      }
    }
    for (const pending of entry.pendingTextDeltas.values()) {
      for (const chunk of pending.chunks) chars += chunk.length;
    }
    const interval = Math.min(
      MAX_LIVE_MESSAGE_FLUSH_INTERVAL_MS,
      Math.max(MIN_LIVE_MESSAGE_FLUSH_INTERVAL_MS, chars / LIVE_MESSAGE_CHARS_PER_MS),
    );
    // Do not move an already scheduled deadline when more deltas arrive: a busy
    // stream must keep becoming visible instead of indefinitely debouncing.
    entry.liveMessagesFlush.schedule(interval);
  }

  private queueTextDelta(
    entry: SessionEntry,
    messageId: string,
    delta: Extract<AgentMessageDelta, { op: 'text.append' }>,
  ): boolean {
    if (delta.text.length === 0) return false;

    const message = entry.liveMessages.get(messageId);
    const target = message?.parts.find(
      (part) => part.id === delta.partId && (part.type === 'text' || part.type === 'reasoning'),
    );
    if (!target) return false;

    const key = `${messageId}\u0000${delta.partId}`;
    const pending = entry.pendingTextDeltas.get(key);
    if (pending) {
      pending.chunks.push(delta.text);
    } else {
      entry.pendingTextDeltas.set(key, {
        chunks: [delta.text],
        messageId,
        partId: delta.partId,
      });
    }
    return true;
  }

  private applyPendingTextDeltas(entry: SessionEntry): void {
    if (entry.pendingTextDeltas.size === 0) return;

    for (const { chunks, messageId, partId } of entry.pendingTextDeltas.values()) {
      const message = entry.liveMessages.get(messageId);
      if (!message) continue;
      const nextMessage = applyMessageDelta(message, {
        op: 'text.append',
        partId,
        text: chunks.join(''),
      });
      if (nextMessage !== message) {
        entry.liveMessages.set(messageId, nextMessage);
      }
    }
    entry.pendingTextDeltas.clear();
  }

  private publishPendingDeletions(entry: SessionEntry): void {
    this.updateState(entry, {
      ...entry.state,
      pendingDeletedMessageIds: entry.pendingDeletions.size
        ? [...entry.pendingDeletions.keys()]
        : undefined,
    });
  }

  private updateState(entry: SessionEntry, state: AgentSessionChatState): void {
    entry.state = state;
    for (const listener of entry.listeners) {
      listener();
    }
  }

  private invalidateTranscript(sessionId: string, changesCitationHistory = true): void {
    const entry = this.sessions.get(sessionId);
    if (entry) {
      this.updateState(entry, {
        ...entry.state,
        transcriptRevision: (entry.state.transcriptRevision ?? 0) + 1,
        ...(changesCitationHistory
          ? { citationHistoryRevision: (entry.state.citationHistoryRevision ?? 0) + 1 }
          : {}),
      });
    }
    this.options.onTranscriptChanged?.(sessionId);
  }
}

export const __testing = { applyMessageDelta };
