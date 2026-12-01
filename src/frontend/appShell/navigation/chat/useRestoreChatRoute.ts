import { useNavigation } from 'expo-router';
import { useEffect } from 'react';

import { usePersistCache, useQuery } from '@/frontend/data';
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

    navigation.setParams(chatRouteParams(restoreState.target));
  }, [restoreState, navigation]);

  return {
    restoreState,
    retry: () => void (needsFallback ? agents : lastAgent).refetch(),
  };
}
