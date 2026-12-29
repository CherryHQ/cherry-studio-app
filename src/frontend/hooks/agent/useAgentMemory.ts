import {
  useMutation as useTanstackMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';

import { queryKeys, useBackendModule } from '@/frontend/data';
import type {
  AgentMemoryEntry,
  CreateAgentMemoryEntryInput,
  UpdateAgentMemoryEntryInput,
} from '@/shared/contracts/agentMemory';

const EMPTY_ENTRIES: readonly AgentMemoryEntry[] = Object.freeze([]);

function useAgentMemorySubscription(agentId: string | undefined) {
  const queryClient = useQueryClient();
  const agentMemory = useBackendModule('agentMemory');

  useEffect(() => {
    if (!agentId) return;
    return agentMemory.subscribe((changedAgentId) => {
      if (changedAgentId === agentId) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.agents.memory(agentId) });
      }
    });
  }, [agentId, agentMemory, queryClient]);
}

export function useAgentMemorySummary(agentId: string | undefined) {
  const agentMemory = useBackendModule('agentMemory');
  useAgentMemorySubscription(agentId);

  const query = useQuery({
    enabled: Boolean(agentId),
    queryFn: () => agentMemory.getSummary(agentId!),
    queryKey: agentId ? queryKeys.agents.memorySummary(agentId) : ['/agents', 'memory', 'summary'],
  });

  return {
    summary: query.data,
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useAgentMemoryEntries(agentId: string | undefined) {
  const agentMemory = useBackendModule('agentMemory');
  useAgentMemorySubscription(agentId);

  const query = useQuery({
    enabled: Boolean(agentId),
    queryFn: () => agentMemory.listEntries(agentId!),
    queryKey: agentId ? queryKeys.agents.memoryEntries(agentId) : ['/agents', 'memory', 'entries'],
  });

  return {
    entries: query.data ?? EMPTY_ENTRIES,
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useAgentMemoryMutations(agentId: string | undefined) {
  const queryClient = useQueryClient();
  const agentMemory = useBackendModule('agentMemory');

  const invalidate = useCallback(async () => {
    if (!agentId) return;
    await queryClient.invalidateQueries({ queryKey: queryKeys.agents.memory(agentId) });
  }, [agentId, queryClient]);

  const createMutation = useTanstackMutation({
    mutationFn: (input: CreateAgentMemoryEntryInput) => {
      if (!agentId) throw new Error('createEntry called without agentId');
      return agentMemory.createEntry(agentId, input);
    },
    onSuccess: invalidate,
  });

  const updateMutation = useTanstackMutation({
    mutationFn: ({ entryId, input }: { entryId: string; input: UpdateAgentMemoryEntryInput }) => {
      if (!agentId) throw new Error('updateEntry called without agentId');
      return agentMemory.updateEntry(agentId, entryId, input);
    },
    onSuccess: invalidate,
  });

  const deleteMutation = useTanstackMutation({
    mutationFn: (entryId: string) => {
      if (!agentId) throw new Error('deleteEntry called without agentId');
      return agentMemory.deleteEntry(agentId, entryId);
    },
    onSuccess: invalidate,
  });

  const clearMutation = useTanstackMutation({
    mutationFn: () => {
      if (!agentId) throw new Error('clearEntries called without agentId');
      return agentMemory.clearEntries(agentId);
    },
    onSuccess: invalidate,
  });

  return {
    createEntry: createMutation.mutateAsync,
    updateEntry: updateMutation.mutateAsync,
    deleteEntry: deleteMutation.mutateAsync,
    clearEntries: clearMutation.mutateAsync,
    isCreating: createMutation.isPending,
    isUpdating: updateMutation.isPending,
    isDeleting: deleteMutation.isPending,
    isClearing: clearMutation.isPending,
  };
}
