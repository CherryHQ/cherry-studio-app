import type {
  SubagentTask,
  AgentErrorView,
  AgentEditMessageInput,
  AgentInferenceSnapshotV1,
  AgentMessagePart,
  AgentMessageSibling,
  AgentMessageView,
  AgentReadToolOutputInput,
  AgentSessionView,
} from '@/shared/contracts/agent';
import type { CloudAutoModelStickyChoice } from '@/shared/contracts/cloud';
import type { DesktopDispatchSessionRef } from '@/shared/data/types/desktopDispatchTool';
import type {
  MessageRuntimeStatsInput,
  MessageRuntimeTiming,
  MessageStats,
} from '@/shared/data/types/message';
import type { UniqueModelId } from '@/shared/data/types/model';
import type { SkillActivation } from '@/shared/data/types/skill';

import type { RuntimeContextCheckpoint } from '../runtime';

/** Only successful built-in load receipts and Host-written user selections count. */
export type StoredSkillActivation = { messageId: string; activation: SkillActivation };

export type ContextCheckpointCursor = {
  beforeAssistantMessageId: string;
  promptMode: 'raw' | 'managed';
  rejectedSummaryBoundary?: string;
  /** A verified summary already covers everything before this question. */
  nativeSinceUserMessageId?: string;
};

export type StoredRuntimeContextCheckpoint = {
  assistantMessageId: string;
  checkpoint: unknown;
};

export type StoredRuntimeTurnContext = {
  /** False only when an `afterTurnId` was requested but is not in this Session. */
  anchorFound: boolean;
  /** Model-visible history: full transcript or only rows after the requested turn. */
  history: AgentMessageView[];
  /** Distinguishes a truly empty Session from a checkpoint-trimmed history tail. */
  hasMessages: boolean;
  /** Lightweight authorization projection across the complete transcript. */
  referencedFileEntryIds: string[];
};

export type ReserveSubmissionResult = {
  /** Correlation id shared by the question and every answer reserved for it. */
  turnId: string;
  userMessage: AgentMessageView;
  assistantMessage: AgentMessageView;
  /** Further multi-model answers, in the order they were requested. */
  additionalAssistantMessages: AgentMessageView[];
};

export type ReservedAnswerInput = {
  assistantMessageId: string;
  modelId: AgentInferenceSnapshotV1['model']['uniqueModelId'];
  inferenceSnapshot: AgentInferenceSnapshotV1;
};

export type ReserveSubmissionInput = ReservedAnswerInput & {
  sessionId: string;
  userMessageId: string;
  userParts: AgentMessagePart[];
  /**
   * Message the question continues from: null starts the tree, and omitted
   * continues the Session's selected leaf. The new answer becomes the selected leaf.
   */
  parentMessageId?: string | null;
  /** A new or delegated turn must still have access to its captured workspace at reservation. */
  workspaceFolderId?: string;
  /** Answers by further models, reserved in one multi-model sibling group. */
  additionalReplies?: ReservedAnswerInput[];
};

/** A further answer to an existing question, reserved as its newest sibling. */
export type ReserveAnswerInput = ReservedAnswerInput & {
  sessionId: string;
  userMessageId: string;
};

export type ReserveInitialSubmissionInput = Omit<ReserveSubmissionInput, 'parentMessageId'> & {
  agentId: string;
  sessionModelId?: ReservedAnswerInput['modelId'];
};

export type ReserveInitialSubmissionResult = ReserveSubmissionResult & {
  session: AgentSessionView;
};

export type ReserveRetryInput = Omit<
  ReserveSubmissionInput,
  'parentMessageId' | 'additionalReplies' | 'workspaceFolderId'
> & {
  /** Recorded prefix the replacement execution keeps; empty restarts the answer. */
  assistantParts: AgentMessagePart[];
};

export type ForkSessionInput = {
  sessionId: string;
  /** Inclusive fork point; the copy holds its ancestor chain only. */
  fromMessageId: string;
  /** Overrides the copied source name; the store never composes one itself. */
  name?: string;
};

/** Backend-private identities for copying optional per-message caches after commit. */
export type ForkedMessageCopy = {
  source: Pick<AgentMessageView, 'id' | 'turnId'>;
  target: Pick<AgentMessageView, 'id' | 'turnId'>;
};

/**
 * Distinguishes a missing Session, a fork point that is not in it, and a fork
 * point whose own row has not settled. The last case is refused rather than
 * skipped: silently copying up to the previous message would return a fork the
 * caller never asked for.
 */
