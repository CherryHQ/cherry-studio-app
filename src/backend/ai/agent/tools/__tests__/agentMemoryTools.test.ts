import { BUILT_IN_TOOL_CATALOG } from '@/shared/data/builtInTools/catalog';
import { detectSensitiveMemoryContent } from '@/shared/utils/sensitiveMemoryContent';

import { selectTurnTools } from '../../host/turnToolPolicy';
import {
  AGENT_MEMORY_DELETE_TOOL_NAME,
  AGENT_MEMORY_LIST_TOOL_NAME,
  AGENT_MEMORY_READ_TOOL_NAME,
  AGENT_MEMORY_WRITE_TOOL_NAME,
  createAgentMemoryTools,
  type AgentMemoryToolAccess,
} from '../memory';
import { createSystemCapabilitySource } from '../source';

const AGENT_A = '10000000-0000-4000-8000-000000000001';

function createFakeStore(): AgentMemoryToolAccess & { items: Map<string, any> } {
  const items = new Map<string, any>();
  let seq = 0;
  return {
    items,
    async listEntries(agentId) {
      return [...items.values()].filter((entry) => entry.agentId === agentId);
    },
    async getEntry(agentId, entryId) {
      const entry = items.get(entryId);
      return entry?.agentId === agentId ? entry : null;
    },
    async createEntry(agentId, input) {
      const id = `entry-${++seq}`;
      const record = {
        id,
        agentId,
        content: input.content,
        source: input.source ?? { kind: 'manual' as const },
        createdAt: 1_700_000_000_000 + seq * 1000,
        updatedAt: 1_700_000_000_000 + seq * 1000,
        sensitive: detectSensitiveMemoryContent(input.content).isSensitive,
      };
      items.set(id, record);
      return record;
    },
    async updateEntry(agentId, entryId, input) {
      const existing = items.get(entryId);
      if (!existing || existing.agentId !== agentId) throw new Error('not found');
      const next = {
        ...existing,
        content: input.content,
        sensitive: detectSensitiveMemoryContent(input.content).isSensitive,
        updatedAt: existing.updatedAt + 1000,
      };
      items.set(entryId, next);
      return next;
    },
    async deleteEntry(agentId, entryId) {
      const existing = items.get(entryId);
      if (!existing || existing.agentId !== agentId) return { deleted: false };
      items.delete(entryId);
      return { deleted: true };
    },
  };
}

describe('agentMemoryTools', () => {
  it('declares write and delete as mandatory ask with autoApprovalEligible=false and non-delegatable', () => {
    expect(BUILT_IN_TOOL_CATALOG[AGENT_MEMORY_LIST_TOOL_NAME]).toMatchObject({
      defaultApproval: 'auto',
      effect: 'read',
    });
    expect(BUILT_IN_TOOL_CATALOG[AGENT_MEMORY_READ_TOOL_NAME]).toMatchObject({
      defaultApproval: 'auto',
      effect: 'read',
    });
    expect(BUILT_IN_TOOL_CATALOG[AGENT_MEMORY_WRITE_TOOL_NAME]).toMatchObject({
      defaultApproval: 'ask',
      autoApprovalEligible: false,
      delegatable: false,
    });
    expect(BUILT_IN_TOOL_CATALOG[AGENT_MEMORY_DELETE_TOOL_NAME]).toMatchObject({
      defaultApproval: 'ask',
      autoApprovalEligible: false,
      delegatable: false,
    });
  });

  it('keeps write and delete at approval=ask even when Agent toolApprovalMode is auto', () => {
    const store = createFakeStore();
    const tools = createAgentMemoryTools(store, {
      agentId: AGENT_A,
      sessionId: 'session-1',
      sessionTitle: 'Planning',
    });
    const selected = selectTurnTools(
      { tools, pluginGuides: [], mcpNamespaces: [] },
      'auto',
      {},
    ).tools;

    expect(
      selected.find((tool) => tool.providerName === AGENT_MEMORY_LIST_TOOL_NAME)?.approval,
    ).toBe('auto');
    expect(
      selected.find((tool) => tool.providerName === AGENT_MEMORY_WRITE_TOOL_NAME)?.approval,
    ).toBe('ask');
    expect(
      selected.find((tool) => tool.providerName === AGENT_MEMORY_DELETE_TOOL_NAME)?.approval,
    ).toBe('ask');

    const delegated = selectTurnTools({ tools, pluginGuides: [], mcpNamespaces: [] }, 'auto', {
      delegated: true,
    }).tools;
    expect(delegated.map((tool) => tool.providerName)).toEqual([
      AGENT_MEMORY_LIST_TOOL_NAME,
      AGENT_MEMORY_READ_TOOL_NAME,
    ]);
  });

  it('binds Host session source/title and detects sensitive content on write', async () => {
    const store = createFakeStore();
    const tools = createAgentMemoryTools(store, {
      agentId: AGENT_A,
      sessionId: 'session-42',
      resolveSessionTitle: async () => 'Architecture Notes',
    });
    const writeTool = tools.find((tool) => tool.providerName === AGENT_MEMORY_WRITE_TOOL_NAME)!;
    const output = await writeTool.execute({
      toolCallId: 'c1',
      turnId: 't1',
      input: {
        content: 'My token is sk-1234567890abcdefghij',
      },
      signal: new AbortController().signal,
    });

    expect(output.value).toMatchObject({
      status: 'saved',
      action: 'created',
      sensitive: true,
      entry: {
        source: {
          kind: 'session',
          sessionId: 'session-42',
          sessionTitle: 'Architecture Notes',
        },
      },
    });
  });

  it('omits all memory tools when memoryEnabled is false', async () => {
    const store = createFakeStore();
    const source = createSystemCapabilitySource(
      {
        agentMemory: store,
        ai: {} as any,
        model: { getById: async () => null },
        preference: { get: async () => null } as any,
        webSearch: {} as any,
        trash: {} as any,
      },
      {
        agents: {} as any,
        skillLibrary: {} as any,
        devicePermissions: { getStatuses: async () => ({}) } as any,
        jsSandbox: null,
        platform: 'ios',
        supportsToolCalling: async () => true,
      },
    );

    const disabledTools = await source.getTools({
      agentId: AGENT_A,
      memoryEnabled: false,
      sessionId: 'session-1',
      askUser: async () => ({}) as any,
      documentParserMode: 'anydoc',
      model: { providerId: 'openai', modelId: 'gpt-4o' },
      acceptsImages: false,
      resources: { fileEntryIds: new Set(), availableFiles: new Map(), grantFile: () => {} } as any,
    });
    expect(disabledTools.filter((tool) => tool.providerName.startsWith('agent_memory_'))).toEqual(
      [],
    );
  });
});
