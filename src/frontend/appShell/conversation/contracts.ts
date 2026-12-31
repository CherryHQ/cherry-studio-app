import type { CherryIpColorId, CherryIpOutfitId } from '@cherrystudio/cherry-avatar';

import type { MessageListItem, MessageListProps } from '@/frontend/components/Message';
import type { CitationSource } from '@/frontend/utils/messageCitations';
import type {
  AgentMessageView,
  AgentUserQuestions,
  AgentUserAnswers,
  JsonValue,
} from '@/shared/contracts/agent';
import type { ExecutionFailure } from '@/shared/contracts/aiFailure';
import type {
  InteractionForm,
  InteractionResponse,
  InteractionQuestion,
} from '@/shared/contracts/interaction';
import type { RelayAdmissionReason } from '@/shared/contracts/relayAdmission';
import type {
  RemoteAgentAvatar,
  RemoteAgentPermissionMode,
  RemoteAgentType,
  RemoteModelDefaultKind,
  RemoteModelSource,
  RemoteProviderIconHint,
} from '@/shared/contracts/remoteAgent';
import type { UniqueModelId } from '@/shared/data/types/model';

/**
 * Shared consumption contract: what the chat workspace, sidebar and transcript export read from
 * either conversation source. It carries no session lifecycle, history window, resource handle or
 * operation journal; those belong to the source that needs them.
 */
type Opaque<Tag extends string> = string & { readonly __tag: Tag };
export type QueryScope = Opaque<'conversation-scope'>;
export type AgentRef = Opaque<'conversation-agent'>;
export type WorkspaceRef = Opaque<'conversation-workspace'>;
export type CatalogCursor = Opaque<'conversation-catalog-cursor'>;

export type ConversationSourceRef =
  | { kind: 'local' }
  | { kind: 'desktop'; connectionId: string }
  | { kind: 'team'; bindingId: string };
export type ConversationRef = { source: ConversationSourceRef; sessionId: string };
export type Readable<T> = { getSnapshot(): T; subscribe(listener: () => void): () => void };
export type ConversationFailure = {
  code:
    | 'target-unavailable'
    | 'agent-model-required'
    | 'model-unavailable'
    | 'invalid-input'
    | 'conflict'
    | 'not-found'
    | 'not-authorized'
    | 'needs-repair'
    | 'offline'
    | 'version-expired'
    | 'unsupported'
    | 'upgrade-required'
    | 'resource-unavailable'
    | 'idempotency-conflict'
    | 'cancelled'
    | 'retired'
    | 'internal';
  detail?: { code: string; message?: string };
  retry: 'read-again' | 'revise-input' | 'repair-source' | 'none';
};
export type Availability =
  | { state: 'enabled' }
  | {
      state: 'disabled';
      reason:
        | 'offline'
        | 'no-location'
        | RelayAdmissionReason
        | 'discovery-unavailable'
        | 'unreachable'
        | 'suspended'
        | 'disconnected'
        | 'synchronizing'
        | 'busy'
        | 'not-authorized'
        | 'needs-repair'
        | 'model-unavailable'
        | 'workspace-required'
        | 'upgrade-required'
        | 'resource-unavailable'
        | 'retired';
    };
/** Local execution settles in-process; only a desktop command can stay pending or interrupted. */
export type OperationOutcome<T> =
  | { state: 'applied'; value: T }
  | { state: 'pending'; operationId: string }
  /** An operation ID means the rejected input stays recorded for the user to resolve. */
  | { state: 'rejected'; failure: ConversationFailure; operationId?: string }
  | { state: 'interrupted'; operationId: string };
export type ConversationAction<Input, Output> = {
  availability: Availability;
  /** Admission outlives the caller. Reads use AbortSignal; mutations never use route cancellation. */
  execute(input: Input): Promise<OperationOutcome<Output>>;
};
export type ConversationFreshness =
  | { state: 'loading' }
  | { state: 'current' }
  | { state: 'cached'; reason: 'offline' | 'suspended' | 'refreshing' }
  | { state: 'unavailable'; failure: ConversationFailure }
  | { state: 'retired' };
