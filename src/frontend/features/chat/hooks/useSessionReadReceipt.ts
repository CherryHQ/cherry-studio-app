import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

import { useBackgroundTaskNotifications } from '@/frontend/appShell/backgroundActivity';
import { useSidebarPresence } from '@/frontend/appShell/sidebar';
import { useAgentSessionStatus } from '@/frontend/hooks/agent';
import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';

/** Only the visible chat acknowledges completion; an overlaid drawer and background routes do not. */
export function useSessionReadReceipt(sessionId: string) {
  const { markSeen } = useAgentSessionStatus(sessionId);
  // A permanent sidebar sits beside the chat; only the overlay covers it.
  const isChatVisible = useSidebarPresence() !== 'open';
  useBackgroundTaskNotifications({ kind: 'chat', sessionId }, isChatVisible);

  useFocusEffect(
    useCallback(() => {
      if (!isChatVisible) {
        return;
      }
      if (getAppState() === 'active') {
        markSeen();
      }
      const subscription = observeAppLifecycle({ onActive: markSeen });
      return () => subscription.remove();
    }, [isChatVisible, markSeen]),
  );
}
