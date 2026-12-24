import { mcpServerPaths } from '@/shared/data/api/mcpServerPaths';

export const mcpServerQueryKeys = {
  all: () => [mcpServerPaths.list] as const,
  detail: (serverId: string) => [mcpServerPaths.detail(serverId)] as const,
  list: (params: { isEnabled?: boolean } = {}) => [mcpServerPaths.list, params] as const,
  prompts: () => [mcpServerPaths.list, 'prompts'] as const,
  runtimeSummaries: (servers: readonly { id: string; isEnabled: boolean; updatedAt: string }[]) => [
    mcpServerPaths.list,
    'runtime-summaries',
    servers.map((server) => [server.id, server.isEnabled, server.updatedAt]),
  ],
  tools: (serverId: string) => [mcpServerPaths.tools(serverId)] as const,
};
