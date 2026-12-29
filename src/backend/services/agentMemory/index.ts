import type { AgentService } from '@/backend/data/services/agent';
import {
  AgentMemoryError,
  type AgentMemoryModule,
  type AgentMemorySummary,
} from '@/shared/contracts/agentMemory';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { isDataApiError } from '@/shared/data/api/errors';

import {
  AGENT_MEMORY_PRIMARY_FILE,
  AgentMemoryStore,
  agentMemoryStore,
  type AgentMemoryFileSystem,
} from './AgentMemoryStore';
import { parseMemoryEntries, serializeMemoryEntries } from './entryCodec';
import { renderAgentMemoryPromptSection } from './renderMemoryPrompt';

const logger = loggerService.withContext('AgentMemory');

export {
  AGENT_MEMORY_PRIMARY_FILE,
  AgentMemoryStore,
  agentMemoryStore,
  parseMemoryEntries,
  renderAgentMemoryPromptSection,
  serializeMemoryEntries,
  type AgentMemoryFileSystem,
};

type AgentMemoryModuleDependencies = {
  agents: Pick<AgentService, 'getById'>;
  store?: AgentMemoryStore;
};

async function requireAgent(
  agents: Pick<AgentService, 'getById'>,
  agentId: string,
): Promise<{ id: string; memoryEnabled: boolean }> {
  try {
    const agent = await agents.getById(agentId);
    return { id: agent.id, memoryEnabled: agent.memoryEnabled };
  } catch (error) {
    if (isDataApiError(error) && error.code === 'NOT_FOUND') {
      throw new AgentMemoryError('agent-not-found', `Agent not found: ${agentId}`, {
        cause: error,
      });
    }
    throw error;
  }
}

export function createAgentMemoryModule({
  agents,
  store = agentMemoryStore,
}: AgentMemoryModuleDependencies): AgentMemoryModule {
  return {
    async getSummary(agentId): Promise<AgentMemorySummary> {
      const agent = await requireAgent(agents, agentId);
      const entryCount = await store.countEntries(agent.id);
      return {
        agentId: agent.id,
        enabled: agent.memoryEnabled,
        entryCount,
      };
    },
    async listEntries(agentId) {
      await requireAgent(agents, agentId);
      return store.listEntries(agentId);
    },
    async getEntry(agentId, entryId) {
      await requireAgent(agents, agentId);
      return store.getEntry(agentId, entryId);
    },
    async createEntry(agentId, input) {
      await requireAgent(agents, agentId);
      return store.createEntry(agentId, input);
    },
    async updateEntry(agentId, entryId, input) {
      await requireAgent(agents, agentId);
      return store.updateEntry(agentId, entryId, input);
    },
    async deleteEntry(agentId, entryId) {
      await requireAgent(agents, agentId);
      return store.deleteEntry(agentId, entryId);
    },
    async clearEntries(agentId) {
      await requireAgent(agents, agentId);
      return store.clearEntries(agentId);
    },
    subscribe(listener) {
      return store.subscribe(listener);
    },
  };
}

/** Removes an Agent's private memory directory during permanent purge; warns without failing purge. */
export async function removeAgentMemory(
  agentId: string | null | undefined,
  store: Pick<AgentMemoryStore, 'removeAgentDirectory'> = agentMemoryStore,
): Promise<void> {
  if (!agentId) return;
  try {
    await store.removeAgentDirectory(agentId);
  } catch (error) {
    logger.warn('Failed to remove Agent memory directory during purge', {
      agentId,
      error,
    });
  }
}