export type ForkSessionResult =
  | { status: 'forked'; session: AgentSessionView; messageCopies: ForkedMessageCopy[] }
  | { status: 'session-not-found' }
  | { status: 'message-not-found' }
  | { status: 'fork-point-unsettled' };

export type DeleteTurnInput = {
  sessionId: string;
  turnId: string;
  /** Restricts deletion to this answer's subtree when sibling answers remain. */
  messageId?: string;
};

export type EditMessageInput = AgentEditMessageInput & {
  expectedRevision: number;
  /** Refreshed contexts of compacted copies, each saved on that copy's newest answer. */
  contextCheckpoints: { assistantMessageId: string; checkpoint: RuntimeContextCheckpoint }[];
};

export type EditMessageResult =
  | { status: 'edited'; message: AgentMessageView }
  | { status: 'session-not-found' | 'message-not-found' | 'conflict' };

/**
 * Distinguishes a missing Session, a turn that is not in it, and a turn whose
 * rows have not settled. The last case is refused rather than partially
 * applied: removing a placeholder that a live turn is still writing would
 * leave that turn persisting into a transcript it no longer belongs to.
 */
export type DeleteTurnResult =
  | { status: 'deleted'; deletedMessageIds: string[]; branchDeleted?: true }
  | { status: 'session-not-found' }
  | { status: 'turn-not-found' }
  | { status: 'turn-unsettled' };

export type SaveCompletedMessagePartsInput = {
  sessionId: string;
  messageId: string;
  turnId: string;
  entries: readonly { seq: number; part: AgentMessagePart }[];
  updatedAt: number;
};

export type FinalizeAssistantMessageInput = {
  assistantMessageId: string;
  /** Refuse a late completion from an execution that a retry has replaced. */
  turnId?: string;
  status: 'success' | 'error' | 'cancelled' | 'interrupted';
  parts: AgentMessagePart[];
  /** Runtime fallback counts, used only when no invocation ledger projection exists. */
  usage: Pick<MessageStats, 'inputTokens' | 'outputTokens' | 'totalTokens'> | null;
  /**
   * Terminal diagnostics, including cancellation reasons without an inline
   * data-error part. Not exposed by the transcript view.
   */
  error: AgentErrorView | null;
  /** Saved on a completed assistant row, or atomically on a settled non-success row when opted in. */
  contextCheckpoint: RuntimeContextCheckpoint | null;
  /** Explicitly opt in to persisting `contextCheckpoint` alongside a non-success terminal status. */
  persistNonSuccessCheckpoint?: boolean;
  /** Runtime-owned message statistics; terminal timing is required at this persistence boundary. */
  runtimeStats: MessageRuntimeStatsInput & {
    runtimeTiming: MessageRuntimeTiming & { completedAt: number };
  };
  /** Omit to preserve the session choice, pass null to clear it. */
  autoModelChoice?: CloudAutoModelStickyChoice | null;
  /** When Auto routing resolves to a candidate model, persist the actual winning model. */
  modelId?: UniqueModelId;
  inferenceSnapshot?: AgentInferenceSnapshotV1;
};

export interface SubagentStore {
  parentId(id: string): Promise<string | null>;
  list(parentId: string): Promise<{ id: string; callId: string | null }[]>;
  create(task: SubagentTask): Promise<void>;
  path(parentId: string, through: string): Promise<Set<string>>;
  findStart(
    parentId: string,
    id: string,
    through: string,
  ): Promise<
    | {
        originId: string;
        callId: string;
        fork: boolean;
        readOnly: boolean;
        fileEntryIds: string[];
        primedTools: string[];
        inheritedFileEntryIds?: string[];
        inheritedSkillIds?: string[];
        inheritedWorkflowIds?: string[];
      }
    | undefined
  >;
}

/**
 * Host-owned storage port for Agent Sessions and their message trees
 * (docs/references/agent/agent-persistence.md).
 *
 * History readers take an optional `through` message: the ancestor chain
 * ending there is the history. Omitted, it is the Session's selected leaf;
 * null is an empty history.
 *
 * The store persists messages only. The Turn is a Host projection: live turn
 * state (`running`/`awaiting-approval`/`cancelling`) and pending approvals are
 * process-local Host state by design, and terminal turn facts live on the
 * assistant message row. Multi-record operations are atomic at this boundary,
 * and the only Session creation operation reserves the first message pair with it.
 */
