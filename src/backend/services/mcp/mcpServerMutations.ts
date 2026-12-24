import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type {
  McpServerMutations,
  McpServerService,
} from '@/backend/data/services/McpServerService';
import { mcpServerPaths } from '@/shared/data/api/mcpServerPaths';
import { agentToolBindingsPath } from '@/shared/data/api/paths';
import type { UpdateMcpServerDto } from '@/shared/data/api/schemas/mcpServers';
import { isSameMcpConnectionConfig } from '@/shared/utils/mcpConnectionConfig';

export function publishMcpServerChange(
  id: string,
  {
    toolsChanged,
    affectedAgentIds = [],
  }: { toolsChanged: boolean; affectedAgentIds?: readonly string[] },
) {
  publishDataApiChanges([
    mcpServerPaths.list,
    mcpServerPaths.detail(id),
    ...(toolsChanged ? [mcpServerPaths.tools(id)] : []),
    ...affectedAgentIds.map(agentToolBindingsPath),
  ]);
}

type McpMutationRuntime = {
  invalidateServer(serverId: string, options?: { preserveSnapshot?: boolean }): void;
  forgetOAuthAuthorization(authorizationId: string): Promise<void>;
};

type McpMutationData = Pick<McpServerService, 'create' | 'delete' | 'getById' | 'update'>;

/**
 * Server mutations with the runtime side effects a row change cannot express.
 *
 * Connection release lives here. A changed URL or request header retires the
 * authenticated client immediately, so an already approved tool cannot run
 * against credentials different from the catalog it came from.
 */
export function createMcpServerMutations(dependencies: {
  runtime: McpMutationRuntime;
  servers: McpMutationData;
}): McpServerMutations {
  const { runtime, servers } = dependencies;

  return {
    async createServer(input) {
      const server = await servers.create(input);
      publishMcpServerChange(server.id, { toolsChanged: false });
      return server;
    },

    async removeServer(id) {
      const previous = await servers.getById(id);
      const affectedAgentIds = await servers.delete(id);
      try {
        runtime.invalidateServer(id);
      } finally {
        publishMcpServerChange(id, { toolsChanged: true, affectedAgentIds });
      }
      if (previous.origin !== 'builtin' && previous.oauth)
        await runtime.forgetOAuthAuthorization(previous.oauth.authorizationId);
    },

    async updateServer(id, input, options) {
      const previous = hasRuntimeRelevantPatch(input) ? await servers.getById(id) : undefined;
      const server = await servers.update(id, input, options);

      const toolsChanged = previous ? !isSameMcpConnectionConfig(previous, server) : false;
      if (toolsChanged) {
        runtime.invalidateServer(id);
        if (
          previous?.origin !== 'builtin' &&
          previous?.oauth &&
          server.origin !== 'builtin' &&
          previous.oauth.authorizationId !== server.oauth?.authorizationId
        ) {
          await runtime.forgetOAuthAuthorization(previous.oauth.authorizationId);
        }
      } else if (previous?.isEnabled && !server.isEnabled) {
        // The snapshot outlives the connection so the settings row can still
        // report what the server last offered.
        runtime.invalidateServer(id, { preserveSnapshot: true });
      }

      publishMcpServerChange(id, { toolsChanged });
      return { server, toolsChanged };
    },
  };
}

function hasRuntimeRelevantPatch(input: UpdateMcpServerDto): boolean {
  return (
    input.endpointUrl !== undefined || input.headers !== undefined || input.isEnabled !== undefined
  );
}
