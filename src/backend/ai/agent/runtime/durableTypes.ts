import type {
  AgentInferenceSnapshotV1,
  SubagentCommand,
  SubagentSummary,
  AgentReplyPartEdit,
  AgentUserAnswers,
  AgentUserQuestions,
} from '@/shared/contracts/agent';
import { MAX_PARALLEL_ANSWERS } from '@/shared/contracts/agent/inputs';
import type { CloudAutoModelStickyChoice } from '@/shared/contracts/cloud';
import { summarizeDiagnosticZodIssues } from '@/shared/utils/diagnosticSchemaIssue';

import type { TraceSpan } from '../../observability';
import type {
  RuntimeApproval,
  RuntimeArtifact,
  RuntimeContextCheckpoint,
  RuntimeDescriptor,
  RuntimeError,
  RuntimeHistoryTurn,
  RuntimeInputPart,
  RuntimeJsonValue,
  RuntimeModel,
  RuntimeModelPreflight,
  RuntimeOptions,
  RuntimeOutputPart,
  RuntimeTool,
  RuntimeToolRef,
  RuntimeUsage,
  RuntimeUsageReport,
  RuntimeMessagePart,
  RuntimeWebTools,
} from './types';

/** Provider name of the Host tool that runs an explicitly submitted image request. */
export const DURABLE_IMAGE_TOOL_NAME = 'cherry_generate_image';
/** Built-in user-question capability whose pause/resume lifecycle Pi can persist durably. */
export const DURABLE_QUESTION_TOOL_NAME = 'ask_user_question';
/** Meta-tools for delegating and coordinating subagents. */
export const DURABLE_SUBAGENT_TOOL_NAMES = [
  'subagent',
  'list_subagents',
  'message_subagent',
  'stop_subagent',
  'retry_subagent',
] as const;

/** Durable lane payload or configuration failed schema validation and must be isolated. */
export class RuntimeCorruptLaneError extends Error {
  readonly lane?: RuntimeLane;
  readonly schemaIssue?: string;

