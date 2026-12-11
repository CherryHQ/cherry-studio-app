import { useQueryClient } from '@tanstack/react-query';
import { useNavigation } from 'expo-router';
import { useEffect } from 'react';

import { queryKeys, usePersistCache, useQuery } from '@/frontend/data';
import { useAgentApiById, useAgentSession } from '@/frontend/hooks/agent';

import {
  type ChatRestoreState,
  isMissingChatAgent,
  isMissingChatSession,
  resolveChatRestoreState,
} from './chatRestore';
import { chatRouteParams, type ParsedChatRoute } from './chatRoute';

/** Resolves the mounted route and shares its session detail with the transcript screen. */
export function useRestoreChatRoute(route: ParsedChatRoute) {
  // The root router drops setParams until the stack registers in its own effect.
  const navigation = useNavigation<{
    setParams(params: ReturnType<typeof chatRouteParams>): void;
  }>();
  const queryClient = useQueryClient();
  const [lastAgentId] = usePersistCache('chat.last_agent_id');
  const [interruptedSessionId, setInterruptedSessionId] = usePersistCache(
    'chat.interrupted_session_id',
  );
  const requested = route.status === 'ready' ? route.target : undefined;
  const sessionId =
    requested?.kind === 'draft'
      ? undefined
      : (requested?.sessionId ?? interruptedSessionId ?? undefined);
  const session = useAgentSession(sessionId);
  const missingSessionId = isMissingChatSession(session.error) ? sessionId : undefined;
  const shouldRestore = !requested || Boolean(missingSessionId);
  const rememberedSessionId =
    interruptedSessionId === missingSessionId ? null : interruptedSessionId;
  const needsDraft = shouldRestore && !rememberedSessionId;

  const { query: lastAgent } = useAgentApiById(
    needsDraft ? (lastAgentId ?? undefined) : undefined,
    {
      retry: (failures, error) => failures < 1 && !isMissingChatAgent(error),
    },
  );
  const needsFallback = needsDraft && (!lastAgentId || isMissingChatAgent(lastAgent.error));
  const agents = useQuery('/agents', { enabled: needsFallback, query: { limit: 1 } });
  const restoreState: ChatRestoreState = rememberedSessionId
    ? { status: 'ready', target: { kind: 'session', sessionId: rememberedSessionId } }
    : resolveChatRestoreState({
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
  const restored = restoreState.status === 'ready' ? restoreState.target : undefined;

  useEffect(() => {
    if (missingSessionId) {
      setInterruptedSessionId((current) => (current === missingSessionId ? null : current));
    }
    if (!shouldRestore || !restored) return;

    const fallbackAgent = needsFallback ? agents.data?.items[0] : undefined;
    if (fallbackAgent) {
      const detailKey = queryKeys.agents.detail(fallbackAgent.id);
      if (queryClient.getQueryData(detailKey) === undefined) {
        queryClient.setQueryData(detailKey, fallbackAgent);
      }
    }
    navigation.setParams(chatRouteParams(restored));
  }, [
    agents.data?.items,
    missingSessionId,
    navigation,
    needsFallback,
    queryClient,
    restored,
    setInterruptedSessionId,
    shouldRestore,
  ]);

  // Keep the content mounted while the initial params are installed.
  const target =
    route.status === 'empty' && !missingSessionId
      ? (restored ?? (lastAgentId ? { kind: 'draft' as const, agentId: lastAgentId } : undefined))
      : shouldRestore
        ? undefined
        : requested;
  return {
    target,
    session,
    isRouteCommitted: Boolean(requested) && !missingSessionId,
    restoreState,
    retry: () => void (needsFallback ? agents : lastAgent).refetch(),
  };
}
