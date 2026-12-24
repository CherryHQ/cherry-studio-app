import { ReasoningEffortOptionSchema } from '@cherrystudio/universal/types/aiSdk';
import { v7 as uuidv7 } from 'uuid';
import { ZodError, z } from 'zod';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type {
  BackgroundReplyLifecycle,
  BackgroundReplyTurn,
} from '@/backend/services/backgroundReply';
import {
  computeNextAutoModelChoice,
  readAutoModelMetadata,
} from '@/backend/services/cloud/autoModelRouter';
import type { KeepAliveLease } from '@/backend/services/keepAlive/KeepAliveCoordinator';
import type { AgentSkillWorkflow } from '@/backend/services/skill';
import type { SwarmService, SwarmWorkerExecutor } from '@/backend/services/swarm';
import { traceErrorAttributes } from '@/backend/utils/diagnosticTrace';
import {
  AgentCancelSubmissionInputSchema,
  AgentCancelTurnInputSchema,
  AgentDeleteSessionInputSchema,
  AgentDeleteTurnInputSchema,
  AgentEditUserMessageInputSchema,
  AgentEditMessageInputSchema,
  AgentEventSchema,
  AgentForkSessionInputSchema,
  AgentInputPartSchema,
  AgentMessageSiblingSchema,
  AgentProtocolError,
  AgentReadReasoningInputSchema,
  AgentReadToolOutputInputSchema,
  isDeferredToolOutput,
  AgentToolOutputDetailSchema,
  AgentReasoningDetailSchema,
  AgentRenameSessionInputSchema,
  AgentRespondApprovalInputSchema,
  AgentRespondQuestionSchema,
  AgentRetryMessageInputSchema,
  AgentSelectMessageInputSchema,
  AgentSessionSnapshotSchema,
  AgentStartSessionInputSchema,
  AgentSubmitMessageInputSchema,
  AgentToolResultSchema,
  AgentUserAnswersSchema,
  pickTextReferenceFields,
  remapEditedTextReferences,
  validateUserAnswers,
  type SubagentTask,
  type SubagentRun,
  type AgentApprovalView,
  type AgentContextUsage,
  type AgentErrorView,
  type AgentEvent,
  type AgentInputPart,
  type AgentMessagePart,
  type AgentMessageSibling,
  type AgentMessageView,
  type AgentPendingQuestion,
  type AgentProtocol,
  type AgentQueuedInput,
  type AgentSessionObservation,
  type AgentSessionStatus,
  type AgentSessionView,
  type AgentStartSessionInput,
  type AgentSubmitMessageInput,
  type AgentTurnView,
} from '@/shared/contracts/agent';
import { BackupError } from '@/shared/contracts/backup';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { isHealthToolRef } from '@/shared/data/types/builtInTool';
import { FileEntryIdSchema, type FileEntryId, filenameExtension } from '@/shared/data/types/file';
import { fileNameKey, workspacePathSegments } from '@/shared/data/types/fileLibrary';
import { parseUniqueModelId, type UniqueModelId } from '@/shared/data/types/model';
import type { TraceContext } from '@/shared/data/types/trace';
import { projectAgentMessageDisplay } from '@/shared/utils/agentMessageDisplay';
import { applyReplyEdits } from '@/shared/utils/assistantReply';
import { deepEqual } from '@/shared/utils/deepEqual';
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';

import type { ManagedFileResolver } from '../resources/managedFileResolver';
import {
  DURABLE_SUBAGENT_TOOL_NAMES,
  LANES_PER_SESSION,
  RuntimeCompactionError,
  RuntimeCorruptLaneError,
  RuntimeToolDiscoveryError,
  RuntimeToolUnavailableError,
  canAnchorCurrentContextCheckpoint,
  isStorageOutOfMemoryError,
  laneKey,
  raceAbort,
  runtimeLane,
  sameLane,
  type DurableAgentRuntime,
  type RuntimeLane,
  type RuntimeConversationEvent,
  type RuntimeConversationSeed,
  type RuntimeContextUsage,
  type RuntimeDurableTurn,
  type RuntimeExecutionIdentity,
  type RuntimeExecutionPorts,
  type RuntimeJsonValue,
  type RuntimePendingApproval,
  type RuntimePendingQuestion,
  type RuntimeToolCall,
  type RuntimeToolRef,
  type RuntimeTool,
  type RuntimeTurnTiming,
} from '../runtime';
import type {
  AgentSessionStore,
  EditMessageInput,
  ReserveSubmissionResult,
} from '../sessionStore/AgentSessionStore';
import { settleInterruptedAssistantParts } from '../sessionStore/messageSettlement';
import { resolveWriteFilePath, WRITE_FILE_TOOL_NAME } from '../tools/writeFileTool';
import type { MobileAgentHostNaming, MobileAgentHostPorts } from './agentHostTypes';
import { createImageRequestTool } from './agentImageGeneration';
import {
  type AgentSystemPromptSwarmContext,
  answerRetryInstructions,
  buildInitialSkillInstructions,
  buildAgentSystemPrompt,
} from './agentSystemPrompt';
import {
  durableRuntimeTiming,
  DurableTurnMetadataSchema,
  projectDurableHostTurn,
} from './durableHostProjection';
import { chooseLanes, type LaneChoice, type LaneTail } from './lanePlanning';
import { toAgentApprovalView, toAgentErrorView } from './runtimeProjection';
import { SubagentCoordinator } from './SubagentCoordinator';
import { toolResultDiagnostics } from './toolResultDiagnostics';
import { materializeRuntimeAttachments } from './turnAttachments';
import {
  loadTurnAgent,
  loadTurnContext,
  prepareDurableTurn,
  prepareInitialTurn,
  prepareQueuedTurn,
  prepareTurn,
  type TurnPlan,
  type TurnScope,
  type TurnPreparationDependencies,
} from './turnPreparation';
import {
  collectNestedToolParents,
  runtimeUserText,
  toRuntimeHistory,
  toRuntimeInputParts,
  type RuntimeAttachmentContents,
} from './turnRuntimeInput';
import { TurnUserQuestions } from './TurnUserQuestions';

const logger = loggerService.withContext('DurableAgentHost');
type TrustedMessageDelta = Extract<
  Extract<AgentEvent, { type: 'message.delta' }>['delta'],
  { op: 'text.append' | 'part.add' | 'part.replace' | 'tool.input.preview' }
>;
const branchSiblingsSchema = z.array(AgentMessageSiblingSchema).min(2);

type Admission = {
  kind: 'turn' | 'compaction' | 'command';
  controller: AbortController;
  promise: Promise<unknown>;
  started: boolean;
};
type SessionExecution = {
  lease?: KeepAliveLease;
  cancelPreparation?: () => void;
  pendingRequestId?: string;
  completed: boolean;
};
type ApprovalWait = NonNullable<RuntimeTurnTiming['approvals']>[number];
type CommittedCompletedPart = { seq: number; part: AgentMessagePart };
type CompletedPartWrite = {
  committedParts: Map<string, CommittedCompletedPart>;
  /** Status-only candidates corresponding to successfully hydrated and written rows. */
  hydratedReasoning: Map<string, AgentMessagePart>;
  latestParts?: Map<string, CommittedCompletedPart>;
  writeChain: Promise<void>;
  generation: number;
  settling?: boolean;
};
/** Presentation state of one observed working copy. */
type LiveSession = {
  lane: RuntimeLane;
  /** Private conversations surface decisions through the parent's single background reply. */
  parentSessionId?: string;
  /** Persisted task description (`agent_session.name`) for child approval attribution across restarts. */
  subagentDescription?: string;
  waiters: Set<{ requestId: string; resolve: () => void; reject: (error: unknown) => void }>;
  users: Set<string>;
  /** Steered queued assistant placeholders already announced to live listeners. */
  queuedAssistants: Set<string>;
  assistant: AgentMessageView | null;
  active: RuntimeDurableTurn | null;
  queue: readonly RuntimeDurableTurn[];
  /** In-flight submissions and whether the observer has seen a non-queued status. */
  admittingNonQueued: Map<string, boolean>;
  contextStatus: 'compacting' | 'compaction-failed' | null;
  contextUsage: RuntimeContextUsage | null;
  pendingCompactionCheckpoint: boolean;
  unsubscribe: () => Promise<void>;
  background: BackgroundReplyTurn | null;
  backgroundRequestId: string | null;
  /** Another answer of the question completed while this copy held the background reply. */
  backgroundCompleted: boolean;
  /** The running turn as last published for this copy. */
  turn: AgentTurnView | null;
  /** The newest answer this Host submitted to the copy: a hint, never the engine's tail. */
  lastAnswerId: string | null;
  claimingQuestion: boolean;
  question: AgentPendingQuestion | null;
  questions: TurnUserQuestions;
  approvals: Map<
    string,
    { view: AgentApprovalView; resolve: (decision: 'approve' | 'deny') => void }
  >;
  durableApprovals: Map<string, AgentApprovalView>;
  durableApprovalRequests: Map<string, string>;
  durableApprovalWaits: Map<string, ApprovalWait>;
  durableApprovalResponses: Map<
    string,
    {
      decision: 'approve' | 'deny';
      delivered: Promise<boolean>;
    }
  >;
  durableQuestion: AgentPendingQuestion | null;
  durableQuestionAnswerId?: string;
  answeringQuestion?: AgentPendingQuestion;
  autoTurnStates: Map<
    string,
    {
      switchingModelName: string | null;
      resolvedAutoModel?: RuntimeDurableTurn['resolvedAutoModel'];
    }
  >;
};

function pendingApprovals(state: LiveSession): AgentApprovalView[] {
  return [
    ...state.durableApprovals.values(),
    ...[...state.approvals.values()].map(({ view }) => view),
  ];
}

function pendingQuestion(states: readonly LiveSession[]): AgentPendingQuestion | null {
  for (const state of states) {
    const question = state.durableQuestion ?? state.question;
    if (question) return question;
  }
  return null;
}
type PreparedInput = { sessionId: string; turnId: string; plan: TurnPlan };

function hasPlanToolDiscoveryFailure(plan: TurnPlan): boolean {
  return Boolean(
    plan.toolDiscoveryFailures &&
    (plan.toolDiscoveryFailures.mcpCapabilitiesAll ||
      plan.toolDiscoveryFailures.mcpServerIds.size > 0 ||
      plan.toolDiscoveryFailures.systemCapabilitiesAll),
  );
}
type ReplyTarget = LaneChoice & {
  plan: TurnPlan;
  input: Pick<AgentSubmitMessageInput, 'assistantMessageId'>;
  reuseActiveConfiguration?: boolean;
};

/** Runtime options use Pi's `off`; a resubmitted input uses the protocol's `none`. */
function submittedEffort(value: string | undefined) {
  const reasoningEffort = ReasoningEffortOptionSchema.safeParse(
    value === 'off' ? 'none' : value,
  ).data;
  return reasoningEffort ? { reasoningEffort } : {};
}

/** Business operations and disposable presentation over the persistent engine; no model loop. */
export class DurableAgentHost implements AgentProtocol {
  /** Keyed by {@link laneKey}. */
  private readonly live = new Map<string, LiveSession>();
  private readonly attachments = new Map<string, Promise<LiveSession>>();
  /** Null while a turn deletion can invalidate the revision read by an observation. */
  private readonly attachmentGenerations = new Map<string, symbol | null>();
  /** Keep unreadable Sessions' receipts and deny further execution. */
  private readonly recoveryFailures = new Map<
    string,
    'invalid_observation' | 'storage_out_of_memory'
  >();
  private readonly admissions = new Map<string, Admission>();
  private readonly prepared = new Map<string, PreparedInput>();
  // Request-local facts survive a permission refresh. Never retain tool closures or a readable scope.
  private readonly admittedResources = new Map<
    string,
    {
      files?: Set<FileEntryId>;
      skills?: TurnPlan['skills']['live'];
    }
  >();
  /** Branch alternatives by {@link siblingKey}, refreshed when a sibling set changes. */
  private readonly branchSiblings = new Map<string, AgentMessageSibling[]>();
  /** Pi cannot replay app-observed waits. Keep them until Cherry commits the terminal row. */
  private readonly approvalWaits = new Map<string, ApprovalWait[]>();
  private readonly preparing = new Map<string, Promise<PreparedInput>>();
  private readonly listeners = new Map<string, Set<(event: AgentEvent) => void>>();
  private static readonly MAX_STORED_CONTEXT_USAGE_CACHE = 32;
  /** Read-side estimates for observed branches without a matching working copy. */
  private readonly storedContextUsages = new Map<string, RuntimeContextUsage>();
  /** Bounded cache of stored estimates across reopens, invalidated by revision/node/agent key. */
  private readonly storedContextUsageCache = new Map<
    string,
    { key: string; usage: RuntimeContextUsage }
  >();
  /** Active background stored-usage reads by sessionId, aborted on unsubscribe, suspend, or close. */
  private readonly storedContextUsageRefreshes = new Map<
    string,
    { key: string; epoch: number; controller: AbortController; promise: Promise<void> }
  >();
  /** Monotonic per-session generation preventing stale async usage reads from clobbering newer ones. */
  private readonly storedContextUsageEpochs = new Map<string, number>();
  private readonly statuses = new Map<string, AgentSessionStatus>();
  private readonly statusListeners = new Map<string, Set<() => void>>();
  private readonly allStatusListeners = new Set<() => void>();
  private readonly deleting = new Set<string>();
  private readonly deletingAgents = new Set<string>();
  private readonly startingAgentSessions = new Map<string, Set<string>>();
  /** Null awaits the fork's first input; an id identifies its leading answer for naming. */
  private readonly forksToName = new Map<string, string | null>();
  private readonly pendingWrites = new Set<Promise<unknown>>();
  private readonly completedPartWrites = new Map<string, CompletedPartWrite>();
  private readonly backgroundSessionReads = new Map<string, Promise<AgentSessionView | null>>();
  private readonly parentWrites = new Map<string, Promise<void>>();
  private readonly settlements = new Map<string, Promise<void>>();
  private readonly checkpointCaptures = new Map<string, Promise<void>>();
  private readonly controller = new AbortController();
  private readonly naming: MobileAgentHostNaming;
  readonly subagents?: SubagentCoordinator;
  private readonly workspaceWrites = new Map<string, Promise<void>>();
  private accepting = false;
  private publishedAccepting = false;
  private readonly acceptingListeners = new Set<() => void>();
  private closing: Promise<void> | undefined;
  private suspension: Promise<void> | undefined;
  private resuming: Promise<void> | undefined;
  private suspended = false;
  /** A failing stored turn can only trigger one automatic reopen until new input is admitted. */
  private storageRecovery: 'idle' | 'scheduled' | 'attempted' = 'idle';
  private storageOutOfMemory = false;
  private autoReopen:
    | {
        kind: 'storage' | 'lease' | 'storage-failed';
        cancelled: boolean;
        promise: Promise<void>;
      }
    | undefined;
  private workWatch: { unsubscribe(): Promise<void> } | undefined;
  private executionLease: KeepAliveLease | undefined;
  /** One stable lease per user-started Session, independent of reply presentation. */
  private readonly sessionExecutions = new Map<string, SessionExecution>();
  private screenAwakeLease: { release(): void } | undefined;
  /** Cancelling is published before Pi updates its stored running turn. */
  private readonly screenSuppressedRequests = new Set<string>();

  private skillWorkflow: AgentSkillWorkflow | undefined;
  private swarm: SwarmService | undefined;

  configureSkills(workflow: AgentSkillWorkflow): void {
    this.skillWorkflow = workflow;
  }

  configureSwarm(swarm: SwarmService): void {
    this.swarm = swarm;
    if (this.accepting) {
      void this.attachSwarmExecutor().catch((error: unknown) => {
        swarm.configureExecutor(undefined);
        logger.error('Swarm recovery failed', error as Error);
      });
    }
  }

  private async loadConversationSwarmContext(
    sessionId: string,
  ): Promise<AgentSystemPromptSwarmContext | undefined> {
    if (!this.swarm) return undefined;
    const swarm = await this.swarm.getBySession(sessionId).catch(() => null);
    if (!swarm) return undefined;
    return {
      swarmId: swarm.id,
      title: swarm.title,
    };
  }

  private async attachSwarmExecutor(): Promise<void> {
    if (!this.swarm) return;
    this.swarm.configureExecutor(this.createSwarmWorkerExecutor());
    await this.swarm.reconcileInterrupted();
  }

  private async assertSwarmMode(parentSessionId: string) {
    if (!this.accepting || this.suspended || this.deleting.has(parentSessionId))
      throw new Error('Swarm dispatch unavailable.');
    const session = await this.store.getSession(parentSessionId);
    const agent = session && (await this.ports.agents.getAgent(session.agentId, session.model));
    if (!session || agent?.mode !== 'standard') throw new Error('Swarm requires standard mode.');
    return session;
  }

  private async stopSwarmTurn(sessionId: string, answerId: string) {
    for (const state of await this.attachedLanes(sessionId)) {
      const turn = [state.active, ...state.queue].find(
        (item) => item?.assistantMessageId === answerId,
      );
      if (turn) await this.cancelTurn({ sessionId, turnId: turn.identity.turnId });
    }
  }

  private createSwarmWorkerExecutor(): SwarmWorkerExecutor {
    return {
      assertStandardMode: async (parentId) => {
        await this.assertSwarmMode(parentId);
      },
      dispatchWorker: async (input, signal, onSessionBound) => {
        const parent = await this.assertSwarmMode(input.parentSessionId);
        if (!this.subagents) {
          throw new Error('Subagent delegation is unavailable.');
        }
        // Workbench posts target the selected branch, even if another lane is active.
        const originId = input.originMessageId ?? parent.activeNodeId;
        if (!originId) {
          throw new Error('Missing parent assistant message for swarm worker dispatch.');
        }
        const sessionId = input.existingSessionId ?? uuidv7();
        const userId = uuidv7();
        const answerId = uuidv7();
        const callId = `swarm:${input.swarmId}:${input.memberName}:${originId}:${input.contextMode}:${answerId}`;

        const command = input.existingSessionId
          ? ({ action: 'message', id: input.existingSessionId, message: input.prompt } as const)
          : ({
              action: 'start',
              description: `@${input.memberName}`,
              prompt: input.prompt,
              fork: input.contextMode === 'fork',
              read_only: false,
              ...(input.modelId ? { model: input.modelId } : {}),
            } as const);

        const summary = await this.subagents.invoke(
          {
            parentId: input.parentSessionId,
            originId,
            swarm: {
              id: input.swarmId,
              memberName: input.memberName,
              fork: input.contextMode === 'fork',
              previousAnswerId: input.previousAnswerId,
              delegation: input.delegation,
              bind: async (delegation) => {
                await onSessionBound?.({ sessionId, answerId, delegation });
              },
            },
            sessionId,
            userId,
            answerId,
            callId,
            workspaceFolderId: input.workspaceFolderId ?? null,
          },
          command,
          signal,
        );
        if (Array.isArray(summary)) {
          throw new Error('Unexpected list response from subagent worker dispatch.');
        }
        const lastRun = summary.runs.at(-1);
        const state =
          lastRun?.state === 'completed'
            ? 'completed'
            : lastRun?.state === 'stopped'
              ? 'stopped'
              : lastRun?.state === 'failed'
                ? 'failed'
                : 'interrupted';
        return {
          sessionId: summary.id,
          answerId: lastRun?.answerId ?? answerId,
          state,
          ...(summary.report ? { report: summary.report } : {}),
          ...(lastRun?.error ? { error: lastRun.error } : {}),
          files: summary.files,
        };
      },
      stopWorker: async (parentSessionId, sessionId, answerId) => {
        if ((await this.store.subagents?.parentId(sessionId)) !== parentSessionId) return;
        await this.subagents?.stopTask(parentSessionId, sessionId, answerId);
        // A detached invoke can already be marked stopped while Pi still owns the turn.
        await this.stopSwarmTurn(sessionId, answerId);
      },
      reconcileWorker: async (parentSessionId, sessionId, worker) => {
        const children = await this.store.subagents?.list(parentSessionId);
        const owned = children?.find((item) => item.id === sessionId);
        if (
          !owned?.callId?.startsWith(`swarm:${worker.swarmId}:${worker.memberName}:`) ||
          (worker.delegation && owned.callId !== worker.delegation.callId)
        )
          return 'stopped';
        // A recovered worker owns its entire child lane. Withdraw queued inputs
        // together with the active turn so none can start during cancellation.
        let interrupted = false;
        for (const state of await this.attachedLanes(sessionId)) {
          if (
            state.active ||
            state.queue.length ||
            pendingApprovals(state).length ||
            state.durableQuestion ||
            state.question
          ) {
            await this.conversations.abort(state.lane);
            interrupted = true;
          }
        }
        if (interrupted || !worker.delegation) return 'stopped';
        const child = await this.store.getSession(sessionId);
        if (!child?.activeNodeId || child.activeNodeId !== worker.previousAnswerId)
          return 'stopped';
        const answer = await this.store.getMessage(sessionId, child.activeNodeId);
        if (
          answer?.role !== 'assistant' ||
          answer.status === 'cancelled' ||
          answer.status === 'pending' ||
          answer.status === 'streaming'
        )
          return 'stopped';
        return answer.status === 'success' ? 'completed' : 'parked';
      },
    };
  }

  get isReady() {
    return this.accepting;
  }

  isAccepting(): boolean {
    return (
      !this.controller.signal.aborted &&
      !this.storageOutOfMemory &&
      (this.accepting || this.suspended)
    );
  }

  subscribeAccepting(listener: () => void): () => void {
    this.acceptingListeners.add(listener);
    return () => {
      this.acceptingListeners.delete(listener);
    };
  }

  private publishAccepting() {
    const accepting = this.isAccepting();
    if (accepting === this.publishedAccepting) return;
    this.publishedAccepting = accepting;
    for (const listener of this.acceptingListeners) {
      try {
        listener();
      } catch (error) {
        logger.warn('Agent listener failed', error as Error, { operation: 'agent.accepting' });
      }
    }
  }

  hasPendingStorageWork() {
    return (
      !this.accepting ||
      this.deleting.size > 0 ||
      this.deletingAgents.size > 0 ||
      this.startingAgentSessions.size > 0 ||
      this.recoveryFailures.size > 0 ||
      this.admissions.size > 0 ||
      [...this.live.values()].some((state) => state.active || state.queue.length) ||
      this.pendingWrites.size > 0
    );
  }

  private async unfinishedWorkDiagnostics() {
    try {
      const work = await this.conversations.describeUnfinishedWork?.();
      if (!work) return;
      return {
        boundLanes: work.boundLanes,
        unboundConversations: work.unboundConversations,
        unfinishedTasks: work.tasks.total,
        blockedTasks: work.tasks.blocked,
        sleepingTasks: work.tasks.sleeping,
        blockedReasons:
          work.tasks.blockedReasons.filter(diagnosticIdentifier).join('|') || undefined,
        queuedInputs: work.submissions.queuedInputs,
        queuedWrites: work.submissions.queuedWrites,
        placedInputs: work.submissions.placedInputs,
      };
    } catch {
      // An optional diagnostic read must not change recovery or mask the busy rejection.
      return undefined;
    }
  }

  private async storageBusy(): Promise<never> {
    logger.warn('Agent storage busy', {
      operation: 'ai.quiesce',
      reasonCode: 'busy',
      accepting: this.accepting,
      recoveryFailures: this.recoveryFailures.size,
      admissions: this.admissions.size,
      pendingWrites: this.pendingWrites.size,
      activeLive: [...this.live.values()].filter((state) => state.active || state.queue.length)
        .length,
      ...(this.accepting && (await this.unfinishedWorkDiagnostics())),
    });
    throw new BackupError('busy');
  }

  async quiesce() {
    if (
      !this.accepting ||
      this.deleting.size ||
      this.deletingAgents.size ||
      this.startingAgentSessions.size ||
      this.admissions.size ||
      [...this.live.values()].some((state) => state.active || state.queue.length)
    )
      return this.storageBusy();
    await Promise.all([...this.settlements.values()]);
    await this.reconcileUnsettled();
    // A concurrent drain can have queued a check of the same receipts behind ours.
    await Promise.all([...this.settlements.values()]);
    if (this.hasPendingStorageWork()) return this.storageBusy();
    await this.conversations.reconcileStrandedWork?.();
    if (this.hasPendingStorageWork() || (await this.conversations.hasUnfinishedWork()))
      return this.storageBusy();
    await this.conversations.drainUsage();
    await this.captureCheckpoints();
    await this.naming.drain();
    if (this.hasPendingStorageWork() || (await this.conversations.hasUnfinishedWork()))
      return this.storageBusy();
  }
  async getWorkingStorageSize(): Promise<number> {
    return this.ports.durableStorage?.size() ?? 0;
  }
  /**
   * Pi keeps retired and superseded copies until its file is removed. Cherry transcripts and
   * checkpoints stay authoritative, so each Session rebuilds a copy when it next continues.
   */
  async clearWorkingStorage() {
    // Hold the storage gate across drain, discard, and reopen so new admissions or backups cannot
    // race into the working copy while it is being drained or deleted.
    const release = storageMutationGate.freeze();
    let suspended = false;
    try {
      await this.quiesce();
      if (
        this.hasPendingStorageWork() ||
        (await this.conversations.hasUnfinishedWork()) ||
        (await this.conversations.hasPendingUsage?.())
      )
        return this.storageBusy();
      if (!this.ports.durableStorage) return;
      suspended = true;
      this.suspension = this.suspend(new Error('Clearing the Agent working storage.')).then(() =>
        this.ports.durableStorage!.discard(),
      );
      await this.suspension;
    } finally {
      try {
        if (suspended) {
          this.storedContextUsageCache.clear();
          await this.resumeSuspended();
          for (const sessionId of [...this.listeners.keys()]) {
            const session = await this.store.getSession(sessionId);
            if (!session) continue;
            await this.attachedLanes(sessionId);
            await this.refreshStoredContextUsage(session);
            this.publishContextUsages(sessionId);
          }
        }
      } finally {
        release();
      }
    }
  }
  pendingTurns(sessionId: string) {
    return this.liveStates(sessionId).flatMap((state) => state.queue);
  }

  constructor(
    private readonly store: AgentSessionStore,
    private readonly ports: MobileAgentHostPorts,
    private readonly background: BackgroundReplyLifecycle,
    readonly conversations: DurableAgentRuntime,
  ) {
    this.naming = ports.naming(this.controller.signal);
    if (store.subagents && ports.subagentsEnabled && ports.resolveSubagentModel) {
      this.subagents = new SubagentCoordinator({
        store,
        tasks: store.subagents,
        enabled: () => ports.subagentsEnabled!(),
        resolveModel: (name, context) => this.resolveSubagentModel(name, context),
        status: (id) => this.getSessionStatus(id),
        isIsolated: (id) => this.recoveryFailures.has(id),
        submit: (task, run, steer, signal) => this.submitSubagent(task, run, steer, signal),
        stop: (sessionId, turnId) => this.cancelTurn({ sessionId, turnId }),
      });
    }
  }

  private async resolveSubagentModel(
    name: string,
    { agentId, fallbackModelId }: { agentId: string; fallbackModelId: UniqueModelId },
  ): Promise<UniqueModelId> {
    const agent = await this.ports.agents.getAgent(agentId, fallbackModelId);
    if (!agent) fail('AGENT_NOT_FOUND', `Agent does not exist: ${agentId}`);
    const resolved = await this.ports.resolveSubagentModel!(name, {
      allowedModelIds: agent.allowedModelIds ?? null,
    });
    if (agent.allowedModelIds && !agent.allowedModelIds.includes(resolved)) {
      fail('CAPABILITY_UNSUPPORTED', `Model is not in the Agent's allowed pool: ${resolved}`);
    }
    try {
      await this.conversations.preflightModel(parseUniqueModelId(resolved));
    } catch {
      fail(
        'CAPABILITY_UNSUPPORTED',
        'The selected model or provider endpoint cannot execute this turn.',
      );
    }
    return resolved;
  }

  private async authorizeSubagentFiles(
    identity: RuntimeExecutionIdentity,
    fileEntryIds: readonly string[],
    workspaceFolderId: string | null,
    signal: AbortSignal,
  ): Promise<void> {
    const uniqueIds = [...new Set(fileEntryIds)].map((id) => FileEntryIdSchema.parse(id));
    if (!uniqueIds.length) return;
    const key = executionKey(identity, identity.requestId);
    const authorized = new Set<string>([
      ...(await this.conversations.resourceFileEntryIds(identity)),
      ...(this.prepared.get(key)?.plan.resources.fileEntryIds ?? []),
      ...(this.admittedResources.get(key)?.files ?? []),
    ]);
    for (const id of uniqueIds) {
      signal.throwIfAborted();
      if (authorized.has(id)) continue;
      if (workspaceFolderId && (await this.ports.workspaceContainsFile?.(workspaceFolderId, id)))
        continue;
      throw new Error(
        'Only files authorized in this conversation or workspace can be shared with a subagent.',
      );
    }
    const available = await raceAbort(this.ports.files.resolveAvailable(uniqueIds), signal);
    if (uniqueIds.some((id) => !available.has(id))) {
      throw new Error('One or more shared files are no longer available.');
    }
  }

  private async assertPublicSession(sessionId: string): Promise<void> {
    if (await this.store.subagents?.parentId(sessionId)) {
      fail(
        'CAPABILITY_UNSUPPORTED',
        'Delegated task sessions can only be continued through the parent conversation.',
      );
    }
  }

