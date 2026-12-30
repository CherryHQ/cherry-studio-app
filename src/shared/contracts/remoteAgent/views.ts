import type { AgentMessagePart, JsonValue } from '@/shared/contracts/agent';
import type { MessageUsageSummary } from '@/shared/contracts/messageUsage';
import type { FileEntryId } from '@/shared/data/types/file';

import type { ExecutionFailure } from '../aiFailure';
import type { InteractionForm, InteractionQuestion } from '../interaction';
import type {
  RemoteEffortCatalog,
  RemoteEffortSelection,
  RemoteModelCapability,
  RemoteModelSource,
  RemoteProviderIconHint,
  RemoteServiceTierCatalog,
  RemoteSessionControls,
} from './controls';
import type { RemoteFollowupSummary } from './followups';

export const REMOTE_AGENT_AVATAR_MEDIA_TYPES = ['image/webp', 'image/png'] as const;
export const REMOTE_AGENT_AVATAR_DIGEST_PATTERN = /^[a-f0-9]{64}$/;
export const REMOTE_AGENT_AVATAR_MAX_BYTES = 45_000;

export type RemoteAgentAvatar = {
  mediaType: (typeof REMOTE_AGENT_AVATAR_MEDIA_TYPES)[number];
  lightDigest: string;
  darkDigest?: string;
};

export type RemoteWorkspaceSelection = { kind: 'registered'; id: string } | { kind: 'system' };
export type RemoteAttachment = { fileEntryId: FileEntryId; name: string; mediaType: string };
export type RemoteAttachmentDraftTarget =
  | { sessionId: string }
  | {
      agentId: string;
      workspace: RemoteWorkspaceSelection;
      model?: RemoteModelSelection;
      effort?: RemoteEffortSelection;
    };
export type RemoteAttachmentDraftView = {
  key: string;
  id: string;
  draftTarget?: Extract<RemoteAttachmentDraftTarget, { agentId: string }>;
  canReviseModel?: boolean;
  sessionId?: string;
  busy?: boolean;
  items: (RemoteAttachment & {
    attachmentId: string;
    sent: number;
    total: number;
    state: 'uploading' | 'verifying' | 'ready' | 'failed';
    error?: string;
  })[];
};
export type RemoteModelSelection = Pick<RemoteModelSummary, 'modelId' | 'providerId'>;
export type RemoteModelOption = RemoteModelSummary & {
  providerName: string;
  effort?: RemoteEffortCatalog;
  serviceTier?: RemoteServiceTierCatalog;
  capabilities?: readonly RemoteModelCapability[];
};
export type RemoteStartInput = {
  draftId: string;
  /** Atomically retire this rejected start when its replacement is admitted. */
  replaceStartId?: string;
  agentId: string;
  model?: RemoteModelSelection;
  effort?: RemoteEffortSelection;
  dispatch?: true;
  title?: string;
  text: string;
  attachments?: RemoteAttachment[];
} & (
  | { workspace: RemoteWorkspaceSelection; workspaceId?: never }
  | { workspaceId: string; workspace?: never }
);
/** Pending work is recovered by the journal; the other states are final desktop outcomes. */
export type RemoteOperationStatus = 'pending' | 'applied' | 'rejected' | 'interrupted';
/** Durable operation views contain product state, never authorization or wire envelopes. */
export type RemoteCommand = Readonly<{
  id: string;
  kind: 'create' | 'send' | 'cancel' | 'respond';
  agentId?: string;
  userMessageId?: string;
  sessionId?: string;
  executionId?: string;
  interactionId?: string;
  text?: string;
  attachments?: RemoteAttachment[];
  status: RemoteOperationStatus;
  error?: string;
  errorMessage?: string;
}>;
export type RemoteStartOperation = Readonly<{
  id: string;
  draftId: string;
  /** Owner of the consumed input. Older journal records may only identify the route. */
  inputDraftId?: string;
  agentId: string;
  model?: RemoteModelSelection;
  workspaceId?: string;
  workspace?: RemoteWorkspaceSelection;
  title?: string;
  text: string;
  attachments?: RemoteAttachment[];
  status: RemoteOperationStatus;
  sessionId?: string;
  executionId?: string;
  error?: string;
  errorMessage?: string;
}>;
export type RemoteDispatchReceipt = Pick<
  RemoteStartOperation,
  'id' | 'draftId' | 'status' | 'sessionId' | 'executionId' | 'error'
>;

export type RemoteSourceState = Readonly<{
  status: 'connecting' | 'ready' | 'offline' | 'suspended' | 'retired';
  reason?: string;
  attachments?: boolean;
  preupload?: boolean;
  sessionModelSelection?: boolean;
  agentControls?: boolean;
  sessionManagement?: boolean;
  attention?: boolean;
  followups?: boolean;
  attachmentDrafts?: readonly RemoteAttachmentDraftView[];
  upload?: { id: string; sent: number; total: number; sessionId?: string; draftId?: string };
}>;
export type RemoteSessionListOptions = {
  search?: string;
  inTrash?: boolean;
};

