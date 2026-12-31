import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { CompactionEntry } from '@earendil-works/pi-durable';
import type {
  ConversationView,
  EntryId,
  EntryRecord,
  InboxState,
  JsonObject,
  LiveState,
  SubmissionId,
  SubmissionRecord,
  WatchHandle,
} from '@earendil-works/pi-durable';
import { ZodError } from 'zod';

import { loggerService } from '@/shared/core/logger/LoggerService';

import {
  isStorageOutOfMemoryError,
  laneKey,
  RuntimeCorruptLaneError,
  type RuntimeConversationEvent,
  type RuntimeConversationSnapshot,
  type RuntimeContextUsage,
  type RuntimeDurableTurn,
  type RuntimeLane,
  type RuntimePendingApproval,
  type RuntimePendingQuestion,
} from '../durableTypes';
import type { RuntimeToolProgress } from '../types';
import { projectPiTurn, readPiSubmission, type PiStoredSubmission } from './piDurableProjection';
import { canonicalJson, type PiDurableRuntime } from './PiDurableRuntime';
import { extractPiToolSubject, formatPiToolSubject } from './piDurableTools';
import { hasLiveTool, PiPendingApprovalsDoc, PiPendingQuestionsDoc } from './piPendingInteractions';
import { hasResponseContent } from './piStreamEvents';

type InputView = {
  record: SubmissionRecord;
  metadata: JsonObject | undefined;
  stored?: PiStoredSubmission;
  terminalEntries?: readonly EntryRecord[];
};
type TrackedApproval = RuntimePendingApproval & { taskId: number };
type TrackedQuestion = RuntimePendingQuestion & { taskId: number };
const logger = loggerService.withContext('PiDurableObserver');

/** A disposable presentation mount. Cherry owns settled history; Pi supplies current execution. */
export class PiDurableObserver {
  private stream: WatchHandle<ConversationView> | undefined;
  private unsubscribeSubmissions: (() => void) | undefined;
  private unsubscribeInteractions: (() => void) | undefined;
  private unsubscribeMetadata: (() => void) | undefined;
  private interactionsDirty = true;
  private metadataDirty = false;
  private approvals: readonly TrackedApproval[] = [];
  private questions: readonly TrackedQuestion[] = [];
  private pendingApprovals: RuntimePendingApproval[] = [];
  private pendingQuestion: RuntimePendingQuestion | null = null;
  private readonly approvalIds = new Map<string, string>();
  private view: ConversationView | undefined;
  private processing: Promise<void> = Promise.resolve();
  private ready = false;
  private stopped = false;
  private readonly pendingSubmissions = new Map<SubmissionId, SubmissionRecord>();
  private readonly inputs = new Map<SubmissionId, InputView>();
  private readonly entries = new Map<EntryId, EntryRecord>();
  private entriesVersion = 0;
  private readonly entrySlices = new WeakMap<
    InputView,
    { version: number; start: EntryId | undefined; next: number; entries: EntryRecord[] }
  >();
  /** Terminal IDs for this mount; a delayed view may still name an already settled input. */
  private readonly settled = new Set<SubmissionId>();
  private newest: EntryId | undefined;
  private contextInput: { entry: EntryId; messageId: string } | undefined;
  private usageEstimate:
    | {
        conversationId: ConversationView['conversation']['id'];
        through: EntryId;
        value: Pick<RuntimeContextUsage, 'tokens' | 'estimated'>;
      }
    | undefined;
  private contextUsage: RuntimeContextUsage | null = null;
  private live: Readonly<LiveState> = {};
  private retrying = false;
  private readonly toolStates = new Map<string, 'running' | 'input-available' | 'interrupted'>();
  private readonly nestedToolsByParent = new Map<string, RuntimeToolProgress['calls']>();
  private readonly nestedToolArguments = new WeakMap<object, string>();