  private async submitSubagent(
    task: SubagentTask,
    run: SubagentRun,
    steer: boolean,
    signal: AbortSignal,
  ) {
    if (this.deleting.has(task.parentId)) fail('SESSION_NOT_FOUND', 'The parent is being removed.');
    signal.throwIfAborted();
    const input: AgentSubmitMessageInput = {
      sessionId: task.id,
      userMessageId: run.userId,
      assistantMessageId: run.answerId,
      modelId: task.modelId,
      parts: [{ type: 'text', text: run.prompt }],
    };
    const result = await this.submitNative(AgentSubmitMessageInputSchema.parse(input), signal, {
      workspaceFolderId: run.workspaceFolderId,
      delegated: true,
      readOnlyTools: task.readOnly,
      authorizedFileEntryIds: task.fileEntryIds,
      inheritedFileEntryIds: task.inheritedFileEntryIds,
      inheritedSkillIds: task.inheritedSkillIds,
      inheritedWorkflowIds: task.inheritedWorkflowIds,
      primedTools: task.primedTools,
    });
    signal.throwIfAborted();
    if (steer) await this.steerQueuedInput({ sessionId: task.id, turnId: result.turnId });
  }

  async initialize(signal?: AbortSignal) {
    signal?.throwIfAborted();
    const cancel = () => {
      this.controller.abort(signal?.reason);
      this.publishAccepting();
    };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      await this.initializeGeneration();
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  }

  private async initializeGeneration() {
    if (this.storageOutOfMemory) throw storageUnavailableError();
    const { durableStorage } = this.ports;
    if (!durableStorage || !this.ports.recordDurableUsage)
      throw new Error('Persistent Agent storage and usage ports are required.');
    let initialized = false;
    let usageDeliveryError: unknown;
    // A reopen can retry validation errors. Rows that exhausted storage memory stay isolated.
    for (const [sessionId, reason] of this.recoveryFailures)
      if (reason === 'invalid_observation') this.recoveryFailures.delete(sessionId);
    const execution: RuntimeExecutionPorts = {
      subagent: this.subagents
        ? async (identity, call, command, signal) => {
            const turn = await this.loadOwningTurn(identity);
            const workspaceFolderId =
              DurableTurnMetadataSchema.parse(turn.metadata).workspaceFolderId ?? null;
            const key = executionKey(identity, identity.requestId);
            if (command.action === 'message' || command.action === 'retry') {
              await this.completedPartWrites.get(key)?.writeChain;
              signal.throwIfAborted();
            }
            let inheritedFileEntryIds = call.inheritedFileEntryIds;
            if (command.action === 'start' && !(await this.store.getSession(call.sessionId))) {
              if (command.file_entry_ids?.length) {
                await this.authorizeSubagentFiles(
                  identity,
                  command.file_entry_ids,
                  workspaceFolderId,
                  signal,
                );
              }
              if (command.fork) {
                const parentFiles = [
                  ...(call.inheritedFileEntryIds ?? []),
                  ...(await this.conversations.resourceFileEntryIds(identity)),
                  ...(this.prepared.get(key)?.plan.resources.fileEntryIds ?? []),
                  ...(this.admittedResources.get(key)?.files ?? []),
                ];
                inheritedFileEntryIds = [...new Set(parentFiles)].flatMap((id) => {
                  const parsed = FileEntryIdSchema.safeParse(id);
                  return parsed.success ? [parsed.data] : [];
                });
              }
            }
            return this.subagents!.invoke(
              {
                parentId: identity.sessionId,
                originId: turn.assistantMessageId,
                ...call,
                ...(inheritedFileEntryIds ? { inheritedFileEntryIds } : {}),
                workspaceFolderId,
              },
              command,
              signal,
            );
          }
        : undefined,
      scriptSandbox: this.ports.scriptSandbox?.(),
      imageProcessor: this.ports.imageProcessor,
      writeToolOutput: this.ports.writeToolOutput
        ? async (identity, output, signal) => {
            this.assertSessionRecovered(identity.sessionId);
            signal.throwIfAborted();
            const key = executionKey(identity, identity.requestId);
            const cached = this.prepared.get(key);
            let folderId: string | null;
            let readOnlyTools = false;
            if (cached && cached.turnId === identity.turnId) {
              folderId = cached.plan.workspaceFolderId ?? null;
              readOnlyTools = cached.plan.readOnlyTools === true;
            } else {
              const turn = await this.loadOwningTurn(identity);
              signal.throwIfAborted();
              const facts = DurableTurnMetadataSchema.parse(turn.metadata);
              folderId = facts.workspaceFolderId ?? null;
              readOnlyTools = facts.readOnlyTools === true;
            }
            if (readOnlyTools) throw new Error('Read-only turns cannot save files.');
            return this.ports.writeToolOutput!({ ...output, folderId }, signal);
          }
        : undefined,
      onFailure: (error, cause) => void this.recoverStorageFailure(error, cause),
      shouldRestoreLane: ({ sessionId }) => !this.recoveryFailures.has(sessionId),
      onRecoveryFailure: (lane, error) => this.isolateInvalidSession(lane, error, 'ai.recovery'),
      traceModel: async (identity, operation) => {
        const session = await this.store.getSession(identity.sessionId);
        const prepared = identity.requestId
          ? this.prepared.get(executionKey(identity, identity.requestId))
          : undefined;
        return this.ports.traces?.startTrace(
          operation ?? 'pi.generate_content',
          {
            agentId: prepared?.plan.agent.id ?? session?.agentId,
            sessionId: identity.sessionId,
            ...(identity.turnId ? { turnId: identity.turnId } : {}),
            ...(identity.requestId ? { requestId: identity.requestId } : {}),
          },
          { 'runtime.name': this.conversations.descriptor.id },
        );
      },
      getSessionAutoModelChoice: this.store.getSessionAutoModelChoice?.bind(this.store),
      assertExecutionAllowed: async (identity, signal) => {
        signal.throwIfAborted();
        this.assertSessionRecovered(identity.sessionId);
        storageMutationGate.assertWritable();
        if (this.deleting.has(identity.sessionId))
          fail('SESSION_NOT_FOUND', 'This session is being deleted.');
        const session = await this.store.getSession(identity.sessionId);
        if (!session || !(await this.isCurrentConversation(identity)))
          fail('SESSION_NOT_FOUND', 'The execution no longer has a current Cherry owner.');
        if (this.deletingAgents.has(session.agentId))
          fail('AGENT_NOT_FOUND', 'This agent is being deleted.');
        if (identity.requestId) {
          await this.waitForOwner(identity, identity.requestId, signal);
          this.assertSessionRecovered(identity.sessionId);
          const state = this.live.get(laneKey(identity));
          if (
            state?.parentSessionId &&
            (this.deleting.has(state.parentSessionId) ||
              this.recoveryFailures.has(state.parentSessionId) ||
              this.subagents?.isStopping(identity.sessionId, identity.requestId))
          )
            fail('EXECUTION_UNAVAILABLE', 'The owning answer stopped.');
        }
        this.assertSessionRecovered(identity.sessionId);
        const prepared = identity.requestId
          ? this.prepared.get(executionKey(identity, identity.requestId))
          : undefined;
        const model = prepared?.plan.inferenceSnapshot.model.uniqueModelId ?? session.model;
        if (!(await this.getAgentOwner(session.agentId, model)))
          fail('AGENT_NOT_FOUND', `Agent does not exist: ${session.agentId}`);
        if (prepared)
          for (const id of await this.conversations.resourceFileEntryIds(identity))
            prepared.plan.resources.inheritFile(FileEntryIdSchema.parse(id));
        signal.throwIfAborted();
        this.assertSessionRecovered(identity.sessionId);
      },
      resolveTool: (identity, ref, signal) => this.resolveTool(identity, ref, signal),
      requestApproval: (identity, approval, signal) =>
        this.requestApproval(identity, approval, signal),
      hasPendingHostQuestion: ({ sessionId }) =>
        this.liveStates(sessionId).some(
          (candidate) => candidate.question !== null || candidate.claimingQuestion,
        ),
      validateQuestionAnswer: (question, answer) => {
        const parsed = AgentUserAnswersSchema.parse(answer);
        validateUserAnswers(question, parsed);
      },
      admitArtifacts: async (identity, artifacts, signal) => {
        this.assertSessionRecovered(identity.sessionId);
        signal.throwIfAborted();
        const key = executionKey(identity, identity.requestId);
        if (this.prepared.get(key)?.turnId !== identity.turnId) {
          await this.loadOwningTurn(identity);
          signal.throwIfAborted();
        }
        const ids = artifacts.map((artifact) => FileEntryIdSchema.parse(artifact.ref.fileEntryId));
        const available = await raceAbort(this.ports.files.resolveAvailable(ids), signal);
        let admitted = this.admittedResources.get(key)?.files;
        const currentPrepared = this.prepared.get(key);
        for (const artifact of artifacts) {
          const fact = available.get(artifact.ref.fileEntryId);
          if (!fact || fact.mediaType !== artifact.mediaType || fact.name !== artifact.name)
            throw new Error('A tool artifact has no matching managed file.');
          if (!admitted) {
            admitted = new Set<FileEntryId>();
            this.admittedResources.set(key, {
              ...this.admittedResources.get(key),
              files: admitted,
            });
          }
          admitted.add(fact.fileEntryId);
          if (currentPrepared?.turnId === identity.turnId) {
            currentPrepared.plan.resources.grantFile(fact.fileEntryId);
          }
        }
      },
      recordUsage: async (identity, report) => {
        try {
          if (!initialized) this.controller.signal.throwIfAborted();
          const prepared = identity.requestId
            ? this.prepared.get(executionKey(identity, identity.requestId))
            : undefined;
          const session = await this.store.getSession(identity.sessionId);
          const agentId = prepared?.plan.agent.id ?? session?.agentId;
          // Deleted owners are never reconstructed from the disposable execution log.
          if (!agentId) return;
          let assistantMessageId: string | undefined;
          if (identity.requestId) {
            try {
              assistantMessageId = this.conversations.assistantMessageIdForRequest
                ? await this.conversations.assistantMessageIdForRequest(
                    identity,
                    identity.requestId,
                  )
                : (
                    await this.conversations.history(identity, {
                      limit: 1,
                      requestIds: [identity.requestId],
                    })
                  ).turns[0]?.assistantMessageId;
            } catch (error) {
              if (!isStorageOutOfMemoryError(error)) throw error;
              logger.warn(
                'Recording Agent usage without an assistant message after a storage OOM',
                {
                  error,
                  sessionId: identity.sessionId,
                  requestId: identity.requestId,
                },
              );
            }
          }
          if (!initialized) this.controller.signal.throwIfAborted();
          await this.ports.recordDurableUsage!(identity, report, {
            agentId,
            agentName: prepared?.plan.agent.name ?? null,
            assistantMessageId: assistantMessageId ?? null,
          });
        } catch (error) {
          // Startup's usage drain also reads individual owners and writes to cherry.db.
          if (!initialized) usageDeliveryError = error;
          throw error;
        }
      },
    };
    const runGlobalDurableStorage = async <T>(run: () => Promise<T>): Promise<T> => {
      try {
        return await run();
      } catch (error) {
        if (
          error !== usageDeliveryError &&
          !this.controller.signal.aborted &&
          isStorageOutOfMemoryError(error)
        )
          this.storageOutOfMemory = true;
        throw error;
      }
    };
    const recovery = this.ports.traces?.startTrace('ai.recovery');
    try {
      this.controller.signal.throwIfAborted();
      const database = await runGlobalDurableStorage(() => durableStorage.open());
      if (this.controller.signal.aborted) {
        await database.close();
        this.controller.signal.throwIfAborted();
      }
      await runGlobalDurableStorage(() =>
        this.conversations.initialize(database, execution, this.controller.signal),
      );
      this.controller.signal.throwIfAborted();
      const copies = await runGlobalDurableStorage(() => this.conversations.sessions());
      this.controller.signal.throwIfAborted();
      // Upstream abort enables scheduling too. Attach current owners before retiring stale copies.
      // Every unfinished copy is observed from here on, so later reads need no engine-wide scan.
      const unfinished = await runGlobalDurableStorage(() => this.conversations.unfinishedLanes());
      const diagnostics = recovery && (await this.unfinishedWorkDiagnostics());
      this.controller.signal.throwIfAborted();
      recovery?.setAttributes({
        'agent.recovery.session_count': copies.length,
        'agent.recovery.unfinished_count': unfinished.length,
        'agent.recovery.unbound_conversation_count': diagnostics?.unboundConversations,
        'agent.recovery.task_count': diagnostics?.unfinishedTasks,
        'agent.recovery.blocked_task_count': diagnostics?.blockedTasks,
        'agent.recovery.sleeping_task_count': diagnostics?.sleepingTasks,
        'agent.recovery.blocked_reasons': diagnostics?.blockedReasons,
        'agent.recovery.queued_input_count': diagnostics?.queuedInputs,
        'agent.recovery.queued_write_count': diagnostics?.queuedWrites,
        'agent.recovery.placed_input_count': diagnostics?.placedInputs,
      });
      for (const lane of unfinished) {
        if (this.recoveryFailures.has(lane.sessionId)) continue;
        try {
          const current = await this.isCurrentConversation(lane);
          this.controller.signal.throwIfAborted();
          if (current) await this.attach(lane);
        } catch (error) {
          this.controller.signal.throwIfAborted();
          if (isStorageOutOfMemoryError(error)) {
            await this.isolateInvalidSession(lane, error, 'ai.recovery');
            continue;
          }
          if (
            !(error instanceof AgentProtocolError) ||
            error.view.code !== 'SESSION_RECOVERY_FAILED'
          )
            throw error;
        }
      }
      for (const { lane } of copies) {
        if (this.recoveryFailures.has(lane.sessionId)) continue;
        try {
          const current = await this.isCurrentConversation(lane);
          this.controller.signal.throwIfAborted();
          if (!current) await this.conversations.discardConversation(lane);
        } catch (error) {
          this.controller.signal.throwIfAborted();
          if (!isStorageOutOfMemoryError(error)) throw error;
          await this.isolateInvalidSession(lane, error, 'ai.recovery');
        }
      }
      // Working copies outlive the process: continuing a conversation reuses its native context.
      await this.reconcileUnsettled(undefined, this.controller.signal, { isolateInvalid: true });
      this.controller.signal.throwIfAborted();
      await runGlobalDurableStorage(() => this.conversations.drainUsage());
      this.controller.signal.throwIfAborted();
      const work = await runGlobalDurableStorage(() =>
        this.conversations.watchWork((active) => {
          if (!this.suspended) this.protectWork(active);
        }),
      );
      if (this.controller.signal.aborted || this.suspended) {
        await work.unsubscribe();
        this.controller.signal.throwIfAborted();
        throw new Error('The Agent was suspended while opening storage.');
      }
      this.workWatch = work;
      this.protectWork(work.active);
      this.conversations.resume();
      await this.attachSwarmExecutor();
      this.controller.signal.throwIfAborted();
      if (this.suspended) throw new Error('Agent suspended during Swarm recovery.');
      this.accepting = true;
      initialized = true;
      this.reconcileScreenAwake();
      recovery?.end('ok');
      this.publishAccepting();
    } catch (error) {
      recovery?.end('error', traceErrorAttributes(error));
      if (!this.controller.signal.aborted) {
        logger.error('Agent operation failed', { error, operation: 'ai.recovery' });
        if (this.suspension) {
          // An interruption can finish tearing down the old copy while a reopen is still
          // waiting for storage. Close any copy opened after that teardown as well.
          await this.suspension.catch((cause: unknown) =>
            logger.warn('Previous runtime cleanup failed', cause as Error),
          );
          await this.conversations.close();
        } else {
          await this.suspendInternal(error instanceof Error ? error : new Error(String(error)));
        }
      }
      if (this.storageOutOfMemory) throw storageUnavailableError();
      throw error;
    }
  }

  /** Ordinary generation disposal preserves upstream tasks; explicit stop uses abort(). */
  close(): Promise<void> {
    return (this.closing ??= this.closeGeneration());
  }

  private async closeGeneration() {
    this.accepting = false;
    this.controller.abort(new Error('The Agent Host generation is closing.'));
    this.swarm?.configureExecutor(undefined);
    this.subagents?.suspend();
    this.publishAccepting();
    if (this.autoReopen) this.autoReopen.cancelled = true;
    this.reconcileScreenAwake();
    for (const admission of this.admissions.values())
      admission.controller.abort(this.controller.signal.reason);
    await this.suspension?.catch((error) => logger.warn('Previous runtime cleanup failed', error));
    await this.resuming?.catch((error) => logger.warn('Runtime reopening failed', error));
    await this.workWatch?.unsubscribe();
    this.workWatch = undefined;
    await Promise.allSettled([...this.admissions.values()].map((admission) => admission.promise));
    await this.cancelAllStoredContextUsageRefreshes();
    await Promise.allSettled([...this.attachments.values()]);
    await Promise.allSettled([...this.live.values()].map((state) => state.unsubscribe()));
    await Promise.allSettled([...this.pendingWrites]);
    try {
      await this.conversations.close();
      await this.naming.drain();
    } finally {
      for (const state of this.live.values()) state.background?.retire();
      this.live.clear();
      this.attachments.clear();
      this.attachmentGenerations.clear();
      this.recoveryFailures.clear();
      this.admissions.clear();
      this.branchSiblings.clear();
      this.approvalWaits.clear();
      this.storedContextUsages.clear();
      this.storedContextUsageCache.clear();
      this.storedContextUsageRefreshes.clear();
      this.storedContextUsageEpochs.clear();
      this.statusListeners.clear();
      this.allStatusListeners.clear();
      this.deleting.clear();
      this.deletingAgents.clear();
      this.startingAgentSessions.clear();
      this.forksToName.clear();
      this.pendingWrites.clear();
      this.prepared.clear();
      this.completedPartWrites.clear();
      this.parentWrites.clear();
      this.settlements.clear();
      this.admittedResources.clear();
      this.preparing.clear();
      this.listeners.clear();
      this.acceptingListeners.clear();
      this.screenSuppressedRequests.clear();
      this.executionLease?.release();
      this.executionLease = undefined;
      this.releaseSessionExecutions();
    }
  }

  private protectWork(active: boolean) {
    if (active && !this.executionLease && !this.controller.signal.aborted)
      this.executionLease = this.ports.executionLease?.((reason) =>
        this.handleExecutionLeaseInterrupted(reason),
      );
    if (!active) {
      this.executionLease?.release();
      this.executionLease = undefined;
    }
  }

  private startSessionExecution(
    sessionId: string,
    kind: 'turn' | 'compaction' | 'subagent',
  ): SessionExecution {
    let execution = this.sessionExecutions.get(sessionId);
    if (!execution) {
      const lease =
        kind === 'subagent'
          ? undefined
          : this.ports.executionLease?.(
              (reason) => this.handleExecutionLeaseInterrupted(reason),
              sessionId,
            );
      execution = { lease, completed: false };
      this.sessionExecutions.set(sessionId, execution);
    }
    if (kind === 'turn' && !execution.cancelPreparation)
      execution.cancelPreparation = this.background.prepareSession(sessionId);
    return execution;
  }

  private publishRuntimeEvent(event: AgentEvent) {
    for (const sessionId of this.listeners.keys()) this.publish(sessionId, event);
  }

  private publishStorageFailureEvent() {
    if (this.controller.signal.aborted) return;
    this.publishRuntimeEvent(
      this.storageOutOfMemory
        ? { type: 'runtime.failed', reason: 'storage-unavailable' }
        : { type: 'runtime.failed' },
    );
  }

  private async finishScheduledStorageRecovery(
    operation?: NonNullable<DurableAgentHost['autoReopen']>,
  ) {
    try {
      if (
        this.storageRecovery === 'scheduled' &&
        !this.storageOutOfMemory &&
        !this.controller.signal.aborted &&
        this.ports.shouldRecoverStorage?.() &&
        !storageMutationGate.isFrozen
      ) {
        this.storageRecovery = 'attempted';
        await this.reopenSuspended(false);
        if (operation && this.autoReopen === operation) this.autoReopen = undefined;
        if (operation?.kind === 'storage-failed') return;
        if (!operation?.cancelled && this.accepting) {
          this.publishRuntimeEvent({ type: 'runtime.recovered' });
          return;
        }
      }
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      logger.error('Agent operation failed', error, { operation: 'ai.storage_recovery' });
    }
    if (operation && this.autoReopen === operation) this.autoReopen = undefined;
    if (operation?.kind === 'storage-failed') return;
    if (this.storageRecovery === 'scheduled') this.storageRecovery = 'idle';
    this.publishStorageFailureEvent();
  }

  private async handleExecutionLeaseInterrupted(reason: Error): Promise<void> {
    let overlapsStorageRecovery = false;
    while (this.autoReopen) {
      const active = this.autoReopen;
      if (!this.resuming) {
        await this.suspendInternal(reason);
        await active.promise;
        return;
      }
      if (active.kind === 'storage') overlapsStorageRecovery = true;
      await active.promise;
      if (
        this.controller.signal.aborted ||
        this.suspended ||
        active.cancelled ||
        active.kind === 'storage-failed'
      )
        return;
    }
    const blockedByTerminalStorage =
      this.storageOutOfMemory ||
      (this.suspended && !this.accepting && this.storageRecovery === 'attempted');
    const canAutoReopen =
      !this.controller.signal.aborted &&
      !blockedByTerminalStorage &&
      Boolean(this.ports.isForeground?.()) &&
      !storageMutationGate.isFrozen;
    if (!canAutoReopen) {
      await this.suspendInternal(reason);
      return;
    }
    const operation: NonNullable<DurableAgentHost['autoReopen']> = {
      kind: 'lease',
      cancelled: false,
      promise: Promise.resolve(),
    };
    this.autoReopen = operation;
    operation.promise = (async () => {
      await this.suspendInternal(reason);
      if (operation.cancelled || this.controller.signal.aborted || storageMutationGate.isFrozen) {
        if (this.autoReopen === operation) this.autoReopen = undefined;
        if (operation.kind === 'storage') {
          if (this.storageRecovery === 'scheduled') this.storageRecovery = 'idle';
          this.publishStorageFailureEvent();
        }
        return;
      }
      if (operation.kind === 'storage') {
        await this.finishScheduledStorageRecovery(operation);
        return;
      }
      if (!this.ports.isForeground?.()) return;
      try {
        await this.reopenSuspended(false);
        if (this.autoReopen === operation) this.autoReopen = undefined;
        if (!operation.cancelled && this.accepting) {
          // A follow-up reopen for the same incident still shares its storage retry budget.
          if (!overlapsStorageRecovery) this.storageRecovery = 'idle';
          this.publishRuntimeEvent({ type: 'runtime.recovered' });
        }
      } catch (error) {
        if (this.autoReopen === operation) this.autoReopen = undefined;
        logger.error(
          'Failed to resume durable Agent work after foreground lease expiry',
          error as Error,
        );
        if (!operation.cancelled) this.publishStorageFailureEvent();
      }
    })().finally(() => {
      if (this.autoReopen === operation) this.autoReopen = undefined;
    });
    await operation.promise;
  }

  private updateSessionExecution(sessionId: string): void {
    const execution = this.sessionExecutions.get(sessionId);
    if (!execution || execution.pendingRequestId) return;
    const admissionKind = this.admissions.get(sessionId)?.kind;
    if (
      admissionKind === 'turn' ||
      admissionKind === 'compaction' ||
      this.settlements.has(sessionId)
    )
      return;
    if ([...this.prepared.values()].some((input) => input.sessionId === sessionId)) return;
    if (this.liveStates(sessionId).some((state) => state.active)) return;
    this.releaseSessionExecution(sessionId);
  }

  private releaseSessionExecution(sessionId: string, interrupted = false): void {
    const execution = this.sessionExecutions.get(sessionId);
    if (!execution) return;
    this.sessionExecutions.delete(sessionId);
    try {
      execution.cancelPreparation?.();
    } catch (error) {
      logger.warn('Could not cancel background reply preparation', error as Error, { sessionId });
    } finally {
      try {
        if (execution.completed && !interrupted) execution.lease?.release('completed');
        else execution.lease?.release();
      } catch (error) {
        logger.warn('Could not release Agent execution protection', error as Error, { sessionId });
      }
    }
  }

  private releaseSessionExecutions(): void {
    for (const sessionId of this.sessionExecutions.keys())
      this.releaseSessionExecution(sessionId, true);
  }

  private childDecision(sessionId: string) {
    if (this.live.size < 2) return;
    for (const child of this.live.values()) {
      if (child.parentSessionId !== sessionId || !child.active) continue;
      if (child.durableQuestion || child.question) return 'awaiting-input' as const;
      if (child.durableApprovals.size || child.approvals.size) return 'awaiting-approval' as const;
    }
  }

  private reconcileScreenAwake(): void {
    const screenDemand =
      this.accepting &&
      !this.suspended &&
      !this.controller.signal.aborted &&
      [...this.live.values()].some(
        (state) =>
          state.active?.status === 'running' &&
          state.approvals.size === 0 &&
          state.durableApprovals.size === 0 &&
          state.question === null &&
          state.durableQuestion === null &&
          // A parent awaiting a delegated decision is idle. Other active children still
          // contribute their own demand, as do concurrent non-delegation tools.
          (!this.childDecision(state.lane.sessionId) ||
            state.active.parts.some(
              (part) =>
                part.type === 'tool' &&
                part.state === 'running' &&
                !(
                  part.toolRef.source === 'meta' &&
                  ['subagent', 'message_subagent', 'retry_subagent'].includes(part.toolRef.name)
                ),
            )) &&
          !this.screenSuppressedRequests.has(state.active.identity.requestId),
      );
    try {
      if (screenDemand && !this.screenAwakeLease)
        this.screenAwakeLease = this.ports.generationLease?.('agent.durable');
      if (!screenDemand && this.screenAwakeLease) {
        const lease = this.screenAwakeLease;
        this.screenAwakeLease = undefined;
        lease.release();
      }
    } catch (error) {
      logger.warn('Failed to reconcile Agent screen-awake demand', { error });
    }
  }

  /** OS expiration closes invocations without abort marks; foreground reopens persisted tasks. */
  suspend(reason = new Error('Background execution expired.')): Promise<void> {
    if (this.storageRecovery === 'scheduled') this.storageRecovery = 'idle';
    if (this.autoReopen) this.autoReopen.cancelled = true;
    return this.suspendInternal(reason);
  }

  private suspendInternal(reason: Error): Promise<void> {
    if (this.controller.signal.aborted) return this.closing ?? Promise.resolve();
    return (this.suspension ??= this.traceOperation('ai.suspend', {}, async () => {
      this.accepting = false;
      this.suspended = true;
      this.swarm?.configureExecutor(undefined);
      this.subagents?.suspend();
      this.publishAccepting();
      this.reconcileScreenAwake();
      for (const admission of this.admissions.values()) admission.controller.abort(reason);
      await Promise.allSettled([...this.admissions.values()].map((entry) => entry.promise));
      await this.cancelAllStoredContextUsageRefreshes();
      await this.workWatch?.unsubscribe();
      this.workWatch = undefined;
      await Promise.allSettled([...this.attachments.values()]);
      await Promise.allSettled([...this.live.values()].map((state) => state.unsubscribe()));
      await Promise.allSettled([...this.pendingWrites]);
      try {
        await this.conversations.close();
      } finally {
        for (const state of this.live.values()) state.background?.retire();
        this.live.clear();
        this.prepared.clear();
        this.completedPartWrites.clear();
        if (this.storageOutOfMemory) this.approvalWaits.clear();
        this.admittedResources.clear();
        this.preparing.clear();
        this.executionLease?.release();
        this.executionLease = undefined;
        this.releaseSessionExecutions();
      }
    }));
  }

  private async recoverStorageFailure(error: { code: string; message: string }, cause?: unknown) {
    if (this.controller.signal.aborted || this.storageOutOfMemory) return;
    this.storageOutOfMemory = isStorageOutOfMemoryError(cause) || isStorageOutOfMemoryError(error);
    if (this.storageRecovery === 'scheduled') return;
    const isForegroundStorageFailure =
      !this.storageOutOfMemory &&
      error.code === 'runtime_storage_failed' &&
      Boolean(this.ports.shouldRecoverStorage?.()) &&
      !storageMutationGate.isFrozen;
    const failure = new Error(error.message, { cause });
    if (this.autoReopen) {
      if (this.autoReopen.kind === 'lease' && !this.autoReopen.cancelled) {
        logger.error('Durable Agent storage failed', failure);
        if (isForegroundStorageFailure && !this.resuming && this.storageRecovery === 'idle') {
          this.autoReopen.kind = 'storage';
          this.storageRecovery = 'scheduled';
          await this.autoReopen.promise;
          return;
        }
        this.autoReopen.kind = 'storage-failed';
        this.autoReopen.cancelled = true;
        const suspension = this.suspendInternal(failure).catch((cause: unknown) =>
          logger.warn('Failed to suspend the Agent after storage failure', cause as Error),
        );
        this.publishStorageFailureEvent();
        await suspension;
        return;
      }
      if (this.autoReopen.kind === 'storage-failed') {
        await this.autoReopen.promise;
        return;
      }
      if (this.autoReopen.kind === 'storage') {
        const active = this.autoReopen;
        active.kind = 'storage-failed';
        active.cancelled = true;
        await active.promise;
        if (this.controller.signal.aborted) return;
      }
    }
    const canRecover =
      isForegroundStorageFailure &&
      this.accepting &&
      !this.resuming &&
      this.storageRecovery === 'idle';
    logger.error('Durable Agent storage failed', failure);
    const suspension = this.suspendInternal(failure).catch((cause: unknown) =>
      logger.warn('Failed to suspend the Agent after storage failure', cause as Error),
    );
    if (canRecover) {
      this.storageRecovery = 'scheduled';
      const operation: NonNullable<typeof this.autoReopen> = {
        kind: 'storage',
        cancelled: false,
        promise: Promise.resolve(),
      };
      this.autoReopen = operation;
      operation.promise = (async () => {
        await suspension;
        if (operation.cancelled) {
          if (this.autoReopen === operation) this.autoReopen = undefined;
          if (this.storageRecovery === 'scheduled') this.storageRecovery = 'idle';
          this.publishStorageFailureEvent();
          return;
        }
        await this.finishScheduledStorageRecovery(operation);
      })().finally(() => {
        if (this.autoReopen === operation) this.autoReopen = undefined;
      });
      await operation.promise;
      return;
    }
    const operation: NonNullable<typeof this.autoReopen> = {
      kind: 'storage-failed',
      cancelled: false,
      promise: suspension
        .then(() => undefined)
        .finally(() => {
          if (this.autoReopen === operation) this.autoReopen = undefined;
        }),
    };
    this.autoReopen = operation;
    this.publishStorageFailureEvent();
    await operation.promise;
  }

