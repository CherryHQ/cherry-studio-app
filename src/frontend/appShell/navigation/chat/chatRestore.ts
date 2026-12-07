import { ErrorCode, isDataApiError } from '@/shared/data/api/errors';

import type { ChatTarget } from './chatRoute';

export type ChatRestoreState =
  | { status: 'empty' }
  | { error: Error; status: 'error' }
  | { status: 'loading' }
  | { status: 'ready'; target: ChatTarget };

type AgentReadState = {
  error?: Error;
  isLoading: boolean;
  items: readonly { id: string }[];
};

type SessionReadState = {
  error?: Error;
  isLoading: boolean;
  item?: { agentId: string; id: string };
};

export function isMissingChatAgent(error: unknown): boolean {
  return (
    isDataApiError(error) &&
    error.code === ErrorCode.NOT_FOUND &&
    error.details?.resource === 'Agent'
  );
}

export function isMissingChatSession(error: unknown): boolean {
  return (
    isDataApiError(error) &&
    error.code === ErrorCode.NOT_FOUND &&
    error.details?.resource === 'AgentSession'
  );
}

export function resolveChatRestoreState({
  agents,
  lastAgent,
  lastSession,
  sessionAgent,
}: {
  agents: AgentReadState;
  lastAgent?: AgentReadState;
  lastSession?: SessionReadState;
  sessionAgent?: AgentReadState;
}): ChatRestoreState {
  if (lastSession) {
    if (lastSession.isLoading) {
      return { status: 'loading' };
    }
    if (lastSession.error) {
      if (!isMissingChatSession(lastSession.error)) {
        return { error: lastSession.error, status: 'error' };
      }
    } else if (lastSession.item) {
      if (sessionAgent?.isLoading) {
        return { status: 'loading' };
      }
      if (sessionAgent?.error) {
        if (!isMissingChatAgent(sessionAgent.error)) {
          return { error: sessionAgent.error, status: 'error' };
        }
      } else if (sessionAgent?.items.some((agent) => agent.id === lastSession.item?.agentId)) {
        return {
          status: 'ready',
          target: { kind: 'session', sessionId: lastSession.item.id },
        };
      }
    }
  }

  // A pending or failed preferred lookup takes precedence over a cached fallback.
  const source =
    lastAgent && (lastAgent.isLoading || lastAgent.error || lastAgent.items.length > 0)
      ? lastAgent
      : agents;
  if (source.isLoading) {
    return { status: 'loading' };
  }
  if (source.error) {
    return { error: source.error, status: 'error' };
  }

  const agent = source.items[0];
  return agent
    ? { status: 'ready', target: { agentId: agent.id, kind: 'draft' } }
    : { status: 'empty' };
}
