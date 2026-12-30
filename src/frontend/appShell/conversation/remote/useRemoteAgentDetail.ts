import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';

import type { RemoteAgentControlsPatch, RemoteAgentDetail } from '@/shared/contracts/remoteAgent';

import type { AgentSummary } from '../contracts';
import { useConversationSourceState } from '../ConversationSourceBoundary';
import { ConversationReadError } from '../conversationState';
import { buildFallbackRemoteAgentDetail } from './remoteControls';
import { useRemoteConversationSource } from './useRemoteConversationSource';

export function useRemoteAgentDetail(
  agent: AgentSummary | undefined,
  sessionId: string | undefined,
  enabled: boolean,
) {
  const source = useRemoteConversationSource();
  const { availability } = useConversationSourceState();
  const queryClient = useQueryClient();
  const [isUpdating, setIsUpdating] = useState(false);

  const maySupportRemoteDetail = Boolean(
    source.catalog.supportsAgentControls?.() && source.catalog.getAgentDetail,
  );
  const queryKey = useMemo(
    () =>
      [
        'conversation-catalog',
        source.ref,
        source.catalog.cacheScope ?? source.scope,
        'agent-detail',
        agent?.ref ?? '',
        sessionId ?? '',
      ] as const,
    [agent?.ref, sessionId, source.catalog.cacheScope, source.ref, source.scope],
  );

  const query = useQuery<RemoteAgentDetail>({
    queryKey,
    queryFn: ({ signal }) => source.catalog.getAgentDetail!(agent!.ref, sessionId, signal),
    enabled: Boolean(
      enabled && agent && maySupportRemoteDetail && availability.state === 'enabled',
    ),
    retry: false,
    staleTime: 10_000,
  });

  const isUnsupportedError =
    query.error instanceof ConversationReadError &&
    (query.error.failure.code === 'upgrade-required' || query.error.failure.code === 'unsupported');
  const supported = Boolean(maySupportRemoteDetail && !isUnsupportedError);

  const fallbackDetail = useMemo(
    () => (agent ? buildFallbackRemoteAgentDetail(agent) : undefined),
    [agent],
  );

  const hasConfirmedDetail = Boolean(supported && query.data);
  const updateControls = useCallback(
    async (patch: Omit<RemoteAgentControlsPatch, 'agentId'>) => {
      if (!agent || !source.catalog.updateAgentControls || !hasConfirmedDetail) {
        throw new Error('UNSUPPORTED');
      }
      setIsUpdating(true);
      try {
        const updated = await source.catalog.updateAgentControls(agent.ref, patch);
        queryClient.setQueryData(queryKey, updated);
        source.catalog.notifyCatalogChanged?.(['agents']);
        return updated;
      } finally {
        setIsUpdating(false);
      }
    },
    [agent, hasConfirmedDetail, queryClient, queryKey, source.catalog],
  );

  const detail = supported ? (query.data ?? fallbackDetail) : fallbackDetail;

  return {
    detail,
    supported,
    canEdit: Boolean(
      hasConfirmedDetail &&
      availability.state === 'enabled' &&
      source.catalog.updateAgentControls &&
      !isUpdating,
    ),
    isLoading: supported && query.isLoading && !query.data,
    isError: supported && query.isError,
    isUpdating,
    refetch: query.refetch,
    updateControls,
  };
}
