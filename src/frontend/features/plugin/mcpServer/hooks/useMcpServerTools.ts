import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';

import { queryKeys, useBackendModule } from '@/frontend/data';
import type { McpServer } from '@/shared/data/types/mcpServer';

/** The tools a server exposes, shared by the editor's summary row and the tools page. */
export function useMcpServerTools(server: McpServer | undefined) {
  const mcp = useBackendModule('mcp');
  const queryClient = useQueryClient();
  const retryServerId = useRef<string | undefined>(undefined);

  const toolsQuery = useQuery({
    enabled:
      server !== undefined &&
      (server.origin === 'builtin' || /^https?:\/\//i.test(server.endpointUrl ?? '')),
    queryFn: () => {
      const serverId = server!.id;
      if (retryServerId.current !== serverId) return mcp.listTools(serverId);
      retryServerId.current = undefined;
      return mcp.listTools(serverId, { force: true });
    },
    queryKey: queryKeys.mcpServers.tools(server?.id ?? ''),
    retry: false,
  });

  async function retry(): Promise<void> {
    if (!server) return;
    retryServerId.current = server.id;
    try {
      const result = await toolsQuery.refetch();
      if (result.isSuccess) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.mcpServers.runtimeSummaries([]).slice(0, 2),
        });
      }
    } finally {
      if (retryServerId.current === server.id) retryServerId.current = undefined;
    }
  }

  return { toolsQuery, retry };
}
