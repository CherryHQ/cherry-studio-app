import { useMemo } from 'react';

import {
  type DesktopTaskPipViewModel,
  type MessageListItem,
  useDesktopTaskPipViews,
} from '@/frontend/components/Message';
import { queryKeys, useQuery } from '@/frontend/data';
import { desktopTaskPipTargetKey } from '@/shared/utils/desktopTaskPipModel';

import {
  reconcileChatArtifactsDrawer,
  sortDesktopTaskPipViews,
} from '../utils/sessionDesktopDispatches';

/** Shares the session resources query and live remote subscriptions between the drawer and composer quick bar. */
export function useSessionDesktopTasks(sessionId: string, messages: readonly MessageListItem[]) {
  const { data } = useQuery('/agent-sessions/:sessionId/messages/resources', {
    params: { sessionId },
    queryKey: [...queryKeys.agentSessions.messages(sessionId), 'resources'],
  });
  const { remoteSessions, fileEntryIds, liveKeys, persistedKeys } = useMemo(
    () => reconcileChatArtifactsDrawer(data, messages),
    [data, messages],
  );
  const views = useDesktopTaskPipViews(remoteSessions);
  const sessions = useMemo(() => {
    const sessionsByKey = new Map<string, DesktopTaskPipViewModel>();
    for (const view of views) {
      const key = desktopTaskPipTargetKey(view);
      if (key && !sessionsByKey.has(key)) sessionsByKey.set(key, view);
    }
    return sortDesktopTaskPipViews([...sessionsByKey.values()]);
  }, [views]);

  return {
    fileEntryIds,
    hasPersistedResources: data !== undefined,
    liveKeys,
    persistedKeys,
    remoteSessions,
    sessions,
  };
}
