import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { AppState } from 'react-native';

import { useSidebarPresence } from '@/frontend/appShell/sidebar';
import { cacheService } from '@/frontend/data/CacheService';
import { useAgentSessionStatus } from '@/frontend/hooks/agent';
import type { AgentTurnView } from '@/shared/contracts/agent';

function isActiveTurnStatus(status: AgentTurnView['status'] | undefined) {
  return (
    status === 'running' ||
    status === 'awaiting-approval' ||
    status === 'awaiting-input' ||
    status === 'cancelling'
  );
}

export function useInterruptedSessionTracker(sessionId: string, isRouteCommitted: boolean) {
  const { status } = useAgentSessionStatus(sessionId);
  const isRunning = isActiveTurnStatus(status);
  const isChatVisible = useSidebarPresence() !== 'open';

  useFocusEffect(
    useCallback(() => {
      if (isRunning) {
        cacheService.setPersist('chat.interrupted_session_id', sessionId);
        return;
      }
      if (!isRouteCommitted || !isChatVisible) return;

      const clearIfCurrent = () => {
        if (cacheService.getPersist('chat.interrupted_session_id') === sessionId) {
          cacheService.setPersist('chat.interrupted_session_id', null);
        }
      };
      if (AppState.currentState === 'active') {
        clearIfCurrent();
      }
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          clearIfCurrent();
        }
      });
      return () => subscription.remove();
    }, [isChatVisible, isRouteCommitted, isRunning, sessionId]),
  );
}