  async resumeSuspended() {
    return this.reopenSuspended(true);
  }

  private async reopenSuspended(resetStorageRecovery: boolean) {
    if (this.storageOutOfMemory) throw storageUnavailableError();
    if (this.resuming) return this.resuming;
    if (!this.suspended || this.controller.signal.aborted) return;
    this.resuming = (async () => {
      await this.suspension?.catch((error) =>
        logger.warn('Previous runtime cleanup failed', error),
      );
      if (this.controller.signal.aborted) return;
      this.suspended = false;
      this.suspension = undefined;
      this.publishAccepting();
      try {
        await this.initialize();
        if (this.storageOutOfMemory) throw storageUnavailableError();
        if (resetStorageRecovery && this.accepting) this.storageRecovery = 'idle';
      } catch (error) {
        this.suspended = true;
        this.publishAccepting();
        throw error;
      }
    })().finally(() => {
      this.resuming = undefined;
      this.reconcileScreenAwake();
    });
    return this.resuming;
  }

  getSessionStatus(sessionId: string) {
    return this.statuses.get(sessionId) ?? null;
  }
  getSessionStatusIds() {
    return [...this.statuses.keys()].filter(
      (id) => !this.live.get(laneKey(runtimeLane(id)))?.parentSessionId,
    );
  }
  subscribeSessionStatuses(listener: () => void) {
    this.allStatusListeners.add(listener);
    return () => {
      this.allStatusListeners.delete(listener);
    };
  }
  subscribeSessionStatus(sessionId: string, listener: () => void) {
    const listeners = this.statusListeners.get(sessionId) ?? new Set();
    this.statusListeners.set(sessionId, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.statusListeners.delete(sessionId);
    };
  }

  startSession(input: AgentStartSessionInput, ownerSignal?: AbortSignal) {
    const parsed = AgentStartSessionInputSchema.parse(input);
    if (parsed.parts.some((part) => part.type === 'text' && part.quotes))
      fail('CAPABILITY_UNSUPPORTED', 'A new session cannot quote another session.');
    if (this.deletingAgents.has(parsed.agentId))
      fail('AGENT_NOT_FOUND', 'This agent is being deleted.');
    let starting = this.startingAgentSessions.get(parsed.agentId);
    if (!starting) {
      starting = new Set();
      this.startingAgentSessions.set(parsed.agentId, starting);
    }
    starting.add(parsed.sessionId);
    const releaseStarting = () => {
      const current = this.startingAgentSessions.get(parsed.agentId);
      current?.delete(parsed.sessionId);
      if (current && !current.size) this.startingAgentSessions.delete(parsed.agentId);
    };
    try {
      return this.admit(
        parsed.sessionId,
        'turn',
        async (signal) => {
          if (this.deletingAgents.has(parsed.agentId))
            fail('AGENT_NOT_FOUND', 'This agent is being deleted.');
          if (await this.store.getSession(parsed.sessionId))
            fail('SESSION_BUSY', 'This session already exists.');
          const answers = replyTargets(parsed);
          const targets = await eachAnswer(
            answers,
            signal,
            async (answer, index, signal): Promise<ReplyTarget> => {
              const input = { ...parsed, ...answer };
              return {
                lane: runtimeLane(parsed.sessionId, index),
                mode: 'rebuild',
                plan: await prepareInitialTurn(this.preparation, input, signal, {
                  readOnlyTools: answers.length > 1,
                }),
                input,
              };
            },
          );
          await this.submitTargets(parsed, null, targets, signal, {
            agentId: parsed.agentId,
            sessionModelId: parsed.sessionModelId,
            workspaceFolderId: parsed.workspaceFolderId,
          });
          return this.requireSession(parsed.sessionId);
        },
        ownerSignal,
      ).finally(releaseStarting);
    } catch (error) {
      releaseStarting();
      throw error;
    }
  }

  submitMessage(input: AgentSubmitMessageInput) {
    return this.submitNative(AgentSubmitMessageInputSchema.parse(input));
  }

  private submitNative(
    parsed: AgentSubmitMessageInput,
    ownerSignal?: AbortSignal,
    delegation?: Pick<
      TurnScope,
      | 'workspaceFolderId'
      | 'delegated'
      | 'readOnlyTools'
      | 'authorizedFileEntryIds'
      | 'inheritedFileEntryIds'
      | 'inheritedSkillIds'
      | 'inheritedWorkflowIds'
      | 'primedTools'
    >,
  ) {
    return this.admit(
      parsed.sessionId,
      'turn',
      async (signal) => {
        if (!delegation?.delegated) await this.assertPublicSession(parsed.sessionId);
        const current = await this.syncSession(parsed.sessionId);
        const session = await this.requireSession(parsed.sessionId);
        return this.submitAdmitted(
          parsed,
          session.activeNodeId ?? null,
          current,
          signal,
          delegation,
        );
      },
      ownerSignal,
    );
  }

  /** The shared submission path: a new question plans its answers and reserves them. */
  private async submitAdmitted(
    parsed: AgentSubmitMessageInput,
    parent: string | null,
    current: RuntimeLane[],
    signal: AbortSignal,
    delegation?: Pick<
      TurnScope,
      | 'workspaceFolderId'
      | 'delegated'
      | 'readOnlyTools'
      | 'authorizedFileEntryIds'
      | 'inheritedFileEntryIds'
      | 'inheritedSkillIds'
      | 'inheritedWorkflowIds'
      | 'primedTools'
    >,
  ) {
    const quote = parsed.parts.find((part) => part.type === 'text' && part.quotes);
    if (quote?.type === 'text' && quote.quotes) {
      for (const sourceMessageId of new Set(quote.quotes.map((item) => item.sourceMessageId))) {
        const source = await this.store.getMessage(parsed.sessionId, sourceMessageId);
        if (source?.role !== 'assistant')
          fail('CAPABILITY_UNSUPPORTED', 'The quoted answer is unavailable.');
      }
    }
    const answers = replyTargets(parsed);
    const busy = this.busyLanes(parsed.sessionId);
    if (busy.length && answers.length > 1)
      fail('SESSION_BUSY', 'Wait for the current answers before asking several models.');
    const choices = await this.chooseLanes(parsed.sessionId, parent, answers.length, current);
    // Only a follow-up to the busy lane's newest answer can wait in its queue.
    const [first] = choices;
    if (
      busy.length &&
      (first.mode !== 'native' || busy.length > 1 || !sameLane(busy[0], first.lane))
    )
      fail('SESSION_BUSY', 'Wait for the current answer before continuing another branch.');
    const delegated =
      delegation?.delegated ?? Boolean(await this.store.subagents?.parentId(parsed.sessionId));
    const scope: TurnScope = {
      through: parent,
      readOnlyTools: delegation?.readOnlyTools === true || answers.length > 1,
      workspaceFolderId: delegation?.workspaceFolderId,
      ...(delegated ? { delegated: true } : {}),
      ...(delegation?.authorizedFileEntryIds?.length
        ? { authorizedFileEntryIds: delegation.authorizedFileEntryIds }
        : {}),
      ...(delegation?.inheritedFileEntryIds?.length
        ? { inheritedFileEntryIds: delegation.inheritedFileEntryIds }
        : {}),
      ...(delegation?.inheritedSkillIds?.length
        ? { inheritedSkillIds: delegation.inheritedSkillIds }
        : {}),
      ...(delegation?.inheritedWorkflowIds?.length
        ? { inheritedWorkflowIds: delegation.inheritedWorkflowIds }
        : {}),
      ...(delegation?.primedTools?.length ? { primedTools: delegation.primedTools } : {}),
    };
    const targets = await eachAnswer(
      answers,
      signal,
      async (answer, index, signal): Promise<ReplyTarget> => {
        const input = { ...parsed, ...answer };
        return this.planAnswer(choices[index]!, input, signal, scope);
      },
    );
    return this.submitTargets(parsed, parent, targets, signal);
  }

  /** Rebuilt copies read their history from Cherry; native and forked ones keep the engine's. */
  private async planAnswer(
    choice: LaneChoice,
    input: AgentSubmitMessageInput,
    signal: AbortSignal,
    scope: TurnScope,
  ): Promise<ReplyTarget> {
    if (choice.mode === 'native' && this.isBusy(choice.lane)) {
      const activeConfiguration = await this.conversations.configuration(choice.lane);
      const referencedFileEntryIds = await this.conversations.resourceFileEntryIds(choice.lane);
      const plan = await prepareQueuedTurn(
        this.preparation,
        input,
        referencedFileEntryIds,
        activeConfiguration,
        signal,
        scope.workspaceFolderId,
        {
          delegated: scope.delegated,
          readOnlyTools: scope.readOnlyTools,
          authorizedFileEntryIds: scope.authorizedFileEntryIds,
          inheritedFileEntryIds: scope.inheritedFileEntryIds,
        },
      );
      return { ...choice, reuseActiveConfiguration: true, plan, input };
    }
    if (choice.mode === 'rebuild') {
      const plan = await prepareTurn(this.preparation, input, signal, undefined, scope);
      return { ...choice, plan, input };
    }
    const sourceLane = choice.mode === 'fork' ? choice.from.lane : choice.lane;
    const [existingConfiguration, preloadedAgent] = await Promise.all([
      this.conversations.configuration(sourceLane),
      loadTurnAgent(this.preparation, input, signal, scope.workspaceFolderId),
    ]);
    const previousPromptMode = existingConfiguration.promptMode ?? 'managed';
    const nextPromptMode = preloadedAgent.configuredAgent.mode === 'pure' ? 'raw' : 'managed';
    const rawInstructionsChanged =
      nextPromptMode === 'raw' &&
      existingConfiguration.instructions !== preloadedAgent.configuredAgent.instructions.trim();
    if (previousPromptMode !== nextPromptMode || rawInstructionsChanged) {
      // Rebuild when crossing managed/raw boundaries or changing raw instructions so prior
      // runtime sections, mid-conversation section-update framing, and managed labels drop cleanly.
      const rebuilt = await prepareTurn(
        this.preparation,
        input,
        signal,
        undefined,
        scope,
        preloadedAgent,
      );
      return { lane: choice.lane, mode: 'rebuild', plan: rebuilt, input };
    }
    const referencedFileEntryIds =
      choice.mode === 'fork'
        ? await this.store.listReferencedFileEntryIds(input.sessionId, scope.through)
        : await this.conversations.resourceFileEntryIds(choice.lane);
    const plan = await prepareDurableTurn(
      this.preparation,
      input,
      referencedFileEntryIds,
      signal,
      scope,
      scope.workspaceFolderId,
      { preloadedAgent },
    );
    return { ...choice, plan, input };
  }

  private chooseLanes(
    sessionId: string,
    parent: string | null,
    count: number,
    current: readonly RuntimeLane[],
  ) {
    return chooseLanes(
      {
        tail: (lane) => this.laneTail(lane),
        hinted: (lane) => this.live.get(laneKey(lane))?.lastAnswerId === parent,
        isBusy: (lane) => this.isBusy(lane),
        answerBoundary: (lanes, answerId) => this.answerBoundary(lanes, answerId),
      },
      { sessionId, parent, count, current },
    );
  }

  /** The current copy that executed a settled answer, and that answer's history boundary. */
  private async answerBoundary(current: readonly RuntimeLane[], answerId: string) {
    for (const lane of current) {
      const turn = (await this.conversations.message(lane, answerId))?.turn;
      if (turn?.assistantMessageId === answerId && turn.answerBoundary)
        return { lane, boundary: turn.answerBoundary };
    }
    return undefined;
  }

  private async laneTail(lane: RuntimeLane): Promise<LaneTail> {
    const state = this.live.get(laneKey(lane));
    const pending = state?.queue.at(-1) ?? state?.active;
    if (pending) return { answerId: pending.assistantMessageId, usedAt: Date.now() };
    const latest = (await this.conversations.history(lane, { limit: 1 })).turns[0];
    return { answerId: latest?.assistantMessageId, usedAt: latest?.updatedAt ?? 0 };
  }

  private isBusy(lane: RuntimeLane) {
    const state = this.live.get(laneKey(lane));
    return Boolean(state?.active || state?.queue.length);
  }

  private liveStates(sessionId: string) {
    return [...this.live.values()].filter((state) => state.lane.sessionId === sessionId);
  }

  private publishContextUsages(sessionId: string) {
    this.publish(sessionId, {
      type: 'context.usage.updated',
      usages: this.contextUsages(sessionId),
    });
  }

  private contextUsages(sessionId: string): AgentContextUsage[] {
    const usages = this.liveStates(sessionId).flatMap(({ contextUsage, contextStatus }) => {
      if (!contextUsage) return [];
      return [contextStatus ? { ...contextUsage, contextStatus } : contextUsage];
    });
    const stored = this.storedContextUsages.get(sessionId);
    if (stored && !usages.some((usage) => usage.messageId === stored.messageId))
      usages.push(stored);
    return usages;
  }

  private rememberStoredContextUsage(sessionId: string, key: string, usage: RuntimeContextUsage) {
    if (this.storedContextUsageCache.has(sessionId)) {
      this.storedContextUsageCache.delete(sessionId);
    } else if (
      this.storedContextUsageCache.size >= DurableAgentHost.MAX_STORED_CONTEXT_USAGE_CACHE
    ) {
      const oldest = this.storedContextUsageCache.keys().next().value;
      if (oldest !== undefined) this.storedContextUsageCache.delete(oldest);
    }
    this.storedContextUsageCache.set(sessionId, { key, usage });
  }

  private nextStoredContextUsageEpoch(sessionId: string): number {
    const next = (this.storedContextUsageEpochs.get(sessionId) ?? 0) + 1;
    this.storedContextUsageEpochs.set(sessionId, next);
    return next;
  }

  private isCurrentStoredContextUsageEpoch(sessionId: string, epoch: number): boolean {
    return this.storedContextUsageEpochs.get(sessionId) === epoch;
  }

  private abortStoredContextUsageRefresh(sessionId: string) {
    const active = this.storedContextUsageRefreshes.get(sessionId);
    if (!active) return;
    this.storedContextUsageRefreshes.delete(sessionId);
    active.controller.abort(new Error('Stored context usage refresh cancelled.'));
  }

  private cancelStoredContextUsageRefresh(sessionId: string) {
    this.nextStoredContextUsageEpoch(sessionId);
    this.abortStoredContextUsageRefresh(sessionId);
  }

  private async cancelAllStoredContextUsageRefreshes() {
    for (const sessionId of new Set([
      ...this.storedContextUsageEpochs.keys(),
      ...this.storedContextUsageRefreshes.keys(),
    ])) {
      this.nextStoredContextUsageEpoch(sessionId);
    }
    const active = [...this.storedContextUsageRefreshes.values()];
    this.storedContextUsageRefreshes.clear();
    for (const entry of active) {
      entry.controller.abort(new Error('Stored context usage refresh cancelled.'));
    }
    await Promise.allSettled(active.map((entry) => entry.promise));
  }

  private async resolveStoredContextUsageInput(session: AgentSessionView) {
    if (
      !this.listeners.has(session.id) ||
      !session.activeNodeId ||
      this.liveStates(session.id).some(
        (state) => state.contextUsage?.messageId === session.activeNodeId,
      )
    )
      return null;
    const revision = await this.store.getRuntimeRevision(session.id);
    const answer = await this.store.getMessage(session.id, session.activeNodeId);
    const inference = answer?.inferenceSnapshot;
    if (
      !answer ||
      answer.role !== 'assistant' ||
      answer.status === 'pending' ||
      answer.status === 'streaming' ||
      inference?.status !== 'supported' ||
      inference.snapshot.imageGeneration
    )
      return null;
    const agent = await this.ports.agents.getAgent(
      session.agentId,
      inference.snapshot.model.uniqueModelId,
    );
    if (!agent) return null;
    const appLanguage = this.ports.appLanguage();
    const cacheKey = JSON.stringify([
      revision,
      session.updatedAt,
      answer.id,
      inference.snapshot.model.uniqueModelId,
      agent.mode,
      agent.instructions,
      appLanguage,
    ]);
    return {
      revision,
      answer,
      model: inference.snapshot.model,
      agent,
      appLanguage,
      cacheKey,
    };
  }

  /**
   * Fast O(1) cache check before opening or switching a branch. Returns `{ stale: true }` if a
   * newer mutation, cancellation, suspend, or close superseded this call while awaiting store reads.
   */
  private async applyCachedStoredContextUsage(session: AgentSessionView) {
    const epoch = this.nextStoredContextUsageEpoch(session.id);
    if (this.suspended || this.controller.signal.aborted) return { stale: true as const };
    try {
      const input = await this.resolveStoredContextUsageInput(session);
      if (
        this.suspended ||
        this.controller.signal.aborted ||
        !this.isCurrentStoredContextUsageEpoch(session.id, epoch)
      )
        return { stale: true as const };
      if (!input) {
        this.abortStoredContextUsageRefresh(session.id);
        this.storedContextUsages.delete(session.id);
        return { stale: false as const, pending: null };
      }
      const cached = this.storedContextUsageCache.get(session.id);
      if (cached?.key === input.cacheKey) {
        this.abortStoredContextUsageRefresh(session.id);
        this.rememberStoredContextUsage(session.id, input.cacheKey, cached.usage);
        this.storedContextUsages.set(session.id, cached.usage);
        return { stale: false as const, pending: null };
      }
      this.storedContextUsages.delete(session.id);
      return { stale: false as const, pending: { input, epoch } };
    } catch (error) {
      if (
        this.suspended ||
        this.controller.signal.aborted ||
        !this.isCurrentStoredContextUsageEpoch(session.id, epoch)
      )
        return { stale: true as const };
      this.abortStoredContextUsageRefresh(session.id);
      this.storedContextUsages.delete(session.id);
      logger.warn('Could not read the saved Agent context cache', error as Error, {
        sessionId: session.id,
      });
      return { stale: false as const, pending: null };
    }
  }

  private scheduleStoredContextUsageRefresh(
    session: AgentSessionView,
    pending: {
      input: NonNullable<Awaited<ReturnType<DurableAgentHost['resolveStoredContextUsageInput']>>>;
      epoch: number;
    },
  ) {
    if (
      this.suspended ||
      this.controller.signal.aborted ||
      !this.listeners.has(session.id) ||
      !this.isCurrentStoredContextUsageEpoch(session.id, pending.epoch)
    )
      return;
    const existing = this.storedContextUsageRefreshes.get(session.id);
    if (
      existing &&
      existing.key === pending.input.cacheKey &&
      !existing.controller.signal.aborted
    ) {
      existing.epoch = pending.epoch;
      return;
    }
    this.abortStoredContextUsageRefresh(session.id);
    const controller = new AbortController();
    const onHostAbort = () => controller.abort(this.controller.signal.reason);
    this.controller.signal.addEventListener('abort', onHostAbort, { once: true });
    const refresh = {
      key: pending.input.cacheKey,
      epoch: pending.epoch,
      controller,
      promise: Promise.resolve(),
    };
    refresh.promise = Promise.resolve()
      .then(() =>
        this.refreshStoredContextUsage(session, controller.signal, {
          input: pending.input,
          isEpochCurrent: () => this.isCurrentStoredContextUsageEpoch(session.id, refresh.epoch),
        }),
      )
      .then((updated) => {
        if (
          updated &&
          !this.suspended &&
          !controller.signal.aborted &&
          !this.controller.signal.aborted &&
          this.listeners.has(session.id) &&
          this.isCurrentStoredContextUsageEpoch(session.id, refresh.epoch)
        ) {
          this.publishContextUsages(session.id);
        }
      })
      .finally(() => {
        this.controller.signal.removeEventListener('abort', onHostAbort);
        if (this.storedContextUsageRefreshes.get(session.id) === refresh) {
          this.storedContextUsageRefreshes.delete(session.id);
        }
      });
    this.storedContextUsageRefreshes.set(session.id, refresh);
  }

  private async refreshStoredContextUsage(
    session: AgentSessionView,
    signal?: AbortSignal,
    preloaded?: {
      input: NonNullable<Awaited<ReturnType<DurableAgentHost['resolveStoredContextUsageInput']>>>;
      isEpochCurrent: () => boolean;
    },
  ): Promise<boolean> {
    const ownEpoch = preloaded ? undefined : this.nextStoredContextUsageEpoch(session.id);
    const isEpochCurrent =
      preloaded?.isEpochCurrent ??
      (() => this.isCurrentStoredContextUsageEpoch(session.id, ownEpoch!));
    const effectiveSignal = signal ?? this.controller.signal;
    if (this.suspended || effectiveSignal.aborted || !isEpochCurrent()) return false;
    this.storedContextUsages.delete(session.id);
    try {
      const input = preloaded?.input ?? (await this.resolveStoredContextUsageInput(session));
      if (!input || this.suspended || effectiveSignal.aborted || !isEpochCurrent()) return false;
      const cached = this.storedContextUsageCache.get(session.id);
      if (cached?.key === input.cacheKey) {
        this.rememberStoredContextUsage(session.id, input.cacheKey, cached.usage);
        this.storedContextUsages.set(session.id, cached.usage);
        return true;
      }
      const promptMode = input.agent.mode === 'pure' ? ('raw' as const) : ('managed' as const);
      const { storedTurnContext, runtimeContextCheckpoint, contextTokensStale } =
        await loadTurnContext(
          this.preparation,
          session.id,
          effectiveSignal,
          undefined,
          input.answer.id,
          { includeReferencedFiles: false, promptMode },
        );
      if (this.suspended || effectiveSignal.aborted || !isEpochCurrent()) return false;
      const conversationSwarm =
        input.agent.mode === 'standard'
          ? await this.loadConversationSwarmContext(session.id)
          : undefined;
      if (this.suspended || effectiveSignal.aborted || !isEpochCurrent()) return false;
      const tokens = this.conversations.estimateStoredContextUsage({
        model: input.model,
        history: toRuntimeHistory(
          storedTurnContext.history,
          new Map(),
          contextTokensStale ? undefined : input.model.uniqueModelId,
        ),
        contextCheckpoint: runtimeContextCheckpoint,
        ...(promptMode === 'raw' ? { promptMode } : {}),
        instructions: buildAgentSystemPrompt({
          agentInstructions: input.agent.instructions,
          mode: input.agent.mode,
          conversationSwarm,
          appLanguage: input.appLanguage,
          tools: [],
        }),
      });
      const current = await this.store.getSession(session.id);
      if (
        !this.suspended &&
        !effectiveSignal.aborted &&
        !this.controller.signal.aborted &&
        this.listeners.has(session.id) &&
        isEpochCurrent() &&
        current?.activeNodeId === input.answer.id &&
        current?.updatedAt === session.updatedAt &&
        input.revision === (await this.store.getRuntimeRevision(session.id))
      ) {
        const usage: RuntimeContextUsage = { messageId: input.answer.id, tokens, estimated: true };
        this.storedContextUsages.set(session.id, usage);
        this.rememberStoredContextUsage(session.id, input.cacheKey, usage);
        return true;
      }
      return false;
    } catch (error) {
      if (this.suspended || effectiveSignal.aborted || this.controller.signal.aborted) return false;
      logger.warn('Could not estimate the saved Agent context', error as Error, {
        sessionId: session.id,
      });
      return false;
    }
  }

  /** Copies of a Session with an active or queued input. */
  private busyLanes(sessionId: string) {
    return this.liveStates(sessionId)
      .filter((state) => state.active || state.queue.length)
      .map((state) => state.lane);
  }

  /** Every bound or observed copy of a Session. */
  private async sessionLanes(sessionId: string) {
    const lanes = [
      ...(await this.conversations.lanes(sessionId)).map(({ lane }) => lane),
      ...this.liveStates(sessionId).map((state) => state.lane),
    ];
    return [...new Map(lanes.map((lane) => [laneKey(lane), lane])).values()];
  }

  /**
   * Prepares each answer's working copy, reserves the question and every answer
   * in one Cherry transaction, then admits each answer to its own lane.
   */
  private async submitTargets(
    input: AgentSubmitMessageInput | AgentStartSessionInput,
    parent: string | null,
    targets: readonly ReplyTarget[],
    signal: AbortSignal,
    initial?: Pick<AgentStartSessionInput, 'agentId' | 'sessionModelId' | 'workspaceFolderId'>,
    /** Replaces the new-question reservation: a sibling answer or an in-place retry. */
    reserve?: () => Promise<ReserveSubmissionResult>,
  ) {
    const { sessionId } = input;
    const child =
      targets.some(({ plan }) => plan.delegated === true) ||
      Boolean(await this.store.subagents?.parentId(sessionId));
    if (child) {
      for (const { plan } of targets) {
        plan.delegated = true;
        plan.subagents = false;
      }
    }
    for (const { plan } of targets)
      if (!plan.imageGeneration && !plan.modelPreflight)
        throw new Error('A text input requires model preflight.');
    const files = sharedImageReads(this.ports.files);
    const attachments = await eachAnswer(
      targets,
      signal,
      async ({ plan }, _index, signal): Promise<RuntimeAttachmentContents> =>
        plan.imageGeneration
          ? new Map()
          : materializeRuntimeAttachments({
              files,
              history: plan.history,
              inputParts: plan.inputParts,
              modelPreflight: plan.modelPreflight!,
              resources: plan.resources,
              signal,
              contentAttachments: plan.runtimeContentAttachments,
              mode: plan.agent.mode,
            }),
    );
    await this.prepareLanes(sessionId, targets, attachments, signal);
    signal.throwIfAborted();
    this.assertSessionRecovered(sessionId);
    const [primary, ...others] = targets;
    const reservation = {
      sessionId,
      userMessageId: input.userMessageId,
      assistantMessageId: primary.input.assistantMessageId,
      userParts: primary.plan.userParts,
      modelId: primary.plan.inferenceSnapshot.model.uniqueModelId,
      inferenceSnapshot: primary.plan.inferenceSnapshot,
      ...(others.length
        ? {
            additionalReplies: others.map(({ input: answer, plan }) => ({
              assistantMessageId: answer.assistantMessageId,
              modelId: plan.inferenceSnapshot.model.uniqueModelId,
              inferenceSnapshot: plan.inferenceSnapshot,
            })),
          }
        : {}),
    };
    let reserved: ReserveSubmissionResult;
    try {
      reserved = reserve
        ? await reserve()
        : initial
          ? await this.store.reserveInitialSubmission({
              ...reservation,
              ...initial,
            })
          : await this.store.reserveSubmission({
              ...reservation,
              parentMessageId: parent,
              ...(child && primary.plan.workspaceFolderId
                ? { workspaceFolderId: primary.plan.workspaceFolderId }
                : {}),
            });
    } catch (error) {
      if (initial && !isStorageOutOfMemoryError(error)) {
        await this.detachConversation(sessionId).catch(() => undefined);
      }
      throw error;
    }
    const renameFork = !reserve && !initial && this.forksToName.get(sessionId) === null;
    if (renameFork) {
      this.forksToName.set(sessionId, reserved.assistantMessage.id);
      const naming = this.naming.maybeRenameFromFirstUserMessage(
        sessionId,
        primary.plan.inputParts,
        true,
      );
      this.renameFrom(naming);
      await naming.catch(() => null);
    }
    const { turnId } = reserved;
    const assistants = [reserved.assistantMessage, ...reserved.additionalAssistantMessages];
    // The reservation committed the branch before execution: every alternative
    // is already readable, so live projections can carry it while the turn runs.
    await this.refreshBranchSiblings(sessionId, parent);
    for (const answerParent of new Set(assistants.map((message) => message.parentId ?? null)))
      if (answerParent !== parent) await this.refreshBranchSiblings(sessionId, answerParent);
    // The reservation selected the new answer. Observers learn the branch before its rows arrive.
    const selected = await this.store.getSession(sessionId);
    if (selected) this.publish(sessionId, { type: 'session.updated', session: selected });
    // Cherry owns the identities before the engine can execute. Recovery reconciles each answer.
    try {
      // A new answer temporarily removes its whole turn from settled history. Keep the existing
      // versions and the new placeholder available together, including to an attached observer.
      if (reserve)
        for (const message of await this.store.listTurnMessages(sessionId, turnId))
          this.publish(sessionId, {
            type: 'message.created',
            message: projectAgentMessageDisplay(this.withBranchSiblings(sessionId, message)),
          });
      for (const [index, target] of targets.entries()) {
        const { plan } = target;
        const assistant = assistants[index];
        if (!assistant) throw new Error('A reserved answer is missing.');
        // Each answer is its own engine request; a question's answers share its turn id.
        const requestId = assistant.id;
        const state = await this.attach(target.lane);
        signal.throwIfAborted();
        plan.usageAttribution.bindMessage({ id: assistant.id, kind: 'agent-session' });
        const key = executionKey(target.lane, requestId);
        if (!target.reuseActiveConfiguration && plan.skills.live) {
          this.admittedResources.set(key, { skills: plan.skills.live });
        }
        if (!target.reuseActiveConfiguration && !hasPlanToolDiscoveryFailure(plan)) {
          this.prepared.set(key, { sessionId, turnId, plan });
        } else {
          this.prepared.delete(key);
        }
        this.sessionExecutions.get(sessionId)?.lease?.update?.({
          title: selected?.name || plan.agent.name,
          completedUnitCount: 1,
        });
        state.admittingNonQueued.set(requestId, false);
        try {
          const submitted = await this.conversations.submit(target.lane, {
            requestId,
            turnId,
            userMessageId: input.userMessageId,
            assistantMessageId: assistant.id,
            createdAt: Date.parse(assistant.updatedAt),
            input: plan.imageGeneration
              ? plan.inputParts.map((part) => ({
                  type: 'text' as const,
                  text:
                    part.type === 'text'
                      ? runtimeUserText(part)
                      : `[Image input: ${part.filename ?? part.fileEntryId}]`,
                }))
              : toRuntimeInputParts(plan.inputParts, plan.resources, attachments[index]!),
            ...(plan.retry && !plan.imageGeneration && plan.agent.mode === 'standard'
              ? {
                  retryInstructions:
                    answerRetryInstructions[
                      plan.retry.resumeParts.length ? 'resumed' : 'restarted'
                    ],
                }
              : {}),
            ...(plan.retry?.resumeParts.length
              ? {
                  resume: toRuntimeHistory([
                    { ...assistant, parts: plan.retry.resumeParts },
                  ]).flatMap((turn) => turn.messages.flatMap((message) => message.parts)),
                  hasRetainedOutput: true,
                }
              : {}),
            metadata: {
              ...(plan.retry?.resumeParts.length
                ? { retainedParts: assistant.parts as unknown as RuntimeJsonValue[] }
                : {}),
              // Schema-validated parts are plain JSON; their interface types lack index signatures.
              userParts: plan.userParts as unknown as RuntimeJsonValue[],
              inferenceSnapshot: plan.inferenceSnapshot,
              workspaceFolderId: plan.workspaceFolderId ?? null,
              referencedFileEntryIds: [
                ...new Set([
                  ...plan.resources.inputFiles.keys(),
                  ...(plan.authorizedFileEntryIds ?? []),
                  ...(plan.inheritedFileEntryIds ?? []),
                ]),
              ],
              hasHistoryBeforeActiveTurn: plan.hasMessages,
              parentMessageId: reserved.userMessage.parentId ?? null,
              userCreatedAt: reserved.userMessage.createdAt,
              ...(plan.autoRouting
                ? { autoRouting: plan.autoRouting as unknown as RuntimeJsonValue }
                : {}),
              ...(plan.delegated ? { delegated: true } : {}),
              ...(targets.length > 1 || plan.readOnlyTools ? { readOnlyTools: true } : {}),
            },
          });
          state.lastAnswerId = assistant.id;
          if (submitted?.queueSelection) {
            try {
              await this.syncInputParents([submitted, ...state.queue], submitted.queueSelection);
            } catch (error) {
              logger.error('Could not persist accepted input positions', error as Error);
            }
          }
          if (
            this.live.get(laneKey(target.lane)) === state &&
            submitted?.status === 'queued' &&
            !state.admittingNonQueued.get(requestId) &&
            state.active?.identity.requestId !== submitted.identity.requestId &&
            !state.queue.some((item) => item.identity.requestId === submitted.identity.requestId)
          )
            this.updateQueue(state, [...state.queue, this.timed(submitted)]);
        } finally {
          state.admittingNonQueued.delete(requestId);
        }
      }
    } catch (error) {
      // Admission can fail after its native commit. Re-read before marking a reservation interrupted.
      if (!isStorageOutOfMemoryError(error) && !this.recoveryFailures.has(sessionId))
        await this.reconcileUnsettled(sessionId);
      throw error;
    }
    if (!primary.plan.hasMessages && !renameFork && !child)
      this.renameFrom(
        this.naming.maybeRenameFromFirstUserMessage(sessionId, primary.plan.inputParts),
      );
    return {
      turnId,
      userMessageId: input.userMessageId,
      assistantMessageId: reserved.assistantMessage.id,
    };
  }

