import { resolveTemplate } from './paths';
import type { McpServerSchemas } from './schemas/mcpServers';

const list = '/mcp-servers' satisfies keyof McpServerSchemas;
const byId = '/mcp-servers/:id' satisfies keyof McpServerSchemas;
const detail = (id: string) =>
  resolveTemplate(byId, { id } satisfies McpServerSchemas[typeof byId]['GET']['params']);

// Tool discovery is a runtime read. Its cache identity is separate from the server endpoint.
export const mcpServerPaths = {
  list,
  byId,
  detail,
  tools: (id: string) => `${detail(id)}/tools` as const,
} as const;