export type ConversationExecution = {
  id: string;
  assistantMessageId?: string;
  failure?: ExecutionFailure;
  persistenceFailure?: ExecutionFailure;
  state:
    | 'running'
    | 'awaiting-approval'
    | 'awaiting-input'
    | 'finalizing'
    | 'completed'
    | 'cancelled'
    | 'failed'
    | 'interrupted';
  cancel?: ConversationAction<void, void>;
};
export type ResourceValue =
  | { kind: 'interaction-form'; form: InteractionForm }
  | { kind: 'user-question'; question: AgentUserQuestions }
  | { kind: 'question'; questions: readonly InteractionQuestion[] }
  | { kind: 'text'; text: string; complete: true }
  | { kind: 'json'; value: JsonValue; complete: true }
  | { kind: 'file'; uri: string; name: string; mediaType?: string; byteLength?: string }
  | { kind: 'metadata'; name: string; mediaType?: string; byteLength?: string };
/** In-process values arrive inline; desktop-owned bytes are read on demand under a stable key. */
export type ResourceRead =
  | { kind: 'inline'; value: ResourceValue }
  | { kind: 'deferred'; key: string; read(signal: AbortSignal): Promise<ResourceValue> };
export type ConversationInteractionResponse =
  | InteractionResponse
  | { kind: 'user-answer'; answer: AgentUserAnswers };
export type ConversationInteraction = {
  execution?: string;
  id: string;
  kind: 'decision' | 'question';
  title: string;
  /** Known tool identity for translated titles and operation-specific approval content. */
  toolName?: string;
  hasForm?: boolean;
  state: 'pending' | 'approved' | 'denied' | 'expired';
  /** Only an active, local, built-in approval can host private connection controls. */
  localServiceSetup?: boolean;
  /** Only local approvals can resolve a saved server name on this device. */
  localMcp?: {
    serverId: string;
    binding?: { agentId: string; state: 'enabled' | 'disabled' | 'removed' };
  };
  /** Only a local approval with a live, backend-issued scope can expose this action. */
  canRemember?: boolean;
  /** Local health tools disclose the receiving model service before approval. */
  healthDataSharing?: { providerId: string | null };
  input: ResourceRead;
  respond?: ConversationAction<ConversationInteractionResponse, void>;
};
/** Pure export values, never a deferred remote resource or an executable tool. */
export type TranscriptMessage = Pick<AgentMessageView, 'id' | 'role' | 'status' | 'stats'> & {
  parts: (
    | AgentMessageView['parts'][number]
    | { type: 'tool-summary'; id: string; displayName: string }
    | { type: 'prepared-file'; id: string; filename: string; mediaType: string; base64?: string }
  )[];
  citationSources?: readonly CitationSource[];
  revision?: string;
  createdAt?: string;
  attachments?: readonly { name: string; mediaType?: string }[];
  /** Display name of the model that produced an assistant message. */
  modelName?: string;
};
export type ConversationImageResult = {
  id: string;
  sessionId: string;
  createdAt: string;
  images: readonly { fileEntryId: string; mediaType: string; name: string }[];
};
export type ConversationMessage = {
  key: string;
  state: AgentMessageView['status'];
  completeness: 'complete' | 'partial';
  display: MessageListItem;
  /** A completed image-model result that may become the composer editing target. */
  imageResult?: ConversationImageResult;
  tools?: readonly {
    key: string;
    title: string;
    state: 'streaming' | 'input-ready' | 'completed' | 'failed';
    input?: ResourceRead;
    output?: ResourceRead;
  }[];
  attachments?: readonly {
    key: string;
    name: string;
    mediaType?: string;
    resource?: ResourceRead;
  }[];
  /** Unsupported actions are absent; temporary unavailability is explicit. */
  actions: {
    /** Opens the reply editor, which commits its own optimistic edit through the Agent protocol. */
    editAnswer?: { availability: Availability };
    retry?: ConversationAction<void, ConversationRef | void> & {
      /** The model the source will reuse from the saved reply, when present. */
      modelId?: UniqueModelId | null;
    };
    /** Adds one more answer to this answer's question, from the chosen model. */
    answerWith?: ConversationAction<{ modelId: UniqueModelId }, void>;
    /** Sends the edited text as a sibling question of this message; the original stays. */
    editQuestion?: ConversationAction<{ text: string }, void>;
    remove?: ConversationAction<void, void>;
    fork?: ConversationAction<{ title?: string }, ConversationRef>;
    /** Shows the branch containing another alternative at this message's branch point. */
    select?: ConversationAction<{ messageId: string }, void>;
  };
};
export type ConversationSnapshot = {
  /** A submission or answer retry is being prepared before its execution is reserved. */
  isSubmitting?: boolean;
  /** Source admission also blocks row actions while queued work waits for execution. */
  isMessageActionBusy?: boolean;
  agentId?: string;
  workspaceId?: string;
  workspaceKind?: 'registered' | 'system';
  title: string;
  freshness: ConversationFreshness;
  liveMessages: readonly ConversationMessage[];
  executions: readonly ConversationExecution[];
  interactions: readonly ConversationInteraction[];
  enteringMessageKey?: string;
  hasHistoryBeforeExecution?: boolean;
};
/** One paginated transcript window as the workspace consumes it; each source owns its hook. */
export type ConversationHistoryView = {
  dataKey: string;
  /** Immutable history revision for source reads, independent of the visible window identity. */
  revision?: string;
  /** Persisted history progress used to retry unresolved citation lookups. */
  citationRetryRevision?: number;
  messages: readonly ConversationMessage[];
  error?: Error;
  isLoadingInitial: boolean;
  isRefreshing: boolean;
  isLoadingOlder: boolean;
  isLoadingNewer: boolean;
  hasNewerMessages: boolean;
  hasOlderMessages: boolean;
  hasUnfetchedOlderMessages?: boolean;
  hiddenUserTurnCount?: number;
  initialScrollTarget?: MessageListProps['initialScrollTarget'];
  loadOlder(): Promise<void>;
  loadNewer(): Promise<void>;
  retry(): Promise<void>;
  returnToLatest?: () => void;
  /** Confirm earlier tool facts without moving the visible history window. */
  readCitations?: ConversationCitationReader;
};
export type ConversationCitationReader = (
  messageId: string,
  ids: readonly string[],
  signal: AbortSignal,
) => Promise<readonly CitationSource[]>;
export type TranscriptAvatar =
  | { kind: 'emoji'; value: string }
  | { kind: 'cherry-ip'; outfit: CherryIpOutfitId; color: CherryIpColorId }
  | { kind: 'image'; base64: string };