  /**
   * Prepares every answer's working copy together. Answers that must rebuild from
   * Cherry history share one rebuild: the copy of the model that keeps the most of
   * that history (images, then context size) is rebuilt and the others fork it, as
   * they fork a copy that ran the question's parent. Pi adapts the forked history
   * to each model.
   */
  private async prepareLanes(
    sessionId: string,
    targets: readonly ReplyTarget[],
    attachments: readonly RuntimeAttachmentContents[],
    signal: AbortSignal,
  ) {
    // A new copy may take over the slot of a least recently used one. Retiring a copy drains
    // its usage, so it stays serial.
    for (const target of targets) {
      const { lane } = target;
      if (target.mode === 'native' || !(await this.conversations.hasConversation(lane))) continue;
      if ((await this.isCurrentConversation(lane)) && !this.live.get(laneKey(lane))?.active) {
        const latest = (await this.conversations.history(lane, { limit: 1 })).turns[0];
        if (latest && canAnchorCurrentContextCheckpoint(latest))
          await this.captureCheckpoint(lane, latest).catch((error: unknown) =>
            logger.warn('Could not save the Agent checkpoint before eviction', error as Error, {
              sessionId,
            }),
          );
      }
      await this.detachLane(lane);
    }
    const rebuilds = targets.filter((target) => target.mode === 'rebuild');
    const source =
      rebuilds.length > 1
        ? rebuilds.reduce((best, target) => (keepsMoreHistory(target, best) ? target : best))
        : undefined;
    const boundary =
      source &&
      (await this.prepareLane(sessionId, source, attachments[targets.indexOf(source)]!, signal));
    await eachAnswer(targets, signal, async (target, index, signal) => {
      if (target === source) return;
      await this.prepareLane(
        sessionId,
        source && boundary && target.mode === 'rebuild'
          ? { ...target, mode: 'fork', from: { lane: source.lane, boundary } }
          : target,
        attachments[index]!,
        signal,
      );
    });
  }

  /**
   * Creates, forks or reconfigures the answer's working copy before anything is reserved.
   * A rebuild returns its history boundary.
   */
  private async prepareLane(
    sessionId: string,
    target: ReplyTarget,
    attachments: RuntimeAttachmentContents,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    if (target.mode === 'native' && target.reuseActiveConfiguration) return;
    const { plan } = target;
    const conversationSwarm =
      plan.delegated || plan.agent.mode !== 'standard'
        ? undefined
        : await this.loadConversationSwarmContext(sessionId);
    const configuration = this.configuration(plan, conversationSwarm);
    const revision = (await this.store.getRuntimeRevision(sessionId)) ?? 0;
    if (target.mode === 'rebuild') {
      return this.conversations.ensureConversation(
        {
          lane: target.lane,
          ownerTaskId: this.subagents?.ownerTaskId(sessionId),
          revision,
          configuration,
          ...(plan.history.length > 0 ||
          plan.runtimeContextCheckpoint ||
          Boolean(plan.authorizedFileEntryIds?.length || plan.inheritedFileEntryIds?.length)
            ? {
                history: {
                  history: toRuntimeHistory(
                    plan.history,
                    attachments,
                    plan.contextTokensStale
                      ? undefined
                      : plan.inferenceSnapshot.model.uniqueModelId,
                  ),
                  contextCheckpoint: plan.runtimeContextCheckpoint,
                  referencedFileEntryIds: [...plan.resources.fileEntryIds],
                },
              }
            : {}),
        },
        signal,
      );
    } else if (target.mode === 'fork') {
      await this.conversations.forkConversation(
        {
          lane: target.lane,
          ownerTaskId: this.subagents?.ownerTaskId(sessionId),
          revision,
          configuration,
          from: target.from,
          referencedFileEntryIds: [...plan.resources.fileEntryIds],
        },
        signal,
      );
    } else {
      if (this.isBusy(target.lane))
        fail('SESSION_BUSY', 'Wait for the current turn before changing its configuration.');
      await this.conversations.configure(target.lane, configuration);
    }
  }

  private configuration(
    plan: TurnPlan,
    conversationSwarm?: AgentSystemPromptSwarmContext,
  ): RuntimeConversationSeed['configuration'] {
    const kind = plan.imageGeneration ? 'image' : 'language';
    const subagentsEnabled = Boolean(
      plan.subagents && this.subagents && this.ports.subagentsEnabled?.(),
    );
    return {
      kind,
      ...(plan.agent.mode === 'pure' ? { promptMode: 'raw' as const } : {}),
      model: plan.agent.model,
      options: plan.agent.options,
      tools: plan.imageGeneration
        ? [createImageRequestTool(plan.imageGeneration, plan.usageAttribution.resolve)]
        : plan.tools,
      mcpNamespaces: plan.mcpNamespaces,
      ...(subagentsEnabled
        ? { subagents: true, subagentsEager: Boolean(plan.hasSubagentHistory) }
        : {}),
      ...(plan.webTools && !plan.imageGeneration ? { webTools: plan.webTools } : {}),
      initialInstructions:
        plan.agent.mode === 'standard'
          ? [...buildInitialSkillInstructions(plan.skills), ...plan.workflowInstructions]
          : [],
      instructions: buildAgentSystemPrompt({
        kind,
        agentInstructions: plan.agent.instructions,
        mode: plan.agent.mode,
        delegated: plan.delegated,
        readOnly: plan.readOnlyTools,
        sharedFiles: plan.sharedFiles,
        conversationSwarm,
        appLanguage: this.ports.appLanguage(),
        tools: plan.tools,
        pluginGuides: plan.pluginGuides,
        skills: plan.skills,
        toolDiscoveryWarnings: plan.toolDiscoveryWarnings,
        ...(subagentsEnabled && !plan.hasSubagentHistory
          ? { deferredMetaTools: DURABLE_SUBAGENT_TOOL_NAMES }
          : {}),
      }),
    };
  }

  async forkSession(input: Parameters<AgentProtocol['forkSession']>[0]) {
    const parsed = AgentForkSessionInputSchema.parse(input);
    this.assertIdle(parsed.sessionId);
    return this.admit(parsed.sessionId, 'command', async () => {
      await this.assertPublicSession(parsed.sessionId);
      await this.syncSession(parsed.sessionId, true);
      return this.copySession(parsed);
    });
  }

  private async copySession(input: Parameters<AgentProtocol['forkSession']>[0]) {
    const result = await this.store.forkSession(input);
    if (result.status === 'session-not-found')
      fail('SESSION_NOT_FOUND', 'The source session no longer exists.');
    if (result.status === 'message-not-found')
      fail('MESSAGE_NOT_FOUND', 'The fork point no longer exists.');
    if (result.status === 'fork-point-unsettled')
      fail('SESSION_BUSY', 'The fork point is still running.');
    this.forksToName.set(result.session.id, null);
    return result.session;
  }

  async compactContext(input: Parameters<AgentProtocol['compactContext']>[0]) {
    const { sessionId, messageId } = AgentSelectMessageInputSchema.parse(input);
    this.assertIdle(sessionId);
    return this.admit(sessionId, 'compaction', async (signal) => {
      const lanes = await this.syncSession(sessionId, true);
      const session = await this.requireSession(sessionId);
      if (session.activeNodeId !== messageId) return 'unavailable' as const;
      for (const lane of lanes) {
        signal.throwIfAborted();
        const latest = (await this.conversations.history(lane, { limit: 1 })).turns[0];
        if (!latest || latest.assistantMessageId !== messageId) continue;
        if ((await this.conversations.configuration(lane)).kind !== 'language')
          return 'unavailable' as const;
        let outcome;
        try {
          outcome = await this.conversations.compactContext(lane, signal);
        } catch (error) {
          if (error instanceof RuntimeCompactionError)
            throw new AgentProtocolError(toAgentErrorView(error.runtimeError));
          throw error;
        }
        if (outcome === 'busy') fail('SESSION_BUSY', 'The conversation is already compacting.');
        if (outcome === 'compacted' && canAnchorCurrentContextCheckpoint(latest)) {
          await this.captureCheckpoint(lane, latest).catch((error: unknown) => {
            logger.warn('Could not save the compacted Agent checkpoint', error as Error, {
              sessionId,
            });
          });
        }
        return outcome;
      }
      return 'unavailable' as const;
    });
  }

  async retryMessage(
    input: Parameters<AgentProtocol['retryMessage']>[0],
  ): Promise<AgentSessionView | void> {
    const parsed = AgentRetryMessageInputSchema.parse(input);
    this.assertIdle(parsed.sessionId);
    return this.admit(parsed.sessionId, 'turn', async (signal) => {
      await this.assertPublicSession(parsed.sessionId);
      const current = await this.syncSession(parsed.sessionId, true);
      const source = await this.requireSession(parsed.sessionId);
      const assistant = await this.store.getMessage(source.id, parsed.messageId);
      const user = assistant?.parentId
        ? await this.store.getMessage(source.id, assistant.parentId)
        : null;
      if (
        !assistant ||
        assistant.role !== 'assistant' ||
        user?.role !== 'user' ||
        user.turnId !== assistant.turnId
      )
        fail('MESSAGE_NOT_FOUND', 'The original question is unavailable.');
      if (assistant.status === 'pending' || assistant.status === 'streaming')
        fail('SESSION_BUSY', 'The answer has not settled.');
      const snapshot =
        assistant.inferenceSnapshot?.status === 'supported'
          ? assistant.inferenceSnapshot.snapshot
          : undefined;
      // Another model keeps only the question: effort and image settings belong to the original.
      const switched = parsed.modelId !== undefined && parsed.modelId !== assistant.modelId;
      const modelId = parsed.modelId ?? assistant.modelId;
      const choices = {
        parts: userInput(user.parts),
        ...submittedSkills(user.parts),
        ...(modelId ? { modelId } : {}),
        ...(switched ? {} : submittedEffort(snapshot?.reasoningEffort)),
        ...(!switched && snapshot?.imageGeneration
          ? { imageGeneration: snapshot.imageGeneration }
          : {}),
      };
      const parent = user.parentId ?? null;
      // A successful or continued answer stays, and answering with a chosen model always adds
      // one: these add a sibling answer and select it.
      if (
        parsed.modelId !== undefined ||
        assistant.status === 'success' ||
        (await this.store.hasChildren(source.id, assistant.id))
      ) {
        const answer = { assistantMessageId: uuidv7() };
        const regenerate = {
          ...choices,
          sessionId: source.id,
          userMessageId: user.id,
          ...answer,
        };
        const [choice] = await this.chooseLanes(source.id, parent, 1, current);
        const target = await this.planAnswer(choice, regenerate, signal, { through: parent });
        target.plan.retry = { resumeParts: [] };
        await this.submitTargets(regenerate, parent, [target], signal, undefined, () =>
          this.store.reserveAnswer({
            sessionId: source.id,
            userMessageId: user.id,
            assistantMessageId: answer.assistantMessageId,
            modelId: target.plan.inferenceSnapshot.model.uniqueModelId,
            inferenceSnapshot: target.plan.inferenceSnapshot,
          }),
        );
        return;
      }
      // Failed latest answers keep their message identities. Rebuild before retrying so the old
      // execution can never write into the replacement reservation.
      const retry = {
        ...choices,
        sessionId: source.id,
        userMessageId: user.id,
        assistantMessageId: assistant.id,
      };
      const plan = await prepareTurn(this.preparation, retry, signal, assistant.id, {
        through: parent,
      });
      const nestedToolParents = collectNestedToolParents(assistant.parts);
      const retainedTopLevelToolIds = new Set<string>();
      let lastTool = -1;
      for (const [index, part] of assistant.parts.entries()) {
        if (
          part.type === 'dynamic-tool' &&
          !nestedToolParents.has(part.id) &&
          part.input !== undefined &&
          part.output !== undefined
        ) {
          lastTool = index;
          retainedTopLevelToolIds.add(part.toolCallId);
        }
      }
      const retainedTools = new Set<AgentMessagePart>();
      const retainedArtifactFileIds = new Set<string>();
      for (const part of assistant.parts) {
        if (part.type !== 'dynamic-tool') continue;
        const parent = nestedToolParents.get(part.id);
        const retain =
          parent === undefined
            ? part.input !== undefined && part.output !== undefined
            : parent !== null && retainedTopLevelToolIds.has(parent);
        if (!retain) continue;

        retainedTools.add(part);
        const output = AgentToolResultSchema.safeParse(part.output);
        if (!output.success) continue;
        for (const artifact of output.data.artifacts) {
          if (artifact.ref.kind === 'managed-file') {
            retainedArtifactFileIds.add(artifact.ref.fileEntryId);
          }
        }
      }
      const retained =
        lastTool < 0 || plan.agent.mode === 'pure'
          ? []
          : assistant.parts.filter((part, index) => {
              if (part.type === 'dynamic-tool') return retainedTools.has(part);
              if (part.type === 'file' && part.purpose === 'artifact') {
                return index <= lastTool || retainedArtifactFileIds.has(part.fileEntryId);
              }
              return index <= lastTool && part.type !== 'data-error';
            });
      if (retained.length) plan.history.push(user, { ...assistant, parts: retained });
      plan.retry = { resumeParts: retained };
      const reserved = await this.store.reserveRetry({
        ...retry,
        userParts: plan.userParts,
        assistantParts: retained,
        modelId: plan.inferenceSnapshot.model.uniqueModelId,
        inferenceSnapshot: plan.inferenceSnapshot,
      });
      try {
        // The same Cherry transaction invalidated every lane of this Session.
        await this.detachConversation(source.id);
        await this.submitTargets(
          retry,
          parent,
          [{ lane: runtimeLane(source.id), mode: 'rebuild', plan, input: retry }],
          signal,
          undefined,
          async () => reserved,
        );
      } catch (error) {
        if (!isStorageOutOfMemoryError(error) && !this.recoveryFailures.has(source.id))
          await this.reconcileUnsettled(source.id);
        throw error;
      }
    });
  }

  async editUserMessage(input: Parameters<AgentProtocol['editUserMessage']>[0]): Promise<void> {
    const parsed = AgentEditUserMessageInputSchema.parse(input);
    this.assertIdle(parsed.sessionId);
    return this.admit(parsed.sessionId, 'turn', async (signal) => {
      await this.assertPublicSession(parsed.sessionId);
      const current = await this.syncSession(parsed.sessionId, true);
      const session = await this.requireSession(parsed.sessionId);
      const edited = await this.store.getMessage(session.id, parsed.messageId);
      if (!edited || edited.role !== 'user')
        fail('MESSAGE_NOT_FOUND', 'The edited question is unavailable.');
      const parts = editedUserInput(edited.parts, parsed.text);
      // Question editing is a normal new submission from an explicit parent.
      // Omitted composer overrides follow the current conversation model.
      const edit: AgentSubmitMessageInput = {
        sessionId: session.id,
        userMessageId: uuidv7(),
        assistantMessageId: uuidv7(),
        parts,
        ...(parsed.modelId ? { modelId: parsed.modelId } : {}),
        ...(parsed.additionalReplies ? { additionalReplies: parsed.additionalReplies } : {}),
        ...(parsed.reasoningEffort !== undefined
          ? { reasoningEffort: parsed.reasoningEffort }
          : {}),
        ...(parsed.reasoningEffortModelId
          ? { reasoningEffortModelId: parsed.reasoningEffortModelId }
          : {}),
        ...(parsed.imageGeneration ? { imageGeneration: parsed.imageGeneration } : {}),
        ...(parsed.skillIds !== undefined || parsed.skillAction !== undefined
          ? {
              ...(parsed.skillIds ? { skillIds: parsed.skillIds } : {}),
              ...(parsed.skillAction ? { skillAction: parsed.skillAction } : {}),
            }
          : submittedSkills(edited.parts)),
      };
      // The edited row keeps its own answers; the new question branches from
      // the edited row's parent and the shared path selects its answer.
      await this.submitAdmitted(edit, edited.parentId ?? null, current, signal);
    });
  }

  async editMessage(input: Parameters<AgentProtocol['editMessage']>[0]) {
    const parsed = AgentEditMessageInputSchema.parse(input);
    this.assertIdle(parsed.sessionId);
    return this.admit(parsed.sessionId, 'command', async (signal) => {
      await this.assertPublicSession(parsed.sessionId);
      const current = await this.syncSession(parsed.sessionId, true);
      const session = await this.requireSession(parsed.sessionId);
      const message = await this.store.getMessage(session.id, parsed.messageId);
      if (!message) fail('MESSAGE_NOT_FOUND', 'The answer no longer exists.');
      if (
        message.role !== 'assistant' ||
        message.status !== 'success' ||
        !message.turnId ||
        !applyReplyEdits(message.parts, parsed.parts)
      )
        fail('MESSAGE_CONFLICT', 'Only unchanged text of a successful answer can be edited.');
      const changed = parsed.parts.filter((part) => part.text !== part.expectedText);
      if (changed.length === 0) return message;
      const revision = await this.store.getRuntimeRevision(session.id);
      if (revision === null) fail('SESSION_NOT_FOUND', 'The session no longer exists.');
      signal.throwIfAborted();
      const editedLanes: RuntimeLane[] = [];
      const contextCheckpoints: EditMessageInput['contextCheckpoints'] = [];
      try {
        // Every copy holding the answer keeps its provider affinity; the others are rebuilt.
        for (const lane of current) {
          const edited = await this.conversations.editReply(lane, {
            messageId: message.id,
            revision,
            parts: changed,
          });
          if (!edited) continue;
          editedLanes.push(lane);
          if (edited.contextCheckpoint) contextCheckpoints.push(edited.contextCheckpoint);
        }
        const result = await this.store.editMessage({
          ...parsed,
          parts: changed,
          expectedRevision: revision,
          contextCheckpoints,
        });
        if (result.status === 'session-not-found')
          fail('SESSION_NOT_FOUND', 'The session no longer exists.');
        if (result.status === 'message-not-found')
          fail('MESSAGE_NOT_FOUND', 'The answer no longer exists.');
        if (result.status !== 'edited')
          fail('MESSAGE_CONFLICT', 'The answer changed before the edit was saved.');
        // Every other copy is fenced out by the committed revision, even if retirement fails.
        for (const lane of current)
          if (!editedLanes.some((edited) => sameLane(lane, edited)))
            await this.detachLane(lane).catch((error: unknown) =>
              logger.warn('Deferred obsolete working-copy cleanup', error as Error),
            );
        for (const live of this.liveStates(session.id))
          if (live.assistant?.id === message.id) live.assistant = result.message;
        this.publish(session.id, { type: 'message.edited', message: result.message });
        const updatedSession = await this.store.getSession(session.id);
        if (updatedSession) {
          this.publish(session.id, { type: 'session.updated', session: updatedSession });
          const usageState = await this.applyCachedStoredContextUsage(updatedSession);
          if (!usageState.stale) {
            this.publishContextUsages(session.id);
            if (usageState.pending)
              this.scheduleStoredContextUsageRefresh(updatedSession, usageState.pending);
          }
        }
        this.ports.durableStorage?.notifyTranscript(session.id);
        return result.message;
      } catch (error) {
        // A native edit preceding a failed Cherry commit has the wrong revision and cannot resume.
        for (const lane of current)
          if (!(await this.isCurrentConversation(lane)))
            await this.detachLane(lane).catch((cleanup: unknown) =>
              logger.warn('Deferred edited-copy cleanup', cleanup as Error),
            );
        throw error;
      }
    });
  }

  async selectMessage(input: Parameters<AgentProtocol['selectMessage']>[0]) {
    const parsed = AgentSelectMessageInputSchema.parse(input);
    storageMutationGate.assertWritable();
    await this.requireSession(parsed.sessionId);
    const session = await this.store.selectMessage(parsed.sessionId, parsed.messageId);
    if (!session) fail('MESSAGE_NOT_FOUND', 'The message no longer exists.');
    this.publish(session.id, { type: 'session.updated', session });
    this.ports.durableStorage?.notifyTranscript(session.id);
    const usageState = await this.applyCachedStoredContextUsage(session);
    if (!usageState.stale) {
      this.publishContextUsages(session.id);
      if (usageState.pending) this.scheduleStoredContextUsageRefresh(session, usageState.pending);
    }
    return session;
  }

  async deleteTurn(input: Parameters<AgentProtocol['deleteTurn']>[0]) {
    const parsed = AgentDeleteTurnInputSchema.parse(input);
    this.assertIdle(parsed.sessionId);
    return this.admit(parsed.sessionId, 'command', async () => {
      await this.assertPublicSession(parsed.sessionId);
      await this.syncSession(parsed.sessionId, true, { retireObsolete: false });
      const removed = await this.store.listTurnMessages(parsed.sessionId, parsed.turnId);
      const affectedParents = new Set(removed.map((row) => row.parentId ?? null));
      this.attachmentGenerations.set(parsed.sessionId, null);
      const result = await this.store.deleteTurn(parsed).finally(() => {
        this.attachmentGenerations.delete(parsed.sessionId);
      });
      if (result.status === 'session-not-found')
        fail('SESSION_NOT_FOUND', 'The session no longer exists.');
      if (result.status === 'turn-not-found')
        fail('MESSAGE_NOT_FOUND', 'The turn no longer exists.');
      if (result.status === 'turn-unsettled') fail('SESSION_BUSY', 'The turn has not settled.');
      this.subagents?.forget(parsed.sessionId, new Set(result.deletedMessageIds));
      for (const parentId of affectedParents)
        await this.refreshBranchSiblings(parsed.sessionId, parentId);
      // The Cherry transaction invalidated the old revision. Retire the copies when reused.
      await this.detachLiveSession(parsed.sessionId);
      if (result.branchDeleted || this.getSessionStatus(parsed.sessionId)?.turnId === parsed.turnId)
        this.setStatus(parsed.sessionId, null);
      this.publish(
        parsed.sessionId,
        result.branchDeleted
          ? { type: 'messages.deleted', messageIds: result.deletedMessageIds }
          : { type: 'turn.deleted', turnId: parsed.turnId, messageIds: result.deletedMessageIds },
      );
      // Deleting the selected branch moves the Session's active node.
      const session = await this.store.getSession(parsed.sessionId);
      if (session) {
        this.publish(parsed.sessionId, { type: 'session.updated', session });
        const usageState = await this.applyCachedStoredContextUsage(session);
        if (!usageState.stale) {
          this.publishContextUsages(session.id);
          if (usageState.pending)
            this.scheduleStoredContextUsageRefresh(session, usageState.pending);
        }
      }
      this.ports.durableStorage?.notifyTranscript(parsed.sessionId);
    });
  }

  async renameSession(input: Parameters<AgentProtocol['renameSession']>[0]) {
    const parsed = AgentRenameSessionInputSchema.parse(input);
    storageMutationGate.assertWritable();
    await this.requireSession(parsed.sessionId);
    const session = await this.store.renameSession(parsed.sessionId, parsed.name);
    if (!session) fail('SESSION_NOT_FOUND', 'The session no longer exists.');
    this.forksToName.delete(session.id);
    this.publish(session.id, { type: 'session.updated', session });
    this.background.updateSessionTitle(session.id, session.name);
    return session;
  }

  async deleteSession(input: Parameters<AgentProtocol['deleteSession']>[0]) {
    const { sessionId } = AgentDeleteSessionInputSchema.parse(input);
    storageMutationGate.assertWritable();
    if (!this.accepting) fail('EXECUTION_UNAVAILABLE', 'The Agent Host is not ready.');
    if (this.deleting.has(sessionId)) fail('SESSION_BUSY', 'This session is being deleted.');
    this.deleting.add(sessionId);
    try {
      const isOwnedSubagent = Boolean(await this.store.subagents?.parentId(sessionId));
      if (isOwnedSubagent) {
        await this.teardownSessionExecution(sessionId);
        if (!(await this.store.deleteSession(sessionId)))
          fail('SESSION_NOT_FOUND', 'The session no longer exists.');
        this.clearDeletedSessionMemory(sessionId);
        await this.retireDeletedSessionCopy(sessionId);
        return;
      }

      const lockedChildren = new Set<string>();
      try {
        await this.swarm?.stopSwarmsForSession(sessionId, 'Parent conversation deleted.');
        await this.subagents?.stopOwned(sessionId);
        await this.teardownSessionExecution(sessionId);
        for (;;) {
          await this.subagents?.stopOwned(sessionId);
          const ownedSubagents = ((await this.store.subagents?.list(sessionId)) ?? []).filter(
            (task) => !lockedChildren.has(task.id),
          );
          if (!ownedSubagents.length) break;
          for (const task of ownedSubagents) {
            if (this.deleting.has(task.id))
              fail('SESSION_BUSY', 'A delegated session of this conversation is being deleted.');
          }
          for (const task of ownedSubagents) {
            this.deleting.add(task.id);
            lockedChildren.add(task.id);
          }
          for (const task of ownedSubagents) {
            await this.teardownSessionExecution(task.id);
          }
        }
        if (!(await this.store.trashSession(sessionId)))
          fail('SESSION_NOT_FOUND', 'The session no longer exists.');
        for (const childId of lockedChildren) {
          this.clearDeletedSessionMemory(childId);
        }
        this.clearDeletedSessionMemory(sessionId);
        for (const childId of lockedChildren) {
          await this.retireDeletedSessionCopy(childId);
        }
        await this.retireDeletedSessionCopy(sessionId);
        await this.swarm?.deleteSwarmsForSession(sessionId);
      } finally {
        for (const childId of lockedChildren) this.deleting.delete(childId);
      }
    } finally {
      this.deleting.delete(sessionId);
    }
  }

