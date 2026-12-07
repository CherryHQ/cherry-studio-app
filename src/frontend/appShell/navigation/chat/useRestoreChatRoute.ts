import { useQueryClient } from '@tanstack/react-query';
import { useNavigation } from 'expo-router';
import { useEffect } from 'react';

import { queryKeys, usePersistCache, useQuery } from '@/frontend/data';
import { useAgentApiById } from '@/frontend/hooks/agent';

import { isMissingChatAgent, isMissingChatSession, resolveChatRestoreState } from './chatRestore';
import { chatRouteParams } from './chatRoute';

/** Looks up the saved entry and installs a valid chat route on the mounted stack. */
export function useRestoreChatRoute() {
  // Screen-scoped rather than `router.setParams`: the root router drops actions until the stack
  // registers in an effect, which runs after this one when the agents are already cached, as
  // when the account gate opens over a mounted app.
  const navigation = useNavigation<{
    setParams(params: ReturnType<typeof chatRouteParams>): void;
  }>();
  const queryClient = useQueryClient();
  const [lastAgentId] = usePersistCache('chat.last_agent_id');
  const [lastSessionId, setLastSessionId] = usePersistCache('chat.last_session_id');
  const lastSession = useQuery('/agent-sessions/:id', {
    enabled: Boolean(lastSessionId),
    params: { id: lastSessionId ?? '' },
    retry: (failures, error) => failures < 1 && !isMissingChatSession(error),
  });
  const isSessionMissing = Boolean(lastSessionId) && isMissingChatSession(lastSession.error);
  const sessionAgentId = lastSessionId && !isSessionMissing ? lastSession.data?.agentId : undefined;
  const { query: sessionAgent } = useAgentApiById(sessionAgentId, {
    retry: (failures, error) => failures < 1 && !isMissingChatAgent(error),
  });
  const isSessionAgentMissing = Boolean(sessionAgentId) && isMissingChatAgent(sessionAgent.error);
  const needsDraft = !lastSessionId || isSessionMissing || isSessionAgentMissing;
  // Share the detail read with the composer that mounts once the route is resolved.
  const { query: lastAgent } = useAgentApiById(
    needsDraft ? (lastAgentId ?? undefined) : undefined,
    {
      retry: (failures, error) => failures < 1 && !isMissingChatAgent(error),
    },
  );
  const needsFallback = needsDraft && (!lastAgentId || isMissingChatAgent(lastAgent.error));
  const agents = useQuery('/agents', {
    enabled: needsFallback,
    query: { limit: 1 },
  });
  const restoreState = resolveChatRestoreState({
    agents: {
      error: agents.error,
      isLoading: agents.isPending,
      items: agents.data?.items ?? [],
    },
    lastAgent:
      !needsDraft || needsFallback
        ? undefined
        : {
            error: lastAgent.error,
            isLoading: lastAgent.isPending,
            items: lastAgent.data ? [lastAgent.data] : [],
          },
    lastSession:
      !lastSessionId || isSessionMissing
        ? undefined
        : {
            error: lastSession.error,
            isLoading: lastSession.isPending,
            item: lastSession.data,
          },
    sessionAgent: !sessionAgentId
      ? undefined
      : {
          error: sessionAgent.error,
          isLoading: sessionAgent.isPending,
          items: sessionAgent.data ? [sessionAgent.data] : [],
        },
  });

  useEffect(() => {
    if (restoreState.status === 'empty') {
      if (lastSessionId) setLastSessionId(null);
      return;
    }
    if (restoreState.status !== 'ready') {
      return;
    }

    if (restoreState.target.kind === 'draft') {
      if (lastSessionId) setLastSessionId(null);
      const fallbackAgent = agents.data?.items[0];
      if (needsFallback && fallbackAgent && fallbackAgent.id === restoreState.target.agentId) {
        const detailKey = queryKeys.agents.detail(fallbackAgent.id);
        if (queryClient.getQueryData(detailKey) === undefined) {
          queryClient.setQueryData(detailKey, fallbackAgent);
        }
      }
    }
    navigation.setParams(chatRouteParams(restoreState.target));
  }, [
    agents.data?.items,
    lastSessionId,
    navigation,
    needsFallback,
    queryClient,
    restoreState,
    setLastSessionId,
  ]);

  return {
    restoreState,
    retry: () => {
      if (!needsDraft) {
        void (lastSession.error ? lastSession : sessionAgent).refetch();
        return;
      }
      void (needsFallback ? agents : lastAgent).refetch();
    },
  };
}