  constructor(
    private readonly runtime: PiDurableRuntime,
    private readonly lane: RuntimeLane,
    private readonly listener: (event: RuntimeConversationEvent) => void,
  ) {}

  async start(): Promise<RuntimeConversationSnapshot> {
    if (this.unsubscribeSubmissions) throw new Error('The Pi observer is already attached.');
    this.stopped = false;
    // Subscribe first: a whole run, or a queued withdrawal, can happen between view frames.
    this.unsubscribeSubmissions = await this.runtime.observeSubmissions(
      laneKey(this.lane),
      (records) => {
        for (const record of records)
          if (record.type === 'input') this.pendingSubmissions.set(record.id, record);
        if (this.ready && this.pendingSubmissions.size) this.flushCommits();
      },
    );
    try {
      const stream = await this.runtime.watch(laneKey(this.lane));
      this.stream = stream;
      // Custom docs are outside the watch. Attach before the initial read so a racing commit
      // invalidates it and schedules another projection, even without a new LiveDoc frame.
      this.unsubscribeInteractions = this.runtime.observePendingInteractions(
        stream.value.conversation.id,
        () => {
          this.interactionsDirty = true;
          if (this.ready) this.flushCommits();
        },
      );
      this.metadataDirty = false;
      this.unsubscribeMetadata = this.runtime.observeSubmissionMetadata?.(() => {
        this.metadataDirty = true;
        if (this.ready) this.flushCommits();
      });
      await this.advance(stream.value, true);
      const snapshot = this.snapshot();
      this.ready = true;
      stream.start(async (call) => {
        if (call.kind === 'value') await this.enqueue(call.value);
      });
      // The initial read may already see a terminal record. Deliver it after the snapshot too.
      if (
        this.metadataDirty ||
        this.interactionsDirty ||
        this.pendingSubmissions.size ||
        [...this.inputs.values()].some(({ record }) => isTerminal(record))
      )
        this.flushCommits();
      return snapshot;
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.ready = false;
    this.unsubscribeSubmissions?.();
    this.unsubscribeSubmissions = undefined;
    this.unsubscribeInteractions?.();
    this.unsubscribeInteractions = undefined;
    this.unsubscribeMetadata?.();
    this.unsubscribeMetadata = undefined;
    const stream = this.stream;
    this.stream = undefined;
    await stream?.stop();
    await this.processing;
    this.view = undefined;
    this.pendingSubmissions.clear();
    this.inputs.clear();
    this.entries.clear();
    this.entriesVersion++;
    this.settled.clear();
    this.toolStates.clear();
    this.approvalIds.clear();
    this.interactionsDirty = true;
    this.metadataDirty = false;
    this.approvals = [];
    this.questions = [];
    this.pendingApprovals = [];
    this.pendingQuestion = null;
    this.nestedToolsByParent.clear();
    this.newest = undefined;
    this.contextInput = undefined;
    this.usageEstimate = undefined;
    this.contextUsage = null;
    this.live = {};
    this.retrying = false;
  }

  /** Reuse the coherent watch frame, including the uncommitted provider text, only on demand. */
  readReasoningTurn(lane: RuntimeLane, messageId: string) {
    if (this.stopped || !this.ready || laneKey(lane) !== laneKey(this.lane)) return undefined;
    const input = [...this.inputs.values()].find(
      (item) => this.storedSubmission(item).assistantMessageId === messageId,
    );
    return input ? this.project(input, true) : undefined;
  }

  private storedSubmission(input: InputView): PiStoredSubmission {
    return (input.stored ??= readPiSubmission(input.metadata));
  }

  private flushCommits() {
    // Commit observers only buffer synchronously. All Session reads happen on this async queue.
    void this.enqueue().catch((error) => {
      logger.error('Could not project committed Pi state', {
        sessionId: this.lane.sessionId,
        slot: this.lane.slot,
        error,
      });
    });
  }

  private enqueue(view?: ConversationView): Promise<void> {
    const pending = this.processing.then(async () => {
      const next = view ?? this.view;
      if (!this.stopped && next) await this.advance(next);
    });
    const reported = pending.catch((error: unknown) => {
      if (!this.stopped) {
        if (isStorageOutOfMemoryError(error) || error instanceof RuntimeCorruptLaneError) {
          this.listener({ type: 'projection.failed', error });
        } else if (error instanceof ZodError) {
          this.listener({
            type: 'projection.failed',
            error: new RuntimeCorruptLaneError('Durable Pi turn state failed schema validation.', {
              lane: this.lane,
              cause: error,
            }),
          });
        }
      }
      throw error;
    });
    this.processing = reported.catch(() => {});
    return reported;
  }

  private async advance(view: ConversationView, initial = false) {
    const changes = [...this.pendingSubmissions.values()];
    this.pendingSubmissions.clear();
    const refreshMetadata = this.metadataDirty;
    this.metadataDirty = false;
    try {
      const live = (view.docs['pi.live'] as Readonly<LiveState> | undefined) ?? {};
      const inbox = (view.docs['pi.inbox'] as Readonly<InboxState> | undefined)?.items ?? [];
      const visibleIds = new Set([...(live.run?.inputs ?? []), ...inbox.map((item) => item.id)]);
      const previousContext = this.contextStatus();
      const previousUsage = this.contextUsage;
      const previousQueue = this.queueKey();
      const records = new Map(changes.map((record) => [record.id, record]));
      const missing = [...new Set([...visibleIds, ...records.keys()])].filter(
        (id) => !this.inputs.has(id) && !this.settled.has(id),
      );
      for (const input of await this.runtime.submissions(missing)) {
        if (input.record.type !== 'input') continue;
        if (input.metadata?.supersededBy) {
          this.settled.add(input.record.id);
          continue;
        }
        this.inputs.set(input.record.id, input);
      }
      for (const record of records.values()) {
        if (record.type !== 'input' || this.settled.has(record.id)) continue;
        const input = this.inputs.get(record.id);
        // A read can already see a later commit than the one that scheduled this callback.
        if (input && isTerminal(input.record) && !isTerminal(record)) continue;
        const metadata = input?.metadata ?? (await this.runtime.submissionMetadata(record));
        if (metadata?.supersededBy) {
          this.inputs.delete(record.id);
          this.settled.add(record.id);
          continue;
        }
        this.inputs.set(record.id, {
          record,
          metadata,
          stored: input?.stored,
          terminalEntries: input?.terminalEntries,
        });
      }
      if (refreshMetadata) {
        for (const [id, input] of this.inputs) {
          const metadata = await this.runtime.submissionMetadata(input.record);
          if (metadata?.supersededBy) {
            this.inputs.delete(id);
            this.settled.add(id);
            continue;
          }
          input.metadata = metadata;
          input.stored = undefined;
        }
      }

      const through = view.entries.at(-1)?.id ?? view.before;
      let contextUsage = previousUsage;
      try {
        contextUsage = await this.readContextUsage(view.conversation.id, through);
      } catch (error) {
        if (
          initial ||
          isStorageOutOfMemoryError(error) ||
          (error as { name?: string } | undefined)?.name === 'AbortError'
        )
          throw error;
        logger.warn('Could not update Pi context usage', error as Error, {
          sessionId: this.lane.sessionId,
          slot: this.lane.slot,
        });
      }
      const gap =
        view.before !== undefined && (this.newest === undefined || view.before > this.newest);
      let committedCompactionEntryId: number | undefined;
      for (const entry of view.entries === this.view?.entries ? [] : view.entries) {
        if (
          !initial &&
          (this.newest === undefined || entry.id > this.newest) &&
          CompactionEntry.is(entry)
        ) {
          committedCompactionEntryId = Number(entry.id);
          logger.info('Pi durable context compaction', {
            sessionId: this.lane.sessionId,
            slot: this.lane.slot,
            operation: 'pi.compaction',
            entryId: committedCompactionEntryId,
            reasonCode: entry.data?.reason,
            outcome: 'committed',
          });
        }
        this.rememberEntry(entry);
      }
      for (const input of this.inputs.values()) {
        const { record } = input;
        if (record.entry === undefined) continue;
        const terminal = isTerminal(record);
        if (!terminal && !gap && this.entries.has(record.entry)) continue;
        if (!terminal && (through === undefined || through < record.entry)) continue;
        // A terminal result must include the entire turn, even if the watch never showed it.
        const entries = await this.runtime.turnEntries(
          laneKey(this.lane),
          record,
          BACKGROUND_CONTEXT,
          terminal ? undefined : through,
        );
        if (terminal) input.terminalEntries = entries;
        for (const entry of entries) this.rememberEntry(entry);
      }
      if (this.interactionsDirty) await this.readInteractions(view.conversation.id);
      if (this.stopped) return;
      const previousRun = this.live.run;
      this.logProgress(live);
      this.retrying =
        live.generation?.retry !== undefined ||
        (this.retrying &&
          live.generation !== undefined &&
          (live.generation.message === undefined ||
            live.generation.message.stopReason === 'error' ||
            !hasResponseContent(live.generation.message)));
      this.live = live;
      this.view = view;
      this.newest = through;
      this.contextUsage = contextUsage;
      const previousApprovals = this.pendingApprovals;
      const previousQuestion = this.pendingQuestion;
      this.pendingApprovals = this.approvals
        .filter((item) => hasLiveTool(live, item.toolCallId, item.taskId))
        .map(({ taskId: _taskId, ...item }) => item);
      const activeQuestion = this.questions.find((item) =>
        hasLiveTool(live, item.toolCallId, item.taskId),
      );
      this.pendingQuestion = activeQuestion
        ? (({ taskId: _taskId, ...item }) => item)(activeQuestion)
        : null;
      this.approvalIds.clear();
      for (const approval of this.pendingApprovals)
        this.approvalIds.set(approval.toolCallId, approval.id);
      this.toolStates.clear();
      for (const tool of live.tools ?? []) {
        if (tool.status !== 'done')
          this.toolStates.set(
            tool.callId,
            tool.status === 'running' || tool.status === 'waiting' ? 'running' : 'input-available',
          );
        else if (tool.entry === undefined) this.toolStates.set(tool.callId, 'interrupted');
      }
      this.nestedToolsByParent.clear();
      for (const tool of live.nestedTools ?? []) {
        let children = this.nestedToolsByParent.get(tool.parentCallId);
        if (!children) {
          children = [];
          this.nestedToolsByParent.set(tool.parentCallId, children);
        }
        const subject = formatPiToolSubject(extractPiToolSubject(tool.arguments));
        children.push({
          id: tool.callId,
          name: tool.name,
          ...(subject ? { subject } : {}),
          args: this.nestedToolArgumentPreview(tool.arguments),
          status: tool.summary
            ? tool.summary.isError
              ? 'error'
              : 'ok'
            : tool.status === 'done'
              ? 'interrupted'
              : tool.status === 'waiting' || tool.status === 'sleeping'
                ? 'pending'
                : tool.status,
        });
      }
      if (initial) return;

      if (
        this.pendingApprovals.length !== previousApprovals.length ||
        this.pendingApprovals.some(
          (approval, index) =>
            approval !== previousApprovals[index] &&
            canonicalJson(approval) !== canonicalJson(previousApprovals[index]!),
        )
      )
        this.listener({ type: 'approvals.updated', approvals: this.pendingApprovals });
      if (
        this.pendingQuestion !== previousQuestion &&
        canonicalJson(this.pendingQuestion) !== canonicalJson(previousQuestion)
      )
        this.listener({ type: 'question.updated', question: this.pendingQuestion });
      if (this.contextStatus() !== previousContext)
        this.listener({ type: 'context.updated', status: this.contextStatus() });
      if (committedCompactionEntryId !== undefined)
        this.listener({ type: 'compaction.committed', entryId: committedCompactionEntryId });
      if (
        this.contextUsage?.messageId !== previousUsage?.messageId ||
        this.contextUsage?.tokens !== previousUsage?.tokens ||
        this.contextUsage?.estimated !== previousUsage?.estimated
      )
        this.listener({ type: 'context.usage.updated', usage: this.contextUsage });
      const projectedStatuses = new Map<SubmissionId, RuntimeDurableTurn['status']>();
      for (const input of this.inputs.values()) {
        // Queued inputs do not stream; queue changes are published via queue.updated.
        if (input.record.status === 'queued') continue;
        // A placed record can outpace its run frame while the old inbox still names it.
        if (input.record.status === 'placed' && !live.run?.inputs.includes(input.record.id))
          continue;
        if (input.record.status === 'unanswered') {
          const stored = this.storedSubmission(input);
          const taskId = live.runFailure?.inputs.includes(input.record.id)
            ? live.runFailure.taskId
            : [live.run, previousRun].find((run) => run?.inputs.includes(input.record.id))?.taskId;
          logger.error('Pi durable run ended without an answer', {
            sessionId: this.lane.sessionId,
            slot: this.lane.slot,
            operation: 'pi.run',
            ...(taskId !== undefined ? { taskId: Number(taskId) } : {}),
            reasonCode: input.record.reason,
            requestId: stored.requestId,
            turnId: stored.turnId,
            assistantMessageId: stored.assistantMessageId,
          });
        }
        const turn = this.project(input);
        projectedStatuses.set(input.record.id, turn.status);
        this.listener({ type: 'turn.updated', turn });
      }
      if (this.queueKey() !== previousQueue)
        this.listener({ type: 'queue.updated', queue: this.snapshot().queue });
      for (const [id, input] of this.inputs)
        if (
          isTerminal(input.record) ||
          (this.live.run?.inputs.includes(id) &&
            (projectedStatuses.get(id) ?? this.project(input).status) === 'completed')
        ) {
          this.settled.add(id);
          this.inputs.delete(id);
        }
      const earliest = Math.min(
        ...[...this.inputs.values()].flatMap(({ record }) =>
          record.entry === undefined ? [] : [record.entry],
        ),
      );
      for (const id of this.entries.keys())
        if (id < earliest && this.entries.delete(id)) this.entriesVersion++;
    } catch (error) {
      if (refreshMetadata) this.metadataDirty = true;
      for (const record of changes)
        if (!this.pendingSubmissions.has(record.id)) this.pendingSubmissions.set(record.id, record);
      throw error;
    }
  }

  private rememberEntry(entry: EntryRecord) {
    if (this.entries.get(entry.id) === entry) return;
    this.entries.set(entry.id, entry);
    this.entriesVersion++;
  }

  private nestedToolArgumentPreview(
    args: NonNullable<LiveState['nestedTools']>[number]['arguments'],
  ) {
    if (args === null || typeof args !== 'object') return JSON.stringify(args).slice(0, 1000);
    // Pi publishes immutable LiveDoc revisions, reusing unchanged argument objects.
    let preview = this.nestedToolArguments.get(args);
    if (preview === undefined) {
      preview = JSON.stringify(args).slice(0, 1000);
      this.nestedToolArguments.set(args, preview);
    }
    return preview;
  }

  private async readContextUsage(
    conversationId: ConversationView['conversation']['id'],
    through: EntryId | undefined,
  ): Promise<RuntimeContextUsage | null> {
    if (conversationId !== this.view?.conversation.id) {
      this.contextInput = undefined;
      this.usageEstimate = undefined;
      if (through !== undefined) {
        const latest = await this.runtime.latestInput(laneKey(this.lane), through);
        if (latest?.record.entry !== undefined)
          this.contextInput = {
            entry: latest.record.entry,
            messageId: readPiSubmission(latest.metadata).assistantMessageId,
          };
      }
    }
    // A terminal notification can precede its watch frame. Retain the anchor after settlement
    // and publish a count only once the frame includes the input.
    for (const input of this.inputs.values()) {
      const entry = input.record.entry;
      if (
        entry !== undefined &&
        (this.contextInput === undefined || entry > this.contextInput.entry)
      )
        this.contextInput = {
          entry,
          messageId: this.storedSubmission(input).assistantMessageId,
        };
    }
    if (through === undefined || !this.contextInput || this.contextInput.entry > through)
      return null;
    // Committed entries are immutable. A different tail or conversation identifies a new range.
    if (
      this.usageEstimate?.conversationId !== conversationId ||
      this.usageEstimate.through !== through
    ) {
      const value = await this.runtime.contextUsageEstimate(laneKey(this.lane), through);
      this.usageEstimate = { conversationId, through, value };
    }
    return {
      messageId: this.contextInput.messageId,
      canCompact: true,
      ...this.usageEstimate.value,
    };
  }

  private async readInteractions(conversationId: ConversationView['conversation']['id']) {
    this.interactionsDirty = false;
    try {
      const [approvals, questions] = await Promise.all([
        this.runtime.snapshotDocument(PiPendingApprovalsDoc, conversationId),
        this.runtime.snapshotDocument(PiPendingQuestionsDoc, conversationId),
      ]);
      this.approvals = Object.entries(approvals?.items ?? {})
        .map(([id, { key: _key, sessionApprovalKey, ...item }]) => ({
          id,
          ...item,
          ...(sessionApprovalKey ? { canRemember: true } : {}),
        }))
        .sort((a, b) => a.requestedAt - b.requestedAt || a.id.localeCompare(b.id));
      this.questions = Object.values(questions?.items ?? {})
        .map(({ key: _key, ...item }) => item)
        .sort((a, b) => a.requestedAt - b.requestedAt || a.toolCallId.localeCompare(b.toolCallId));
    } catch (error) {
      this.interactionsDirty = true;
      throw error;
    }
  }

  private queuedInputs() {
    const inbox = (this.view?.docs['pi.inbox'] as Readonly<InboxState> | undefined)?.items ?? [];
    const order = new Map(inbox.map((item, index) => [item.id, index]));
    return [...this.inputs.values()]
      .filter((input) => input.record.status === 'queued')
      .sort(
        (a, b) =>
          (order.get(a.record.id) ?? inbox.length) - (order.get(b.record.id) ?? inbox.length) ||
          a.record.id - b.record.id,
      );
  }

  private isPendingSteer(input: InputView) {
    return this.live.run !== undefined && this.storedSubmission(input).metadata.steer === true;
  }

  private queueKey() {
    return this.queuedInputs()
      .map((input) => {
        const stored = this.storedSubmission(input);
        const parent = stored.metadata.parentMessageId;
        return `${input.record.id}:${stored.requestId}:${Number(this.isPendingSteer(input))}:${typeof parent === 'string' ? parent : ''}`;
      })
      .join(',');
  }

  private snapshot(): RuntimeConversationSnapshot {
    const id = this.live.run?.inputs.at(-1);
    const active = id === undefined ? undefined : this.inputs.get(id);
    return {
      activeTurn: active && !isTerminal(active.record) ? this.project(active) : null,
      contextStatus: this.contextStatus(),
      contextUsage: this.contextUsage,
      pendingApprovals: this.pendingApprovals,
      pendingQuestion: this.pendingQuestion,
      queue: this.queuedInputs().map((input) => {
        const turn = this.project(input);
        if (turn.metadata.steer !== true || this.isPendingSteer(input)) return turn;
        return { ...turn, metadata: { ...turn.metadata, steer: false } };
      }),
    };
  }

  private contextStatus(): 'compacting' | 'compaction-failed' | null {
    if (
      this.live.compactions?.some(
        (compaction) => compaction.blocking || compaction.trigger === 'manual',
      )
    )
      return 'compacting';
    return !this.live.compactions?.length && this.live.compactionFailure
      ? 'compaction-failed'
      : null;
  }

  private logProgress(live: Readonly<LiveState>) {
    const context = { sessionId: this.lane.sessionId, slot: this.lane.slot };
    for (const compaction of live.compactions ?? [])
      if (!this.live.compactions?.some((previous) => previous.taskId === compaction.taskId))
        logger.info('Pi durable context compaction', {
          ...context,
          operation: 'pi.compaction',
          taskId: Number(compaction.taskId),
          reasonCode: compaction.trigger,
          blocking: compaction.blocking,
          outcome: 'started',
        });
    for (const previous of this.live.compactions ?? [])
      if (!live.compactions?.some((compaction) => compaction.taskId === previous.taskId))
        logger.info('Pi durable context compaction', {
          ...context,
          operation: 'pi.compaction',
          taskId: Number(previous.taskId),
          reasonCode: previous.trigger,
          blocking: previous.blocking,
          outcome: live.compactionFailure?.taskId === previous.taskId ? 'failed' : 'ended',
        });
    if (live.generation?.retry && live.generation.retry !== this.live.generation?.retry)
      logger.warn('Pi durable generation retry scheduled', {
        ...context,
        operation: 'pi.retry',
        retryAttempt: live.generation.attempt,
        retryDelayMs: Math.max(0, live.generation.retry.at - live.generation.retry.from),
      });
  }

  private project(input: InputView, fullReasoning = false) {
    const running =
      input.record.status === 'placed' && this.live.run?.inputs.includes(input.record.id) === true;
    const start = input.record.entry;
    const next = Math.min(
      ...[...this.inputs.values()].flatMap(({ record }) =>
        record.entry !== undefined && start !== undefined && record.entry > start
          ? [record.entry]
          : [],
      ),
    );
    let entries = input.terminalEntries;
    if (entries === undefined) {
      let slice = this.entrySlices.get(input);
      if (slice?.version !== this.entriesVersion || slice.start !== start || slice.next !== next) {
        slice = {
          version: this.entriesVersion,
          start,
          next,
          entries: [...this.entries.values()]
            .filter((entry) => start !== undefined && entry.id >= start && entry.id < next)
            .sort((a, b) => a.id - b.id),
        };
        this.entrySlices.set(input, slice);
      }
      entries = slice.entries;
    }
    const active = running && next === Infinity;
    const partial = this.live.generation?.message as AssistantMessage | undefined;
    const turn = projectPiTurn({
      lane: this.lane,
      ...input,
      stored: this.storedSubmission(input),
      entries,
      active,
      continued:
        next !== Infinity &&
        (running ||
          (input.record.type === 'input' &&
            input.record.status === 'done' &&
            next <= input.record.answer) ||
          [...this.inputs.values()].some(
            (candidate) =>
              candidate.record.entry === next &&
              this.storedSubmission(candidate).metadata.steer === true,
          )),
      fullReasoning,
      toolStates: this.toolStates,
      approvalIds: this.approvalIds,
      nestedToolsByParent: this.nestedToolsByParent,
      ...(active && partial
        ? {
            partial,
            partialId: `pi:live:${input.record.id}:${this.live.generation?.attempt ?? 0}`,
          }
        : {}),
    });
    if (!active) return turn;
    const retry = this.retrying ? this.live.generation?.retry : undefined;
    return {
      ...turn,
      ...(this.retrying ? { isRetrying: true } : {}),
      ...(retry ? { retryAt: retry.at } : {}),
      isPaused: false,
    };
  }
}

function isTerminal(record: SubmissionRecord) {
  return record.status === 'done' || record.status === 'unanswered';
}