  /**
   * Aborts and drains every active Session owned by `agentId` before `operation`
   * atomically moves the Agent and its Sessions to trash, then retires their working copies.
   */
  async withQuiescedAgent<T>(
    agentId: string,
    operation: () => Promise<{ result: T; trashedSessionIds: readonly string[] }>,
  ): Promise<T> {
    storageMutationGate.assertWritable();
    if (!this.accepting) fail('EXECUTION_UNAVAILABLE', 'The Agent Host is not ready.');
    if (this.deletingAgents.has(agentId)) fail('SESSION_BUSY', 'This agent is being deleted.');
    this.deletingAgents.add(agentId);
    const lockedSessions = new Set<string>();
    try {
      for (;;) {
        const candidates = new Set([
          ...(this.startingAgentSessions.get(agentId) ?? []),
          ...(await this.store.listActiveSessionIdsByAgent(agentId)),
        ]);
        const next = [...candidates].filter((sessionId) => !lockedSessions.has(sessionId));
        if (!next.length) break;
        for (const sessionId of next) {
          if (this.deleting.has(sessionId))
            fail('SESSION_BUSY', 'A session of this agent is being deleted.');
        }
        for (const sessionId of next) {
          this.deleting.add(sessionId);
          lockedSessions.add(sessionId);
        }
        for (const sessionId of next) {
          await this.swarm?.stopSwarmsForSession(sessionId, 'Parent conversation deleted.');
          await this.subagents?.stopOwned(sessionId);
        }
        for (const sessionId of next) {
          await this.teardownSessionExecution(sessionId);
        }
      }
      const { result, trashedSessionIds } = await operation();
      const uniqueSessionIds = [...new Set(trashedSessionIds)];
      for (const sessionId of uniqueSessionIds) {
        this.clearDeletedSessionMemory(sessionId);
      }
      for (const sessionId of uniqueSessionIds) {
        await this.retireDeletedSessionCopy(sessionId);
        await this.swarm?.deleteSwarmsForSession(sessionId);
      }
      return result;
    } finally {
      for (const sessionId of lockedSessions) this.deleting.delete(sessionId);
      this.deletingAgents.delete(agentId);
    }
  }

  private async teardownSessionExecution(sessionId: string) {
    for (const key of [...this.branchSiblings.keys()])
      if (key.startsWith(`${sessionId} `)) this.branchSiblings.delete(key);
    const admission = this.admissions.get(sessionId);
    admission?.controller.abort(new Error('The session is being deleted.'));
    await admission?.promise.catch(() => undefined);
    this.cancelStoredContextUsageRefresh(sessionId);
    const lanes = await this.sessionLanes(sessionId);
    for (const lane of lanes)
      if (await this.conversations.hasConversation(lane)) await this.conversations.abort(lane);
    for (const lane of lanes) {
      const key = laneKey(lane);
      const state = this.live.get(key);
      if (!state) continue;
      this.live.delete(key);
      await state.unsubscribe();
      state.background?.retire();
    }
    this.reconcileScreenAwake();
    await this.settlements.get(sessionId);
    await this.checkpointCaptures.get(sessionId)?.catch(() => undefined);
    const lanePrefixes = sessionExecutionPrefixes(sessionId);
    const sessionPartWrites: Promise<void>[] = [];
    for (const [key, entry] of this.completedPartWrites) {
      if (!lanePrefixes.some((prefix) => key.startsWith(prefix))) continue;
      this.completedPartWrites.delete(key);
      sessionPartWrites.push(entry.writeChain);
    }
    if (sessionPartWrites.length) await Promise.allSettled(sessionPartWrites);
    await this.conversations.drainUsage();
    if (!this.recoveryFailures.has(sessionId)) {
      await this.reconcileUnsettled(sessionId);
    }
  }

  private clearDeletedSessionMemory(sessionId: string) {
    this.subagents?.forget(sessionId);
    this.clearSessionApprovalWaits(sessionId);
    this.attachmentGenerations.delete(sessionId);
    this.recoveryFailures.delete(sessionId);
    this.forksToName.delete(sessionId);
    this.storedContextUsageCache.delete(sessionId);
    this.storedContextUsageEpochs.delete(sessionId);
    this.background.clearSession(sessionId);
    this.listeners.delete(sessionId);
    this.setStatus(sessionId, null);
  }

  private async retireDeletedSessionCopy(sessionId: string) {
    if (this.accepting) {
      // Missing Cherry ownership is a durable invalidation: no startup path recreates this session.
      await this.detachConversation(sessionId).catch((error: unknown) =>
        logger.warn('Deferred deleted working-copy cleanup', error as Error),
      );
    }
    try {
      await this.ports.onSessionDeleted?.(sessionId);
    } catch (error) {
      logger.warn('Deferred deleted session cleanup failed', error as Error, { sessionId });
    }
    this.ports.durableStorage?.notifyTranscript(sessionId);
  }

  /** Retires every working copy of a Session; Cherry history stays the source of truth. */
  private async detachConversation(sessionId: string) {
    this.cancelStoredContextUsageRefresh(sessionId);
    this.storedContextUsages.delete(sessionId);
    this.publishContextUsages(sessionId);
    for (const lane of await this.sessionLanes(sessionId)) await this.detachLane(lane);
  }

  // Drop the observer after the final reader leaves. The durable copy can resume a later follow-up.
  private retireIdleSubagent(sessionId: string) {
    const state = this.live.get(laneKey(runtimeLane(sessionId)));
    if (
      !state?.parentSessionId ||
      state.active ||
      state.queue.length ||
      this.sessionExecutions.has(sessionId) ||
      this.listeners.has(sessionId) ||
      this.admissions.has(sessionId) ||
      this.settlements.has(sessionId) ||
      this.attachments.has(laneKey(state.lane)) ||
      this.deleting.has(sessionId)
    )
      return;
    this.setStatus(sessionId, null);
    this.track(this.detachLiveSession(sessionId));
  }

  private async detachLiveSession(sessionId: string) {
    this.cancelStoredContextUsageRefresh(sessionId);
    this.storedContextUsages.delete(sessionId);
    this.publishContextUsages(sessionId);
    while (true) {
      const pending = [];
      for (let slot = 0; slot < LANES_PER_SESSION; slot++) {
        const attachment = this.attachments.get(laneKey(runtimeLane(sessionId, slot)));
        if (attachment) pending.push(attachment);
      }
      if (pending.length === 0) break;
      await Promise.allSettled(pending);
    }
    const states = this.liveStates(sessionId);
    for (const state of states) {
      state.background?.retire();
      this.live.delete(laneKey(state.lane));
    }
    this.reconcileScreenAwake();
    const detached = await Promise.allSettled(states.map(async (state) => state.unsubscribe()));
    for (const result of detached)
      if (result.status === 'rejected')
        logger.warn('Could not detach the obsolete Agent observation', result.reason as Error, {
          sessionId,
        });
  }

  private async detachLane(lane: RuntimeLane) {
    const state = this.live.get(laneKey(lane));
    await state?.unsubscribe();
    state?.background?.retire();
    this.live.delete(laneKey(lane));
    this.reconcileScreenAwake();
    this.cancelStoredContextUsageRefresh(lane.sessionId);
    this.storedContextUsages.delete(lane.sessionId);
    this.publishContextUsages(lane.sessionId);
    if (await this.conversations.hasConversation(lane))
      await this.conversations.discardConversation(lane);
  }

  /**
   * Observed copies of a Session. Every copy with native work is observed: recovery attaches
   * unfinished copies and admission attaches each copy it submits to. The first copy is also
   * observed while current, as before branching.
   */
  private async attachedLanes(sessionId: string) {
    this.assertSessionRecovered(sessionId);
    const first = runtimeLane(sessionId);
    try {
      const currentGeneration = this.attachmentGenerations.get(sessionId);
      if (!this.live.has(laneKey(first)) && currentGeneration !== null) {
        const generation = currentGeneration ?? Symbol();
        this.attachmentGenerations.set(sessionId, generation);
        if (
          (await this.isCurrentConversation(first)) &&
          this.attachmentGenerations.get(sessionId) === generation
        )
          await this.attach(first);
      }
    } catch (error) {
      if (!isStorageOutOfMemoryError(error)) throw error;
      await this.isolateInvalidSession(first, error, 'ai.observe');
      throw recoveryFailureError();
    }
    return this.liveStates(sessionId);
  }

  async cancelTurn(input: Parameters<AgentProtocol['cancelTurn']>[0]) {
    const parsed = AgentCancelTurnInputSchema.parse(input);
    const states = await this.attachedLanes(parsed.sessionId);
    // Suppress every affected answer before aborting any lane, which may take time.
    for (const state of states)
      if (
        state.active?.identity.turnId === parsed.turnId &&
        (!parsed.messageId || state.active.assistantMessageId === parsed.messageId)
      )
        this.screenSuppressedRequests.add(state.active.identity.requestId);
    this.reconcileScreenAwake();
    for (const state of states) {
      if (state.active?.identity.turnId !== parsed.turnId) {
        if (parsed.messageId) continue;
        const queued = state.queue.find((turn) => turn.identity.turnId === parsed.turnId);
        if (queued) await this.conversations.withdraw(state.lane, queued.identity.requestId);
        continue;
      }
      // A multi-model answer can be stopped alone; without a message the whole question stops.
      if (parsed.messageId && state.active.assistantMessageId !== parsed.messageId) continue;
      logger.info('Agent cancellation requested', {
        operation: 'ai.cancel',
        reasonCode: 'user',
        sessionId: parsed.sessionId,
        turnId: parsed.turnId,
        requestId: state.active.identity.requestId,
      });
      this.publish(parsed.sessionId, {
        type: 'turn.updated',
        turn: { ...projectDurableHostTurn(state.active).turn, status: 'cancelling' },
      });
      const { identity, assistantMessageId } = state.active;
      await Promise.all([
        this.conversations.stop(state.lane, identity.requestId),
        !state.parentSessionId && this.subagents?.stopOwned(parsed.sessionId, assistantMessageId),
      ]);
    }
  }

  async cancelQueuedInput(
    input: Parameters<AgentProtocol['cancelQueuedInput']>[0],
  ): ReturnType<AgentProtocol['cancelQueuedInput']> {
    const { sessionId, turnId } = AgentCancelTurnInputSchema.parse(input);
    storageMutationGate.assertWritable();
    const states = await this.attachedLanes(sessionId);
    const owner = states.find((state) =>
      state.queue.some((turn) => turn.identity.turnId === turnId),
    );
    if (!owner)
      return states.some((state) => state.active?.identity.turnId === turnId)
        ? 'already-started'
        : 'not-found';
    const queued = owner.queue.find((turn) => turn.identity.turnId === turnId)!;
    const result = await this.conversations.withdraw(owner.lane, queued.identity.requestId);
    // The Runtime checks placement and withdrawal in one transaction. Never turn a lost race
    // into abort(sessionId), which would stop the active input and every remaining follow-up.
    if (result === 'already-placed') return 'already-started';
    // Another admission may have reserved its rows without reaching Pi yet. Only reconcile the
    // input whose withdrawal was confirmed; a session-wide recovery would interrupt that receipt.
    if (result === 'aborted') {
      try {
        const confirmed = await this.conversations.message(owner.lane, queued.userMessageId);
        await this.persistTurn({ ...(confirmed?.turn ?? queued), status: 'cancelled' });
      } catch (error) {
        logger.error('Could not persist confirmed withdrawal', error as Error);
      }
    }
    return result === 'aborted' ? 'withdrawn' : 'not-found';
  }

  async steerQueuedInput(input: Parameters<AgentProtocol['steerQueuedInput']>[0]) {
    const { sessionId, turnId } = AgentCancelTurnInputSchema.parse(input);
    return this.admit(sessionId, 'command', async () => {
      const states = await this.attachedLanes(sessionId);
      const owner = states.find((state) =>
        state.queue.some((turn) => turn.identity.turnId === turnId),
      );
      if (!owner)
        return states.some((state) => state.active?.identity.turnId === turnId)
          ? ('already-started' as const)
          : ('not-found' as const);
      const queued = owner.queue.find((turn) => turn.identity.turnId === turnId)!;
      if (queued.metadata.steer === true) return 'accepted' as const;
      const pending = [...owner.queue];
      const selectedBefore = (await this.requireSession(sessionId)).activeNodeId;
      let starting: SessionExecution | undefined;
      const result = await this.conversations
        .steer(owner.lane, queued.identity.requestId, (requestId) => {
          starting = this.startSessionExecution(
            sessionId,
            owner.parentSessionId ? 'subagent' : 'turn',
          );
          starting.pendingRequestId = requestId;
        })
        .catch((error: unknown) => {
          if (starting) delete starting.pendingRequestId;
          throw error;
        });
      if (result.status === 'accepted') {
        this.clearPrepared(executionKey(owner.lane, queued.identity.requestId));
        // Persist native parent changes before another send chooses the selected branch.
        try {
          await this.syncInputParents(
            pending,
            result.selection?.from === selectedBefore ? result.selection : undefined,
          );
        } catch (error) {
          // Native acceptance is final. Reconciliation retries display persistence; reporting
          // rejection here would invite another send of input that is already executing.
          logger.error('Could not persist accepted steer positions', error as Error);
        }
      }
      return result.status;
    });
  }

  async cancelSubmission(input: Parameters<AgentProtocol['cancelSubmission']>[0]) {
    const { sessionId } = AgentCancelSubmissionInputSchema.parse(input);
    this.admissions.get(sessionId)?.controller.abort(
      new AgentProtocolError({
        code: 'CANCELLED',
        message: 'The submission was cancelled.',
        retryable: true,
      }),
    );
  }

  async respondApproval(input: Parameters<AgentProtocol['respondApproval']>[0]) {
    const parsed = AgentRespondApprovalInputSchema.parse(input);
    const durable = this.liveStates(parsed.sessionId).find(
      (candidate) => candidate.durableApprovals.get(parsed.approvalId)?.turnId === parsed.turnId,
    );
    if (durable && this.conversations.respondApproval) {
      const { approvalId, decision } = parsed;
      const inFlight = durable.durableApprovalResponses.get(approvalId);
      if (inFlight) {
        if (inFlight.decision !== decision)
          fail('APPROVAL_NOT_FOUND', 'The approval is no longer pending.');
        if (!(await inFlight.delivered))
          fail('APPROVAL_NOT_FOUND', 'The approval is no longer pending.');
        return;
      }
      const requestId =
        durable.durableApprovalRequests.get(approvalId) ??
        (durable.active?.identity.turnId === parsed.turnId
          ? durable.active.identity.requestId
          : undefined);
      if (requestId) this.prepared.delete(executionKey(durable.lane, requestId));
      const respond = this.conversations.respondApproval.bind(this.conversations);
      const response = {
        decision,
        delivered: Promise.resolve().then(() => respond(durable.lane, approvalId, decision)),
      };
      durable.durableApprovalResponses.set(approvalId, response);
      let delivered = false;
      try {
        delivered = await response.delivered;
        if (!delivered) fail('APPROVAL_NOT_FOUND', 'The approval is no longer pending.');
      } finally {
        if (!delivered && durable.durableApprovalResponses.get(approvalId) === response)
          durable.durableApprovalResponses.delete(approvalId);
      }
      return;
    }
    const state = this.liveStates(parsed.sessionId).find(
      (candidate) =>
        candidate.active?.identity.turnId === parsed.turnId &&
        candidate.approvals.get(parsed.approvalId)?.view.status === 'pending',
    );
    const pending = state?.approvals.get(parsed.approvalId);
    if (!pending) fail('APPROVAL_NOT_FOUND', 'The approval is no longer pending.');
    if (state?.active) {
      this.prepared.delete(executionKey(state.lane, state.active.identity.requestId));
    }
    pending.resolve(parsed.decision);
  }

  async respondQuestion(input: Parameters<AgentProtocol['respondQuestion']>[0]) {
    const parsed = AgentRespondQuestionSchema.parse(input);
    if (this.conversations.respondQuestion) {
      for (const state of this.liveStates(parsed.sessionId)) {
        const question = state.durableQuestion;
        if (question?.toolCallId !== parsed.toolCallId || question.turnId !== parsed.turnId)
          continue;
        validateUserAnswers(question.question, parsed.answer);
        const answerId = state.durableQuestionAnswerId;
        state.answeringQuestion = question;
        let delivered = false;
        try {
          delivered = await this.conversations.respondQuestion(
            state.lane,
            parsed.toolCallId,
            parsed.answer,
            parsed.turnId,
          );
          if (!delivered) fail('QUESTION_NOT_FOUND', 'The question is no longer pending.');
        } finally {
          state.answeringQuestion = undefined;
          if (answerId && (delivered || state.durableQuestion !== question)) {
            this.swarm?.recordWorkerDecision({
              sessionId: parsed.sessionId,
              answerId,
              kind: 'question',
              requestId: parsed.toolCallId,
              status: delivered ? 'answered' : 'cancelled',
            });
          }
        }
        return;
      }
    }
    const state = this.liveStates(parsed.sessionId).find(
      (candidate) =>
        candidate.active?.identity.turnId === parsed.turnId &&
        candidate.question?.toolCallId === parsed.toolCallId,
    );
    if (!state) fail('QUESTION_NOT_FOUND', 'The question is no longer pending.');
    state.questions.respond(parsed.toolCallId, parsed.answer);
  }

  async readReasoning(input: Parameters<AgentProtocol['readReasoning']>[0]) {
    const parsed = AgentReadReasoningInputSchema.parse(input);
    await this.requireSession(parsed.sessionId);
    const live = this.liveStates(parsed.sessionId).find(
      (state) => state.active?.assistantMessageId === parsed.messageId,
    );
    // Active list snapshots carry status only. Read the authoritative runtime explicitly.
    const runtimeMessage = live
      ? await this.conversations.message(live.lane, parsed.messageId, { fullReasoning: true })
      : undefined;
    const phases = runtimeMessage
      ? (projectDurableHostTurn(runtimeMessage.turn).assistant?.parts ?? []).flatMap((part, seq) =>
          part.type === 'reasoning' ? [{ storageId: part.id, seq, part }] : [],
        )
      : await this.store.readReasoningParts(parsed.sessionId, parsed.messageId);
    const index = phases.findIndex(
      ({ part, storageId }) => part.id === parsed.partId || storageId === parsed.partId,
    );
    const first = phases[index];
    if (!first) fail('MESSAGE_NOT_FOUND', 'The reasoning phase no longer exists.');
    let text = first.part.text;
    let state = first.part.state;
    let nextSeq = first.seq + 1;
    for (const { part, seq } of phases.slice(index + 1)) {
      if (seq !== nextSeq++) break;
      if (part.text.trim()) text = text ? `${text}\n\n${part.text}` : part.text;
      state = part.state;
    }
    return AgentReasoningDetailSchema.parse({ text, state });
  }

  async readToolOutput(input: Parameters<AgentProtocol['readToolOutput']>[0]) {
    const parsed = AgentReadToolOutputInputSchema.parse(input);
    await this.requireSession(parsed.sessionId);
    const live = this.liveStates(parsed.sessionId).find(
      (state) => state.active?.assistantMessageId === parsed.messageId,
    );
    const runtimeMessage = live
      ? await this.conversations.message(live.lane, parsed.messageId)
      : undefined;
    const tools = runtimeMessage
      ? projectDurableHostTurn(runtimeMessage.turn).assistant?.parts.filter(
          (part) => part.type === 'dynamic-tool',
        )
      : undefined;
    const liveOutput = (
      tools?.find((part) => part.id === parsed.partId && part.output !== undefined) ??
      tools?.find((part) => part.toolCallId === parsed.toolCallId && part.output !== undefined)
    )?.output;
    const output =
      liveOutput === undefined || isDeferredToolOutput(liveOutput)
        ? await this.store.readToolOutput(parsed)
        : liveOutput;
    if (output === undefined) fail('MESSAGE_NOT_FOUND', 'The tool output no longer exists.');
    return AgentToolOutputDetailSchema.parse({ output });
  }

  async observeSession(
    sessionId: string,
    listener: (event: AgentEvent) => void,
  ): Promise<AgentSessionObservation> {
    await this.resumeSuspended();
    const initialSession = await this.requireSession(sessionId);
    const agent = await this.getAgentOwner(initialSession.agentId, initialSession.model);
    if (!agent) fail('AGENT_NOT_FOUND', 'The agent no longer exists.');
    const states = this.accepting ? await this.attachedLanes(sessionId) : [];
    const session = await this.requireSession(sessionId);
    // Several lanes run when one question has several answers; the first active one leads.
    const running = states.filter((state) => state.active);
    const turnIds = new Set(running.map((candidate) => candidate.active!.identity.turnId));
    const state = running[0] ?? states[0];
    const view = state?.active ? this.projectTurn(state.active) : undefined;
    const snapshot = AgentSessionSnapshotSchema.parse({
      agent: { id: agent.id, name: agent.name },
      session,
      capabilities: this.conversations.descriptor.capabilities,
      activeTurn: view ? this.turnStatus(view.turn, state!) : null,
      queuedInputs: this.queuedInputs(states.flatMap((candidate) => candidate.queue)),
      activeUserMessage: view?.user ? this.withBranchSiblings(session.id, view.user) : null,
      streamingMessage: view?.assistant
        ? this.withBranchSiblings(session.id, view.assistant)
        : null,
      additionalMessages: [
        ...states.flatMap((candidate) =>
          candidate.queue
            .filter((turn) => turn.metadata.steer === true)
            .flatMap((turn) => {
              const { user, assistant } = this.projectTurn(turn);
              return assistant ? [user, assistant] : [user];
            }),
        ),
        ...running
          .slice(1)
          .flatMap((candidate) => this.projectTurn(candidate.active!).assistant ?? []),
      ],
      hasHistoryBeforeActiveTurn: state?.active
        ? DurableTurnMetadataSchema.parse(state.active.metadata).hasHistoryBeforeActiveTurn
        : null,
      pendingQuestion: pendingQuestion(states),
      contextStatus: state?.contextStatus ?? null,
      contextUsages: this.contextUsages(sessionId),
      pendingApprovals: states.flatMap(pendingApprovals),
    });
    const listeners = this.listeners.get(sessionId) ?? new Set();
    this.listeners.set(sessionId, listeners);
    listeners.add(listener);
    const unsubscribe = () => {
      listeners.delete(listener);
      if (!listeners.size) {
        this.listeners.delete(sessionId);
        this.cancelStoredContextUsageRefresh(sessionId);
        this.storedContextUsages.delete(sessionId);
        for (const candidate of this.liveStates(sessionId)) candidate.queuedAssistants.clear();
        this.retireIdleSubagent(sessionId);
      }
    };
    try {
      const usageState = await this.applyCachedStoredContextUsage(session);
      snapshot.contextUsages = this.contextUsages(sessionId);
      if (!usageState.stale && usageState.pending)
        this.scheduleStoredContextUsageRefresh(session, usageState.pending);
      // Settled history omits an entire turn while any answer runs. Restore its completed
      // siblings too. Subscribe before the read so terminal events during it cannot be lost.
      const rows = await Promise.all(
        [...turnIds].map((turnId) => this.store.listTurnMessages(sessionId, turnId)),
      );
      const messages = new Map(rows.flat().map((message) => [message.id, message]));
      for (const message of snapshot.additionalMessages ?? [])
        messages.set(message.id, { ...messages.get(message.id), ...message });
      if (snapshot.activeUserMessage) messages.delete(snapshot.activeUserMessage.id);
      if (snapshot.streamingMessage) {
        snapshot.streamingMessage = {
          ...messages.get(snapshot.streamingMessage.id),
          ...snapshot.streamingMessage,
        };
        messages.delete(snapshot.streamingMessage.id);
      }
      snapshot.additionalMessages = [...messages.values()].map((message) =>
        projectAgentMessageDisplay(this.withBranchSiblings(sessionId, message)),
      );
      return { snapshot, unsubscribe };
    } catch (error) {
      unsubscribe();
      throw error;
    }
  }

  private get preparation(): TurnPreparationDependencies {
    return {
      agents: this.ports.agents,
      askUser: (question, call) => this.askUser(question, call),
      appLanguage: () => this.ports.appLanguage(),
      documentParserMode: () => this.ports.documentParserMode(),
      files: this.ports.files,
      inferenceModel: this.ports.inferenceModel,
      imageGeneration: this.ports.imageGeneration,
      runtime: this.conversations,
      runtimeTools: this.ports.runtimeTools,
      store: this.store,
      inheritedTask: (id) => this.subagents?.get(id),
      systemCapabilities: this.ports.tools,
      webTools: this.ports.webTools ? () => this.ports.webTools!() : undefined,
      ...(this.ports.cloud ? { cloud: this.ports.cloud } : {}),
      ...(this.ports.skills ? { skills: this.ports.skills } : {}),
      ...(this.skillWorkflow ? { skillWorkflow: this.skillWorkflow } : {}),
    };
  }

  private clearPrepared(key: string): void {
    this.prepared.delete(key);
    this.admittedResources.delete(key);
  }

  private async writeInOrder<T>(
    { scope, resources }: WriteTarget,
    signal: AbortSignal,
    write: () => Promise<T>,
  ) {
    // A structural write waits for all active resources and becomes a barrier for future ones.
    const keys = resources.length ? resources.map((resource) => scope + ':' + resource) : [scope];
    const previous = Promise.all(
      resources.length
        ? [scope, ...keys].map((key) => this.workspaceWrites.get(key))
        : [...this.workspaceWrites].flatMap(([key, tail]) =>
            key === scope || key.startsWith(scope + ':') ? [tail] : [],
          ),
    );
    const result = previous.then(() => {
      signal.throwIfAborted();
      return write();
    });
    const settled = result.then(
      () => {},
      () => {},
    );
    for (const key of keys) this.workspaceWrites.set(key, settled);
    try {
      return await result;
    } finally {
      for (const key of keys)
        if (this.workspaceWrites.get(key) === settled) this.workspaceWrites.delete(key);
    }
  }

  private async loadOwningTurn(identity: RuntimeExecutionIdentity): Promise<RuntimeDurableTurn> {
    const state = await this.attach(identity);
    const turn =
      state.active?.identity.requestId === identity.requestId
        ? state.active
        : (
            await this.conversations.history(identity, {
              limit: 1,
              requestIds: [identity.requestId],
            })
          ).turns[0];
    if (!turn || turn.identity.turnId !== identity.turnId)
      throw new Error('The durable tool has no current owning input.');
    return turn;
  }

  private async prepareExecution(
    identity: RuntimeExecutionIdentity,
    signal: AbortSignal,
  ): Promise<PreparedInput> {
    this.assertSessionRecovered(identity.sessionId);
    signal.throwIfAborted();
    const key = executionKey(identity, identity.requestId);
    const cached = this.prepared.get(key);
    if (cached) return cached;
    const existing = this.preparing.get(key);
    if (existing) return raceAbort(existing, signal);
    const admitted = this.admittedResources.get(key);
    const inheritedFiles = [...(admitted?.files ?? [])];
    const operation = this.traceOperation(
      'ai.prepare',
      identity,
      async () => {
        const pendingSettlement = this.settlements.get(identity.sessionId);
        if (pendingSettlement) {
          await raceAbort(pendingSettlement, signal);
          signal.throwIfAborted();
          this.assertSessionRecovered(identity.sessionId);
        }
        const turn = await this.loadOwningTurn(identity);
        const facts = DurableTurnMetadataSchema.parse(turn.metadata);
        const configuration = await this.conversations.configuration(identity);
        const { sessionId } = identity;
        const question = await this.store.getMessage(sessionId, turn.userMessageId);
        const runtimeFiles = await this.conversations.resourceFileEntryIds(identity);
        const delegated =
          facts.delegated === true || Boolean(await this.store.subagents?.parentId(sessionId));
        const plan = await prepareDurableTurn(
          this.preparation,
          {
            sessionId,
            userMessageId: turn.userMessageId,
            assistantMessageId: turn.assistantMessageId,
            parts: userInput(facts.userParts),
            ...submittedSkills(facts.userParts),
            modelId: (turn.resolvedAutoModel ?? facts.inferenceSnapshot.model).uniqueModelId,
            ...submittedEffort(configuration.options.reasoningEffort),
            ...(facts.inferenceSnapshot.imageGeneration
              ? { imageGeneration: facts.inferenceSnapshot.imageGeneration }
              : {}),
          },
          [...new Set([...runtimeFiles, ...inheritedFiles])],
          signal,
          {
            through: question?.parentId ?? null,
            delegated,
            readOnlyTools: facts.readOnlyTools === true,
            liveSkills: admitted?.skills,
          },
          facts.workspaceFolderId,
          {
            hasMessages: facts.hasHistoryBeforeActiveTurn,
            recovering: true,
          },
        );
        plan.usageAttribution.bindMessage({ id: turn.assistantMessageId, kind: 'agent-session' });
        for (const part of turn.parts)
          if (part.type === 'file')
            plan.resources.grantFile(FileEntryIdSchema.parse(part.ref.fileEntryId));
        for (const fileEntryId of this.admittedResources.get(key)?.files ?? []) {
          plan.resources.grantFile(fileEntryId);
        }
        const prepared = { sessionId, turnId: identity.turnId, plan };
        signal.throwIfAborted();
        this.assertSessionRecovered(sessionId);
        if (!hasPlanToolDiscoveryFailure(plan)) {
          this.prepared.set(key, prepared);
        } else {
          this.prepared.delete(key);
        }
        return prepared;
      },
      signal,
    );
    this.preparing.set(key, operation);
    try {
      return await raceAbort(operation, signal);
    } finally {
      if (this.preparing.get(key) === operation) this.preparing.delete(key);
    }
  }

