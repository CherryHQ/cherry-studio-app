import type { AgentSubmitMessageInput } from '@/shared/contracts/agent';
import type {
  RemoteAgentControlsPatch,
  RemoteAgentDetail,
  RemoteAgentSource,
  RemoteAttachment,
  RemoteAttachmentDraftView,
  RemoteAttentionKind,
  RemoteAttentionPage,
  RemoteCatalogDomain,
  RemoteCatalogSyncResult,
  RemoteEffortSelection,
  RemoteFollowupListPage,
  RemoteFollowupSummary,
  RemoteModelOption,
  RemoteModelSelection,
  RemoteSessionControls,
  RemoteWorkspaceSelection,
} from '@/shared/contracts/remoteAgent';

import type {
  AgentRef,
  CatalogCursor,
  CatalogPage,
  ConversationAction,
  ConversationCatalog,
  ConversationCitationReader,
  ConversationExecution,
  ConversationFailure,
  ConversationMessage,
  ConversationRef,
  ConversationSnapshot,
  ConversationSource,
  QueryScope,
  Readable,
  TranscriptSnapshot,
  WorkspaceRef,
} from '../contracts';
import type { RemoteTaskCatalogQueries } from './remoteTaskContracts';

/**
 * Desktop-owned conversation contract. Everything here exists because the authoritative state lives
 * on another machine: opened observations, revisioned history windows, uncertain commands, drafts
 * with idempotent starts and deferred content. Local chat never implements it.
 */
type Opaque<Tag extends string> = string & { readonly __tag: Tag };
export type MessageRef = Opaque<'conversation-message'>;
export type ExecutionRef = Opaque<'conversation-execution'>;
export type HistoryVersion = Opaque<'conversation-history-version'>;
export type HistoryCursor = Opaque<'conversation-history-cursor'>;
export type OperationId = Opaque<'conversation-operation'>;
export type DraftId = Opaque<'conversation-draft'>;

export type ConversationInput = Pick<
  AgentSubmitMessageInput,
  'parts' | 'modelId' | 'reasoningEffort' | 'imageGeneration'
> & {
  remoteEffort?: RemoteEffortSelection;
};
export type AttachmentPreparation = {
  draft?: RemoteAttachmentDraftView;
  stage(attachments: RemoteAttachment[], options?: { effort?: RemoteEffortSelection }): void;
  /** A definitive rejection before Session creation leaves the attachments available for revision. */
  reviseModel?(model?: RemoteModelSelection): void;
};
export type InputPolicy = {
  attachments: boolean;
  pluginReferences: boolean;
  modelSelection: boolean;
  textLimit?: { unit: 'utf8-bytes' | 'utf16-units'; value: number };
};
export type Submission = {
  conversation: ConversationRef;
  userMessage?: MessageRef;
  execution?: ExecutionRef;
};
export type PendingRemoteSubmission = {
  id: OperationId;
  userMessageId?: string;
  input: ConversationInput;
};
/**
 * The latest input the desktop did not deliver. A Session or Draft holds at most one; pending work is
 * recovered by the journal and never shown here.
 */
export type UndeliveredMessage = {
  id: OperationId;
  input: ConversationInput;
  state: 'rejected' | 'interrupted';
  failure?: ConversationFailure;
  /** Submits the same input through the owner's current send or start, replacing this message. */
  resend: ConversationAction<void, Submission>;
  resendWithModel?: ConversationAction<RemoteModelSelection | undefined, Submission> & {
    agent: AgentRef;
    defaultOnly: boolean;
  };
  discard(): void;
};
export type RemoteConversationExecution = ConversationExecution & {
  terminal?: { message: ConversationMessage; durable: boolean; historyReady: boolean };
};
export type RemoteFollowupActions = {
  enqueue: ConversationAction<
    ConversationInput & { mode?: 'queue' | 'steer'; expectedExecutionId?: string },
    void
  >;
  steer: ConversationAction<
    { followupId: string; expectedRevision: string; expectedExecutionId: string },
    void
  >;
  reorder: ConversationAction<{ expectedOrder: readonly string[]; order: readonly string[] }, void>;
  withdraw: ConversationAction<{ followupId: string; expectedRevision?: string }, void>;
};

