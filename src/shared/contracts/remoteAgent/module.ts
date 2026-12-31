import type { InteractionResponse } from '../interaction';
import type {
  RemoteAttentionKind,
  RemoteAttentionPage,
  RemoteCatalogSyncResult,
} from './attention';
import type {
  RemoteAgentControlsPatch,
  RemoteAgentDetail,
  RemoteAgentPermissionMode,
  RemoteAgentType,
  RemoteModelDefaultKind,
} from './controls';
import type {
  RemoteFollowupEditInput,
  RemoteFollowupEnqueueInput,
  RemoteFollowupListPage,
} from './followups';
import type { RemoteTaskQueries } from './tasks';
import type {
  RemoteAgentAvatar,
  RemoteAttachment,
  RemoteAttachmentDraftTarget,
  RemoteCommand,
  RemoteDispatchReceipt,
  RemoteModelSummary,
  RemoteModelOption,
  RemoteModelSelection,
  RemoteStartInput,
  RemoteMessageView,
  RemotePage,
  RemoteResource,
  RemoteResourceValue,
  RemoteSessionLivePreview,
  RemoteSessionListOptions,
  RemoteSessionSnapshot,
  RemoteSessionUpdatePatch,
  RemoteSessionView,
  RemoteSessionReadPreview,
  RemoteSourceState,
  RemoteStartOperation,
  RemoteWorkspaceSelection,
} from './views';

export type RemoteHistoryIndexItem = {
  id: string;
  role: RemoteMessageView['role'];
  preview?: string;
  scheduledTask?: { name?: string };
};

