import { agentToolBindingsPath } from '@/shared/data/api/paths';
import type { ListAgentsQueryParams } from '@/shared/data/api/schemas/agents';

export const agentQueryKeys = {
  all: () => ['/agents'] as const,
  detail: (agentId: string) => [`/agents/${agentId}`] as const,
  list: (params: ListAgentsQueryParams = {}) => ['/agents', params] as const,
  memory: (agentId: string) => [`/agents/${agentId}/memory`] as const,
  memorySummary: (agentId: string) => [`/agents/${agentId}/memory`, 'summary'] as const,
  memoryEntries: (agentId: string) => [`/agents/${agentId}/memory`, 'entries'] as const,
  toolBindings: (agentId: string) => [agentToolBindingsPath(agentId)] as const,
};