export type TranscriptSnapshot = {
  title?: string;
  assistantName?: string;
  assistantAvatar?: TranscriptAvatar;
  messages: readonly TranscriptMessage[];
};
export type CatalogPage<T> = { items: readonly T[]; next?: CatalogCursor };
export type AgentSummary = {
  /** Stable source-local address for navigation; never a grant or capability. */
  id: string;
  ref: AgentRef;
  source?: ConversationSourceRef;
  name: string;
  groupName?: string;
  configuration: 'available' | 'unavailable' | 'unknown';
  agentType?: RemoteAgentType;
  presetId?: string;
  modelDefaultKind?: RemoteModelDefaultKind;
  permissionMode?: RemoteAgentPermissionMode;
  modelName?: string | null;
  modelIdentity?: { providerId: string; modelId: string };
  modelSource?: RemoteModelSource;
  modelIconId?: string;
  modelProviderIconHint?: RemoteProviderIconHint;
  emoji?: string;
  avatar?: string | null;
  avatarUri?: string | null;
  remoteAvatar?: RemoteAgentAvatar;
  /** Delivered by the enterprise server; only local Agents can be managed. */
  isManaged?: boolean;
};
export type WorkspaceSummary =
  | { ref: WorkspaceRef; id: string; name: string; kind?: 'registered' }
  | { ref: WorkspaceRef; kind: 'system'; id?: never; name?: never };
