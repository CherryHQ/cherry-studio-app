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

/**
 * Retains a freshly created Team conversation handle and its draft identity across the
 * Draft → Session route transition, disposing the lease once the route moves elsewhere or unmounts.
 */
export function useTeamDraftHandoff({
  contextKey,
  routeKey,
  targetSessionId,
  hasSession,
}: {
  contextKey: string;
  routeKey: string;
  targetSessionId?: string;
  hasSession: boolean;
}) {
  const [draftGeneration, setDraftGeneration] = useState(0);
  const [handoff, setHandoff] = useState<TeamDraftHandoff | undefined>(undefined);
  const handoffRef = useRef<TeamDraftHandoff | undefined>(undefined);

  const isHandoffActive = Boolean(
    handoff &&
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
    const previous = handoffRef.current;
    if (previous && previous.conversation !== activeHandoff?.conversation) {
      previous.conversation.dispose();
    }
    handoffRef.current = activeHandoff;
  }, [activeHandoff]);

  useEffect(() => {
    return () => {
      handoffRef.current?.conversation.dispose();
      handoffRef.current = undefined;
    };
  }, []);

  const stableKey =
    activeHandoff?.stableKey ??
    (hasSession ? routeKey : JSON.stringify([routeKey, draftGeneration]));

  const beginHandoff = (next: Omit<TeamDraftHandoff, 'matchedRoute'>) => {
    setHandoff({ ...next, matchedRoute: false });
  };

  return {
    activeHandoff,
    stableKey,
    beginHandoff,
  };
}
