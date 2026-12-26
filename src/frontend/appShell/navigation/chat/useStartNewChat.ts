import { useQueryClient } from '@tanstack/react-query';
import { useIsFocused, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback, useLayoutEffect, useRef } from 'react';

import { useApiClient } from '@/frontend/data';
import { useAgentSession } from '@/frontend/hooks/agent';
import { AGENTS_MAX_LIMIT } from '@/shared/data/api/schemas/agents';
import type { OffsetPaginationResponse } from '@/shared/data/api/types';
import type { Agent } from '@/shared/data/types/agent';

import { createChatComposerHandoff } from './chatComposerHandoff';
import { type ChatRouteNavigation, type ChatRouteParamsInput, parseChatRoute } from './chatRoute';
import { createNewConversationHref } from './conversationRoute';

const agentsQuery = { limit: AGENTS_MAX_LIMIT };
const agentsQueryKey = ['/agents', agentsQuery] as const;

/** Opens a draft for the current available Agent, then falls back to the first Agent. */
export function useStartNewChat() {
  const navigation = useNavigation<ChatRouteNavigation>();
  const router = useRouter();
  const params = useLocalSearchParams<ChatRouteParamsInput>();
  const route = parseChatRoute(params);
  const target = route.status === 'ready' ? route.target : undefined;
  const routeIdentity =
    target?.kind === 'session'
      ? `session:${target.sessionId}`
      : target?.kind === 'draft'
        ? `draft:${target.agentId}:${target.draftId ?? ''}`
        : route.status;
  const isFocused = useIsFocused();
  const currentSession = useAgentSession(target?.kind === 'session' ? target.sessionId : undefined);
  const currentAgentId = target?.kind === 'draft' ? target.agentId : currentSession.data?.agentId;
  const queryClient = useQueryClient();
  const api = useApiClient();
  const isFocusedRef = useRef(isFocused);
  const routeIdentityRef = useRef(routeIdentity);
  const isMountedRef = useRef(false);
  const requestTokenRef = useRef(0);

  useLayoutEffect(() => {
    isFocusedRef.current = isFocused;
    routeIdentityRef.current = routeIdentity;
  }, [isFocused, routeIdentity]);

  useLayoutEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      requestTokenRef.current += 1;
    };
  }, []);

  return useCallback(async () => {
    const token = ++requestTokenRef.current;
    const initialRouteIdentity = routeIdentityRef.current;
    const cached = queryClient.getQueryData<OffsetPaginationResponse<Agent>>(agentsQueryKey);
    const result =
      cached === undefined
        ? await queryClient
            .fetchQuery({
              queryKey: agentsQueryKey,
              queryFn: () => api.get('/agents', { query: agentsQuery }),
            })
            .catch(() => queryClient.getQueryData<OffsetPaginationResponse<Agent>>(agentsQueryKey))
        : cached;
    if (
      !isMountedRef.current ||
      requestTokenRef.current !== token ||
      !isFocusedRef.current ||
      routeIdentityRef.current !== initialRouteIdentity
    ) {
      return;
    }

    const availableAgents = result?.items ?? [];
    const currentAgent = availableAgents.find((agent) => agent.id === currentAgentId);
    const agentId = currentAgent?.id ?? availableAgents[0]?.id;

    if (!agentId) {
      router.push('/agents');
      return;
    }

    const { params } = createNewConversationHref({ agentId, source: { kind: 'local' } });
    navigation.setParams({
      ...params,
      composerHandoff: createChatComposerHandoff({ attachments: [], draft: '' }),
    });
  }, [api, currentAgentId, navigation, queryClient, router]);
}