  private async resolveTool(
    identity: RuntimeExecutionIdentity,
    ref: RuntimeToolRef,
    signal: AbortSignal,
  ): Promise<RuntimeTool> {
    const { plan } = await this.prepareExecution(identity, signal);
    const tool = (
      plan.imageGeneration
        ? [createImageRequestTool(plan.imageGeneration, plan.usageAttribution.resolve)]
        : plan.tools
    ).find((tool) => sameRef(tool.ref, ref));
    if (!tool) {
      const failures = plan.toolDiscoveryFailures;
      const discoveryFailed =
        !plan.imageGeneration &&
        Boolean(
          failures &&
          (ref.source === 'mcp'
            ? failures.mcpCapabilitiesAll || failures.mcpServerIds.has(ref.serverId)
            : failures.systemCapabilitiesAll),
        );
      if (discoveryFailed) {
        this.prepared.delete(executionKey(identity, identity.requestId));
        throw new RuntimeToolDiscoveryError();
      }
      throw new RuntimeToolUnavailableError();
    }
    return {
      ...tool,
      execute: async (call) => {
        call.signal.throwIfAborted();
        this.assertSessionRecovered(identity.sessionId);
        const span = this.ports.traces?.startTrace(
          'pi.execute_tool',
          { ...identity, agentId: plan.agent.id },
          { 'tool.name': tool.providerName, 'tool.call.id': call.toolCallId },
        );
        try {
          // Nested Code Mode calls acquire their own slot. Never hold a slot while waiting for them.
          const target = !call.run && resolveWriteTarget(plan, tool, call.input);
          const output = target
            ? await this.writeInOrder(target, call.signal, () => tool.execute(call))
            : await tool.execute(call);
          if (span) {
            const diagnostic = toolResultDiagnostics(tool.ref, output);
            span.end(diagnostic.status, diagnostic.attributes);
          }
          return output;
        } catch (error) {
          span?.end(call.signal.aborted ? 'cancelled' : 'error', traceErrorAttributes(error));
          throw error;
        }
      },
    };
  }

  private async requestApproval(
    identity: RuntimeExecutionIdentity,
    approval: Parameters<RuntimeExecutionPorts['requestApproval']>[1],
    signal: AbortSignal,
  ) {
    const state = await this.attach(identity);
    signal.throwIfAborted();
    if (state.active?.identity.turnId !== identity.turnId)
      throw new Error('The approval has no active owning input.');
    let resolve!: (decision: 'approve' | 'deny') => void;
    let reject!: (error: unknown) => void;
    const response = new Promise<'approve' | 'deny'>((accept, refuse) => {
      resolve = accept;
      reject = refuse;
    });
    const view = toAgentApprovalView(approval, identity.sessionId);
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    state.approvals.set(approval.id, { view, resolve });
    this.reconcileScreenAwake();
    const key = executionKey(identity, identity.requestId);
    const wait: ApprovalWait = {
      approvalId: approval.id,
      toolCallId: approval.toolCallId,
      toolName: approval.displayName,
      startedAt: Date.now(),
    };
    this.approvalWaits.set(key, [...(this.approvalWaits.get(key) ?? []), wait]);
    const swarmApproval = {
      sessionId: identity.sessionId,
      answerId: identity.requestId,
      requestId: view.id,
      kind: 'approval' as const,
      title: view.displayName,
    };
    this.swarm?.recordWorkerDecision({ ...swarmApproval, status: 'pending' });
    this.publish(identity.sessionId, { type: 'approval.requested', approval: view });
    this.publishCurrentStatus(identity.sessionId, state);
    this.updateBackgroundInteraction(identity.sessionId);
    let status: AgentApprovalView['status'] = 'cancelled';
    try {
      const decision = await response;
      status = decision === 'approve' ? 'approved' : 'denied';
      return decision;
    } finally {
      wait.completedAt = Date.now();
      signal.removeEventListener('abort', abort);
      state.approvals.delete(approval.id);
      this.reconcileScreenAwake();
      this.swarm?.recordWorkerDecision({ ...swarmApproval, status });
      // Every pending request leaves the client projection, even when another answer keeps running.
      this.publish(identity.sessionId, {
        type: 'approval.resolved',
        approval: { ...view, status },
      });
      this.updateBackgroundInteraction(identity.sessionId);
      this.publishCurrentStatus(identity.sessionId, state);
    }
  }

  /**
   * One background reply represents the Session, so it surfaces the first pending decision of any
   * of its running answers, not only those of the copy that holds it.
   */
  private updateBackgroundInteraction(sessionId: string): void {
    const ownerId = this.liveStates(sessionId)[0]?.parentSessionId ?? sessionId;
    const parent = this.liveStates(ownerId);
    if (ownerId !== sessionId)
      for (const owner of parent) this.publishCurrentStatus(ownerId, owner);
    const background = parent.find((state) => state.active && state.background)?.background;
    if (!background) return;
    // The destination stays the user's conversation. Apply a decision only to its actual owner.
    const states = [
      ...parent,
      ...[...this.live.values()].filter((state) => state.parentSessionId === ownerId),
    ];
    const approval = states.flatMap(pendingApprovals).at(0);
    const waiting = states.find((state) => state.durableQuestion || state.question);
    const pending = waiting?.durableQuestion ?? waiting?.question;
    if (approval) {
      const taskDescription =
        approval.sessionId !== ownerId
          ? (this.subagents?.get(approval.sessionId)?.description ??
            this.liveStates(approval.sessionId)[0]?.subagentDescription)
          : undefined;
      background.setInteraction({
        kind: 'approval',
        id: approval.id,
        title: taskDescription
          ? `${taskDescription} · ${approval.displayName}`
          : approval.displayName,
        requiresApp:
          isHealthToolRef(approval.toolRef) ||
          (approval.toolRef.source === 'builtin' &&
            approval.toolRef.capabilityId.startsWith('ssh_')),
        respond: (decision) =>
          this.respondApproval({
            sessionId: approval.sessionId,
            turnId: approval.turnId,
            approvalId: approval.id,
            decision,
          }),
      });
      background.awaitApproval(undefined, undefined, approval.id);
    } else if (pending && waiting) {
      background.setInteraction({
        kind: 'question',
        id: pending.toolCallId,
        question: pending.question,
        respond: (answer) =>
          this.respondQuestion({
            sessionId: waiting.lane.sessionId,
            turnId: pending.turnId,
            toolCallId: pending.toolCallId,
            answer,
          }),
      });
      background.awaitApproval(undefined, 'question', pending.toolCallId);
    } else background.setInteraction(undefined);
  }

  private async askUser(
    question: Parameters<TurnPreparationDependencies['askUser']>[0],
    call: RuntimeToolCall,
  ) {
    const state = [...this.live.values()].find(
      (candidate) => candidate.active?.identity.turnId === call.turnId,
    );
    if (!state?.active) throw new Error('The question has no active owning input.');
    const answerId = state.active.assistantMessageId;
    const { sessionId } = state.lane;
    if (
      this.liveStates(sessionId).some(
        (candidate) =>
          candidate.durableQuestion !== null ||
          candidate.question !== null ||
          candidate.claimingQuestion,
      )
    ) {
      throw new Error('Wait for the current question before asking another.');
    }
    let response: ReturnType<TurnUserQuestions['ask']>;
    state.claimingQuestion = true;
    try {
      if (this.conversations.hasPendingQuestion) {
        for (const candidate of this.liveStates(sessionId)) {
          if (await this.conversations.hasPendingQuestion(candidate.lane)) {
            throw new Error('Wait for the current question before asking another.');
          }
        }
      }
      call.signal.throwIfAborted();
      response = state.questions.ask(question, call);
      state.question = { turnId: call.turnId, toolCallId: call.toolCallId, question };
    } finally {
      state.claimingQuestion = false;
    }
    this.reconcileScreenAwake();
    this.publish(sessionId, {
      type: 'question.updated',
      question: pendingQuestion(this.liveStates(sessionId)),
    });
    this.publishCurrentStatus(sessionId, state);
    this.updateBackgroundInteraction(sessionId);
    const swarmQuestion = {
      sessionId,
      answerId,
      requestId: call.toolCallId,
      kind: 'question' as const,
    };
    this.swarm?.recordWorkerDecision({ ...swarmQuestion, status: 'pending' });
    let answered = false;
    try {
      const result = await response;
      answered = true;
      return result;
    } finally {
      this.swarm?.recordWorkerDecision({
        ...swarmQuestion,
        status: answered ? 'answered' : 'cancelled',
      });
      state.question = null;
      this.reconcileScreenAwake();
      this.updateBackgroundInteraction(sessionId);
      this.publish(sessionId, {
        type: 'question.updated',
        question: pendingQuestion(this.liveStates(sessionId)),
      });
      this.publishCurrentStatus(sessionId, state);
    }
  }

  /** A copy is current while its revision matches its Cherry Session's history revision. */
  private async isCurrentConversation(lane: RuntimeLane) {
    const revision = await this.store.getRuntimeRevision(lane.sessionId);
    return revision !== null && revision === (await this.conversations.revision(lane));
  }

  /** Retires obsolete copies and settles reservations; returns the Session's current copies. */
  private async syncSession(
    sessionId: string,
    requireIdle = false,
    { retireObsolete = true }: { retireObsolete?: boolean } = {},
  ) {
    await this.settlements.get(sessionId);
    const current: RuntimeLane[] = [];
    if (retireObsolete) {
      const revision = await this.store.getRuntimeRevision(sessionId);
      for (const copy of await this.conversations.lanes(sessionId))
        if (copy.revision === revision) current.push(copy.lane);
        else await this.detachLane(copy.lane);
    }
    await this.reconcileUnsettled(sessionId);
    // Observation may lag native admission. Durable reservations also guard history mutations.
    if (
      requireIdle &&
      (await this.store.listUnsettledAssistantMessages()).some((row) => row.sessionId === sessionId)
    )
      fail('SESSION_BUSY', 'The session has unfinished work.');
    return current;
  }

  /** Each unsettled Cherry row is a durable receipt awaiting its full Pi result, with no cursor gaps. */
  private async reconcileUnsettled(
    onlySessionId?: string,
    signal?: AbortSignal,
    options?: { isolateInvalid: boolean },
  ) {
    signal?.throwIfAborted();
    // Snapshot only existing waits. An approval can arrive while the receipt scan is in flight.
    const staleWaits = new Set(this.approvalWaitKeys(onlySessionId));
    const rows = await this.store.listUnsettledAssistantMessages();
    signal?.throwIfAborted();
    const sessionCopies = new Map<string, RuntimeLane[]>();
    const resolved = new Map<string, RuntimeDurableTurn>();
    const invalidSessions = new Set(options?.isolateInvalid ? this.recoveryFailures.keys() : []);
    const reportInvalid = async (
      error: unknown,
      context: { sessionId: string; assistantMessageId?: string },
    ) => {
      signal?.throwIfAborted();
      // Startup can isolate unreadable sessions; commands and backups still read strictly.
      if (!options?.isolateInvalid) throw error;
      if (isStorageOutOfMemoryError(error)) {
        await this.isolateInvalidSession(runtimeLane(context.sessionId), error, 'ai.recovery');
        invalidSessions.add(context.sessionId);
        return;
      }
      if (!(error instanceof RuntimeCorruptLaneError)) throw error;
      logger.error('Agent operation failed', {
        error,
        operation: 'ai.reconcile',
        reasonCode: 'invalid_reservation',
        sessionId: context.sessionId,
        assistantMessageId: context.assistantMessageId,
      });
    };
    for (const row of rows) {
      if (onlySessionId && row.sessionId !== onlySessionId) continue;
      if (invalidSessions.has(row.sessionId)) continue;
      this.assertSessionRecovered(row.sessionId);
      try {
        let copies = sessionCopies.get(row.sessionId);
        if (!copies) {
          const revision = await this.store.getRuntimeRevision(row.sessionId);
          signal?.throwIfAborted();
          copies = (await this.conversations.lanes(row.sessionId))
            .filter((copy) => copy.revision === revision)
            .map((copy) => copy.lane);
          signal?.throwIfAborted();
          sessionCopies.set(row.sessionId, copies);
        }
        // The answer ran on whichever current copy still holds it.
        let selected: Awaited<ReturnType<DurableAgentRuntime['message']>>;
        for (const lane of copies) {
          selected = await this.conversations.message(lane, row.assistantMessageId, {
            summaryWhenUnsettled: true,
          });
          signal?.throwIfAborted();
          if (selected) break;
        }
        if (selected?.turn.identity.turnId === row.turnId)
          resolved.set(row.assistantMessageId, selected.turn);
      } catch (error) {
        await reportInvalid(error, row);
        // Do not repair or settle a partial promoted chain when one native read is invalid.
        invalidSessions.add(row.sessionId);
      }
    }
    // Repair every promoted reservation together before settlement can expose a partial chain.
    for (const sessionId of sessionCopies.keys()) {
      if (invalidSessions.has(sessionId)) continue;
      try {
        await this.syncInputParents(
          [...resolved.values()].filter((turn) => turn.identity.sessionId === sessionId),
        );
        signal?.throwIfAborted();
      } catch (error) {
        await reportInvalid(error, { sessionId });
        invalidSessions.add(sessionId);
      }
    }
    for (const row of rows) {
      if (onlySessionId && row.sessionId !== onlySessionId) continue;
      if (invalidSessions.has(row.sessionId)) continue;
      try {
        const selected = resolved.get(row.assistantMessageId);
        if (selected) {
          if (selected.status !== 'running' && selected.status !== 'queued') {
            const state = this.live.get(laneKey(selected.identity));
            await this.settle(this.timed(selected), state, { signal });
          }
          // Only the commit of a matched execution owns its waits.
          staleWaits.delete(executionKey(selected.identity, selected.identity.requestId));
          continue;
        }
        await this.enqueueSettlement(row.sessionId, async () => {
          // Reservation committed, but admission did not. Preserve any recorded output as interrupted.
          const message = await this.store.getMessage(row.sessionId, row.assistantMessageId);
          signal?.throwIfAborted();
          if (
            !message ||
            message.turnId !== row.turnId ||
            (message.status !== 'pending' && message.status !== 'streaming')
          )
            return;
          // Administrative recovery is not conversation activity: settle at the reservation time.
          const reservedAt = Date.parse(message.createdAt);
          const error: AgentErrorView = {
            code: 'INTERRUPTED',
            message: 'The app stopped before this input was admitted.',
            retryable: true,
          };
          await this.store.finalizeAssistantMessage({
            assistantMessageId: row.assistantMessageId,
            ...(row.turnId ? { turnId: row.turnId } : {}),
            status: 'interrupted',
            parts: settleInterruptedAssistantParts(
              message.parts,
              error,
              `error-${row.turnId ?? row.assistantMessageId}`,
            ),
            usage: message.stats,
            error,
            contextCheckpoint: null,
            runtimeStats: {
              runtimeTiming: { startedAt: reservedAt, completedAt: reservedAt, spans: [] },
            },
          });
          signal?.throwIfAborted();
          for (const lane of sessionCopies.get(row.sessionId) ?? [])
            this.clearPrepared(executionKey(lane, row.assistantMessageId));
          this.ports.durableStorage?.notifyTranscript(row.sessionId);
          logger.warn('Agent reservation recovered as interrupted', {
            sessionId: row.sessionId,
            turnId: row.turnId,
            assistantMessageId: row.assistantMessageId,
            operation: 'ai.reconcile',
            reasonCode: 'not_admitted',
          });
        });
      } catch (error) {
        // Keep unreadable output untouched and continue recovering unrelated reservations.
        await reportInvalid(error, row);
      }
    }
    for (const key of staleWaits) this.approvalWaits.delete(key);
  }

  /** Called with admission blocked and no native work, including background compaction. */
  private async captureCheckpoints() {
    for (const { lane } of await this.conversations.sessions()) {
      if (!(await this.isCurrentConversation(lane))) continue;
      const latest = (await this.conversations.history(lane, { limit: 1 })).turns[0];
      if (!latest || !canAnchorCurrentContextCheckpoint(latest)) continue;
      await this.captureCheckpoint(lane, latest);
    }
  }

  private scheduleIdleCompactionCheckpoint(lane: RuntimeLane) {
    const { sessionId } = lane;
    const previous = Promise.allSettled([
      this.settlements.get(sessionId) ?? Promise.resolve(),
      this.checkpointCaptures.get(sessionId) ?? Promise.resolve(),
    ]);
    const operation = previous
      .then(async () => {
        if (
          this.controller.signal.aborted ||
          this.recoveryFailures.has(sessionId) ||
          this.deleting.has(sessionId) ||
          this.admissions.get(sessionId)?.started === true ||
          this.isBusy(lane)
        )
          return;
        if (!(await this.isCurrentConversation(lane))) return;
        const revisionBefore = await this.store.getRuntimeRevision(sessionId);
        if (revisionBefore === null) return;
        const latest = (await this.conversations.history(lane, { limit: 1 })).turns[0];
        if (!latest || !canAnchorCurrentContextCheckpoint(latest)) return;
        await this.traceOperation('ai.checkpoint', latest.identity, async () => {
          const { contextCheckpoint } = await this.conversations.exportTurn(
            lane,
            latest.identity.requestId,
            { currentContext: true },
          );
          if (!contextCheckpoint) return;
          // Re-verify session stability before persisting so concurrent submissions or edits
          // can never race with an idle compaction capture.
          if (
            this.controller.signal.aborted ||
            this.recoveryFailures.has(sessionId) ||
            this.deleting.has(sessionId) ||
            this.admissions.get(sessionId)?.started === true ||
            this.isBusy(lane) ||
            !(await this.isCurrentConversation(lane))
          )
            return;
          const revisionAfter = await this.store.getRuntimeRevision(sessionId);
          if (revisionAfter !== revisionBefore) return;
          const currentLatest = (await this.conversations.history(lane, { limit: 1 })).turns[0];
          if (
            !currentLatest ||
            currentLatest.identity.turnId !== latest.identity.turnId ||
            currentLatest.assistantMessageId !== latest.assistantMessageId
          )
            return;
          await this.store.saveContextCheckpoint(
            latest.assistantMessageId,
            latest.identity.turnId,
            contextCheckpoint,
          );
          this.cancelStoredContextUsageRefresh(sessionId);
          this.storedContextUsages.delete(sessionId);
          this.storedContextUsageCache.delete(sessionId);
        });
      })
      .catch((error: unknown) => {
        if (this.controller.signal.aborted) return;
        logger.warn('Could not save the background compacted Agent checkpoint', error as Error, {
          sessionId,
        });
      })
      .finally(() => {
        this.pendingWrites.delete(operation);
        if (this.checkpointCaptures.get(sessionId) === operation) {
          this.checkpointCaptures.delete(sessionId);
        }
      });
    this.checkpointCaptures.set(sessionId, operation);
    this.pendingWrites.add(operation);
  }

  private captureCheckpoint(lane: RuntimeLane, turn: RuntimeDurableTurn) {
    return this.traceOperation('ai.checkpoint', turn.identity, async () => {
      const { contextCheckpoint } = await this.conversations.exportTurn(
        lane,
        turn.identity.requestId,
        { currentContext: true },
      );
      if (contextCheckpoint) {
        await this.store.saveContextCheckpoint(
          turn.assistantMessageId,
          turn.identity.turnId,
          contextCheckpoint,
        );
        this.cancelStoredContextUsageRefresh(lane.sessionId);
        this.storedContextUsages.delete(lane.sessionId);
        this.storedContextUsageCache.delete(lane.sessionId);
      }
    });
  }

  private async persistTurn(
    turn: RuntimeDurableTurn,
    signal?: AbortSignal,
    onCommitted?: () => void,
  ) {
    signal?.throwIfAborted();
    this.assertSessionRecovered(turn.identity.sessionId);
    const key = executionKey(turn.identity, turn.identity.requestId);
    const markCommitted = () => {
      this.approvalWaits.delete(key);
      onCommitted?.();
    };
    const completedParts = this.completedPartWrites.get(key);
    if (completedParts) {
      completedParts.settling = true;
      await completedParts.writeChain;
      signal?.throwIfAborted();
      this.assertSessionRecovered(turn.identity.sessionId);
    }
    await this.syncInputParents([turn, ...(this.live.get(laneKey(turn.identity))?.queue ?? [])]);
    this.assertSessionRecovered(turn.identity.sessionId);
    if (turn.status === 'cancelled' && turn.inputBoundary === null) {
      // A withdrawn inbox item never entered model context. Remove its reservation without
      // invalidating the working copy; reconciliation retries this after a process interruption.
      const { sessionId } = turn.identity;
      const messageIds = await this.store.discardQueuedTurn({
        sessionId,
        turnId: turn.identity.turnId,
      });
      markCommitted();
      signal?.throwIfAborted();
      if (messageIds.length) {
        this.publish(sessionId, { type: 'turn.deleted', turnId: turn.identity.turnId, messageIds });
        this.publish(sessionId, {
          type: 'queue.updated',
          inputs: this.queuedInputs(this.liveStates(sessionId).flatMap((state) => state.queue)),
        });
        this.ports.durableStorage?.notifyTranscript(sessionId);
        const session = await this.store.getSession(sessionId);
        signal?.throwIfAborted();
        if (session) this.publish(sessionId, { type: 'session.updated', session });
      }
      this.clearPrepared(key);
      return;
    }
    const liveTurn = this.timed(turn, this.live.get(laneKey(turn.identity)));
    const { assistant, turn: view } = projectDurableHostTurn(liveTurn);
    const status = liveTurn.status;
    if (!assistant || status === 'running' || status === 'queued') return;
    await this.traceOperation(
      'ai.settlement',
      { ...liveTurn.identity, messageId: assistant.id },
      async () => {
        const persistNonSuccessCheckpoint =
          status !== 'completed' && canAnchorCurrentContextCheckpoint(liveTurn);
        const artifacts =
          status === 'completed'
            ? await this.conversations.exportTurn(liveTurn.identity, liveTurn.identity.requestId)
            : persistNonSuccessCheckpoint
              ? await this.conversations.exportTurn(
                  liveTurn.identity,
                  liveTurn.identity.requestId,
                  {
                    includeUnanswered: true,
                  },
                )
              : { contextCheckpoint: null };
        signal?.throwIfAborted();
        this.assertSessionRecovered(liveTurn.identity.sessionId);
        const timing = durableRuntimeTiming(liveTurn) ?? {
          startedAt: liveTurn.createdAt,
          spans: [],
        };
        const { routing: autoRouting, decision: autoDecision } = readAutoModelMetadata(
          liveTurn.metadata as Record<string, unknown>,
        );
        const cloud = this.ports.cloud;
        const autoModelChoice =
          status === 'completed' &&
          liveTurn.resolvedAutoModel &&
          autoRouting &&
          autoDecision &&
          cloud?.getState().autoPolicy?.enabled &&
          autoRouting.identityKey === cloud.getAutoIdentityKey?.() &&
          autoRouting.epoch === (cloud.getAutoModelEpoch?.() ?? 0)
            ? computeNextAutoModelChoice(
                autoDecision,
                liveTurn.resolvedAutoModel.modelId,
                autoRouting.identityKey,
              )
            : undefined;
        await this.store.finalizeAssistantMessage({
          assistantMessageId: assistant.id,
          turnId: liveTurn.identity.turnId,
          ...(autoModelChoice !== undefined ? { autoModelChoice } : {}),
          status: status === 'completed' ? 'success' : status === 'failed' ? 'error' : status,
          parts: assistant.parts,
          usage: liveTurn.usage,
          error: view.error,
          ...artifacts,
          ...(persistNonSuccessCheckpoint ? { persistNonSuccessCheckpoint: true } : {}),
          ...(liveTurn.resolvedAutoModel && assistant.inferenceSnapshot?.status === 'supported'
            ? {
                modelId: liveTurn.resolvedAutoModel.uniqueModelId,
                inferenceSnapshot: assistant.inferenceSnapshot.snapshot,
              }
            : {}),
          runtimeStats: {
            ...(liveTurn.contextTokens !== undefined
              ? { contextTokens: liveTurn.contextTokens }
              : {}),
            runtimeTiming: {
              ...timing,
              completedAt: Math.max(timing.startedAt, timing.completedAt ?? liveTurn.updatedAt),
            },
          },
        });
        markCommitted();
        signal?.throwIfAborted();
        try {
          this.ports.durableStorage?.notifyTranscript(turn.identity.sessionId);
        } catch (error) {
          logger.warn('Could not notify readers of the committed Agent result', error as Error, {
            sessionId: turn.identity.sessionId,
          });
        }
        if (hasTurnStateMutationTool(assistant.parts)) {
          const laneState = this.live.get(laneKey(turn.identity));
          if (laneState) {
            if (laneState.active && laneState.active.identity.requestId !== turn.identity.requestId)
              this.prepared.delete(
                executionKey(laneState.lane, laneState.active.identity.requestId),
              );
            for (const queued of laneState.queue)
              this.clearPrepared(executionKey(laneState.lane, queued.identity.requestId));
          }
        }
      },
      signal,
    );
    signal?.throwIfAborted();
    // Settlement can outlive the current UI turn, including recovery without an observer.
    this.recordTurnState({ ...turn.identity, messageId: assistant.id }, view.status, view.error);
  }

  private settle(
    turn: RuntimeDurableTurn,
    state: LiveSession | undefined,
    recovery?: { signal?: AbortSignal },
  ) {
    const { sessionId, requestId } = turn.identity;
    const key = executionKey(turn.identity, requestId);
    const completedParts = this.completedPartWrites.get(key);
    if (completedParts) completedParts.settling = true;
    // An unobserved copy at startup cannot race a writer. Other recovery reads and
    // late or queued frames may describe a receipt that has already been consumed.
    const confirmReceipt =
      this.settlements.has(sessionId) ||
      (recovery ? this.accepting || !!state : state?.active?.identity.requestId !== requestId);
    let committed = false;
    const persist = () =>
      this.persistTurn(turn, recovery?.signal, () => {
        committed = true;
      });
    const persistAndPresent = async () => {
      try {
        if (confirmReceipt) {
          recovery?.signal?.throwIfAborted();
          const rows = await this.store.listUnsettledAssistantMessages();
          recovery?.signal?.throwIfAborted();
          if (
            !rows.some(
              (row) =>
                row.sessionId === sessionId &&
                row.assistantMessageId === turn.assistantMessageId &&
                row.turnId === turn.identity.turnId,
            )
          ) {
            this.approvalWaits.delete(key);
            return;
          }
        }
        // Pi has already settled and will not deliver this result again to the live observer.
        await persist().catch((error: unknown) => {
          if (
            committed ||
            recovery ||
            isStorageOutOfMemoryError(error) ||
            error instanceof RuntimeCorruptLaneError
          )
            throw error;
          return persist();
        });
        recovery?.signal?.throwIfAborted();
        const execution = this.sessionExecutions.get(sessionId);
        if (!recovery && execution && turn.status === 'completed') execution.completed = true;
        if (state) await this.presentSettled(turn, state);
      } finally {
        this.completedPartWrites.delete(key);
        this.clearPrepared(key);
        this.live.get(laneKey(turn.identity))?.autoTurnStates.delete(requestId);
        if (state?.backgroundRequestId === requestId)
          await this.passBackground(state, turn, false).catch((error: unknown) =>
            logger.warn('Could not retire Agent background reply', error as Error, { sessionId }),
          );
      }
    };
    if (recovery) return this.enqueueSettlement(sessionId, persistAndPresent);
    return this.enqueueSettlement(sessionId, () =>
      persistAndPresent().catch(async (error: unknown) => {
        if (
          (isStorageOutOfMemoryError(error) || error instanceof RuntimeCorruptLaneError) &&
          !this.controller.signal.aborted
        ) {
          await this.isolateInvalidSession(turn.identity, error, 'ai.settlement');
          return;
        }
        if (state?.turn?.id === turn.identity.turnId) state.turn = null;
        if (
          !this.liveStates(sessionId).some((candidate) => candidate.active) &&
          this.statuses.get(sessionId)?.turnId === turn.identity.turnId
        ) {
          this.setStatus(sessionId, null);
        }
        logger.warn(
          committed
            ? 'Could not present the committed Agent result'
            : 'Agent result remains in Pi until Cherry settlement can be retried',
          error as Error,
          {
            ...turn.identity,
            assistantMessageId: turn.assistantMessageId,
            operation: 'ai.settlement',
          },
        );
      }),
    );
  }

  /** Live and recovered answers share one settlement queue across all copies of a Session. */
  private enqueueSettlement(sessionId: string, write: () => Promise<void>) {
    const operation = (this.settlements.get(sessionId) ?? Promise.resolve())
      .then(write)
      .finally(() => {
        this.pendingWrites.delete(operation);
        if (this.settlements.get(sessionId) === settled) this.settlements.delete(sessionId);
        this.updateSessionExecution(sessionId);
        this.retireIdleSubagent(sessionId);
      });
    // The caller observes its own error. The next writer only waits for cleanup.
    const settled = operation.catch(() => {});
    this.settlements.set(sessionId, settled);
    this.pendingWrites.add(operation);
    return operation;
  }

