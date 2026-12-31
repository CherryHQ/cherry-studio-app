import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import type { RemoteAgentControlsPatch, RemoteAgentDetail } from '@/shared/contracts/remoteAgent';

import type { AgentSummary, Readable } from '../contracts';
import { useConversationSourceState } from '../ConversationSourceBoundary';
import { ConversationReadError } from '../conversationState';
import { buildFallbackRemoteAgentDetail } from './remoteControls';
import { useRemoteConversationSource } from './useRemoteConversationSource';

const emptyBoolean: Readable<boolean> = {
  getSnapshot: () => false,
  subscribe: () => () => {},
};

export function useRemoteAgentDetail(
  agent: AgentSummary | undefined,
  sessionId: string | undefined,
  enabled: boolean,
) {
  const source = useRemoteConversationSource();
  const { availability } = useConversationSourceState();
  const queryClient = useQueryClient();
  const updatingReadable = useMemo(
    () =>
      (agent ? source.catalog.observeAgentControlsUpdating?.(agent.ref) : undefined) ??
      emptyBoolean,
    [agent, source.catalog],
  );
  const isUpdating = useSyncExternalStore(
    updatingReadable.subscribe,
    updatingReadable.getSnapshot,
    updatingReadable.getSnapshot,
  );
  const deferredInvalidationRef = useRef(false);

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
      if (kind !== 'agents') return;
      if (updatingReadable.getSnapshot()) {
        deferredInvalidationRef.current = true;
        return;
      }
      void queryClient.invalidateQueries({ queryKey: agentDetailPrefix });
    });
  }, [agent, agentDetailPrefix, enabled, queryClient, source.catalog, updatingReadable]);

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
      if (
        !agent ||
        !source.catalog.updateAgentControls ||
        !hasConfirmedDetail ||
        availability.state !== 'enabled'
      ) {
        throw new Error('UNSUPPORTED');
      }
      deferredInvalidationRef.current = false;
      // Cancel older in-flight detail reads so a slower read cannot overwrite the saved controls.
      await queryClient.cancelQueries({ queryKey: agentDetailPrefix });
      try {
        const updated = await source.catalog.updateAgentControls(agent.ref, patch);
        deferredInvalidationRef.current = false;
        queryClient.setQueryData(queryKey, updated);
        void queryClient.invalidateQueries({
          queryKey: agentDetailPrefix,
          predicate: (cached) => cached.queryKey[5] !== (sessionId ?? ''),
        });
        return updated;
      } catch (error) {
        if (deferredInvalidationRef.current) {
          deferredInvalidationRef.current = false;
          void queryClient.invalidateQueries({ queryKey: agentDetailPrefix });
        }
        throw error;
      }
    },
    [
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
      hasConfirmedDetail && availability.state === 'enabled' && source.catalog.updateAgentControls,
    ),
    isLoading: supported && query.isLoading && !query.data,
    isError: supported && query.isError,
    isUpdating,
    refetch: query.refetch,
    updateControls,
  };
}
