import type {
  TeamAgent,
  TeamAgentContext,
  TeamAgentDetail,
  TeamChatView,
  TeamReply,
  TeamSession,
  TeamSessionRef,
  TeamSubmission,
  TeamSubmitResult,
  TeamToolContentRef,
} from '@/shared/contracts/teamAgent';

/** One immutable authenticated service context; adapters own protocol and recovery semantics. */
export interface TeamAgentConnection {
  readonly context: TeamAgentContext;
  listAgents(signal: AbortSignal): Promise<readonly TeamAgent[]>;
  listSessions(agentId: string, signal: AbortSignal): Promise<readonly TeamSession[]>;
  createSession(agentId: string, signal: AbortSignal): Promise<TeamSession>;
  deleteSession(target: TeamSessionRef, signal: AbortSignal): Promise<void>;
  releaseSession?(target: TeamSessionRef): void;
  readDetail(agentId: string, signal: AbortSignal): Promise<TeamAgentDetail>;
  readPortrait(agentId: string, signal: AbortSignal): Promise<string | undefined>;
  readView(target: TeamSessionRef, signal: AbortSignal): Promise<TeamChatView>;
  loadOlder?(target: TeamSessionRef, signal: AbortSignal): Promise<TeamChatView | null>;
  readPartContent?(
    target: TeamSessionRef,
    ref: TeamToolContentRef,
    signal: AbortSignal,
  ): Promise<string>;
  /** True only when the server confirmed delivery of the final stream event. */
  watch(
    target: TeamSessionRef,
    signal: AbortSignal,
    snapshot: (view: TeamChatView) => void,
  ): Promise<boolean>;
  submit(
    target: TeamSessionRef,
    input: TeamSubmission,
    signal: AbortSignal,
  ): Promise<TeamSubmitResult>;
  stop(target: TeamSessionRef, runId: string, signal: AbortSignal): Promise<void>;
  respond(
    target: TeamSessionRef,
    pendingId: string,
    requestId: string,
    reply: TeamReply,
    signal: AbortSignal,
  ): Promise<void>;
}
export interface TeamAgentAdapter {
  current(): TeamAgentConnection | null;
  subscribe(listener: () => void): () => void;
}
