import type {
  McpServerService,
  McpServerMutations,
} from '@/backend/data/services/McpServerService';
import type { McpServerSchemas } from '@/shared/data/api/schemas/mcpServers';
import type { HandlersFor } from '@/shared/data/api/types';

export function createMcpServerHandlers(
  service: McpServerService,
  mutations: McpServerMutations,
): HandlersFor<McpServerSchemas> {
  return {
    '/mcp-servers': {
      GET: ({ query }) => service.list(query),
      POST: ({ body }) => mutations.createServer(body),
    },
    '/mcp-servers/:id': {
      DELETE: ({ params }) => mutations.removeServer(params.id),
      GET: ({ params }) => service.getById(params.id),
      PATCH: ({ body, params }) => mutations.updateServer(params.id, body),
    },
  };
}
