import { useEffect } from 'react';

/** Retires live message projections only after their persisted copies have arrived. */
export function usePersistedConversationReconciliation<TMessage>(
  client: {
    reconcilePersistedMessages(sessionId: string, messages: readonly TMessage[]): void;
  },
  sessionId: string | undefined,
  history: readonly TMessage[],
  reconciliationSignal: unknown,
) {
  useEffect(() => {
    if (sessionId) client.reconcilePersistedMessages(sessionId, history);
  }, [client, history, reconciliationSignal, sessionId]);
}
