import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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
  const activeScope = `${source.scope}:${agent?.ref ?? ''}`;
  const [updatingState, setUpdatingState] = useState<{ scope: string; count: number }>({
    scope: activeScope,
    count: 0,
  });
  const suppressOwnInvalidationRef = useRef(false);

  const maySupportRemoteDetail = Boolean(
    source.catalog.supportsAgentControls?.() && source.catalog.getAgentDetail,
  );
  const agentDetailPrefix = useMemo(
    () =>
      [
        'conversation-catalog',
        source.ref,
        source.catalog.cacheScope ?? source.scope,
        'agent-detail',
        agent?.ref ?? '',
      ] as const,
    [agent?.ref, source.catalog.cacheScope, source.ref, source.scope],
  );
  const queryKey = useMemo(
    () => [...agentDetailPrefix, sessionId ?? ''] as const,
    [agentDetailPrefix, sessionId],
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

  useEffect(() => {
    if (!enabled || !agent || !source.catalog.subscribe) return;
    return source.catalog.subscribe((kind) => {
      if (kind !== 'agents' || suppressOwnInvalidationRef.current) return;
      void queryClient.invalidateQueries({ queryKey: agentDetailPrefix });
    });
  }, [agent, agentDetailPrefix, enabled, queryClient, source.catalog]);

  const isUnsupportedError =
    query.error instanceof ConversationReadError &&
    (query.error.failure.code === 'upgrade-required' || query.error.failure.code === 'unsupported');
  const supported = Boolean(maySupportRemoteDetail && !isUnsupportedError);

  const fallbackDetail = useMemo(
    () => (agent ? buildFallbackRemoteAgentDetail(agent) : undefined),
    [agent],
  );

  const isUpdating = updatingState.scope === activeScope && updatingState.count > 0;
  const hasConfirmedDetail = Boolean(supported && query.data);
  const updateControls = useCallback(
    async (patch: Omit<RemoteAgentControlsPatch, 'agentId'>) => {
      if (
        !agent ||
        !source.catalog.updateAgentControls ||
        !hasConfirmedDetail ||
        availability.state !== 'enabled'
      ) {
        throw new Error('UNSUPPORTED');
      }
      const targetScope = activeScope;
      setUpdatingState((current) =>
        current.scope === targetScope
          ? { scope: targetScope, count: current.count + 1 }
          : { scope: targetScope, count: 1 },
      );
      suppressOwnInvalidationRef.current = true;
      try {
        const updated = await source.catalog.updateAgentControls(agent.ref, patch);
        queryClient.setQueryData(queryKey, updated);
        void queryClient.invalidateQueries({
          queryKey: agentDetailPrefix,
          predicate: (cached) => cached.queryKey[5] !== (sessionId ?? ''),
        });
        return updated;
      } finally {
        suppressOwnInvalidationRef.current = false;
        setUpdatingState((current) =>
          current.scope === targetScope
            ? { scope: targetScope, count: Math.max(0, current.count - 1) }
            : current,
        );
      }
    },
    [
      activeScope,
      agent,
      agentDetailPrefix,
      availability.state,
      hasConfirmedDetail,
      queryClient,
      queryKey,
      sessionId,
      source.catalog,
    ],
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
