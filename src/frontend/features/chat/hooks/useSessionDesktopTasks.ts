import { createContext, createElement, type ReactNode, use, useMemo, useState } from 'react';

import {
  type DesktopTaskPipViewModel,
  type MessageListItem,
  useDesktopTaskPipViews,
} from '@/frontend/components/Message';
import { queryKeys, useQuery } from '@/frontend/data';
import { desktopTaskPipTargetKey } from '@/shared/utils/desktopTaskPipModel';

import {
  areDesktopTaskViewsEqual,
  areStringListsEqual,
  reconcileChatArtifactsDrawer,
  sortDesktopTaskPipViews,
} from '../utils/sessionDesktopDispatches';

export type SessionDesktopTasksSnapshot = {
  fileEntryIds: readonly string[];
  sessions: readonly DesktopTaskPipViewModel[];
};

type SharedSessionDesktopTasks = SessionDesktopTasksSnapshot & {
  sessionId: string;
};

const EMPTY_MESSAGES: readonly MessageListItem[] = [];

const SessionDesktopTasksContext = createContext<SharedSessionDesktopTasks | null>(null);

/** Reads the single shared session-level task snapshot when hosted under `SessionDesktopTasksProvider`. */
export function useSharedSessionDesktopTasks(
  sessionId: string,
): SessionDesktopTasksSnapshot | undefined {
  const shared = use(SessionDesktopTasksContext);
  if (!shared || shared.sessionId !== sessionId) return undefined;
  return shared;
}

/**
 * Queries, reconciles, and observes remote desktop tasks for one chat session. Preserves object
 * identity when streaming text updates leave the extracted files and desktop tasks unchanged.
 */
export function useSessionDesktopTasks(
  sessionId: string,
  messages: readonly MessageListItem[] = EMPTY_MESSAGES,
): SessionDesktopTasksSnapshot {
  const { data } = useQuery('/agent-sessions/:sessionId/messages/resources', {
    params: { sessionId },
    queryKey: [...queryKeys.agentSessions.messages(sessionId), 'resources'],
  });
  const { remoteSessions, fileEntryIds } = useMemo(
    () => reconcileChatArtifactsDrawer(data, messages),
    [data, messages],
  );
  const views = useDesktopTaskPipViews(remoteSessions);
  const rawSessions = useMemo(() => {
    const sessionsByKey = new Map<string, DesktopTaskPipViewModel>();
    for (const view of views) {
      const key = desktopTaskPipTargetKey(view);
      if (key && !sessionsByKey.has(key)) sessionsByKey.set(key, view);
    }
    return sortDesktopTaskPipViews([...sessionsByKey.values()]);
  }, [views]);

  const [stable, setStable] = useState<SessionDesktopTasksSnapshot>(() => ({
    fileEntryIds,
    sessions: rawSessions,
  }));
  const nextFiles = areStringListsEqual(stable.fileEntryIds, fileEntryIds)
    ? stable.fileEntryIds
    : fileEntryIds;
  const nextSessions = areDesktopTaskViewsEqual(stable.sessions, rawSessions)
    ? stable.sessions
    : rawSessions;
  if (nextFiles !== stable.fileEntryIds || nextSessions !== stable.sessions) {
    const next = { fileEntryIds: nextFiles, sessions: nextSessions };
    setStable(next);
    return next;
  }
  return stable;
}

function ActiveSessionDesktopTasksProvider({
  children,
  messages,
  sessionId,
}: {
  children?: ReactNode;
  messages: readonly MessageListItem[];
  sessionId: string;
}) {
  const snapshot = useSessionDesktopTasks(sessionId, messages);
  const value = useMemo<SharedSessionDesktopTasks>(
    () => ({ sessionId, fileEntryIds: snapshot.fileEntryIds, sessions: snapshot.sessions }),
    [sessionId, snapshot],
  );
  return createElement(SessionDesktopTasksContext, { value }, children);
}

/**
 * Owns one shared session desktop-task query and observer set for both `ChatArtifactsDrawer` and
 * `DesktopTaskQuickBar` while keeping their surrounding chat subtree out of task-update re-renders.
 */
export function SessionDesktopTasksProvider({
  children,
  enabled,
  messages = EMPTY_MESSAGES,
  sessionId,
}: {
  children: ReactNode;
  enabled: boolean;
  messages?: readonly MessageListItem[];
  sessionId?: string;
}) {
  if (!enabled || !sessionId) return children;
  return createElement(ActiveSessionDesktopTasksProvider, { messages, sessionId }, children);
}