export interface AgentSessionStore {
  readonly subagents?: SubagentStore;
  getSession(sessionId: string): Promise<AgentSessionView | null>;
  getRuntimeRevision(sessionId: string): Promise<number | null>;
  renameSession(sessionId: string, name: string): Promise<AgentSessionView | null>;
  /** Renames only when the current name still matches the caller's auto-name snapshot. */
  autoRenameSession(
    sessionId: string,
    expectedName: string,
    name: string,
  ): Promise<AgentSessionView | null>;
  /** Permanently deletes the Session and cascades its messages. */
  deleteSession(sessionId: string): Promise<boolean>;
  /** Moves an active Session to the 30-day trash and promotes active direct child forks. */
  trashSession(
    sessionId: string,
    expected?: { updatedAt: number; hasForks: boolean },
  ): Promise<boolean>;
  /** Check titles and rename visible top-level sessions in one transaction. */
  renameSessionsForTool(
    changes: readonly { id: string; title: string; expected: string }[],
  ): Promise<AgentSessionView[]>;
  /** Active (non-trashed) Session ids belonging to an Agent. */
  listActiveSessionIdsByAgent(agentId: string): Promise<string[]>;
  /** Assistant rows still `pending`/`streaming`; the Host matches them against engine state. */
  listUnsettledAssistantMessages(): Promise<
    { sessionId: string; assistantMessageId: string; turnId: string | null }[]
  >;

  /** Atomically creates a Session and reserves its first user/assistant message pair. */
  reserveInitialSubmission(
    input: ReserveInitialSubmissionInput,
  ): Promise<ReserveInitialSubmissionResult>;

  /**
   * Atomically reserves the user message below its parent and one assistant
   * placeholder per requested model under a fresh shared turnId before
   * execution starts (protocol invariant 2), and selects the first answer.
   */
  reserveSubmission(input: ReserveSubmissionInput): Promise<ReserveSubmissionResult>;

  /**
   * Every child of `parentId` in creation order, as branch alternatives. The
   * Host attaches them to live message projections so branch switching matches
   * settled transcript reads while the new turn is still running.
   */
  listBranchSiblings(sessionId: string, parentId: string | null): Promise<AgentMessageSibling[]>;

  /** Atomically reserves a sibling answer to an existing question and selects it. */
  reserveAnswer(input: ReserveAnswerInput): Promise<ReserveSubmissionResult>;

  /**
   * Atomically reserves a fresh execution of an existing user/assistant pair,
   * keeping both message ids and their tree position. Rejects unless the
   * assistant row is a settled leaf whose parent is the user row it shares a
   * turn with (agent-protocol.md "Manual answer retry").
   */
  reserveRetry(input: ReserveRetryInput): Promise<ReserveSubmissionResult>;

  /**
   * Selects the branch containing `messageId`: unchanged when it is already on
   * the selected branch, otherwise the newest leaf below it becomes the active
   * node. Null when the Session or message no longer exists.
   */
  selectMessage(sessionId: string, messageId: string): Promise<AgentSessionView | null>;

  /**
   * Atomically creates a Session carrying the ancestor chain of the fork point,
   * the fork point included (agent-protocol.md "Branching"). Unsettled rows
   * are skipped, turn ids are reissued so the copy shares no correlation with
   * its source, the copied anchor is recorded as the Session boundary, and no
   * turn is started: the new Session is idle.
   */
  forkSession(input: ForkSessionInput): Promise<ForkSessionResult>;

  /**
   * Atomically removes one turn's messages from a Session: the question and all
   * of its answers. The unit is the turn, not the message: a replayed
   * transcript pairs every `tool-call` with its `tool-result`, and half a turn
   * cannot be sent to a provider. Later questions below the removed answers move
   * to the removed question's parent, as Desktop's non-cascading delete does.
   * When messageId names one of several answers, only that answer and its
   * descendants are removed; the shared question and sibling answers survive.
   *
   * Any context checkpoint whose summary covers the removed turn is cleared in
   * the same transaction. The summary text is opaque to the store, so a
   * checkpoint anchored at or after the deleted turn is assumed to contain it;
   * dropping the checkpoint costs a full-history rebuild on the next turn and is the
   * only way to keep deleted content out of the model's context.
   */
  deleteTurn(input: DeleteTurnInput): Promise<DeleteTurnResult>;

  /**
   * Atomically edits text parts of a successful answer, drops checkpoints that may retain the old
   * text, saves refreshed copy checkpoints and advances the history revision.
   */
  editMessage(input: EditMessageInput): Promise<EditMessageResult>;

