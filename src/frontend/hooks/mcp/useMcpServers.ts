import {
  type QueryClient,
  useQueryClient,
  useQuery as useTanStackQuery,
} from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';

import { queryKeys, useBackendModule, useMutation, useQuery } from '@/frontend/data';
import {
  dataApiCollectionFilters,
  removeItemsFromCountedList,
  restoreQuerySnapshot,
  updateQueriesOptimistically,
} from '@/frontend/data/utils/optimisticQueryUpdate';
import type { McpPromptEntry, McpServerRuntimeSummary } from '@/shared/contracts/mcp';
import { mcpServerPaths } from '@/shared/data/api/mcpServerPaths';
import type { CreateMcpServerDto, UpdateMcpServerDto } from '@/shared/data/api/schemas/mcpServers';
import type { McpServer } from '@/shared/data/types/mcpServer';

const EMPTY_MCP_SERVERS: readonly McpServer[] = Object.freeze([]);
const EMPTY_MCP_RUNTIME_SUMMARIES: Readonly<Record<string, McpServerRuntimeSummary>> =
  Object.freeze({});
const EMPTY_MCP_PROMPTS: Readonly<Record<string, readonly McpPromptEntry[]>> = Object.freeze({});
type McpServerListData = { items: McpServer[]; total: number };

export function useMcpServersApi(options?: { enabled?: boolean }) {
  const query = useQuery(mcpServerPaths.list, { enabled: options?.enabled });

  return {
    servers: query.data?.items ?? EMPTY_MCP_SERVERS,
    total: query.data?.total ?? 0,
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
    query,
  };
}

export function useMcpServerApiById(id: string | undefined) {
  const query = useQuery(mcpServerPaths.byId, {
    enabled: Boolean(id),
    params: { id: id ?? '' },
  });

  return {
    server: query.data,
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
    query,
  };
}

export function useMcpServerRuntimeSummaries(servers: readonly McpServer[]) {
  const mcp = useBackendModule('mcp');
  const query = useTanStackQuery({
    enabled: servers.length > 0,
    queryFn: () => mcp.getRuntimeSummaries(servers),
    queryKey: queryKeys.mcpServers.runtimeSummaries(servers),
    // The runtime can update connection and tool state without invalidating this query.
    refetchOnMount: 'always',
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  return {
    error: query.error,
    isLoading: query.isLoading,
    query,
    summaries: query.data ?? EMPTY_MCP_RUNTIME_SUMMARIES,
  };
}

/** Connection discovery owns refresh; chat only observes the local catalog. */
export function useCachedMcpPrompts(options?: { enabled?: boolean }) {
  const enabled = options?.enabled !== false;
  const mcp = useBackendModule('mcp');
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    return mcp.subscribePromptCatalogs(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.mcpServers.prompts() });
    });
  }, [enabled, mcp, queryClient]);
  const query = useTanStackQuery({
    enabled,
    queryKey: queryKeys.mcpServers.prompts(),
    queryFn: () => mcp.getCachedPrompts(),
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    staleTime: Infinity,
    retry: false,
  });
  return query.data ?? EMPTY_MCP_PROMPTS;
}

// Hydrate the committed row before leaving the editor. OAuth also waits for
// tool discovery, while ordinary edits only block on the refreshed list.
async function applyServerChange(
  queryClient: QueryClient,
  server: McpServer,
  tools: 'keep' | 'refresh' | 'await',
) {
  queryClient.setQueryData(queryKeys.mcpServers.detail(server.id), server);
  const list = queryClient.invalidateQueries({ queryKey: queryKeys.mcpServers.all() });
  if (tools !== 'keep') {
    const discovery = queryClient.invalidateQueries({
      queryKey: queryKeys.mcpServers.tools(server.id),
    });
    if (tools === 'await') await discovery;
  }
  await list;
}

export function useApplyMcpOAuthChange() {
  const queryClient = useQueryClient();
  return useCallback(
    (server: McpServer) => applyServerChange(queryClient, server, 'await'),
    [queryClient],
  );
}

export function useMcpServerMutations() {
  const queryClient = useQueryClient();
  const createMutation = useMutation('POST', mcpServerPaths.list, {
    onSuccess: (server) => applyServerChange(queryClient, server, 'keep'),
  });
  const updateMutation = useMutation('PATCH', mcpServerPaths.byId, {
    onSuccess: ({ server, toolsChanged }) =>
      applyServerChange(queryClient, server, toolsChanged ? 'refresh' : 'keep'),
  });
  const deleteMutation = useMutation('DELETE', mcpServerPaths.byId, {
    onMutate: async (variables) => {
      const serverId = variables?.params.id;
      const serverIds = new Set(serverId ? [serverId] : []);
      const servers = await updateQueriesOptimistically<McpServerListData>(
        queryClient,
        dataApiCollectionFilters(mcpServerPaths.list),
        (current) => removeItemsFromCountedList(current, serverIds),
      );

      return { servers };
    },
    onError: (_error, _variables, context) => {
      restoreQuerySnapshot(queryClient, context?.servers);
    },
  });
  const createServerRequest = createMutation.trigger;
  const updateServerRequest = updateMutation.trigger;
  const deleteServerRequest = deleteMutation.trigger;

  const createServer = useCallback(
    (dto: CreateMcpServerDto) => createServerRequest({ body: dto }),
    [createServerRequest],
  );
  const updateServer = useCallback(
    async (id: string, patch: UpdateMcpServerDto) =>
      (await updateServerRequest({ body: patch, params: { id } })).server,
    [updateServerRequest],
  );
  const deleteServer = useCallback(
    async (id: string) => {
      await deleteServerRequest({ params: { id } });
      queryClient.removeQueries({ queryKey: queryKeys.mcpServers.detail(id) });
      queryClient.removeQueries({ queryKey: queryKeys.mcpServers.tools(id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.mcpServers.all() });
    },
    [deleteServerRequest, queryClient],
  );

  return {
    createServer,
    updateServer,
    deleteServer,
    isCreating: createMutation.isLoading,
    isUpdating: updateMutation.isLoading,
    isDeleting: deleteMutation.isLoading,
  };
}