export type ConversationSummary = {
  ref: ConversationRef;
  agentId?: string;
  title: string;
  updatedAt?: string;
  createdAt?: string;
  forkedFromSessionId?: string | null;
  hasChildren?: boolean;
  pinned?: boolean;
  completedAt?: string | null;
  lastActivityAt?: string;
  pendingInteractionCount?: number;
};
export type ConversationListStatus =
  | 'running'
  | 'awaiting-approval'
  | 'awaiting-input'
  | 'failed'
  | 'unread';

// Decisions the user must resolve take precedence over progress and terminal outcomes.
const CONVERSATION_LIST_STATUS_PRIORITY: Record<ConversationListStatus, number> = {
  'awaiting-approval': 0,
  'awaiting-input': 1,
  running: 2,
  failed: 3,
  unread: 4,
};

export function higherConversationListStatus(
  left?: ConversationListStatus,
  right?: ConversationListStatus,
): ConversationListStatus | undefined {
  if (!left) return right;
  if (!right) return left;
  return CONVERSATION_LIST_STATUS_PRIORITY[left] <= CONVERSATION_LIST_STATUS_PRIORITY[right]
    ? left
    : right;
}

export function isReplyingListStatus(status: ConversationListStatus | null | undefined): boolean {
  return status === 'running' || status === 'awaiting-approval' || status === 'awaiting-input';
}
/** Lightweight list metadata/actions. Does not open a transcript observation. */
export type ConversationPreview = {
  status?: Readable<ConversationListStatus | undefined>;
  rename?: ConversationAction<{ title: string }, void>;
  remove?: ConversationAction<void, void>;
  pin?: ConversationAction<{ pinned: boolean }, void>;
  setCompleted?: ConversationAction<{ completed: boolean }, void>;
};
export interface ConversationCatalog {
  /** Stable metadata namespace; excludes runtime resources, workspace choices and actions. */
  readonly cacheScope?: QueryScope;
  /** Reactive indicator for whether this source supports `listSessions({ search })` queries. */
  readonly searchSupported?: Readable<boolean>;
  /** Reactive revision that increments whenever `previewSession()` row action availability or permissions change. */
  readonly sessionActionsRevision?: Readable<number>;
  /** Reactive indicator for whether an incremental catalog sync driver is actively keeping lists fresh. */
  readonly incrementalSyncActive?: Readable<boolean>;
  subscribe?(listener: (kind: 'agents' | 'sessions', agent?: AgentRef) => void): () => void;
  peekAgentAvatarUri?(digest: string): string | undefined;
  readAgentAvatar?(digest: string, signal: AbortSignal): Promise<string | undefined>;
  /** Local-only full-history data export, independent of mounted chat windows. */
  readTranscript?(ref: ConversationRef, signal: AbortSignal): Promise<TranscriptSnapshot>;
  previewSession?(
    ref: ConversationRef,
    options?: { includeDescendants?: boolean },
  ): ConversationPreview;
  previewAgent?(ref: AgentRef): Readable<ConversationListStatus | undefined>;
  listSessionChildren?(
    parent: ConversationRef,
    cursor: CatalogCursor | undefined,
    signal: AbortSignal,
  ): Promise<CatalogPage<ConversationSummary>>;
  readSessionPath?(ref: ConversationRef, signal: AbortSignal): Promise<ConversationSummary[]>;
  listAgents(
    cursor: CatalogCursor | undefined,
    signal: AbortSignal,
  ): Promise<CatalogPage<AgentSummary>>;
  listSessions(
    filter: { agent?: AgentRef; includeBranches?: boolean; search?: string },
    cursor: CatalogCursor | undefined,
    signal: AbortSignal,
  ): Promise<CatalogPage<ConversationSummary>>;
  listWorkspaces?: (
    agent: AgentRef,
    cursor: CatalogCursor | undefined,
    signal: AbortSignal,
  ) => Promise<CatalogPage<WorkspaceSummary>>;
}
/** A catalog owner for the sidebar and Agent picker. Session observation is source-specific. */
export interface ConversationSource {
  readonly ref: ConversationSourceRef;
  readonly scope: QueryScope;
  readonly state: Readable<{ availability: Availability }>;
  readonly catalog: ConversationCatalog;
  dispose(): void;
}