  private approvalWaitKeys(sessionId?: string) {
    if (!sessionId || !this.approvalWaits.size) return this.approvalWaits.keys();
    const prefixes = sessionExecutionPrefixes(sessionId);
    return [...this.approvalWaits.keys()].filter((key) =>
      prefixes.some((prefix) => key.startsWith(prefix)),
    );
  }

  private clearSessionApprovalWaits(sessionId: string) {
    for (const key of this.approvalWaitKeys(sessionId)) this.approvalWaits.delete(key);
  }

  private async attach(copy: RuntimeLane): Promise<LiveSession> {
    this.controller.signal.throwIfAborted();
    this.assertSessionRecovered(copy.sessionId);
    const lane = runtimeLane(copy.sessionId, copy.slot);
    const key = laneKey(lane);
    const existing = this.live.get(key);
    if (existing) return existing;
    const pending = this.attachments.get(key);
    if (pending) return pending;
    const operation = this.traceOperation(
      'ai.observe',
      { sessionId: lane.sessionId },
      async () => {
        const parentSessionId = (await this.store.subagents?.parentId(lane.sessionId)) ?? undefined;
        const subagentDescription = parentSessionId
          ? (await this.store.getSession(lane.sessionId))?.name || undefined
          : undefined;
        const state: LiveSession = {
          lane,
          parentSessionId,
          subagentDescription,
          waiters: new Set(),
          users: new Set(),
          queuedAssistants: new Set(),
          assistant: null,
          active: null,
          queue: [],
          admittingNonQueued: new Map(),
          contextStatus: null,
          contextUsage: null,
          pendingCompactionCheckpoint: false,
          unsubscribe: async () => {},
          background: null,
          backgroundRequestId: null,
          backgroundCompleted: false,
          turn: null,
          lastAnswerId: null,
          claimingQuestion: false,
          question: null,
          questions: new TurnUserQuestions(),
          approvals: new Map(),
          durableApprovals: new Map(),
          durableApprovalRequests: new Map(),
          durableApprovalWaits: new Map(),
          durableApprovalResponses: new Map(),
          durableQuestion: null,
          autoTurnStates: new Map(),
        };
        // The engine's exact watch is acquired before scheduling. App route listeners are independent.
        let installed = false;
        const pending: RuntimeConversationEvent[] = [];
        const observed = await this.conversations.observe(lane, (event) => {
          if (!installed && this.controller.signal.aborted) return;
          if (installed) this.consume(state, event);
          else pending.push(event);
        });
        if (this.controller.signal.aborted || this.recoveryFailures.has(lane.sessionId)) {
          await observed.unsubscribe();
          this.controller.signal.throwIfAborted();
          this.assertSessionRecovered(lane.sessionId);
        }
        state.active = observed.snapshot.activeTurn && this.timed(observed.snapshot.activeTurn);
        state.contextStatus = observed.snapshot.contextStatus ?? null;
        state.contextUsage = observed.snapshot.contextUsage ?? null;
        state.unsubscribe = observed.unsubscribe;
        this.live.set(key, state);
        this.updateDurableInteractions(
          state,
          observed.snapshot.pendingApprovals ?? [],
          observed.snapshot.pendingQuestion ?? null,
        );
        if (state.contextUsage) this.publishContextUsages(lane.sessionId);
        this.updateQueue(state, observed.snapshot.queue);
        if (state.active) this.present(state.active, state);
        installed = true;
        for (const event of pending) this.consume(state, event);
        if (this.live.get(key) !== state || this.recoveryFailures.has(lane.sessionId)) {
          this.assertSessionRecovered(lane.sessionId);
        }
        this.reconcileScreenAwake();
        return state;
      },
      this.controller.signal,
    ).catch(async (error: unknown) => {
      if (
        error instanceof RuntimeCorruptLaneError ||
        error instanceof ZodError ||
        isStorageOutOfMemoryError(error)
      ) {
        const isolationError =
          error instanceof ZodError
            ? new RuntimeCorruptLaneError('The durable session snapshot is invalid.', {
                lane,
                cause: error,
              })
            : error;
        await this.isolateInvalidSession(lane, isolationError, 'ai.observe');
        this.assertSessionRecovered(lane.sessionId);
      }
      throw error;
    });
    this.attachments.set(key, operation);
    try {
      return await operation;
    } finally {
      this.attachments.delete(key);
    }
  }

  private async isolateInvalidSession(
    lane: RuntimeLane,
    error: unknown,
    operation: 'ai.recovery' | 'ai.observe' | 'ai.admission' | 'ai.settlement',
  ) {
    this.controller.signal.throwIfAborted();
    const reasonCode = isStorageOutOfMemoryError(error)
      ? 'storage_out_of_memory'
      : 'invalid_observation';
    if (reasonCode === 'invalid_observation' && !(error instanceof RuntimeCorruptLaneError))
      throw error;
    const previous = this.recoveryFailures.get(lane.sessionId);
    if (previous === reasonCode || previous === 'storage_out_of_memory') return;
    this.recoveryFailures.set(lane.sessionId, reasonCode);
    this.admissions.get(lane.sessionId)?.controller.abort(recoveryFailureError());
    for (const [key, input] of this.prepared)
      if (input.sessionId === lane.sessionId) this.clearPrepared(key);
    const approvalPrefixes = sessionExecutionPrefixes(lane.sessionId);
    for (const key of this.admittedResources.keys())
      if (approvalPrefixes.some((prefix) => key.startsWith(prefix))) this.clearPrepared(key);
    for (const [key, entry] of this.completedPartWrites) {
      if (!approvalPrefixes.some((prefix) => key.startsWith(prefix))) continue;
      entry.committedParts.clear();
      entry.hydratedReasoning.clear();
      entry.latestParts = undefined;
      entry.generation++;
      entry.settling = false;
    }
    this.clearSessionApprovalWaits(lane.sessionId);
    this.releaseSessionExecution(lane.sessionId, true);
    logger.error('Agent operation failed', {
      error,
      operation,
      reasonCode,
      sessionId: lane.sessionId,
      slot: lane.slot,
    });
    // Sibling answers share a transcript and parent repair. Do not keep partial observation.
    const states = this.liveStates(lane.sessionId);
    for (const state of states) {
      state.background?.retire();
      for (const waiter of state.waiters) waiter.reject(recoveryFailureError());
      state.waiters.clear();
      this.live.delete(laneKey(state.lane));
    }
    const detached = await Promise.allSettled(states.map((state) => state.unsubscribe()));
    for (const result of detached)
      if (result.status === 'rejected')
        logger.warn('Could not detach the failed Agent observation', result.reason as Error, {
          sessionId: lane.sessionId,
        });
    this.setStatus(lane.sessionId, null);
    this.reconcileScreenAwake();
    this.publish(lane.sessionId, { type: 'runtime.failed', reason: 'session-isolated' });
  }

  private consume(state: LiveSession, event: RuntimeConversationEvent) {
    const { sessionId } = state.lane;
    if (this.live.get(laneKey(state.lane)) !== state || this.recoveryFailures.has(sessionId))
      return;
    if (event.type === 'projection.failed') {
      void this.isolateInvalidSession(state.lane, event.error, 'ai.observe').catch((error) => {
        logger.warn('Could not detach the failed Agent observation', error as Error, {
          sessionId,
        });
      });
      return;
    }
    const previousRequestId = state.active?.identity.requestId;
    try {
      if (event.type === 'snapshot') {
        state.active = event.snapshot.activeTurn && this.timed(event.snapshot.activeTurn, state);
        this.updateDurableInteractions(
          state,
          event.snapshot.pendingApprovals ?? [],
          event.snapshot.pendingQuestion ?? null,
        );
        this.updateQueue(state, event.snapshot.queue);
        state.contextStatus = event.snapshot.contextStatus ?? null;
        state.contextUsage = event.snapshot.contextUsage ?? null;
        this.publish(sessionId, { type: 'context.updated', status: state.contextStatus });
        this.publishContextUsages(sessionId);
        if (state.active) this.present(state.active, state);
      } else if (event.type === 'auto.model.updated') {
        const previous = state.autoTurnStates.get(event.requestId);
        const resolvedAutoModel = event.resolvedModel ?? previous?.resolvedAutoModel;
        state.autoTurnStates.set(event.requestId, {
          switchingModelName: event.switchingModelName,
          ...(resolvedAutoModel ? { resolvedAutoModel } : {}),
        });
        if (state.active?.identity.requestId === event.requestId) {
          state.active = this.timed(
            {
              ...state.active,
              switchingModelName: event.switchingModelName,
              ...(resolvedAutoModel ? { resolvedAutoModel } : {}),
            },
            state,
          );
          this.present(state.active, state);
        }
      } else if (event.type === 'context.updated') {
        state.contextStatus = event.status;
        this.publish(sessionId, event);
        this.publishContextUsages(sessionId);
      } else if (event.type === 'compaction.committed') {
        state.pendingCompactionCheckpoint = true;
      } else if (event.type === 'context.usage.updated') {
        state.contextUsage = event.usage;
        this.publishContextUsages(sessionId);
      } else if (event.type === 'queue.updated') {
        this.updateQueue(state, event.queue);
      } else if (event.type === 'approvals.updated') {
        this.updateDurableInteractions(state, event.approvals);
      } else if (event.type === 'question.updated') {
        this.updateDurableInteractions(state, undefined, event.question);
      } else {
        const turn = this.timed(event.turn, state);
        if (turn.status !== 'queued' && state.admittingNonQueued.has(turn.identity.requestId))
          state.admittingNonQueued.set(turn.identity.requestId, true);
        if (
          turn.status !== 'queued' &&
          state.queue.some((item) => item.identity.turnId === turn.identity.turnId)
        )
          this.updateQueue(
            state,
            state.queue.filter((item) => item.identity.turnId !== turn.identity.turnId),
          );
        if (turn.status === 'running') state.active = turn;
        if (turn.status !== 'running' && turn.status !== 'queued')
          this.screenSuppressedRequests.delete(turn.identity.requestId);
        this.present(turn, state);
        if (
          turn.status !== 'running' &&
          turn.status !== 'queued' &&
          state.active?.identity.requestId === turn.identity.requestId
        )
          state.active = null;
      }
    } catch (error) {
      if (
        error instanceof RuntimeCorruptLaneError ||
        error instanceof ZodError ||
        isStorageOutOfMemoryError(error)
      ) {
        const isolationError =
          error instanceof ZodError
            ? new RuntimeCorruptLaneError('The durable session snapshot is invalid.', {
                lane: state.lane,
                cause: error,
              })
            : error;
        void this.isolateInvalidSession(state.lane, isolationError, 'ai.observe').catch(
          (detachError) => {
            logger.warn('Could not detach the failed Agent observation', detachError as Error, {
              sessionId,
            });
          },
        );
        return;
      }
      throw error;
    }
    if (this.live.get(laneKey(state.lane)) !== state || this.recoveryFailures.has(sessionId))
      return;
    if (state.pendingCompactionCheckpoint && !state.active && !state.queue.length) {
      state.pendingCompactionCheckpoint = false;
      this.scheduleIdleCompactionCheckpoint(state.lane);
    }
    if (previousRequestId && state.active && state.active.identity.requestId !== previousRequestId)
      this.screenSuppressedRequests.delete(previousRequestId);
    for (const waiter of state.waiters)
      if (state.active?.identity.requestId === waiter.requestId) waiter.resolve();
    if (state.active?.parts.some((part) => part.type === 'text' && part.text.length > 0))
      this.sessionExecutions.get(sessionId)?.lease?.update?.({ completedUnitCount: 2 });
    this.updateSessionExecution(sessionId);
    this.reconcileScreenAwake();
  }

  private updateDurableInteractions(
    state: LiveSession,
    approvals?: readonly RuntimePendingApproval[],
    question?: RuntimePendingQuestion | null,
  ) {
    const { sessionId } = state.lane;
    let changed = false;
    if (approvals) {
      const nextIds = new Set(approvals.map(({ id }) => id));
      for (const [id, previous] of state.durableApprovals) {
        if (nextIds.has(id)) continue;
        changed = true;
        state.durableApprovals.delete(id);
        const answerId = state.durableApprovalRequests.get(id);
        state.durableApprovalRequests.delete(id);
        const wait = state.durableApprovalWaits.get(id);
        if (wait) wait.completedAt = Date.now();
        state.durableApprovalWaits.delete(id);
        const response = state.durableApprovalResponses.get(id);
        state.durableApprovalResponses.delete(id);
        const publish = (status: AgentApprovalView['status']) => {
          if (answerId)
            this.swarm?.recordWorkerDecision({
              sessionId,
              answerId,
              requestId: id,
              kind: 'approval',
              status,
            });
          this.publish(sessionId, { type: 'approval.resolved', approval: { ...previous, status } });
        };
        // Pi may publish the removal while the signal delivery is still resolving.
        if (response)
          void response.delivered.then(
            (delivered) =>
              publish(
                delivered ? (response.decision === 'approve' ? 'approved' : 'denied') : 'cancelled',
              ),
            () => publish('cancelled'),
          );
        else publish('cancelled');
      }
      for (const approval of approvals) {
        const view = toAgentApprovalView({ ...approval, status: 'pending' }, sessionId);
        const previous = state.durableApprovals.get(view.id);
        state.durableApprovals.set(view.id, view);
        state.durableApprovalRequests.set(view.id, approval.requestId);
        if (previous) {
          changed ||= JSON.stringify(previous) !== JSON.stringify(view);
          continue;
        }
        changed = true;
        const key = executionKey(state.lane, approval.requestId);
        const waits = this.approvalWaits.get(key) ?? [];
        const previousWait = waits.find((wait) => wait.approvalId === view.id);
        const wait: ApprovalWait = previousWait ?? {
          approvalId: view.id,
          toolCallId: view.toolCallId,
          toolName: view.displayName,
          startedAt: approval.requestedAt,
        };
        state.durableApprovalWaits.set(view.id, wait);
        if (!previousWait) this.approvalWaits.set(key, [...waits, wait]);
        this.swarm?.recordWorkerDecision({
          sessionId,
          answerId: approval.requestId,
          requestId: view.id,
          kind: 'approval',
          status: 'pending',
          title: view.displayName,
        });
        this.publish(sessionId, { type: 'approval.requested', approval: view });
      }
    }
    if (question !== undefined) {
      const next = question
        ? { turnId: question.turnId, toolCallId: question.toolCallId, question: question.question }
        : null;
      if (JSON.stringify(state.durableQuestion) !== JSON.stringify(next)) {
        changed = true;
        const previous = state.durableQuestion;
        const answerId = state.durableQuestionAnswerId;
        if (
          previous &&
          answerId &&
          previous !== state.answeringQuestion &&
          previous.toolCallId !== next?.toolCallId
        ) {
          this.swarm?.recordWorkerDecision({
            sessionId,
            answerId,
            requestId: previous.toolCallId,
            kind: 'question',
            status: 'cancelled',
          });
        }
        state.durableQuestion = next;
        state.durableQuestionAnswerId = question?.requestId;
        if (question)
          this.swarm?.recordWorkerDecision({
            sessionId,
            answerId: question.requestId,
            requestId: question.toolCallId,
            kind: 'question',
            status: 'pending',
          });
        this.publish(sessionId, {
          type: 'question.updated',
          question: pendingQuestion(this.liveStates(sessionId)),
        });
      }
    }
    if (!changed) return;
    if (state.active) state.active = this.timed(state.active);
    this.reconcileScreenAwake();
    this.updateBackgroundInteraction(sessionId);
    this.publishCurrentStatus(sessionId, state);
  }

  private timed(turn: RuntimeDurableTurn, state?: LiveSession): RuntimeDurableTurn {
    const approvals = this.approvalWaits.get(executionKey(turn.identity, turn.identity.requestId));
    const autoState = state?.autoTurnStates.get(turn.identity.requestId);
    const hasTiming = Boolean(approvals?.length && turn.timing);
    const switchingModelName =
      turn.switchingModelName !== undefined
        ? turn.switchingModelName
        : autoState?.switchingModelName;
    const resolvedAutoModel = turn.resolvedAutoModel ?? autoState?.resolvedAutoModel;
    if (
      !hasTiming &&
      switchingModelName === turn.switchingModelName &&
      resolvedAutoModel === turn.resolvedAutoModel
    ) {
      return turn;
    }
    return {
      ...turn,
      ...(switchingModelName !== undefined ? { switchingModelName } : {}),
      ...(resolvedAutoModel !== undefined ? { resolvedAutoModel } : {}),
      ...(hasTiming && turn.timing
        ? { timing: { ...turn.timing, approvals: approvals!.map((wait) => ({ ...wait })) } }
        : {}),
    };
  }

  private isCurrentPresentation(state: LiveSession): boolean {
    return (
      !this.suspended &&
      !this.controller.signal.aborted &&
      !this.recoveryFailures.has(state.lane.sessionId) &&
      this.live.get(laneKey(state.lane)) === state
    );
  }

  private present(turn: RuntimeDurableTurn, state: LiveSession): void {
    const execution = this.sessionExecutions.get(turn.identity.sessionId);
    if (execution?.pendingRequestId === turn.identity.requestId && turn.status !== 'queued')
      delete execution.pendingRequestId;
    if (turn.status !== 'running' && turn.status !== 'queued') {
      void this.settle(turn, state).catch((error: unknown) =>
        logger.warn('Agent settlement cleanup failed', error as Error, {
          sessionId: turn.identity.sessionId,
        }),
      );
      return;
    }
    const { sessionId, requestId } = turn.identity;
    const isolateProjectionFailure = (error: unknown) => {
      if (!(error instanceof RuntimeCorruptLaneError)) throw error;
      void this.isolateInvalidSession(state.lane, error, 'ai.observe').catch((detachError) => {
        logger.warn('Could not detach the failed Agent observation', detachError as Error, {
          sessionId,
        });
      });
    };
    if (turn.status === 'queued') {
      if (this.isCurrentPresentation(state) && turn.metadata.steer === true) {
        try {
          this.publishRows(turn);
        } catch (error) {
          isolateProjectionFailure(error);
        }
      }
      return;
    }

    if (this.controller.signal.aborted || this.recoveryFailures.has(sessionId)) return;
    let view: ReturnType<typeof projectDurableHostTurn>;
    try {
      view = projectDurableHostTurn(turn);
    } catch (error) {
      isolateProjectionFailure(error);
      return;
    }
    if (view.assistant) this.saveCompletedParts(turn, view.assistant, state);
    if (!this.isCurrentPresentation(state)) return;

    this.publishRows(turn, view);
    this.publishTurn(sessionId, state, this.turnStatus(view.turn, state), true);
    if (state.background && state.backgroundRequestId !== requestId) {
      state.background.retire();
      state.background = null;
      state.backgroundRequestId = null;
    }
    if (state.background && view.assistant)
      state.background.update(view.assistant, { deferPreview: true });
    // One background reply per Session, even while several answers run.
    if (
      !state.parentSessionId &&
      !this.liveStates(sessionId).some((candidate) => candidate.background)
    )
      this.track(this.startBackgroundReply(state, requestId));
  }

  private saveCompletedParts(
    turn: RuntimeDurableTurn,
    assistant: AgentMessageView,
    state: LiveSession,
  ): void {
    const { sessionId, turnId, requestId } = turn.identity;
    const key = executionKey(turn.identity, requestId);
    const previous = this.completedPartWrites.get(key);
    const latest = previous?.latestParts;
    const { parts } = assistant;
    if (
      !parts.some(
        (part, seq) =>
          isCompletedAgentMessagePart(part) &&
          !(latest
            ? matchesCompletedPart(part, seq, latest.get(part.id))
            : previous && matchesCommittedPart(previous, part, seq)),
      )
    )
      return;

    const candidates = new Map<string, CommittedCompletedPart>();
    for (const [seq, part] of parts.entries())
      if (isCompletedAgentMessagePart(part)) candidates.set(part.id, { seq, part });

    const write: CompletedPartWrite = previous ?? {
      committedParts: new Map(),
      hydratedReasoning: new Map(),
      writeChain: Promise.resolve(),
      generation: 0,
    };
    const { committedParts, hydratedReasoning, generation } = write;
    const canWrite = () =>
      this.completedPartWrites.get(key) === write &&
      write.generation === generation &&
      !this.recoveryFailures.has(sessionId) &&
      !this.deleting.has(sessionId) &&
      // A terminal frame can promote the next turn before settlement drains this chain.
      (write.settling ||
        (this.live.get(laneKey(state.lane)) === state &&
          state.active?.identity.requestId === requestId &&
          state.active.assistantMessageId === assistant.id));
    const writeChain = write.writeChain
      .then(async () => {
        if (!canWrite()) return;
        const changed = [...candidates.values()].filter(
          ({ part, seq }) => !matchesCommittedPart(write, part, seq),
        );
        if (!changed.length) return;

        let resolvedEntries = changed;
        if (changed.some(({ part }) => isRedactedReasoningPart(part))) {
          const runtimeMessage = await this.conversations
            .message(turn.identity, assistant.id, { fullReasoning: true })
            .catch(() => undefined);
          if (!canWrite()) return;
          const hydratedById = new Map(
            (runtimeMessage
              ? (projectDurableHostTurn(runtimeMessage.turn).assistant?.parts ?? [])
              : []
            ).map((part) => [part.id, part] as const),
          );
          resolvedEntries = changed.flatMap((entry) => {
            if (!isRedactedReasoningPart(entry.part)) return [entry];
            const hydrated = hydratedById.get(entry.part.id);
            return hydrated?.type === 'reasoning' && hydrated.text.length > 0
              ? [{ seq: entry.seq, part: hydrated }]
              : [];
          });
          if (!resolvedEntries.length) return;
        }
        await this.store.saveCompletedMessageParts({
          sessionId,
          messageId: assistant.id,
          turnId,
          entries: resolvedEntries,
          updatedAt: turn.updatedAt,
        });
        if (!canWrite()) return;
        for (const entry of resolvedEntries) {
          const { id } = entry.part;
          committedParts.set(id, entry);
          const candidate = candidates.get(id)!.part;
          if (candidate !== entry.part) hydratedReasoning.set(id, candidate);
          else hydratedReasoning.delete(id);
        }
      })
      .catch((error: unknown) => {
        logger.warn('Could not save completed Agent message parts', error as Error, {
          sessionId,
          turnId,
          messageId: assistant.id,
        });
      })
      .finally(() => {
        if (write.latestParts === candidates) write.latestParts = undefined;
        this.pendingWrites.delete(writeChain);
      });
    write.latestParts = candidates;
    write.writeChain = writeChain;
    this.completedPartWrites.set(key, write);
    this.pendingWrites.add(writeChain);
  }

  private async startBackgroundReply(state: LiveSession, requestId: string): Promise<void> {
    const { lane } = state;
    const { sessionId } = lane;
    let read = this.backgroundSessionReads.get(sessionId);
    if (!read) {
      read = this.store
        .getSession(sessionId)
        .finally(() => this.backgroundSessionReads.delete(sessionId));
      this.backgroundSessionReads.set(sessionId, read);
    }
    const session = await read;
    const prepared = this.prepared.get(executionKey(lane, requestId));
    const agent =
      prepared?.plan.agent ??
      (session ? await this.getAgentOwner(session.agentId, session.model) : null);

    const active = state.active;
    if (
      !agent ||
      !this.isCurrentPresentation(state) ||
      active?.status !== 'running' ||
      active.identity.requestId !== requestId ||
      this.liveStates(sessionId).some((candidate) => candidate.background)
    )
      return;
    state.background = this.background.startTurn({
      sessionId,
      sessionTitle: session?.name ?? '',
      agentId: agent.id,
      agentName: agent.name,
    });
    state.backgroundRequestId = requestId;
    state.backgroundCompleted = false;
    const assistant = projectDurableHostTurn(active).assistant;
    if (assistant) state.background.update(assistant);
    this.updateBackgroundInteraction(sessionId);
  }

  private presentSettled(turn: RuntimeDurableTurn, state: LiveSession) {
    if (turn.status === 'cancelled' && turn.inputBoundary === null) return;
    const { sessionId, requestId, slot } = turn.identity;
    if (this.live.get(laneKey(state.lane)) !== state) return;
    // Persisted rows can still reach listeners draining the old generation.
    const view = projectDurableHostTurn(turn);
    this.publishRows(turn, view);
    if (!this.isCurrentPresentation(state)) {
      if (
        this.suspended &&
        !this.controller.signal.aborted &&
        !this.recoveryFailures.has(sessionId) &&
        state.backgroundRequestId === requestId
      )
        return this.passBackground(state, turn);
      return;
    }
    if (state.active?.identity.requestId === requestId) {
      state.active = null;
      this.reconcileScreenAwake();
    }
    // Another answer keeps the Session busy. An already-promoted input keeps its own status.
    const sibling = this.liveStates(sessionId).find(
      (candidate) => candidate !== state && candidate.active,
    );
    if (sibling) this.publishCurrentStatus(sessionId, sibling);
    else if (!state.active) this.publishTurn(sessionId, state, view.turn);
    const ownsBackground = state.backgroundRequestId === requestId;
    if (!ownsBackground && turn.status === 'completed') {
      const holder = this.liveStates(sessionId).find(
        (candidate) =>
          candidate !== state &&
          candidate.active?.identity.turnId === turn.identity.turnId &&
          candidate.background,
      );
      if (holder) holder.backgroundCompleted = true;
    }
    const prepared = this.prepared.get(executionKey(turn.identity, requestId));
    // Only the first question's leading answer, or a fork's first new answer, names the Session.
    const isForkFirstAnswer = this.forksToName.get(sessionId) === turn.assistantMessageId;
    if (
      turn.status === 'completed' &&
      prepared &&
      !state.parentSessionId &&
      (isForkFirstAnswer || (slot === 0 && !prepared.plan.hasMessages)) &&
      view.assistant
    ) {
      if (isForkFirstAnswer) this.forksToName.delete(sessionId);
      this.renameFrom(
        this.naming.maybeRenameFromConversationSummary({
          sessionId,
          userParts: prepared.plan.inputParts,
          assistantParts: view.assistant.parts,
        }),
      );
    }
    // Turns without an assistant skip finalization in persistTurn.
    if (!view.assistant) this.ports.durableStorage?.notifyTranscript(sessionId);
    if (ownsBackground) return this.passBackground(state, turn);
  }

  /**
   * The background reply of a Session outlives the answer it started with: iOS and
   * Android 12+ cannot start it again from the background. A still-running answer of
   * the question takes it over; the last one to end finishes it, completed when any
   * answer completed and otherwise with its own outcome.
   */
  private async passBackground(state: LiveSession, turn: RuntimeDurableTurn, deliver = true) {
    const { background } = state;
    const completed = state.backgroundCompleted || (deliver && turn.status === 'completed');
    state.background = null;
    state.backgroundRequestId = null;
    state.backgroundCompleted = false;
    if (!background) return;
    const heir = this.isCurrentPresentation(state)
      ? this.liveStates(state.lane.sessionId).find(
          (candidate) =>
            candidate !== state &&
            candidate.active?.identity.turnId === turn.identity.turnId &&
            !candidate.background,
        )
      : undefined;
    if (heir?.active) {
      heir.background = background;
      heir.backgroundRequestId = heir.active.identity.requestId;
      heir.backgroundCompleted = completed;
      background.setInteraction(undefined);
      const assistant = projectDurableHostTurn(heir.active).assistant ?? undefined;
      if (assistant) background.update(assistant);
      this.updateBackgroundInteraction(state.lane.sessionId);
      return;
    }
    if (!deliver) {
      background.retire();
      return;
    }
    try {
      await background.finish(
        completed ? 'completed' : turn.status === 'cancelled' ? 'cancelled' : 'failed',
      );
    } catch (error) {
      background.retire();
      throw error;
    }
  }

  private siblingKey(sessionId: string, parentId: string | null) {
    return `${sessionId} ${parentId ?? ''}`;
  }

  /** Fewer than two alternatives hide the switcher; the map holds no entry then. */
  private async refreshBranchSiblings(sessionId: string, parentId: string | null) {
    const key = this.siblingKey(sessionId, parentId);
    const siblings = await this.store.listBranchSiblings(sessionId, parentId);
    if (siblings.length >= 2) this.branchSiblings.set(key, siblings);
    else this.branchSiblings.delete(key);
  }

  private withBranchSiblings<T extends AgentMessageView>(sessionId: string, view: T): T {
    const siblings = this.branchSiblings.get(this.siblingKey(sessionId, view.parentId ?? null));
    return siblings ? { ...view, siblings } : view;
  }

