import { useMemo, useState } from 'react';
import { v7 as uuidv7 } from 'uuid';

import type {
  HistoryPosition,
  HistoryVersion,
  RemoteConversationSession,
} from '@/frontend/appShell/conversation/remote';

import type { ChatTurnNavigator } from '../components/ChatWorkspace';

export function useRemoteChatTurns(
  session: RemoteConversationSession | undefined,
  version: HistoryVersion,
) {
  const [target, setTarget] = useState<{
    session: RemoteConversationSession;
    messageId: string;
    key: string;
    position?: HistoryPosition;
  }>();
  const read = session?.history.readTurns;
  const openAround = session?.history.openAround;
  const scope = session ? JSON.stringify([session.scope, session.ref.sessionId]) : '';
  const navigator = useMemo<ChatTurnNavigator | undefined>(
    () =>
      session && read && openAround
        ? {
            scope,
            queryKey: ['chat-turns', scope, version],
            numbersFromLatest: true,
            read,
            jump: ({ id, position }) =>
              setTarget({ session, messageId: id, position, key: uuidv7() }),
          }
        : undefined,
    [openAround, read, scope, session, version],
  );
  return { navigation: target?.session === session ? target : undefined, navigator };
}