/** One retained credential-free scope. Disposing observations never cancels desktop execution. */
export interface RemoteAgentSource {
  readonly scope: string;
  readonly draftScope: string;
  readonly tasks: RemoteTaskQueries;
  getState(): RemoteSourceState;
  subscribeState(listener: () => void): () => void;
  listAgents(
    cursor: string | undefined,
    signal: AbortSignal,
  ): Promise<
    RemotePage<{
      id: string;
      name: string;
      emoji?: string;
      agentType?: RemoteAgentType;
      presetId?: string;
      modelDefaultKind?: RemoteModelDefaultKind;
      permissionMode?: RemoteAgentPermissionMode;
      model?: RemoteModelSummary | null;
      avatar?: RemoteAgentAvatar;
    }>
  >;
  getAgent?(
    agentId: string,
    sessionId: string | undefined,
    signal: AbortSignal,
  ): Promise<RemoteAgentDetail>;
  updateAgentControls?(patch: RemoteAgentControlsPatch): Promise<RemoteAgentDetail>;
  setSessionModel?(
    sessionId: string,
    model: RemoteModelSelection | null,
  ): Promise<RemoteSessionView>;
  setSessionEffort?(input: {
    sessionId: string;
    controlId: string;
    value: string;
    modelId?: string;
  }): Promise<RemoteSessionView>;
  setSessionConfigOption?(input: {
    sessionId: string;
    configId: string;
    value: string | boolean;
    confirmedRisk?: boolean;
  }): Promise<RemoteSessionView>;
  prepareSessionControls?(sessionId: string, signal?: AbortSignal): Promise<RemoteSessionView>;
  peekAvatarUri?(digest: string): string | undefined;
  readAvatar?(digest: string, signal?: AbortSignal): Promise<string | undefined>;
  listModels(
    agentId: string,
    search: string,
    cursor: string | undefined,
    signal: AbortSignal,
  ): Promise<RemotePage<RemoteModelOption>>;
  listWorkspaces(
    agentId: string,
    cursor: string | undefined,
    signal: AbortSignal,
  ): Promise<RemotePage<{ id: string; name: string }> & { systemWorkspace?: boolean }>;
  listSessions(
    agentId: string | undefined,
    cursor: string | undefined,
    signal: AbortSignal,
    options?: RemoteSessionListOptions,
  ): Promise<RemotePage<RemoteSessionView>>;
  updateSession?(patch: RemoteSessionUpdatePatch): Promise<RemoteSessionView>;
  deleteSession?(sessionId: string): Promise<void>;
  restoreSession?(sessionId: string): Promise<void>;
  setSessionWorkspace?(
    sessionId: string,
    workspace: RemoteWorkspaceSelection,
  ): Promise<RemoteSessionView>;
  listAttention?(
    input: { agentId?: string; kinds?: readonly RemoteAttentionKind[]; cursor?: string },
    signal: AbortSignal,
  ): Promise<RemoteAttentionPage>;
  syncCatalog?(
    input: { catalogEpoch?: string; sinceRevision?: string; agentId?: string },
    signal: AbortSignal,
  ): Promise<RemoteCatalogSyncResult>;
  listFollowups?(
    sessionId: string,
    cursor: string | undefined,
    signal: AbortSignal,
  ): Promise<RemoteFollowupListPage>;
  enqueueFollowup?(input: RemoteFollowupEnqueueInput): Promise<void>;
  steerFollowup?(input: {
    sessionId: string;
    followupId: string;
    expectedRevision: string;
    expectedExecutionId: string;
  }): Promise<void>;
  editFollowup?(input: RemoteFollowupEditInput): Promise<void>;
  reorderFollowups?(input: {
    sessionId: string;
    expectedOrder: readonly string[];
    order: readonly string[];
  }): Promise<void>;
  withdrawFollowup?(input: {
    sessionId: string;
    followupId: string;
    expectedRevision?: string;
  }): Promise<void>;
  setFollowupsPaused?(input: {
    sessionId: string;
    paused: boolean;
    expectedQueueRevision?: string;
  }): Promise<void>;
  peekSession(sessionId: string): RemoteSessionReadPreview | undefined;
  subscribeReads(sessionId: string, listener: () => void): () => void;
  readSession(sessionId: string, signal: AbortSignal): Promise<RemoteSessionView>;
  observe(sessionId: string, listener: (value: RemoteSessionSnapshot) => void): () => void;
  history(
    sessionId: string,
    version: string,
    cursor: string | undefined,
    signal: AbortSignal,
  ): Promise<RemotePage<RemoteMessageView>>;
  historyIndex(
    sessionId: string,
    version: string,
    cursor: string | undefined,
    signal: AbortSignal,
    includeTurnPreviews?: boolean,
  ): Promise<RemotePage<RemoteHistoryIndexItem> & { userTurnCount?: number }>;
  readResource(resource: RemoteResource, signal: AbortSignal): Promise<RemoteResourceValue>;
  start(input: RemoteStartInput): Promise<RemoteStartOperation>;
  send(target: string, text: string, attachments?: RemoteAttachment[]): Promise<RemoteCommand>;
  stageAttachments?(
    key: string,
    target: RemoteAttachmentDraftTarget,
    attachments: RemoteAttachment[],
  ): void;
  cancelUpload?(id: string): void;
  cancel(target: string): Promise<RemoteCommand>;
  respond(target: string, response: InteractionResponse): Promise<RemoteCommand>;
  getCommands(): readonly RemoteCommand[];
  getStarts(): readonly RemoteStartOperation[];
  getDispatch(draftId: string, operationId?: string): RemoteDispatchReceipt | undefined;
  subscribeOperations(listener: () => void): () => void;
  /** Forgets a final outcome; pending work stays until the journal settles it. */
  discard(operationId: string): void;
  /** Hands a start's Session to its route: the start is forgotten, an undelivered first send stays. */
  release(startId: string): void;
  dispose(): void;
}
export interface RemoteAgentModule {
  /** Warm one likely desktop, optionally reading its first page of Agent metadata. */
  prewarm(connectionId: string, view: 'agents' | 'sessions', signal: AbortSignal): Promise<void>;
  open(connectionId: string, signal: AbortSignal): Promise<RemoteAgentSource>;
  /** Passive dispatch updates never acquire a source or keep it open. */
  peekDispatch?(
    connectionId: string,
    draftId: string,
    operationId: string,
  ): RemoteDispatchReceipt | undefined;
  subscribeDispatches?(connectionId: string, listener: () => void): () => void;
  peekLiveSession?(connectionId: string, sessionId: string): RemoteSessionLivePreview | undefined;
  subscribeLiveSession?(connectionId: string, sessionId: string, listener: () => void): () => void;
  peekAvatarUri?(digest: string): string | undefined;
  subscribeAvatarUri?(digest: string, listener: () => void): () => void;
  readAvatar?(
    connectionId: string,
    digest: string,
    signal?: AbortSignal,
  ): Promise<string | undefined>;
}