  /**
   * Remove an unexecuted reservation after the Runtime confirms withdrawal. Unlike deleting
   * history, this cannot invalidate the current context or another input's execution.
   */
  discardQueuedTurn(input: DeleteTurnInput): Promise<string[]>;

  /**
   * Reconcile confirmed predecessors; selection moves only by an explicit old-tail compare-and-set.
   * Returns whether any stored parent or session selection changed.
   */
  syncInputParents(
    sessionId: string,
    inputs: readonly {
      userMessageId: string;
      assistantMessageId: string;
      parentMessageId: string | null;
    }[],
    selection?: { from: string; to: string },
  ): Promise<boolean>;

  /** The ancestor chain ending at `through`, oldest first. */
  listMessages(sessionId: string, through?: string | null): Promise<AgentMessageView[]>;

  /** Execution reads stay strict; readers may isolate unrelated invalid parts like transcript pages. */
  getMessage(
    sessionId: string,
    messageId: string,
    options?: { tolerateInvalidParts?: boolean },
  ): Promise<AgentMessageView | null>;

  readToolOutput(lookup: AgentReadToolOutputInput, signal?: AbortSignal): Promise<unknown>;

  /** Full reasoning and sequence positions without loading the rest of the message. */
  readReasoningParts(
    sessionId: string,
    messageId: string,
    signal?: AbortSignal,
  ): Promise<
    { storageId: string; seq: number; part: Extract<AgentMessagePart, { type: 'reasoning' }> }[]
  >;

  /** The question and all its answers, including settled siblings of an active answer. */
  listTurnMessages(sessionId: string, turnId: string): Promise<AgentMessageView[]>;

  /** Managed-file grants on the ancestor chain, without loading message bodies. */
  listReferencedFileEntryIds(
    sessionId: string,
    through?: string | null,
    signal?: AbortSignal,
  ): Promise<string[]>;

  /** Whether any message continues from `messageId`. */
  hasChildren(sessionId: string, messageId: string): Promise<boolean>;

  /**
   * Loads the history tail a working-copy rebuild imports plus history
   * authorization indexes without materializing every message in the Host.
   */
  loadRuntimeTurnContext(
    sessionId: string,
    afterTurnId: string | null,
    through?: string | null,
    options?: {
      includeReferencedFiles?: boolean;
      signal?: AbortSignal;
      replayFromUserMessageId?: string;
      /** A legacy split point must still be on the selected path after the anchor. */
      resumeTurnId?: string;
    },
  ): Promise<StoredRuntimeTurnContext>;

  /** Skill load receipts and explicit selections across the history, oldest first. */
  loadSkillActivations(
    sessionId: string,
    through?: string | null,
  ): Promise<StoredSkillActivation[]>;

  /** Workflow ids from successful load receipts across the history, oldest first. */
  loadWorkflowLoads(sessionId: string, through?: string | null): Promise<string[]>;
  loadDispatchedDesktopSessions(
    sessionId: string,
    through?: string | null,
  ): Promise<DesktopDispatchSessionRef[]>;

  /**
   * Returns the newest assistant row of the history carrying an opaque
   * checkpoint candidate. `excludeAssistantMessageId` skips one answer, so a
   * retry does not resume from a summary of the very answer it is replacing.
   * A cursor moves strictly behind a rejected candidate on the same branch.
   */
  getLatestContextCheckpoint(
    sessionId: string,
    excludeAssistantMessageId?: string,
    through?: string | null,
    signal?: AbortSignal,
    cursor?: ContextCheckpointCursor,
  ): Promise<StoredRuntimeContextCheckpoint | null>;
  /** Only plain conversation text can be summarized across prompt-mode boundaries. */
  hasTextOnlyPrefix(
    sessionId: string,
    firstRetainedUserMessageId: string,
    signal?: AbortSignal,
  ): Promise<boolean>;
  /** Save idle background compaction without replacing the already committed answer or timing. */
  saveContextCheckpoint(
    assistantMessageId: string,
    turnId: string,
    checkpoint: RuntimeContextCheckpoint,
  ): Promise<void>;

  /** Persist completed parts for the matching unsettled execution. */
  saveCompletedMessageParts(input: SaveCompletedMessagePartsInput): Promise<void>;

  /**
   * Atomically settles the assistant message's terminal state before terminal
   * events publish (protocol invariant 5).
   */
  finalizeAssistantMessage(input: FinalizeAssistantMessageInput): Promise<AgentMessageView>;

  getSessionAutoModelChoice?(sessionId: string): Promise<CloudAutoModelStickyChoice | null>;
}