export type RemoteSessionUpdatePatch = {
  sessionId: string;
  title?: string;
  pinned?: boolean;
  completed?: boolean;
};

export type RemoteSessionLinkedSource = 'scheduled' | 'channel';

export type RemoteSessionView = {
  id: string;
  agentId: string;
  workspaceId: string;
  workspaceKind?: 'registered' | 'system';
  title: string;
  updatedAt: string;
  historyVersion: string;
  pinned?: boolean;
  completedAt?: string | null;
  linkedSource?: RemoteSessionLinkedSource;
  lastActivityAt?: string;
  deletedAt?: string;
  pendingInteractionCount?: number;
  followups?: RemoteFollowupSummary;
  controls?: RemoteSessionControls;
};
export type RemoteResource = string;
export type RemoteMessagePart =
  | {
      id: string;
      kind: 'presentation';
      part: Extract<
        AgentMessagePart,
        {
          type:
            | 'source-url'
            | 'data-compaction-anchor'
            | 'data-scheduled-run-report'
            | 'data-search-suggestions';
        }
      >;
    }
  | {
      id: string;
      kind: 'text' | 'reasoning';
      text: string;
      /** Whether `text` holds the content; otherwise `resource` reads it. */
      complete: boolean;
      /** The part's own generation state, which settles before its message may. */
      state: 'streaming' | 'completed';
      resource?: RemoteResource;
    }
  | {
      id: string;
      kind: 'tool';
      name: string;
      callId: string;
      preview?: string;
      state: 'streaming' | 'input-ready' | 'completed' | 'failed';
      input?: RemoteResource;
      output?: RemoteResource;
    }
  | {
      id: string;
      kind: 'file';
      name: string;
      mediaType?: string;
      byteLength?: string;
      resource: RemoteResource;
    }
  | { id: string; kind: 'data'; name: string; resource: RemoteResource };
export type RemoteModelSummary = {
  modelId: string;
  providerId: string;
  name: string;
  source?: RemoteModelSource;
  iconModelId?: string;
  providerIconHint?: RemoteProviderIconHint;
};
export type RemoteMessageView = {
  model?: RemoteModelSummary;
  usage?: MessageUsageSummary;
  id: string;
  version: string;
  role: 'user' | 'assistant' | 'system';
  parts: readonly RemoteMessagePart[];
  state: 'streaming' | 'success' | 'error' | 'cancelled';
  failure?: ExecutionFailure;
  persistenceFailure?: ExecutionFailure;
};
export type RemoteSessionSnapshot = {
  historyEpoch?: string;
  session: RemoteSessionView;
  current: boolean;
  sendTarget?: string;
  messages: readonly RemoteMessageView[];
  executions: readonly {
    id: string;
    messageId?: string;
    failure?: ExecutionFailure;
    persistenceFailure?: ExecutionFailure;
    durable?: boolean;
    history?: { historyRevision: string; messageRevision: string };
    state:
      | 'running'
      | 'awaiting-approval'
      | 'finalizing'
      | 'completed'
      | 'cancelled'
      | 'failed'
      | 'interrupted';
    cancelTarget?: string;
  }[];
  interactions: readonly {
    id: string;
    executionId?: string;
    title: string;
    kind?: 'decision' | 'question';
    toolName?: string;
    hasForm?: boolean;
    state: 'pending' | 'approved' | 'denied' | 'expired';
    input: RemoteResource;
    respondTarget?: string;
  }[];
};
export type RemoteResourceValue =
  | { kind: 'interaction-form'; form: InteractionForm }
  | { kind: 'question'; questions: readonly InteractionQuestion[] }
  | { kind: 'text'; text: string }
  | { kind: 'json'; value: JsonValue }
  | { kind: 'file'; uri: string; name: string; mediaType?: string; byteLength?: string }
  | { kind: 'metadata'; name: string; mediaType?: string; byteLength?: string };
export type RemotePage<T> = { items: readonly T[]; next?: string };

/** Display values rebound to the current source; never an installed history window. */
export type RemoteSessionReadPreview = {
  epoch?: string;
  session: RemoteSessionView;
  history?: {
    items: RemoteMessageView[];
    version: string;
    readAt: number;
    hasOlderMessages: boolean;
    complete: boolean;
  };
};

/** Passive picture-in-picture preview of a remote Session. Observing it never opens a connection. */
export type RemoteSessionLivePreview = {
  connectionStatus: RemoteSourceState['status'];
  current: boolean;
  sessionTitle?: string;
  executionState?: RemoteSessionSnapshot['executions'][number]['state'] | 'pending-confirm';
  pendingInteraction?: { id: string; title: string; kind: 'decision' | 'question' };
};
