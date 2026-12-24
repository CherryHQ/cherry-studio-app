import { v7 as uuidv7 } from 'uuid';

import { queryKeys } from '@/frontend/data';
import type { ApiClient } from '@/shared/data/api/types';

import type { ChatTurnNavigator } from '../components/ChatWorkspace';
import type { useChatQuoteNavigation } from './useChatQuoteNavigation';

export function localChatTurnNavigator(
  api: Pick<ApiClient, 'get'>,
  sessionId: string,
  openTurn: ReturnType<typeof useChatQuoteNavigation>['openTurn'],
): ChatTurnNavigator {
  return {
    scope: `local:${sessionId}`,
    queryKey: [...queryKeys.agentSessions.messages(sessionId), 'turns'],
    async read(_, signal) {
      const turns = await api.get(`/agent-sessions/${sessionId}/messages/turns`, {
        signal,
      });
      return {
        items: turns.items.map((turn) => ({ ...turn, activeNodeId: turns.activeNodeId })),
      };
    },
    async jump({ id: sourceMessageId, activeNodeId }, scrollToMessage) {
      const result = await openTurn(
        { sourceMessageId, requestId: uuidv7() },
        activeNodeId ? { activeNodeId, scrollToMessage } : undefined,
      );
      return result.state;
    },
  };
}