  constructor(message: string, options?: { lane?: RuntimeLane; cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'RuntimeCorruptLaneError';
    this.lane = options?.lane;
    this.schemaIssue = summarizeDiagnosticZodIssues(options?.cause);
  }
}

/** Storage exhaustion can be wrapped by Expo, a transaction rollback, or Pi. */
export function isStorageOutOfMemoryError(error: unknown): boolean {
  const pending = [error];
  const seen = new Set<object>();
  const pattern =
    /\b(?:SQLITE_NOMEM|(?:SQLite)?OutOfMemory(?:Error|Exception)|WindowTooLarge(?:Exception)?|CursorWindowAllocationException)\b|(?:could not allocate|row too big to fit).*CursorWindow|(?:SQLite|NativeDatabase|error code 7).*out of memory|^out of memory$/is;
  while (pending.length) {
    const current = pending.pop();
    if (typeof current === 'string' && pattern.test(current)) return true;
    if (typeof current !== 'object' || current === null || seen.has(current)) continue;
    seen.add(current);
    const { code, message, name, cause, errors } = current as Record<string, unknown>;
    if ([code, message, name].some((value) => typeof value === 'string' && pattern.test(value)))
      return true;
    pending.push(cause);
    if (Array.isArray(errors)) pending.push(...errors);
  }
  return false;
}

/** Confirmed capability revocation: the tool disappeared from the owning input's catalog. */
export class RuntimeToolUnavailableError extends Error {
  constructor(message = 'This capability is no longer available for the owning input.') {
    super(message);
    this.name = 'RuntimeToolUnavailableError';
  }
}

/** Transient capability discovery outage: the tool could not be resolved right now and may recover. */
export class RuntimeToolDiscoveryError extends Error {
  constructor(
    message = 'This capability is temporarily unavailable because tool discovery failed.',
  ) {
    super(message);
    this.name = 'RuntimeToolDiscoveryError';
  }
}

/** Portable storage capability supplied by composition; no Expo, data service, or Pi types. */
export type RuntimeSqlValue = null | number | bigint | string | Uint8Array;
export interface RuntimeSqlExecutor {
  exec(sql: string): Promise<void>;
  run(sql: string, ...params: RuntimeSqlValue[]): Promise<void>;
  runCounted(sql: string, ...params: RuntimeSqlValue[]): Promise<number>;
  get<Row extends object>(sql: string, ...params: RuntimeSqlValue[]): Promise<Row | undefined>;
  all<Row extends object>(sql: string, ...params: RuntimeSqlValue[]): Promise<Row[]>;
}
export interface RuntimeSqlDatabase extends RuntimeSqlExecutor {
  readonly maxPayloadReadBytes?: number;
  transaction<Value>(callback: (transaction: RuntimeSqlExecutor) => Promise<Value>): Promise<Value>;
  close(): Promise<void>;
}

/**
 * One engine working copy of a Cherry Session. A Session whose message tree
 * branches keeps up to {@link LANES_PER_SESSION} copies in fixed slots; slot 0
 * is the copy every Session had before branching. Copies are disposable: the
 * Host rebuilds a missing one from Cherry history.
 *
 * A lane is an object, not a string, so it can never be passed where a Cherry
 * Session id is expected.
 */
export type RuntimeLane = Readonly<{ sessionId: string; slot: number }>;
/** One slot per parallel answer of a question. */
export const LANES_PER_SESSION = MAX_PARALLEL_ANSWERS;
export function runtimeLane(sessionId: string, slot = 0): RuntimeLane {
  if (!Number.isSafeInteger(slot) || slot < 0 || slot >= LANES_PER_SESSION)
    throw new Error(`Invalid working copy slot: ${slot}`);
  return { sessionId, slot };
}
export function sameLane(a: RuntimeLane, b: RuntimeLane) {
  return a.sessionId === b.sessionId && a.slot === b.slot;
}
/** Stable string key for maps and engine storage. Slot 0 keeps the bare Session id. */
export function laneKey({ sessionId, slot }: RuntimeLane): string {
  return slot === 0 ? sessionId : `${sessionId}#${slot}`;
}
export function parseLaneKey(key: string): RuntimeLane {
  const index = key.lastIndexOf('#');
  return index < 0
    ? runtimeLane(key)
    : runtimeLane(key.slice(0, index), Number(key.slice(index + 1)));
}

/** `sessionId` is always the Cherry Session; `slot` names the working copy that runs the input. */
export type RuntimeExecutionIdentity = RuntimeLane & { turnId: string; requestId: string };
export type RuntimeUsageOwner =
  | RuntimeExecutionIdentity
  | (RuntimeLane & { turnId: null; requestId: null });

/** Isolated script transport supplied by the Host; no platform or engine imports cross this port. */
export type RuntimeScriptSandbox = {
  fingerprint: string;
  startBridge(input: {
    setup: string;
    data: string;
    clock: { startedAt: number; seed: number };
    memoryBytes: number;
    /** Aborting cancels the run; `result` settles after native cleanup. */
    signal: AbortSignal;
    onMessage(message: string): void;
  }): Promise<{
    post(message: string): void;
    /** Empty on normal termination, otherwise a native error description. */
    result: Promise<string>;
  }>;
};

export type RuntimeImageLimits = {
  readonly maxWidth: number;
  readonly maxHeight: number;
  /** Maximum encoded base64 length. */
  readonly maxBytes: number;
};

export type RuntimePreparedImage = {
  readonly data: string;
  readonly mimeType: string;
  readonly resized?: {
    readonly from: { readonly width: number; readonly height: number };
    readonly to: { readonly width: number; readonly height: number };
  };
  readonly convertedFrom?: string;
};

export type RuntimeImageProcessor = {
  prepare(
    bytes: Uint8Array,
    mimeType: string,
    limits: RuntimeImageLimits,
  ): Promise<RuntimePreparedImage | undefined>;
};

// The engine keeps these identifiers stable across replays of the same tool task.
export type RuntimeSubagentCall = {
  callId: string;
  taskId: number;
  sessionId: string;
  userId: string;
  answerId: string;
  inheritedFileEntryIds?: string[];
  inheritedSkillIds?: string[];
  inheritedWorkflowIds?: string[];
};

/** Callbacks are reconstructed for the current process; never serialized with a conversation. */
export type RuntimeExecutionPorts = {
  /** A queued turn can start after its predecessor has changed the session choice. */
  getSessionAutoModelChoice?(sessionId: string): Promise<CloudAutoModelStickyChoice | null>;
  subagent?(
    identity: RuntimeExecutionIdentity,
    call: RuntimeSubagentCall,
    command: SubagentCommand,
    signal: AbortSignal,
  ): Promise<SubagentSummary | SubagentSummary[]>;
  scriptSandbox?: RuntimeScriptSandbox;
  imageProcessor?: RuntimeImageProcessor;
  writeToolOutput?(
    identity: RuntimeExecutionIdentity,
    output: { name: string; data: string | Uint8Array },
    signal: AbortSignal,
  ): Promise<RuntimeArtifact>;
  /** The shared storage session closed itself; reopen its working copies before accepting work. */
  onFailure?(error: RuntimeError, cause?: unknown): void;
  /** Skip a working copy the Host already isolated during this process. */
  shouldRestoreLane?(lane: RuntimeLane): boolean;
  /** Preserve an unreadable working copy while the Host isolates its Session before resume. */
  onRecoveryFailure?(lane: RuntimeLane, error: unknown): Promise<void>;
  traceModel?(
    owner: RuntimeUsageOwner,
    operation?: 'pi.compaction_decision',
  ): Promise<TraceSpan | undefined>;
  assertExecutionAllowed(owner: RuntimeUsageOwner, signal: AbortSignal): Promise<void>;
  resolveTool(
    identity: RuntimeExecutionIdentity,
    ref: RuntimeToolRef,
    signal: AbortSignal,
  ): Promise<RuntimeTool>;
  /** A verified local connection may refresh only its authorized tools between model calls. */
  refreshConnectedTools?(
    identity: RuntimeExecutionIdentity,
    serverId: string,
    signal: AbortSignal,
  ): Promise<Pick<RuntimeConversationConfiguration, 'tools' | 'mcpNamespaces'> | undefined>;
  requestApproval(
    identity: RuntimeExecutionIdentity,
    approval: RuntimeApproval,
    signal: AbortSignal,
  ): Promise<'approve' | 'deny'>;
  hasPendingHostQuestion?(identity: RuntimeExecutionIdentity): boolean;
  validateQuestionAnswer?(
    question: RuntimePendingQuestion['question'],
    answer: AgentUserAnswers,
  ): void;
  admitArtifacts(
    identity: RuntimeExecutionIdentity,
    artifacts: readonly RuntimeArtifact[],
    signal: AbortSignal,
  ): Promise<void>;
  /** Retire the receipt only after an explicit acknowledgement or confirmed owner deletion. */
  recordUsage(owner: RuntimeUsageOwner, report: RuntimeUsageReport): Promise<boolean>;
};

export type RuntimeMcpNamespace = {
  serverId: string;
  name: string;
  description: string;
  instructions?: string;
};

/**
 * Serializable tool contract persisted in durable conversation snapshots and compared
 * before queuing follow-up input behind an active turn.
 */
export type RuntimeDurableToolBlueprint = Pick<
  RuntimeTool,
  | 'ref'
  | 'providerName'
  | 'displayName'
  | 'description'
  | 'inputSchema'
  | 'outputSchema'
  | 'inputPreview'
  | 'executionSettingsKey'
  | 'approval'
  | 'effect'
  | 'failureGroup'
  | 'autoApprovalEligible'
  | 'deferred'
>;

export type RuntimePromptSection = {
  key: string;
  text: string;
  /** Only render the guide alongside an offered tool in this group. */
  whenOffered?: string[];
};

export type RuntimeConversationConfiguration = {
  /** Direct image requests execute as a single unsafe capability, without a language-model request. */
  kind?: 'language' | 'image';
  /** 'raw' omits runtime-owned system sections (date, model identity, web guidance) and managed image labels. */
  promptMode?: 'managed' | 'raw';
  model: RuntimeModel;
  instructions: string;
  /** Host-owned replaceable system sections, seeded once for this configuration. */
  initialInstructions?: readonly RuntimePromptSection[];
  options: RuntimeOptions;
  /** Only standard, single-answer turns may delegate tasks. */
  subagents?: boolean;
  /** Expose subagent meta-tools eagerly (for example when the Session already has subagent history). */
  subagentsEager?: boolean;
  /** The current offered schema/catalog; execution resolves the owning durable run through ports. */
  tools: readonly RuntimeTool[];
  mcpNamespaces?: readonly RuntimeMcpNamespace[];
  compaction?: { enabled?: boolean };
  /** Absent when the Agent may not use the web; the Runtime then never adds a native web tool. */
  webTools?: RuntimeWebTools;
};

export type RuntimeConversationSeed = {
  ownerTaskId?: number;
  lane: RuntimeLane;
  /** Cherry-owned history revision. A different revision must never resume this working copy. */
  revision: number;
  configuration: RuntimeConversationConfiguration;
  history?: {
    history: RuntimeHistoryTurn[];
    contextCheckpoint: RuntimeContextCheckpoint | null;
    referencedFileEntryIds: readonly string[];
  };
};

/** Wall-clock facts of one run. Engine durations are monotonic; approval waits are Host-observed. */
export type RuntimeTurnTiming = {
  startedAt: number;
  completedAt?: number;
  tools: readonly {
    toolCallId: string;
    toolName: string;
    startedAt: number;
    completedAt: number;
  }[];
  approvals?: readonly {
    approvalId: string;
    toolCallId: string;
    toolName?: string;
    startedAt: number;
    completedAt?: number;
  }[];
};

/** Stable presentation IDs survive deduplicated admission, process recovery, and history forks. */
export type RuntimeDurableSubmission = {
  requestId: string;
  turnId: string;
  userMessageId: string;
  assistantMessageId: string;
  createdAt: number;
  input: RuntimeInputPart[];
  /** Request-only guidance for this retry, never part of shared conversation instructions. */
  retryInstructions?: string;
  /** Completed tool prefix imported into a replacement working copy; never execute it again. */
  resume?: RuntimeMessagePart[];
  /** Host retained prior non-empty reply parts that are merged back at display projection. */
  readonly hasRetainedOutput?: boolean;
  /** Original display parts and inference facts. Assistant/model/tool bodies belong to the engine. */
  metadata: { [key: string]: RuntimeJsonValue };
};

export type RuntimeDurableTurn = {
  identity: RuntimeExecutionIdentity;
  userMessageId: string;
  assistantMessageId: string;
  /** Opaque engine history boundaries; callers only pass them back to the same Runtime. */
  inputBoundary: string | null;
  answerBoundary: string | null;
  metadata: { [key: string]: RuntimeJsonValue };
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  parts: RuntimeOutputPart[];
  usage: RuntimeUsage | null;
  /** Size of the latest provider input, distinct from the sum of requests in this turn. */
  contextTokens?: number;
  error: RuntimeError | null;
  createdAt: number;
  updatedAt: number;
  /** Absent when no response has started, such as a queued input. */
  timing?: RuntimeTurnTiming;
  /** A history fork cut at the user input has no synthesized assistant placeholder. */
  hasAssistant: boolean;
  /** A provider attempt failed and the engine is retrying it automatically. */
  isRetrying?: boolean;
  /** Scheduled retry deadline in epoch milliseconds. */
  retryAt?: number;
  /** Repeated process interruptions paused execution; the input is still durable. */
  isPaused?: boolean;
  /** Pre-first-token Auto-model fallback display name currently being tried. */
  switchingModelName?: string | null;
  /** Actual Auto-model candidate that locked/resolved for this turn. */
  resolvedAutoModel?: AgentInferenceSnapshotV1['model'];
};

export function canAnchorCurrentContextCheckpoint(turn: RuntimeDurableTurn): boolean {
  return (
    turn.inputBoundary !== null &&
    (turn.status === 'completed' ||
      turn.status === 'cancelled' ||
      turn.status === 'failed' ||
      turn.status === 'interrupted')
  );
}

/** Current retained model context, distinct from a turn's billed usage or measured input. */
export type RuntimeContextUsage = Readonly<{
  messageId: string;
  tokens: number;
  estimated?: boolean;
  canCompact?: boolean;
}>;

export type RuntimeInputParent = {
  userMessageId: string;
  assistantMessageId: string;
  parentMessageId: string | null;
};

export type RuntimeQueueSelection = { from: string; to: string };

export type RuntimePendingApproval = {
  canRemember?: boolean;
  id: string;
  turnId: string;
  requestId: string;
  toolCallId: string;
  toolRef: RuntimeToolRef;
  providerName: string;
  displayName: string;
  input: RuntimeJsonValue;
  requestedAt: number;
};

export type RuntimePendingQuestion = {
  turnId: string;
  requestId: string;
  toolCallId: string;
  question: AgentUserQuestions;
  requestedAt: number;
};

export type RuntimeConversationSnapshot = {
  activeTurn: RuntimeDurableTurn | null;
  queue: readonly RuntimeDurableTurn[];
  contextStatus?: 'compacting' | 'compaction-failed' | null;
  contextUsage?: RuntimeContextUsage | null;
  pendingApprovals?: readonly RuntimePendingApproval[];
  pendingQuestion?: RuntimePendingQuestion | null;
};

export type RuntimeConversationEvent =
  | { type: 'snapshot'; snapshot: RuntimeConversationSnapshot }
  | { type: 'projection.failed'; error: unknown }
  | { type: 'turn.updated'; turn: RuntimeDurableTurn }
  | {
      type: 'auto.model.updated';
      requestId: string;
      switchingModelName: string | null;
      resolvedModel?: AgentInferenceSnapshotV1['model'];
    }
  | { type: 'context.updated'; status: 'compacting' | 'compaction-failed' | null }
  | { type: 'compaction.committed'; entryId: number }
  | { type: 'context.usage.updated'; usage: RuntimeContextUsage | null }
  | { type: 'queue.updated'; queue: readonly RuntimeDurableTurn[] }
  | { type: 'approvals.updated'; approvals: readonly RuntimePendingApproval[] }
  | { type: 'question.updated'; question: RuntimePendingQuestion | null };

/** Global recovery diagnostics. Only aggregate counts and scheduler reason codes leave the runtime. */
export type RuntimeUnfinishedWork = {
  boundLanes: number;
  unboundConversations: number;
  tasks: {
    total: number;
    blocked: number;
    sleeping: number;
    blockedReasons: readonly string[];
  };
  submissions: { queuedInputs: number; queuedWrites: number; placedInputs: number };
};

/** Persistent execution working copies. Cherry owns the user transcript and its lifecycle. */
export interface DurableAgentRuntime {
  /** Inspect existing storage without opening it, scheduling tasks or resuming work. */
  inspectStorage?(signal: AbortSignal): Promise<'ready' | 'not_initialized' | 'failed'>;
  drainUsage(): Promise<void>;
  /** True when any durable usage receipt still awaits delivery to Cherry. */
  hasPendingUsage?(): Promise<boolean>;
  readonly descriptor: RuntimeDescriptor;
  preflightModel(model: RuntimeModel): Promise<RuntimeModelPreflight>;
  /** Estimate a missing working copy from the same saved context a rebuild imports; no execution. */
  estimateStoredContextUsage(input: {
    model: RuntimeModel;
    instructions: string;
    promptMode?: 'managed' | 'raw';
    history: RuntimeHistoryTurn[];
    contextCheckpoint: RuntimeContextCheckpoint | null;
  }): number;
  /** True when an opaque context checkpoint can rebuild cleanly under the target prompt mode. */
  isContextCheckpointCompatible?(
    checkpoint: RuntimeContextCheckpoint,
    promptMode: 'managed' | 'raw',
  ): boolean;
  /** A split summary also requires this turn to survive after its anchor. */
  contextCheckpointResumeTurnId?(checkpoint: RuntimeContextCheckpoint): string | undefined;
  /** Extract only a known compaction summary. The Host must verify its text-only source path. */
  projectContextSummary?(
    checkpoint: RuntimeContextCheckpoint,
    promptMode: 'managed' | 'raw',
  ): RuntimeContextCheckpoint | null;
  initialize(
    database: RuntimeSqlDatabase,
    ports: RuntimeExecutionPorts,
    signal?: AbortSignal,
  ): Promise<void>;
  /** Enable scheduling only after business identities and capabilities have been reconstructed. */
  resume(): void;
  /** Native task demand, including background compaction; observing does not schedule work. */
  watchWork(listener: (active: boolean) => void): Promise<{
    active: boolean;
    unsubscribe(): Promise<void>;
  }>;
  close(): Promise<void>;
  /** Every bound working copy; a full scan for recovery and maintenance only. */
  sessions(): Promise<readonly { lane: RuntimeLane; revision: number }[]>;
  /** The bound working copies of one Session, by slot. */
  lanes(sessionId: string): Promise<readonly { lane: RuntimeLane; revision: number }[]>;
  hasConversation(lane: RuntimeLane): Promise<boolean>;
  revision(lane: RuntimeLane): Promise<number | undefined>;
  unfinishedLanes(): Promise<readonly RuntimeLane[]>;
  configuration(lane: RuntimeLane): Promise<RuntimeConversationConfiguration>;
  resourceFileEntryIds(lane: RuntimeLane): Promise<readonly string[]>;
  /**
   * Returns the copy's newest history boundary, from which other lanes may fork;
   * undefined while it holds no history.
   */
  ensureConversation(
    seed: RuntimeConversationSeed,
    signal?: AbortSignal,
  ): Promise<string | undefined>;
  /**
   * Natively forks `from.lane` at a boundary it returned into the new lane
   * `seed.lane`, which then continues from there with its own configuration.
   */
  forkConversation(
    seed: Omit<RuntimeConversationSeed, 'history'> & {
      from: { lane: RuntimeLane; boundary: string };
      /** Replaces source grants with the selected prefix and current input's grants. */
      referencedFileEntryIds: readonly string[];
    },
    signal?: AbortSignal,
  ): Promise<void>;
  configure(lane: RuntimeLane, configuration: RuntimeConversationConfiguration): Promise<void>;
  /**
   * Replaces answer text parts anywhere in this copy's history without replaying tools or changing
   * provider affinity. Undefined means this copy cannot represent the edit and Cherry must rebuild
   * it. On success, atomically advances the binding to revision + 1 before Cherry commits the same
   * history revision. A compacted copy returns its refreshed context for its newest answer.
   */
  editReply(
    lane: RuntimeLane,
    input: { messageId: string; revision: number; parts: readonly AgentReplyPartEdit[] },
  ): Promise<
    | {
        contextCheckpoint: {
          assistantMessageId: string;
          checkpoint: RuntimeContextCheckpoint;
        } | null;
      }
    | undefined
  >;
  submit(
    lane: RuntimeLane,
    input: RuntimeDurableSubmission,
  ): Promise<RuntimeDurableTurn & { queueSelection?: RuntimeQueueSelection }>;
  steer(
    lane: RuntimeLane,
    requestId: string,
    /** Runs before publication when admission places this request into a new idle run. */
    onStarting?: (requestId: string) => void,
  ): Promise<{
    status: 'accepted' | 'already-started' | 'not-found';
    selection?: RuntimeQueueSelection;
  }>;
  /** Confirmed predecessors read together from durable metadata, never from a display projection. */
  inputParents(
    lane: RuntimeLane,
    userMessageIds: readonly string[],
  ): Promise<readonly RuntimeInputParent[]>;
  observe(
    lane: RuntimeLane,
    listener: (event: RuntimeConversationEvent) => void,
  ): Promise<{
    snapshot: RuntimeConversationSnapshot;
    unsubscribe(): Promise<void>;
  }>;
  history(
    lane: RuntimeLane,
    query: { limit: number; cursor?: string; requestIds?: readonly string[] },
  ): Promise<{
    turns: readonly RuntimeDurableTurn[];
    nextCursor?: string;
  }>;
  assistantMessageIdForRequest?(lane: RuntimeLane, requestId: string): Promise<string | undefined>;
  message(
    lane: RuntimeLane,
    messageId: string,
    options?: { fullReasoning?: boolean; summaryWhenUnsettled?: boolean },
  ): Promise<{ turn: RuntimeDurableTurn; role: 'user' | 'assistant' } | undefined>;
  exportTurn(
    lane: RuntimeLane,
    requestId: string,
    options?: { currentContext?: boolean; includeUnanswered?: boolean },
  ): Promise<{ contextCheckpoint: RuntimeContextCheckpoint | null }>;
  respondApproval?(
    lane: RuntimeLane,
    approvalId: string,
    decision: 'approve' | 'deny',
    rememberForSession?: boolean,
  ): Promise<boolean>;
  respondQuestion?(
    lane: RuntimeLane,
    toolCallId: string,
    answer: AgentUserAnswers,
    turnId?: string,
  ): Promise<boolean>;
  hasPendingQuestion?(lane: RuntimeLane): Promise<boolean>;
  compactContext(
    lane: RuntimeLane,
    signal: AbortSignal,
  ): Promise<'compacted' | 'unchanged' | 'busy'>;
  stop(lane: RuntimeLane, requestId: string): Promise<void>;
  abort(lane: RuntimeLane): Promise<void>;
  /** Abort and retire the application binding through public APIs. File reclamation is separate. */
  discardConversation(lane: RuntimeLane): Promise<void>;
  withdraw(
    lane: RuntimeLane,
    requestId: string,
  ): Promise<'aborted' | 'already-placed' | 'settled' | 'not-found'>;
  /** Withdraw only proven stranded writes, including those without a bound lane. */
  reconcileStrandedWork?(): Promise<number>;
  /** Read-only diagnostics. The global idleness check remains authoritative. */
  describeUnfinishedWork?(): Promise<RuntimeUnfinishedWork>;
  hasUnfinishedWork(): Promise<boolean>;
}
