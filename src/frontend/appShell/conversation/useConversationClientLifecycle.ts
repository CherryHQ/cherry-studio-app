import { useEffect } from 'react';
import { AppState } from 'react-native';

/** Conversation clients stop observers in the background and release ownership on teardown. */
export function useConversationClientLifecycle(client: {
  pauseObservedSessions(): void;
  resumeObservedSessions(): Promise<void>;
  dispose(): void;
}) {
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background') client.pauseObservedSessions();
      else if (nextState === 'active') void client.resumeObservedSessions();
    });
    if (AppState.currentState === 'background') client.pauseObservedSessions();
    return () => {
      subscription.remove();
      client.dispose();
    };
  }, [client]);
}