  private publishRows(turn: RuntimeDurableTurn, raw?: ReturnType<typeof projectDurableHostTurn>) {
    const { user, assistant } = this.projectTurn(turn, raw);
    const { sessionId } = turn.identity;
    const state = this.live.get(laneKey(turn.identity));
    if (!state?.users.has(user.id)) {
      // The answers of one question share it: the Session shows it once.
      const shown = this.liveStates(sessionId).some((candidate) => candidate.users.has(user.id));
      state?.users.add(user.id);
      if (!shown)
        this.publish(sessionId, {
          type: 'message.created',
          message: this.withBranchSiblings(sessionId, user),
        });
    }
    if (!assistant) return;
    if (turn.status === 'queued') {
      if (!state?.queuedAssistants.has(assistant.id)) {
        if (this.listeners.get(sessionId)?.size) state?.queuedAssistants.add(assistant.id);
        this.publish(sessionId, {
          type: 'message.created',
          message: this.withBranchSiblings(sessionId, assistant),
        });
      }
      return;
    }
    state?.queuedAssistants.delete(assistant.id);
    const terminal = turn.status !== 'running';
    const previous = state?.assistant;
    if (terminal) this.publishFinalizedMessage(sessionId, assistant);
    else if (
      !previous ||
      previous.id !== assistant.id ||
      previous.modelId !== assistant.modelId ||
      !sameJsonValue(previous.inferenceSnapshot, assistant.inferenceSnapshot) ||
      previous.parts.some((part, index) => assistant.parts[index]?.id !== part.id)
    )
      this.publish(sessionId, {
        type: 'message.created',
        message: this.withBranchSiblings(sessionId, assistant),
      });
    else
      for (const [index, part] of assistant.parts.entries()) {
        const old = previous.parts[index];
        if (old === part) continue;
        if (!old)
          this.publishTrustedDelta(sessionId, assistant.id, { op: 'part.add', index, part });
        else if (
          (part.type === 'text' || part.type === 'reasoning') &&
          old.type === part.type &&
          part.state === old.state &&
          (part.type !== 'reasoning' || old.type !== 'reasoning' || part.hasText === old.hasText) &&
          part.text !== old.text &&
          part.text.startsWith(old.text)
        ) {
          this.publishTrustedDelta(sessionId, assistant.id, {
            op: 'text.append',
            partId: part.id,
            text: part.text.slice(old.text.length),
          });
        } else if (
          part.type === 'dynamic-tool' &&
          old.type === 'dynamic-tool' &&
          part.toolCallId === old.toolCallId &&
          old.state === 'input-streaming' &&
          part.state === 'input-streaming' &&
          part.inputPreview !== undefined &&
          (part.inputPreview.text.length > 0 || (part.inputPreview.name?.length ?? 0) > 0) &&
          !sameJsonValue(old.inputPreview, part.inputPreview) &&
          old.toolName === part.toolName &&
          old.title === part.title &&
          old.approvalId === part.approvalId &&
          sameJsonValue(old.toolRef, part.toolRef) &&
          sameJsonValue(old.input, part.input) &&
          sameJsonValue(old.progress, part.progress) &&
          sameJsonValue(old.output, part.output) &&
          sameJsonValue(old.error, part.error)
        ) {
          this.publishTrustedDelta(sessionId, assistant.id, {
            op: 'tool.input.preview',
            partId: part.id,
            preview: part.inputPreview,
          });
        } else if (!sameJsonValue(old, part))
          this.publishTrustedDelta(sessionId, assistant.id, { op: 'part.replace', part });
      }
    if (state) {
      // Queue placeholders do not replace the current active assistant presentation.
      if (!terminal) state.assistant = assistant;
      else if (state.assistant?.id === assistant.id) state.assistant = null;
      if (terminal) state.users.delete(user.id);
    }
  }

  private turnStatus(turn: AgentTurnView, state: LiveSession): AgentTurnView {
    if (turn.status !== 'running') return turn;
    return {
      ...turn,
      status:
        state.durableQuestion || state.question
          ? 'awaiting-input'
          : state.durableApprovals.size || state.approvals.size
            ? 'awaiting-approval'
            : (this.childDecision(state.lane.sessionId) ?? 'running'),
    };
  }
  private publishCurrentStatus(sessionId: string, state: LiveSession) {
    if (!state.active) return;
    this.publishTurn(
      sessionId,
      state,
      this.turnStatus(projectDurableHostTurn(state.active).turn, state),
    );
  }
  /**
   * Publishes a copy's turn. Streamed updates republish only a changed view: answers
   * of one question run on several copies, and alternating their unchanged views
   * would refresh every observer on each delta.
   */
  private publishTurn(
    sessionId: string,
    state: LiveSession | undefined,
    turn: AgentTurnView,
    changedOnly = false,
  ) {
    const previous = state?.turn;
    if (
      changedOnly &&
      previous &&
      Object.keys(previous).length === Object.keys(turn).length &&
      (Object.keys(turn) as (keyof AgentTurnView)[]).every((key) => previous[key] === turn[key])
    )
      return;
    if (state) state.turn = turn.endedAt === null ? turn : null;
    this.publish(sessionId, { type: 'turn.updated', turn });
    const pendingApprovalCount = state ? pendingApprovals(state).length : 0;
    this.setStatus(sessionId, {
      turnId: turn.id,
      status: turn.status,
      ...(pendingApprovalCount > 0 ? { pendingApprovalCount } : {}),
    });
  }

  private async waitForOwner(lane: RuntimeLane, requestId: string, signal: AbortSignal) {
    const state = await this.attach(lane);
    signal.throwIfAborted();
    this.assertSessionRecovered(lane.sessionId);
    if (state.active?.identity.requestId === requestId) return;
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((done, failWait) => {
      resolve = done;
      reject = failWait;
    });
    const waiter = { requestId, resolve, reject };
    state.waiters.add(waiter);
    try {
      await raceAbort(promise, signal);
    } finally {
      state.waiters.delete(waiter);
    }
    this.assertSessionRecovered(lane.sessionId);
  }
  private publish(sessionId: string, event: AgentEvent) {
    const listeners = this.listeners.get(sessionId);
    if (!listeners?.size) return;
    const value = AgentEventSchema.parse(JSON.parse(JSON.stringify(event)));
    this.deliver(listeners, value, sessionId);
  }
  private publishFinalizedMessage(sessionId: string, assistant: AgentMessageView) {
    const listeners = this.listeners.get(sessionId);
    if (!listeners?.size) return;
    const message = this.withBranchSiblings(sessionId, assistant);
    if (message.siblings) branchSiblingsSchema.parse(message.siblings);
    this.deliver(listeners, cloneJsonValue({ type: 'message.finalized', message }), sessionId);
  }
  private publishTrustedDelta(sessionId: string, messageId: string, delta: TrustedMessageDelta) {
    const listeners = this.listeners.get(sessionId);
    if (!listeners?.size) return;
    this.deliver(
      listeners,
      {
        type: 'message.delta',
        messageId,
        delta: delta.op === 'text.append' ? { ...delta } : cloneJsonValue(delta),
      },
      sessionId,
    );
  }
  private deliver(
    listeners: ReadonlySet<(event: AgentEvent) => void>,
    value: AgentEvent,
    sessionId: string,
  ) {
    for (const listener of listeners)
      try {
        listener(value);
      } catch (error) {
        logger.warn('Agent listener failed', error as Error, {
          sessionId,
          operation: 'agent.listener',
        });
      }
  }
  private setStatus(sessionId: string, status: AgentSessionStatus | null) {
    const previous = this.statuses.get(sessionId);
    if (
      previous?.turnId === status?.turnId &&
      previous?.status === status?.status &&
      previous?.pendingApprovalCount === status?.pendingApprovalCount
    )
      return;
    // Terminal outcomes are recorded by persistence, independently of the current UI status.
    if (
      status &&
      ['running', 'awaiting-approval', 'awaiting-input', 'cancelling'].includes(status.status)
    )
      this.recordTurnState({ sessionId, turnId: status.turnId }, status.status);
    if (status) this.statuses.set(sessionId, Object.freeze(status));
    else this.statuses.delete(sessionId);
    this.subagents?.wake(sessionId);
    for (const listener of [
      ...(this.statusListeners.get(sessionId) ?? []),
      ...this.allStatusListeners,
    ])
      try {
        listener();
      } catch (error) {
        logger.warn('Agent status listener failed', error as Error, {
          sessionId,
          operation: 'agent.status_listener',
        });
      }
  }
  private recordTurnState(
    context: TraceContext,
    status: AgentSessionStatus['status'],
    error?: AgentErrorView | null,
  ) {
    const span = this.ports.traces?.startTrace('ai.turn_state', context, {
      'agent.turn.status': status,
      ...traceErrorAttributes(error),
      ...(error ? { 'error.retry_scope': 'user' } : {}),
    });
    span?.end(
      status === 'failed'
        ? 'error'
        : status === 'cancelled'
          ? 'cancelled'
          : status === 'interrupted'
            ? 'interrupted'
            : 'ok',
    );
  }
  private renameFrom(operation: Promise<AgentSessionView | null>) {
    this.track(
      operation.then((session) => {
        if (session) {
          this.publish(session.id, { type: 'session.updated', session });
          this.background.updateSessionTitle(session.id, session.name);
          this.sessionExecutions.get(session.id)?.lease?.update?.({ title: session.name });
        }
      }),
    );
  }
  private track(operation: Promise<unknown>) {
    const tracked = operation.catch((error) =>
      logger.warn('Agent projection failed', error as Error, { operation: 'agent.projection' }),
    );
    this.pendingWrites.add(tracked);
    void tracked.finally(() => this.pendingWrites.delete(tracked));
  }
  private async requireSession(sessionId: string) {
    const session = await this.store.getSession(sessionId);
    if (!session) fail('SESSION_NOT_FOUND', `Session does not exist: ${sessionId}`);
    return session;
  }
  private assertIdle(sessionId: string) {
    storageMutationGate.assertWritable();
    if (
      this.deleting.has(sessionId) ||
      this.admissions.has(sessionId) ||
      this.busyLanes(sessionId).length ||
      this.settlements.has(sessionId)
    )
      fail('SESSION_BUSY', 'The session has unfinished work.');
  }
  private admit<Result>(
    sessionId: string,
    kind: Admission['kind'],
    operation: (signal: AbortSignal) => Promise<Result>,
    ownerSignal?: AbortSignal,
  ): Promise<Result> {
    ownerSignal?.throwIfAborted();
    // Reject while backup or working-storage cleanup holds the gate, before reopening storage.
    storageMutationGate.assertWritable();
    // A submission reopens a suspended engine, as observing a session does: a new chat has no
    // session on screen to carry the retry action.
    if (this.suspended && !this.controller.signal.aborted)
      return this.resumeSuspended().then(() => this.admit(sessionId, kind, operation, ownerSignal));
    if (!this.isAccepting())
      fail('EXECUTION_UNAVAILABLE', 'The Agent Host is not accepting submissions.');
    this.assertSessionRecovered(sessionId);
    if (this.deleting.has(sessionId) || this.admissions.has(sessionId))
      fail('SESSION_BUSY', 'This session is already admitting input.');
    const controller = new AbortController();
    const admission: Admission = { kind, controller, promise: Promise.resolve(), started: false };
    const cancel = () => controller.abort(ownerSignal?.reason);
    ownerSignal?.addEventListener('abort', cancel, { once: true });
    const promise = Promise.resolve()
      .then(() =>
        this.traceOperation(
          'ai.admission',
          { sessionId },
          async () => {
            controller.signal.throwIfAborted();
            while (this.checkpointCaptures.has(sessionId)) {
              await this.checkpointCaptures.get(sessionId)?.catch(() => {});
              controller.signal.throwIfAborted();
            }
            admission.started = true;
            if (kind === 'turn' || kind === 'compaction') {
              const child = await this.store.subagents?.parentId(sessionId);
              controller.signal.throwIfAborted();
              this.startSessionExecution(sessionId, child ? 'subagent' : kind);
            }
            return operation(controller.signal);
          },
          controller.signal,
        ),
      )
      .then((result) => {
        if (this.accepting) this.storageRecovery = 'idle';
        return result;
      })
      .catch(async (error: unknown) => {
        if (this.storageOutOfMemory) throw storageUnavailableError();
        if (isStorageOutOfMemoryError(error) || error instanceof RuntimeCorruptLaneError) {
          await this.isolateInvalidSession(runtimeLane(sessionId), error, 'ai.admission');
          throw recoveryFailureError();
        }
        if (controller.signal.reason instanceof AgentProtocolError) throw controller.signal.reason;
        throw error;
      })
      .finally(() => {
        ownerSignal?.removeEventListener('abort', cancel);
        this.admissions.delete(sessionId);
        this.updateSessionExecution(sessionId);
        this.retireIdleSubagent(sessionId);
      });
    admission.promise = promise;
    this.admissions.set(sessionId, admission);
    return promise;
  }

  private assertSessionRecovered(sessionId: string) {
    if (this.recoveryFailures.has(sessionId)) throw recoveryFailureError();
  }

  private recordQueue(
    sessionId: string,
    queue: readonly RuntimeDurableTurn[],
    previous: readonly RuntimeDurableTurn[],
  ) {
    // Queue events describe membership changes, not streamed content updates.
    if (!queue.length && !previous.length) return;
    const span = this.ports.traces?.startTrace(
      'ai.queue',
      { sessionId },
      { 'agent.queue.length': queue.length },
    );
    span?.end('ok');
    for (const turn of queue) {
      if (previous.some((item) => item.identity.requestId === turn.identity.requestId)) continue;
      this.ports.traces
        ?.startTrace(
          'ai.turn_state',
          { ...turn.identity, messageId: turn.assistantMessageId },
          { 'agent.turn.status': 'queued' },
        )
        ?.end('ok');
    }
  }

  private projectTurn(
    turn: RuntimeDurableTurn,
    raw: ReturnType<typeof projectDurableHostTurn> = projectDurableHostTurn(turn),
  ) {
    return {
      ...raw,
      assistant: raw.assistant ? projectAgentMessageDisplay(raw.assistant) : null,
    };
  }

  private queuedInputs(queue: readonly RuntimeDurableTurn[]): AgentQueuedInput[] {
    return queue
      .filter((turn) => turn.metadata.steer !== true)
      .map((turn) => ({
        turnId: turn.identity.turnId,
        userMessage: this.projectTurn(turn).user,
        assistantMessageId: turn.assistantMessageId,
      }));
  }

  private updateQueue(state: LiveSession, queue: readonly RuntimeDurableTurn[]) {
    if (
      state.queue.length === queue.length &&
      state.queue.every(
        (turn, index) =>
          turn.identity.requestId === queue[index].identity.requestId &&
          turn.metadata.steer === queue[index].metadata.steer &&
          turn.metadata.parentMessageId === queue[index].metadata.parentMessageId,
      )
    )
      return;
    const { sessionId } = state.lane;
    this.recordQueue(sessionId, queue, state.queue);
    for (const turn of queue) {
      if (turn.metadata.steer === true) continue;
      state.queuedAssistants.delete(turn.assistantMessageId);
      state.users.delete(turn.userMessageId);
    }
    state.queue = queue;
    const sync = this.syncInputParents(queue).catch((error) =>
      logger.error('Could not reconcile queued message positions', error as Error),
    );
    this.pendingWrites.add(sync);
    void sync.finally(() => this.pendingWrites.delete(sync));
    for (const turn of queue) if (turn.metadata.steer === true) this.publishRows(turn);
    this.publish(sessionId, {
      type: 'queue.updated',
      inputs: this.queuedInputs(this.liveStates(sessionId).flatMap((candidate) => candidate.queue)),
    });
  }

  private async syncInputParents(
    turns: readonly RuntimeDurableTurn[],
    selection?: { from: string; to: string },
  ) {
    if (!turns.length) return;
    const lanes = new Map<string, RuntimeDurableTurn[]>();
    for (const turn of turns) {
      const key = laneKey(turn.identity);
      lanes.set(key, [...(lanes.get(key) ?? []), turn]);
    }
    for (const [key, inputs] of lanes) {
      const lane = inputs[0].identity;
      // Read native metadata *inside* the ordered operation. A delayed observer may carry old
      // turns, but must never overwrite a more recent queue mutation with those parents.
      const write = (this.parentWrites.get(key) ?? Promise.resolve())
        .catch(() => {})
        .then(async () => {
          const confirmed = await this.conversations.inputParents(lane, [
            ...new Set(inputs.map((turn) => turn.userMessageId)),
          ]);
          if (!confirmed.length) return;
          this.assertSessionRecovered(lane.sessionId);
          const changed = await this.store.syncInputParents(lane.sessionId, confirmed, selection);
          const state = this.live.get(key);
          if (state) {
            const byId = new Map(
              confirmed.map((input) => [input.userMessageId, input.parentMessageId]),
            );
            state.queue = state.queue.map((turn) =>
              byId.has(turn.userMessageId)
                ? {
                    ...turn,
                    metadata: { ...turn.metadata, parentMessageId: byId.get(turn.userMessageId)! },
                  }
                : turn,
            );
          }
          if (changed !== false) {
            const session = await this.store.getSession(lane.sessionId);
            if (session) this.publish(lane.sessionId, { type: 'session.updated', session });
          }
        });
      this.parentWrites.set(key, write);
      try {
        await write;
      } finally {
        if (this.parentWrites.get(key) === write) this.parentWrites.delete(key);
      }
    }
  }

  private async traceOperation<Value>(
    name:
      | 'ai.admission'
      | 'ai.suspend'
      | 'ai.prepare'
      | 'ai.observe'
      | 'ai.settlement'
      | 'ai.checkpoint',
    context: TraceContext,
    operation: () => Promise<Value>,
    signal?: AbortSignal,
  ): Promise<Value> {
    const span = this.ports.traces?.startTrace(name, context);
    try {
      const result = await operation();
      span?.end('ok');
      return result;
    } catch (error) {
      span?.end(signal?.aborted ? 'cancelled' : 'error', traceErrorAttributes(error));
      if (!signal?.aborted)
        logger.error('Agent operation failed', {
          ...context,
          assistantMessageId: context.messageId,
          operation: name,
          error,
        });
      throw error;
    }
  }

  private getAgentOwner(agentId: string, fallbackModelId?: UniqueModelId | null) {
    return this.ports.agents.getAgentOwner
      ? this.ports.agents.getAgentOwner(agentId)
      : this.ports.agents.getAgent(agentId, fallbackModelId);
  }
}

function storageUnavailableError() {
  return new AgentProtocolError({
    code: 'EXECUTION_UNAVAILABLE',
    message: 'The Agent working storage cannot reopen in this process.',
    retryable: false,
  });
}

function recoveryFailureError() {
  return new AgentProtocolError({
    code: 'SESSION_RECOVERY_FAILED',
    message:
      'Stored execution data could not be observed. The Session was preserved; start another conversation or submit diagnostics.',
    retryable: false,
  });
}

function fail(
  code: ConstructorParameters<typeof AgentProtocolError>[0]['code'],
  message: string,
): never {
  throw new AgentProtocolError({
    code,
    message,
    retryable: code === 'SESSION_BUSY' || code === 'EXECUTION_UNAVAILABLE',
  });
}
/** Keyed by copy: answers of one question share a turn but never a copy and request. */
function executionKey(lane: RuntimeLane, requestId: string) {
  return `${laneKey(lane)}:${requestId}`;
}

function sessionExecutionPrefixes(sessionId: string): string[] {
  return Array.from({ length: LANES_PER_SESSION }, (_, slot) =>
    executionKey(runtimeLane(sessionId, slot), ''),
  );
}

function matchesCompletedPart(
  part: AgentMessagePart,
  seq: number,
  candidate: CommittedCompletedPart | undefined,
): boolean {
  return candidate?.seq === seq && (candidate.part === part || deepEqual(candidate.part, part));
}

function matchesCommittedPart(write: CompletedPartWrite, part: AgentMessagePart, seq: number) {
  const committed = write.committedParts.get(part.id);
  return (
    matchesCompletedPart(part, seq, committed) ||
    (committed?.seq === seq && deepEqual(write.hydratedReasoning.get(part.id), part))
  );
}

function isRedactedReasoningPart(part: AgentMessagePart): boolean {
  return part.type === 'reasoning' && part.text === '' && part.hasText === true;
}

function hasTurnStateMutationTool(parts: readonly AgentMessagePart[]): boolean {
  const nestedToolParents = collectNestedToolParents(parts);
  return parts.some(
    (part) =>
      part.type === 'dynamic-tool' &&
      !nestedToolParents.has(part.id) &&
      part.state === 'output-available' &&
      part.toolRef.source === 'builtin' &&
      (part.toolRef.capabilityId === 'load_skill' ||
        part.toolRef.capabilityId === 'load_workflow' ||
        part.toolRef.capabilityId === 'desktop_dispatch_task'),
  );
}

function isCompletedAgentMessagePart(part: AgentMessagePart): boolean {
  // Uncommitted Pi partials use temporary `pi:live:...` IDs that switch to `pi:<entryId>:...`
  // on entry commit; wait for the durable entry ID to avoid same-seq write conflicts.
  if (part.id.startsWith('pi:live:')) return false;
  switch (part.type) {
    case 'text':
    case 'reasoning':
      return part.state === 'done';
    case 'dynamic-tool':
      return (
        part.state === 'output-available' ||
        part.state === 'denied' ||
        part.state === 'error' ||
        part.state === 'interrupted'
      );
    case 'data-compaction-anchor':
      return part.data.status === 'done';
    case 'file':
    case 'source-url':
    case 'data-search-suggestions':
    case 'data-scheduled-run-report':
    case 'data-error':
      return true;
  }
}

/**
 * Runs one step of every answer together. The first failure stops the others and
 * is rethrown once all have settled, so no step outlives the admission.
 */
async function eachAnswer<Item, Result>(
  items: readonly Item[],
  signal: AbortSignal,
  run: (item: Item, index: number, signal: AbortSignal) => Promise<Result>,
): Promise<Result[]> {
  const controller = new AbortController();
  const stop = () => controller.abort(signal.reason);
  if (signal.aborted) stop();
  else signal.addEventListener('abort', stop, { once: true });
  let failure: { error: unknown } | undefined;
  const results = await Promise.all(
    items.map((item, index) =>
      run(item, index, controller.signal).catch((error: unknown) => {
        failure ??= { error };
        controller.abort(error);
        return undefined;
      }),
    ),
  ).finally(() => signal.removeEventListener('abort', stop));
  if (failure) throw failure.error;
  return results as Result[];
}

/** Answers of one question read each managed image once and share its bytes. */
function sharedImageReads(
  files: Pick<ManagedFileResolver, 'readAsDataUrl'>,
): Pick<ManagedFileResolver, 'readAsDataUrl'> {
  const reads = new Map<string, Promise<string | undefined>>();
  return {
    readAsDataUrl: (file, signal) => {
      let read = reads.get(file.fileEntryId);
      if (!read) reads.set(file.fileEntryId, (read = files.readAsDataUrl(file, signal)));
      return read;
    },
  };
}

/** Whether `a`'s model keeps more of a rebuilt history than `b`'s: images, then context. */
function keepsMoreHistory(a: ReplyTarget, b: ReplyTarget) {
  const images = (target: ReplyTarget) =>
    target.plan.modelPreflight?.inputModalities.includes('image') === true;
  if (images(a) !== images(b)) return images(a);
  return (
    (a.plan.modelPreflight?.maxInputTokens ?? 0) > (b.plan.modelPreflight?.maxInputTokens ?? 0)
  );
}

/** The question's answers in requested order; the first uses the composer's model. */
function replyTargets(input: AgentSubmitMessageInput | AgentStartSessionInput) {
  const answers = [
    {
      assistantMessageId: input.assistantMessageId,
      ...(input.modelId ? { modelId: input.modelId } : {}),
    },
    ...(input.additionalReplies ?? []),
  ];
  if (answers.length > 1) {
    const models = answers.map((answer) => answer.modelId);
    if (models.some((model) => !model) || new Set(models).size !== models.length)
      fail('CAPABILITY_UNSUPPORTED', 'Each parallel answer needs a different model.');
    if (new Set(answers.map((answer) => answer.assistantMessageId)).size !== answers.length)
      fail('MESSAGE_NOT_FOUND', 'Each parallel answer needs its own message id.');
  }
  return answers;
}

/** Detach a validated JSON-shaped value before handing it to listeners. */
function cloneJsonValue<T>(value: T): T {
  if (Array.isArray(value)) return Array.from(value, (item) => cloneJsonValue(item ?? null)) as T;
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, item]) =>
        item === undefined ? [] : [[key, cloneJsonValue(item)]],
      ),
    ) as T;
  return value;
}

/** Structural JSON equality matching JSON.stringify semantics (omitting undefined object keys). */
function sameJsonValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object')
    return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) {
      const a = left[index] === undefined ? null : left[index];
      const b = right[index] === undefined ? null : right[index];
      if (!sameJsonValue(a, b)) return false;
    }
    return true;
  }
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  let leftKeys = 0;
  for (const key of Object.keys(a)) {
    const value = a[key];
    if (value === undefined) continue;
    leftKeys += 1;
    if (!(key in b) || b[key] === undefined || !sameJsonValue(value, b[key])) return false;
  }
  let rightKeys = 0;
  for (const key of Object.keys(b)) {
    if (b[key] !== undefined) rightKeys += 1;
  }
  return leftKeys === rightKeys;
}

type WriteTarget = { scope: string; resources: string[] };

const fileOutputExtensions = new Map([
  ['create_document', 'docx'],
  ['edit_document', 'docx'],
  ['create_workbook', 'xlsx'],
  ['edit_workbook', 'xlsx'],
  ['create_presentation', 'pptx'],
  ['edit_presentation', 'pptx'],
]);

function resolveWriteTarget(
  plan: TurnPlan,
  { ref, effect }: RuntimeTool,
  input: RuntimeJsonValue,
): WriteTarget | undefined {
  if (effect === 'read') return undefined;
  if (ref.source === 'mcp') return { scope: 'mcp:' + plan.agent.id, resources: [ref.serverId] };
  if (effect !== 'write') return undefined;

  const scope = plan.workspaceFolderId ?? plan.agent.id;
  const resources: string[] = [];
  const id = ref.capabilityId;
  const independent =
    id === 'download_file' || id === 'generate_image' || id === 'transcribe_audio';
  const suffix = fileOutputExtensions.get(id);
  if (
    !independent &&
    !suffix &&
    id !== WRITE_FILE_TOOL_NAME &&
    id !== 'edit_file' &&
    id !== 'run_office_script'
  )
    return { scope, resources };

  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const path = input.filename ?? input.path ?? (id === 'download_file' ? input.name : undefined);
    if (typeof path === 'string' && path.trim()) {
      try {
        const name =
          id === WRITE_FILE_TOOL_NAME
            ? resolveWriteFilePath(path.trim(), input)?.path
            : path.trim();
        if (!name) return { scope, resources: [] };
        const parts = workspacePathSegments(name);
        const filename = parts.at(-1);
        if (filename) {
          const extension = suffix && !filenameExtension(filename) ? '.' + suffix : '';
          resources.push('path:' + fileNameKey(parts.join('/') + extension));
        }
      } catch {
        // Invalid paths are serialized conservatively. The tool owns the error response.
        return { scope, resources: [] };
      }
    }
    if (!independent) {
      const entry = input.file_entry_id ?? input.base_file_entry_id;
      if (typeof entry === 'string' && entry) resources.push('entry:' + entry);
    }
  }
  if (independent && !resources.length) return undefined;
  return { scope, resources };
}

function sameRef(left: RuntimeToolRef, right: RuntimeToolRef) {
  return (
    left.source === right.source &&
    (left.source === 'builtin' && right.source === 'builtin'
      ? left.capabilityId === right.capabilityId
      : left.source === 'mcp' &&
        right.source === 'mcp' &&
        left.serverId === right.serverId &&
        left.rawToolName === right.rawToolName)
  );
}
/** Explicit Skill selections and app-owned Skill actions recorded on a submitted message. */
function submittedSkills(parts: AgentMessageView['parts']) {
  const text = parts.flatMap((part) => (part.type === 'text' ? [part] : []));
  const skillIds = text.flatMap((part) =>
    (part.skillSelections ?? []).map(({ skillId }) => skillId),
  );
  const skillAction = text.find((part) => part.skillAction)?.skillAction;
  return {
    ...(skillIds.length ? { skillIds } : {}),
    ...(skillAction ? { skillAction } : {}),
  };
}

function userInput(parts: AgentMessageView['parts']): AgentInputPart[] {
  return parts.flatMap((part) => {
    // A selection made without typed text is recorded on an empty text part.
    if (part.type === 'text' && !part.text && !part.quotes) return [];
    if (part.type === 'text')
      return [
        AgentInputPartSchema.parse({
          type: part.type,
          text: part.text,
          ...(part.quotes ? { quotes: part.quotes, quoteAuthor: part.quoteAuthor } : {}),
          ...pickTextReferenceFields(part),
        }),
      ];
    if (part.type === 'file')
      return [
        AgentInputPartSchema.parse({
          type: part.type,
          fileEntryId: part.fileEntryId,
          mediaType: part.mediaType,
          ...(part.filename !== undefined ? { filename: part.filename } : {}),
        }),
      ];
    return [];
  });
}

/**
 * The replacement input of an edited question: its text collapses into one text
 * part and the original file parts stay attached. Inline
 * references survive when their mention still occurs in the edited text,
 * matched independently against the new text, then ordered by new offset.
 * Reused ranges are excluded so mentions cannot overlap;
 * mentions the user removed are dropped.
 */
function editedUserInput(parts: AgentMessageView['parts'], text: string): AgentInputPart[] {
  const texts = parts.flatMap((part) => (part.type === 'text' ? [part] : []));
  const remapped = remapEditedTextReferences(texts, text);
  return [
    AgentInputPartSchema.parse({
      type: 'text',
      text,
      // Quotes and their author are stored as a pair; never emit one alone.
      ...(remapped.quotes.length && remapped.quoteAuthor
        ? { quotes: remapped.quotes, quoteAuthor: remapped.quoteAuthor }
        : {}),
      ...pickTextReferenceFields(remapped, { omitEmpty: true }),
    }),
    ...parts.flatMap((part) =>
      part.type === 'file'
        ? [
            AgentInputPartSchema.parse({
              type: part.type,
              fileEntryId: part.fileEntryId,
              mediaType: part.mediaType,
              ...(part.filename !== undefined ? { filename: part.filename } : {}),
            }),
          ]
        : [],
    ),
  ];
}
