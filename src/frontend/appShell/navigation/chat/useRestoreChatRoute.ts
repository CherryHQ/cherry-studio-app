import { useQueryClient } from '@tanstack/react-query';
import { useNavigation } from 'expo-router';
import { useEffect } from 'react';

import { queryKeys, usePersistCache, useQuery } from '@/frontend/data';
import { useAgentApiById } from '@/frontend/hooks/agent';

import { isMissingChatAgent, resolveChatRestoreState } from './chatRestore';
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
  // Share the detail read with the composer that mounts once the route is resolved.
  const { query: lastAgent } = useAgentApiById(lastAgentId ?? undefined, {
    retry: (failures, error) => failures < 1 && !isMissingChatAgent(error),
  });
  const needsFallback = !lastAgentId || isMissingChatAgent(lastAgent.error);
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
    lastAgent: needsFallback
      ? undefined
      : {
          error: lastAgent.error,
          isLoading: lastAgent.isPending,
          items: lastAgent.data ? [lastAgent.data] : [],
        },
  });

  useEffect(() => {
    if (restoreState.status !== 'ready') {
      return;
    }

    const fallbackAgent = agents.data?.items[0];
    if (needsFallback && fallbackAgent && fallbackAgent.id === restoreState.target.agentId) {
      const detailKey = queryKeys.agents.detail(fallbackAgent.id);
      if (queryClient.getQueryData(detailKey) === undefined) {
        queryClient.setQueryData(detailKey, fallbackAgent);
      }
    }
    navigation.setParams(chatRouteParams(restoreState.target));
  }, [agents.data?.items, navigation, needsFallback, queryClient, restoreState]);

  return {
    restoreState,
    retry: () => void (needsFallback ? agents : lastAgent).refetch(),
  };
}
