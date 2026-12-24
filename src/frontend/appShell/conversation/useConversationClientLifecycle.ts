import { useEffect } from 'react';

import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';

/** Conversation clients stop observers in the background and release ownership on teardown. */
export function useConversationClientLifecycle(client: {
  pauseObservedSessions(): void;
  resumeObservedSessions(): Promise<void>;
  dispose(): void;
}) {
  useEffect(() => {
    const subscription = observeAppLifecycle({
      onChange: (nextState) => {
        if (nextState === 'background') client.pauseObservedSessions();
        else if (nextState === 'active') void client.resumeObservedSessions();
      },
    });
    if (getAppState() === 'background') client.pauseObservedSessions();
    return () => {
      subscription.remove();
      client.dispose();
    };
  }, [client]);
}
