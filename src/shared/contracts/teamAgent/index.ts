import type { AgentMessageView, JsonValue } from '../agent';
import type { MessageUsageSummary } from '../messageUsage';

/** A service binding is distinct from a phone data profile and from its sign-in generation. */
export type TeamAgentContext = { bindingId: string; key: string; name?: string };
export type TeamAgentFailure =
  | 'signed-out'
  | 'unavailable'
  | 'not-visible'
  | 'offline'
  | 'unsupported'
  | 'invalid-input'
  | 'busy'
  | 'retired';
export class TeamAgentError extends Error {
  constructor(
    readonly code: TeamAgentFailure,
    readonly status?: number,
  ) {
    super(`Team Agent ${code}`);
    this.name = 'TeamAgentError';
  }
}
export type TeamAgent = {
  id: string;
  name: string;
  description?: string;
  groupName?: string;
  canCreateSession: boolean;
  status?: 'ready' | 'preparing' | 'stopped' | 'failed';
  /** Null means the server has no portrait. */
  portraitKey?: string | null;
  /** Resolved data URL owned by the current in-memory directory. */
  avatarUri?: string;
  maxInputLength?: number;
};
export type TeamSessionRef = { agentId: string; sessionId: string };
export type TeamSessionStatus = 'running' | 'awaiting-approval' | 'awaiting-input' | 'failed';
export const teamDraftKey = (contextKey: string, target: TeamSessionRef) =>
  JSON.stringify([contextKey, JSON.stringify([target.agentId, target.sessionId])]);
export const teamAgentDraftKey = (contextKey: string, agentId: string) =>
  JSON.stringify([contextKey, 'agent', agentId]);

/** After a late confirmation, remove only the restored submission ahead of newer edits. */
export function stripRestoredTeamDraft(current: string, input: string): string {
  const expected = input.trim();
  if (!expected) return current;
  if (current.trim() === expected) return '';
  if (current.startsWith(`${input}\n`)) return current.slice(input.length + 1);
  if (current.startsWith(`${expected}\n`)) return current.slice(expected.length + 1);
  const newline = current.indexOf('\n');
  if (newline >= 0 && current.slice(0, newline).trim() === expected) {
    return current.slice(newline + 1);
  }
  return current;
}

export type TeamSession = TeamSessionRef & {
  title?: string;
  createdAt?: string;
  canDelete: boolean;
  /** True only when session creation already proved the new session can accept a first send. */
  canSendInitial?: boolean;
};
export type TeamRun = {
  id: string;
  state: 'missing' | 'unknown' | 'running' | 'done' | 'cancelled' | 'busy' | 'failed';
};
export type TeamToolContentRef = {
  key: string;
  totalBytes: number;
  encoding: 'text' | 'json';
};
export type TeamMessage = Pick<AgentMessageView, 'id' | 'role' | 'status'> & {
  requestId?: string;
  parts: readonly (
    | Extract<AgentMessageView['parts'][number], { type: 'text' | 'reasoning' }>
    | { type: 'tool'; id: string }
    | {
        type: 'attachment-placeholder';
        id: string;
        kind: 'image' | 'file' | 'artifact';
        name?: string;
      }
  )[];
  createdAt?: string;
  modelName?: string;
  usage?: MessageUsageSummary;
  tools: readonly {
    id: string;
    name: string;
    state: 'input-ready' | 'completed' | 'failed';
    input: JsonValue;
    output?: JsonValue;
    inputRef?: TeamToolContentRef;
    outputRef?: TeamToolContentRef;
  }[];
};
export type TeamChatView = {
  messages: readonly TeamMessage[];
  run: TeamRun | null;
  pending: readonly { id: string; requestId: string; kind: 'approval' | 'clarify'; text: string }[];
  canSend: boolean;
  canStop: boolean;
  canRespond: boolean;
  hasOlderMessages?: boolean;
  readOnlyReason?: 'channel' | 'agent-not-ready' | 'awaiting-response';
};
export type TeamAgentDetail = {
  model?: string;
  skills: readonly { name: string; description: string; disabled: boolean }[];
  mcp: readonly { name: string; enabled: boolean }[];
};
export type TeamSubmission = { requestId: string; input: string };
export type TeamSubmitResult = 'accepted' | 'rejected' | 'unknown';
export type TeamReply = { decision: 'allow' | 'deny' } | { text: string };
export type TeamDirectoryState = {
  context: TeamAgentContext | null;
  phase: 'disabled' | 'loading' | 'ready' | 'error';
  agents: readonly TeamAgent[];
  failure?: TeamAgentFailure;
};
export type TeamConversationState = {
  phase: 'loading' | 'current' | 'error' | 'retired';
  view: TeamChatView | null;
  submitting: boolean;
  loadingOlder?: boolean;
  pendingSubmission?: TeamSubmission;
  unknown?: TeamSubmission;
  accepted?: TeamSubmission;
  failure?: TeamAgentFailure;
};
export interface TeamConversation {
  getState(): TeamConversationState;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
  loadOlder(): Promise<void>;
  readPartContent(ref: TeamToolContentRef, signal: AbortSignal): Promise<string>;
  setActive(active: boolean): void;
  send(input: string, confirmDuplicate?: boolean, requestId?: string): Promise<TeamSubmitResult>;
  stop(): Promise<void>;
  respond(pendingId: string, requestId: string, reply: TeamReply): Promise<void>;
  dispose(): void;
}
/** Credential-free workflow; content, drafts and uncertain submissions are memory-only. */
export interface TeamAgentModule {
  getState(): TeamDirectoryState;
  subscribe(listener: () => void): () => void;
  subscribeSessions(listener: (agentId?: string) => void): () => void;
  getSessionStatus(target: TeamSessionRef): TeamSessionStatus | undefined;
  subscribeSessionStatus(target: TeamSessionRef, listener: () => void): () => void;
  refresh(): Promise<void>;
  listSessions(agentId: string, signal: AbortSignal): Promise<readonly TeamSession[]>;
  createSession(agentId: string): Promise<TeamSession>;
  deleteSession(target: TeamSessionRef): Promise<void>;
  readDetail(agentId: string, signal: AbortSignal): Promise<TeamAgentDetail>;
  readPortrait(agentId: string, signal: AbortSignal): Promise<string | undefined>;
  observe(target: TeamSessionRef): TeamConversation;
  readDraft(key: string): string;
  writeDraft(key: string, text: string): void;
  subscribeDraft?(key: string, listener: () => void): () => void;
}
