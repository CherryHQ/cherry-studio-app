import { useCallback } from 'react';

import { isReplyingListStatus } from '@/frontend/appShell/conversation';
import { useApiClient, useBackendModule } from '@/frontend/data';
import type { AgentProtocol, AgentSessionStatus } from '@/shared/contracts/agent';
import type { ApiClient } from '@/shared/data/api/types';

export { isReplyingListStatus };

export function isReplyingTurnStatus(
  status: AgentSessionStatus['status'] | null | undefined,
): boolean {
  return (
    status === 'running' ||
    status === 'cancelling' ||
    status === 'awaiting-approval' ||
    status === 'awaiting-input'
  );
}

/**
 * Checks whether any local Agent in `agentIds` currently owns a session with an
 * active reply (running, cancelling, awaiting approval, or awaiting input).
 * Fast-paths synchronously to `false` when no local session is replying.
 */
export function hasReplyingSessionForAgents(
  agent: Pick<AgentProtocol, 'getSessionStatus' | 'getSessionStatusIds'>,
  api: Pick<ApiClient, 'get'>,
  agentIds: readonly string[],
): boolean | Promise<boolean> {
  if (!agentIds.length) return false;
  const replyingSessionIds = agent
    .getSessionStatusIds()
    .filter((id) => isReplyingTurnStatus(agent.getSessionStatus(id)?.status));
  if (!replyingSessionIds.length) return false;
  const targets = new Set(agentIds);
  return Promise.all(
    replyingSessionIds.map((id) => api.get(`/agent-sessions/${id}`).catch(() => null)),
  ).then((sessions) =>
    sessions.some((session) => session !== null && targets.has(session.agentId)),
  );
}

export function useHasReplyingAgentSessions() {
  const agent = useBackendModule('agent');
  const api = useApiClient();
  return useCallback(
    (agentIds: readonly string[]) => hasReplyingSessionForAgents(agent, api, agentIds),
    [agent, api],
  );
}