export type RemoteConversationSnapshot = Omit<ConversationSnapshot, 'executions'> & {
  historyVersion: HistoryVersion;
  /** Whether the connected desktop supports remote agent/session control RPCs. */
  agentControls?: boolean;
  controls?: RemoteSessionControls;
  followups?: RemoteFollowupSummary;
  executions: readonly RemoteConversationExecution[];
  actions: {
    inputPolicy: InputPolicy;
    send?: ConversationAction<ConversationInput, Submission>;
    setModel?: ConversationAction<RemoteModelSelection | null, void>;
    setEffort?: ConversationAction<{ controlId: string; value: string; modelId?: string }, void>;
    setConfigOption?: ConversationAction<
      { configId: string; value: string | boolean; confirmedRisk?: boolean },
      void
    >;
    prepareControls?: ConversationAction<void, void>;
    setWorkspace?: ConversationAction<RemoteWorkspaceSelection, void>;
    followups?: RemoteFollowupActions;
  };
  attachmentPreparation?: AttachmentPreparation;
  upload?: { sent: number; total: number; cancel(): void };
  pendingSubmission?: PendingRemoteSubmission;
  undelivered?: UndeliveredMessage;
  /** Latest rejected or interrupted respond operation ID per pending interaction ID. */
  failedInteractionResponses?: Readonly<Record<string, OperationId>>;
};
export type HistoryPage = {
  items: readonly ConversationMessage[];
  older?: HistoryCursor;
  newer?: HistoryCursor;
};
/** Page addresses are revision-scoped. The prefix keeps cursors only. */
export type HistoryPosition = Readonly<{
  revision: HistoryVersion;
  cursor?: string;
  newer?: HistoryPosition;
}>;
export type RemoteTurnPage = {
  items: readonly {
    id: string;
    preview: string;
    scheduledTask?: { name?: string };
    position: HistoryPosition;
  }[];
  next?: HistoryPosition;
  totalCount?: number;
};
export interface HistoryWindow {
  readonly scope: QueryScope;
  readonly version: HistoryVersion;
  readonly initial: HistoryPage;
  read(cursor: HistoryCursor, signal: AbortSignal): Promise<HistoryPage>;
  dispose(): void;
}
export type HistoryPreview = {
  items: readonly ConversationMessage[];
  version: HistoryVersion;
  readAt: number;
  hasOlderMessages: boolean;
  complete: boolean;
};
export interface ConversationHistory {
  readCitations?: ConversationCitationReader;
  peekLatest?: () => HistoryPreview | undefined;
  subscribePreview?: (listener: () => void) => () => void;
  openLatest(signal: AbortSignal): Promise<HistoryWindow>;
  readTurns?: (
    position: HistoryPosition | undefined,
    signal: AbortSignal,
  ) => Promise<RemoteTurnPage>;
  openAround?: (
    message: MessageRef,
    signal: AbortSignal,
    position?: HistoryPosition,
  ) => Promise<HistoryWindow>;
  prepareSelection(messageIds: readonly string[], signal: AbortSignal): Promise<TranscriptSnapshot>;
}
export interface RemoteConversationSession {
  /** Stable desktop binding + Session namespace for phone-owned derived reading aids. */
  readonly readingAidScope: string;
  readonly ref: ConversationRef;
  readonly scope: QueryScope;
  readonly state: Readable<RemoteConversationSnapshot>;
  readonly history: ConversationHistory;
  activate(): () => void;
  refresh(signal: AbortSignal): Promise<void>;
  dispose(): void;
}
export type RemoteDraftHandoff = {
  conversation: ConversationRef;
  inputDraftId?: string;
  agentId: string;
};
export interface ConversationDraft {
  readonly id: DraftId;
  readonly state: Readable<{
    inputPolicy: InputPolicy;
    /** Whether the desktop accepts a model chosen for the Session this draft creates. */
    sessionModelSelection: boolean;
    /** Whether the connected desktop may support agent/session control RPCs (not confirmed unsupported). */
    agentControls?: boolean;
    start: ConversationAction<ConversationInput, Submission>;
    /** The Session this draft's start created; the route hands off to it, then releases the start. */
    created?: RemoteDraftHandoff & { release(): void };
    attachmentPreparation?: AttachmentPreparation;
    upload?: { sent: number; total: number; cancel(): void };
    pendingSubmission?: PendingRemoteSubmission;
    undelivered?: UndeliveredMessage;
  }>;
  dispose(): void;
}
export interface RemoteConversationCatalog extends ConversationCatalog {
  /** Whether the connected desktop may support agent/session controls (degrades on `-32601`). */
  supportsAgentControls?(): boolean;
  /** Whether the connected desktop may support cross-session attention & catalog sync (`#30710`). */
  supportsAttention?(): boolean;
  /** Lists pending interactions and active executions across desktop sessions. */
  listAttention?(
    input: {
      agent?: AgentRef;
      kinds?: readonly RemoteAttentionKind[];
      /** Whether a complete unfiltered first page should immediately reconcile cached row statuses. Defaults to `true`. */
      reconcile?: boolean;
    },
    cursor: CatalogCursor | undefined,
    signal: AbortSignal,
  ): Promise<Omit<RemoteAttentionPage, 'next'> & { next?: CatalogCursor }>;
  /** Reconciles sidebar live session statuses from a complete collected attention item snapshot. */
  reconcileAttentionStatuses?(items: readonly RemoteAttentionPage['items'][number][]): void;
  /** O(1) incremental sync check for desktop catalog revisions and live attention counts. */
  syncCatalog?(
    input: { catalogEpoch?: string; sinceRevision?: string; agent?: AgentRef },
    signal: AbortSignal,
  ): Promise<RemoteCatalogSyncResult>;
  /** Propagates `agent.catalog.sync` changed domains into subscribed catalog queries. */
  notifyCatalogChanged?(domains: readonly RemoteCatalogDomain[]): void;
  /** Updates whether foreground incremental catalog sync is active so session lists can drop fallback polling. */
  setIncrementalSyncActive?(active: boolean): void;
  /** Whether the connected desktop is confirmed to support session lifecycle/organization RPCs (`#30709`). */
  supportsSessionManagement?(): boolean;
  /** Lists queued follow-ups for an active remote Session (`#30711`). */
  listFollowups?(
    sessionId: string,
    cursor: CatalogCursor | undefined,
    signal: AbortSignal,
  ): Promise<Omit<RemoteFollowupListPage, 'next'> & { next?: CatalogCursor }>;
  /** Full read-only Agent profile and Agent-level control catalog (permission mode, default model, etc.). */
  getAgentDetail?(
    agent: AgentRef,
    sessionId: string | undefined,
    signal: AbortSignal,
  ): Promise<RemoteAgentDetail>;
  /** Mutates Agent-level controls on desktop (permission mode, default model, reasoning effort, service tier). */
  updateAgentControls?(
    agent: AgentRef,
    patch: Omit<RemoteAgentControlsPatch, 'agentId'>,
  ): Promise<RemoteAgentDetail>;
  /** Reactive indicator for whether an Agent-level controls update is currently in flight for `agent`. */
  observeAgentControlsUpdating?(agent: AgentRef): Readable<boolean>;
  /** Models the desktop lets this Agent's new Sessions select. */
  listModels(
    agent: AgentRef,
    search: string,
    cursor: CatalogCursor | undefined,
    signal: AbortSignal,
  ): Promise<CatalogPage<RemoteModelOption>>;
  prepareDraft(
    input: {
      agent: AgentRef;
      workspace?: WorkspaceRef;
      model?: RemoteModelSelection;
      draftId: DraftId;
    },
    signal: AbortSignal,
  ): Promise<ConversationDraft>;
}
export interface RemoteConversationSource extends ConversationSource {
  readonly ref: Extract<ConversationSource['ref'], { kind: 'desktop' }>;
  /** Stable identity/grant binding for unsent drafts; independent of Query lifetime. */
  readonly draftScope: string;
  readonly catalog: RemoteConversationCatalog;
  readonly tasks: RemoteTaskCatalogQueries;
  getDispatch: RemoteAgentSource['getDispatch'];
  subscribeDispatches: RemoteAgentSource['subscribeOperations'];
  /** Whether the draft's input already belongs to a start; an undelivered one stays with the draft. */
  hasSubmission(draftId: DraftId): boolean;
  openSession(ref: ConversationRef, signal: AbortSignal): Promise<RemoteConversationSession>;
}
export function isRemoteConversationSource(
  source: ConversationSource,
): source is RemoteConversationSource {
  return source.ref.kind === 'desktop' && 'openSession' in source;
}
