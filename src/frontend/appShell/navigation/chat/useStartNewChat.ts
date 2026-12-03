import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';

import { useApiClient } from '@/frontend/data';
import { useAgentSession } from '@/frontend/hooks/agent';
import { AGENTS_MAX_LIMIT } from '@/shared/data/api/schemas/agents';
import type { OffsetPaginationResponse } from '@/shared/data/api/types';
import type { Agent } from '@/shared/data/types/agent';

import { createChatComposerHandoff } from './chatComposerHandoff';
import { type ChatRouteParamsInput, chatRouteParams, parseChatRoute } from './chatRoute';

const agentsQuery = { limit: AGENTS_MAX_LIMIT };
const agentsQueryKey = ['/agents', agentsQuery] as const;

/** Opens a draft for the current available Agent, then falls back to the first Agent. */
export function useStartNewChat() {
  const router = useRouter();
  const params = useLocalSearchParams<ChatRouteParamsInput>();
  const route = parseChatRoute(params);
  const target = route.status === 'ready' ? route.target : undefined;
  const currentSession = useAgentSession(target?.kind === 'session' ? target.sessionId : undefined);
  const currentAgentId = target?.kind === 'draft' ? target.agentId : currentSession.data?.agentId;
  const queryClient = useQueryClient();
  const api = useApiClient();

  return useCallback(async () => {
    const result = await queryClient
      .fetchQuery({
        queryKey: agentsQueryKey,
        queryFn: () => api.get('/agents', { query: agentsQuery }),
      })
      .catch(() => queryClient.getQueryData<OffsetPaginationResponse<Agent>>(agentsQueryKey));
    const availableAgents = result?.items ?? [];
    const currentAgent = availableAgents.find((agent) => agent.id === currentAgentId);
    const agentId = currentAgent?.id ?? availableAgents[0]?.id;

    if (!agentId) {
      router.push('/agents');
      return;
    }

    router.setParams(
      chatRouteParams({
        agentId,
        kind: 'draft',
        composerHandoff: createChatComposerHandoff({ attachments: [], draft: '' }),
      }),
    );
  }, [api, currentAgentId, queryClient, router]);
}
