import { createContext, type ReactNode, use } from 'react';

import type { AiFailureRecoveryActions } from '@/frontend/components/AiFailure';

type MessageFailureRecoveryResolver = (messageId: string) => AiFailureRecoveryActions | undefined;

/** Lets a chat host expose contextual recovery actions (compact & retry, new chat) on error cards. */
const MessageFailureRecoveryContext = createContext<MessageFailureRecoveryResolver | undefined>(
  undefined,
);

export function MessageFailureRecoveryProvider({
  children,
  getRecovery,
}: {
  children: ReactNode;
  getRecovery?: MessageFailureRecoveryResolver;
}) {
  return (
    <MessageFailureRecoveryContext value={getRecovery}>{children}</MessageFailureRecoveryContext>
  );
}

export function useMessageFailureRecovery() {
  return use(MessageFailureRecoveryContext);
}
