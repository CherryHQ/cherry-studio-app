import { useEffect, useRef, useState } from 'react';

import type { TeamConversation, TeamSessionRef } from '@/shared/contracts/teamAgent';

export type TeamDraftHandoff = {
  contextKey: string;
  originKey: string;
  stableKey: string;
  sessionId: string;
  session: TeamSessionRef;
  conversation: TeamConversation;
  matchedRoute: boolean;
};

function isPermanentlyRetired(conversation: TeamConversation): boolean {
  const state = conversation.getState();
  return state.phase === 'retired' || (state.phase === 'error' && state.failure === 'not-visible');
}

/**
 * Retains a freshly created Team conversation handle and its draft identity across the
 * Draft → Session route transition, disposing every claimed lease when replaced, retired,
 * invalidated by navigation/visibility changes, or unmounted.
 */
export function useTeamDraftHandoff({
  contextKey,
  routeKey,
  targetSessionId,
  hasSession,
  agentVisible,
}: {
  contextKey: string;
  routeKey: string;
  targetSessionId?: string;
  hasSession: boolean;
  agentVisible: boolean;
}) {
  const [draftGeneration, setDraftGeneration] = useState(0);
  const [handoff, setHandoff] = useState<TeamDraftHandoff | undefined>(undefined);
  const mountedRef = useRef(false);
  const ownedConversationsRef = useRef(new Set<TeamConversation>());

  const isHandoffActive = Boolean(
    handoff &&
    agentVisible &&
    !isPermanentlyRetired(handoff.conversation) &&
    handoff.contextKey === contextKey &&
    (targetSessionId
      ? targetSessionId === handoff.sessionId
      : !handoff.matchedRoute && routeKey === handoff.originKey),
  );
  const activeHandoff = isHandoffActive ? handoff : undefined;

  if (handoff && !isHandoffActive) {
    setHandoff(undefined);
    setDraftGeneration((generation) => generation + 1);
  } else if (
    activeHandoff &&
    targetSessionId === activeHandoff.sessionId &&
    !activeHandoff.matchedRoute
  ) {
    setHandoff({ ...activeHandoff, matchedRoute: true });
  }

  useEffect(() => {
    const owned = ownedConversationsRef.current;
    for (const conversation of [...owned]) {
      if (conversation !== activeHandoff?.conversation) {
        owned.delete(conversation);
        conversation.dispose();
      }
    }
  }, [activeHandoff]);

  useEffect(() => {
    if (!activeHandoff) return;
    const { conversation } = activeHandoff;
    return conversation.subscribe(() => {
      if (isPermanentlyRetired(conversation)) {
        setHandoff((current) => (current?.conversation === conversation ? undefined : current));
      }
    });
  }, [activeHandoff]);

  useEffect(() => {
    mountedRef.current = true;
    const owned = ownedConversationsRef.current;
    return () => {
      mountedRef.current = false;
      for (const conversation of [...owned]) {
        owned.delete(conversation);
        conversation.dispose();
      }
    };
  }, []);

  const stableKey =
    activeHandoff?.stableKey ??
    (hasSession ? routeKey : JSON.stringify([routeKey, draftGeneration]));

  const beginHandoff = (next: Omit<TeamDraftHandoff, 'matchedRoute'>): boolean => {
    if (!mountedRef.current) return false;
    ownedConversationsRef.current.add(next.conversation);
    setHandoff({ ...next, matchedRoute: false });
    return true;
  };

  return {
    activeHandoff,
    stableKey,
    beginHandoff,
  };
}
