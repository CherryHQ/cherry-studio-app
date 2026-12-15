/**
 * The Agent Protocol interface implemented by the Mobile Agent Host and
 * consumed by the Agent Client, plus the process-local error wrapper.
 */

import type { AgentEvent, AgentSessionObservation } from './events';
import type {
  AgentCreateSessionInput,
  AgentRecordExternalContextInput,
  AgentDeleteTurnInput,
  AgentEditUserMessageInput,
  AgentEditMessageInput,
  AgentForkSessionInput,
  AgentRetryMessageInput,
  AgentReadReasoningInput,
  AgentReadToolOutputInput,
  AgentSelectMessageInput,
  AgentStartSessionInput,
  AgentSubmitMessageInput,
} from './inputs';
import type { AgentRespondQuestionInput } from './userQuestion';
import type {
  AgentErrorView,
  AgentMessageView,
  AgentReasoningDetail,
  AgentSessionStatus,
  AgentSessionView,
  AgentToolOutputDetail,
} from './views';

/**
 * Protocol operation failure. The `view` is the JSON-safe protocol value; the
 * Error wrapper is process-local transport, like subscription callbacks.
 */
export class AgentProtocolError extends Error {
  constructor(readonly view: AgentErrorView) {
    super(view.message);
    this.name = 'AgentProtocolError';
  }
}

export interface AgentProtocol {
  readonly subagents?: import('./subagents').SubagentProtocol;
  /** Whether the host can admit a submission, including by reopening a suspended generation. */
  isAccepting(): boolean;
  subscribeAccepting(listener: () => void): () => void;

  /** Read one full reasoning phase on demand, from the active runtime or saved transcript. */
  readReasoning(input: AgentReadReasoningInput): Promise<AgentReasoningDetail>;
  readToolOutput(input: AgentReadToolOutputInput): Promise<AgentToolOutputDetail>;
  /** Edits a successful answer while idle, including its future model context. */
  editMessage(input: AgentEditMessageInput): Promise<AgentMessageView>;
  /** Stable, immutable snapshot; null until this generation runs a turn in the Session. */
  getSessionStatus(sessionId: string): AgentSessionStatus | null;
  /** Status-only observation: does not load or subscribe to the transcript. */
  subscribeSessionStatus(sessionId: string, listener: () => void): () => void;
  /** Sessions with a status in this generation; used for collapsed catalog groups. */
  getSessionStatusIds(): readonly string[];
  subscribeSessionStatuses(listener: () => void): () => void;

  /** Bytes held by disposable execution copies; transcripts and attachments are excluded. */
  getWorkingStorageSize(): Promise<number>;
  /**
   * Removes every execution copy, including those of deleted Sessions and replaced answers.
   * Rejects with `BackupError('busy')` while any work runs; a Session continued afterwards
   * rebuilds its copy from the transcript.
   */
  clearWorkingStorage(): Promise<void>;

  renameSession(input: { sessionId: string; name: string }): Promise<AgentSessionView>;
  deleteSession(input: { sessionId: string }): Promise<void>;

  /** Creates an empty local Session for a voice call before any transcript or task exists. */
  createSession(input: AgentCreateSessionInput): Promise<AgentSessionView>;

  /** Appends settled reference context to the selected branch without submitting a turn. */
  recordExternalContext(input: AgentRecordExternalContextInput): Promise<AgentMessageView>;

  /** Creates the durable Session when its first text submission is admitted. */
  startSession(input: AgentStartSessionInput): Promise<AgentSessionView>;

  /**
   * Copies the transcript up to and including `fromMessageId` into a new idle
   * Session. Turns and approvals are not copied, so the fork opens a new future
   * without claiming to undo the side effects recorded in its history.
   */
  forkSession(input: AgentForkSessionInput): Promise<AgentSessionView>;

  /**
   * Removes one settled turn from the transcript and clears any context
   * checkpoint that may have summarized it. The turn's side effects are not
   * undone: this erases the record, not what the record describes.
   * Naming an answer with siblings removes only that answer's subtree.
   */
  deleteTurn(input: AgentDeleteTurnInput): Promise<void>;

  /**
   * Regenerating a settled answer adds a sibling answer to the same question and
   * selects it; a failed latest answer is retried in place. The original answer
   * stays in the tree.
   */
  retryMessage(input: AgentRetryMessageInput): Promise<AgentSessionView | void>;

  /** Compacts the current copy of the selected answer of an idle local Session. */
  compactContext(
    input: AgentSelectMessageInput,
  ): Promise<'compacted' | 'unchanged' | 'unavailable'>;

  /**
   * Editing a settled question sends a new sibling question under the same
   * parent through the shared submission path: the edited text is the payload,
   * and the composer's current model, reasoning, and other send settings define
   * the new answer or answers. The original question and its answers stay in
   * the tree as an unselected branch, and the history continues from the edited
   * message. Editing rejects a busy Session rather than entering the
   * normal-send queue.
   */
  editUserMessage(input: AgentEditUserMessageInput): Promise<void>;

  /**
   * Selects the branch containing `messageId`. Unless it is already on the
   * selected branch, the Session's selected leaf moves to the newest leaf below
   * it. Switching never calls a model or stops work running on another branch.
   */
  selectMessage(input: AgentSelectMessageInput): Promise<AgentSessionView>;

  submitMessage(
    input: AgentSubmitMessageInput,
  ): Promise<{ turnId: string; userMessageId: string; assistantMessageId: string }>;

  cancelTurn(input: { sessionId: string; turnId: string; messageId?: string }): Promise<void>;

  /** Withdraw only waiting input; never abort a run that won the admission race. */
  cancelQueuedInput(input: {
    sessionId: string;
    turnId: string;
  }): Promise<'withdrawn' | 'already-started' | 'not-found'>;

  /** Promote a waiting input without interrupting tools or duplicating its message identities. */
  steerQueuedInput(input: {
    sessionId: string;
    turnId: string;
  }): Promise<'accepted' | 'already-started' | 'not-found'>;

  /**
   * Abandons a submission, retry, or Draft start that has not reserved its turn
   * yet; the pending call rejects with `CANCELLED`. A reserved turn is
   * cancelled through `cancelTurn`. Idempotent.
   */
  cancelSubmission(input: { sessionId: string }): Promise<void>;

  respondQuestion(input: AgentRespondQuestionInput): Promise<void>;

  respondApproval(input: {
    sessionId: string;
    turnId: string;
    approvalId: string;
    decision: 'approve' | 'deny';
  }): Promise<void>;

  observeSession(
    sessionId: string,
    listener: (event: AgentEvent) => void,
  ): Promise<AgentSessionObservation>;
}
