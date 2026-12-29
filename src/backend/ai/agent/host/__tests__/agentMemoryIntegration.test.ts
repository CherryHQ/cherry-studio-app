import { randomUUID as mockRandomUUID } from 'node:crypto';

import {
  AgentMemoryStore,
  type AgentMemoryFileSystem,
  renderAgentMemoryPromptSection,
} from '@/backend/services/agentMemory';
import type { AgentMode } from '@/shared/data/types/agent';
import { createUniqueModelId } from '@/shared/data/types/model';

import {
  FakeRuntime,
  runtimeLane,
  type DurableAgentRuntime,
  type RuntimeExecutionPorts,
} from '../../runtime';
import { createSqliteStoreHarness } from '../../sessionStore/__tests__/_sqliteStoreHarness';
import { createAgentMemoryTools } from '../../tools/memory';
import { buildAgentSystemPrompt } from '../agentSystemPrompt';
import { DurableAgentHost } from '../DurableAgentHost';
import type { MobileAgentHostPorts } from '../MobileAgentHost';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

const AGENT_A = '10000000-0000-4000-8000-000000000001';
const AGENT_B = '10000000-0000-4000-8000-000000000002';

function createMemoryFs(): AgentMemoryFileSystem {
  const files = new Map<string, string>();
  const key = (path: readonly string[]) => path.join('/');
  return {
    exists: (path) => files.has(key(path)),
    readText: async (path) => {
      const value = files.get(key(path));
      if (value === undefined) throw new Error('ENOENT');
      return value;
    },
    writeText: async (path, content) => {
      files.set(key(path), content);
    },
    copy: async (from, to) => {
      files.set(key(to), files.get(key(from))!);
    },
    move: async (from, to) => {
      files.set(key(to), files.get(key(from))!);
      files.delete(key(from));
    },
    mkdir: () => {},
    remove: (path) => {
      const target = key(path);
      files.delete(target);
      const prefix = `${target}/`;
      for (const fileKey of [...files.keys()]) {
        if (fileKey.startsWith(prefix)) files.delete(fileKey);
      }
    },
  };
}

describe('Agent memory prompt integration & isolation', () => {
  it('shares written memory across sessions of the same Agent, isolates other Agents, and keeps pure mode raw', async () => {
    const store = new AgentMemoryStore(createMemoryFs(), () => ['memroot']);
    await store.createEntry(AGENT_A, {
      content: 'Always use TypeScript strict mode.',
      source: { kind: 'session', sessionId: 's-1', sessionTitle: 'Kickoff' },
    });

    const resolveSection = async (agentId: string, mode: AgentMode, memoryEnabled: boolean) => {
      if (mode === 'pure' || !memoryEnabled) return undefined;
      return renderAgentMemoryPromptSection(await store.listEntries(agentId));
    };

    const memoryPromptA = await resolveSection(AGENT_A, 'standard', true);
    expect(memoryPromptA).toContain('Always use TypeScript strict mode.');
    expect(memoryPromptA).toContain('Kickoff');

    const promptA = buildAgentSystemPrompt({
      agentInstructions: 'You are a coding assistant.',
      agentMemoryPrompt: memoryPromptA,
      mode: 'standard',
      appLanguage: 'en-US',
      tools: createAgentMemoryTools(store, { agentId: AGENT_A, sessionId: 's-2' }),
    });
    expect(promptA).toContain(
      '<agent_instructions>\nYou are a coding assistant.\n</agent_instructions>',
    );
    expect(promptA).toContain('## Agent Memory');
    expect(promptA).toContain('## Agent Memory Tools');
    expect(promptA).toContain('Always use TypeScript strict mode.');

    // Agent B sees nothing.
    expect(await resolveSection(AGENT_B, 'standard', true)).toBeUndefined();

    // Toggling off pauses injection immediately.
    expect(await resolveSection(AGENT_A, 'standard', false)).toBeUndefined();

    // Pure mode remains strictly raw.
    const purePrompt = buildAgentSystemPrompt({
      agentInstructions: 'Raw prompt only.',
      agentMemoryPrompt: memoryPromptA,
      mode: 'pure',
      appLanguage: 'en-US',
      tools: [],
    });
    expect(purePrompt).toBe('Raw prompt only.');
  });

  it('wires DurableAgentHost.resolveDynamicPromptSections with isolation, toggle, pure mode, and checkpoint independence', async () => {
    const harness = createSqliteStoreHarness();
    const memoryStore = new AgentMemoryStore(createMemoryFs(), () => ['memroot']);
    const model = { providerId: 'provider', modelId: 'model' };
    const modelId = createUniqueModelId(model.providerId, model.modelId);
    harness.seedModel(modelId);
    harness.seedAgent(AGENT_A);
    harness.seedAgent(AGENT_B);

    const sessionA1 = await harness.createEmptySession({ agentId: AGENT_A, name: 'Session A1' });
    const sessionA2 = await harness.createEmptySession({ agentId: AGENT_A, name: 'Session A2' });
    const sessionB1 = await harness.createEmptySession({ agentId: AGENT_B, name: 'Session B1' });

    const agentStates = new Map<string, { mode: AgentMode; memoryEnabled: boolean }>([
      [AGENT_A, { mode: 'standard', memoryEnabled: true }],
      [AGENT_B, { mode: 'standard', memoryEnabled: true }],
    ]);

    let capturedPorts: RuntimeExecutionPorts | undefined;
    const fakeConversations: DurableAgentRuntime = {
      descriptor: new FakeRuntime().descriptor,
      drainUsage: async () => {},
      preflightModel: async () => ({
        contextWindow: 32768,
        maxInputTokens: 28672,
        maxOutputTokens: 4096,
        inputModalities: ['text'],
        supportsTools: true,
      }),
      estimateStoredContextUsage: () => 0,
      initialize: async (_db, ports) => {
        capturedPorts = ports;
      },
      resume: () => {},
      watchWork: async () => ({ active: false, unsubscribe: async () => {} }),
      close: async () => {},
      sessions: async () => [],
      lanes: async () => [],
      hasConversation: async () => false,
      revision: async () => undefined,
      unfinishedLanes: async () => [],
      configuration: async () => ({ model, instructions: '', options: {}, tools: [] }),
      resourceFileEntryIds: async () => [],
      ensureConversation: async () => undefined,
      forkConversation: async () => {},
      configure: async () => {},
      editReply: async () => undefined,
      submit: async () => {
        throw new Error('not used');
      },
      steer: async () => ({ status: 'not-found' }),
      inputParents: async () => [],
      observe: async () => ({
        snapshot: { activeTurn: null, queue: [] },
        unsubscribe: async () => {},
      }),
      history: async () => ({ turns: [] }),
      message: async () => undefined,
      exportTurn: async () => ({ contextCheckpoint: null }),
      compactContext: async () => 'unchanged',
      stop: async () => {},
      abort: async () => {},
      discardConversation: async () => {},
      withdraw: async () => 'not-found',
      hasUnfinishedWork: async () => false,
    };

    const ports: MobileAgentHostPorts = {
      agents: {
        getAgent: async (agentId) => {
          const state = agentStates.get(agentId);
          if (!state) return null;
          return {
            id: agentId,
            name: agentId,
            instructions: '',
            mode: state.mode,
            memoryEnabled: state.memoryEnabled,
            model,
            options: {},
            toolApprovalMode: 'auto',
          };
        },
      },
      agentMemory: {
        renderPromptSection: async (agentId) =>
          renderAgentMemoryPromptSection(await memoryStore.listEntries(agentId)),
      },
      appLanguage: () => 'en-US',
      documentParserMode: () => 'anydoc',
      files: {
        resolveAvailable: async () => new Map(),
        readAsBytes: async () => undefined,
        readDocumentText: async () => undefined,
        readImageText: async () => undefined,
        readAsDataUrl: async () => undefined,
      },
      inferenceModel: async () => ({
        ...model,
        apiModelId: model.modelId,
        name: 'Model',
        uniqueModelId: modelId,
      }),
      runtimeTools: { resolve: async () => ({ tools: [], pluginGuides: [] }) },
      tools: { getTools: async () => [] },
      usage: { record: async () => {}, drain: async () => {} },
      naming: () => ({
        drain: async () => {},
        maybeRenameFromFirstUserMessage: async () => null,
        maybeRenameFromConversationSummary: async () => null,
      }),
      durableStorage: {
        open: async () => ({ close: async () => {} }) as never,
        size: () => 0,
        discard: () => {},
        notifyTranscript: () => {},
      },
      recordDurableUsage: async () => {},
    };

    const host = new DurableAgentHost(
      harness.store,
      ports,
      {
        begin: () => ({ finish: () => {} }),
        finish: () => {},
      } as never,
      fakeConversations,
    );

    try {
      await host.initialize();
      const resolve = capturedPorts?.resolveDynamicPromptSections;
      expect(resolve).toBeDefined();
      const signal = new AbortController().signal;

      // Session A1 writes a durable memory entry.
      await memoryStore.createEntry(AGENT_A, {
        content: 'Prefer concise tables for comparisons.',
        source: { kind: 'session', sessionId: sessionA1.id, sessionTitle: 'Session A1' },
      });

      // Session A2 of the same Agent receives the memory section with source title.
      const a2Sections = await resolve!(runtimeLane(sessionA2.id), signal);
      expect(a2Sections).toHaveLength(1);
      expect(a2Sections[0]?.key).toBe('agent-memory');
      expect(a2Sections[0]?.text).toContain('## Agent Memory');
      expect(a2Sections[0]?.text).toContain('Prefer concise tables for comparisons.');
      expect(a2Sections[0]?.text).toContain('Session A1');

      // Agent B's session stays strictly isolated.
      expect(await resolve!(runtimeLane(sessionB1.id), signal)).toEqual([]);

      // Turning memoryEnabled off stops injection for both new and existing sessions.
      agentStates.set(AGENT_A, { mode: 'standard', memoryEnabled: false });
      expect(await resolve!(runtimeLane(sessionA1.id), signal)).toEqual([]);
      expect(await resolve!(runtimeLane(sessionA2.id), signal)).toEqual([]);

      // Re-enabling restores injection.
      agentStates.set(AGENT_A, { mode: 'standard', memoryEnabled: true });
      const restored = await resolve!(runtimeLane(sessionA2.id), signal);
      expect(restored[0]?.text).toContain('Prefer concise tables for comparisons.');

      // Pure mode never injects memory.
      agentStates.set(AGENT_A, { mode: 'pure', memoryEnabled: true });
      expect(await resolve!(runtimeLane(sessionA2.id), signal)).toEqual([]);
      agentStates.set(AGENT_A, { mode: 'standard', memoryEnabled: true });

      // Session context_checkpoint (compaction summary) is completely independent from Agent memory.
      const checkpoint = {
        format: 'pi-v1',
        promptMode: 'managed' as const,
        anchorTurnId: 'turn-1',
        payload: { summary: 'Compacted summary of session A2 only.' },
      };
      harness.raw
        .prepare(
          `INSERT INTO agent_session_message
            (id, session_id, turn_id, role, data, status, context_checkpoint, created_at, updated_at)
           VALUES (?, ?, ?, 'assistant', '{}', 'success', ?, ?, ?)`,
        )
        .run('msg-cp-1', sessionA2.id, 'turn-1', JSON.stringify(checkpoint), 1000, 1000);

      expect((await memoryStore.listEntries(AGENT_A)).map((e) => e.content)).toEqual([
        'Prefer concise tables for comparisons.',
      ]);
      await memoryStore.clearEntries(AGENT_A);
      const storedRow = harness.raw
        .prepare('SELECT context_checkpoint FROM agent_session_message WHERE id = ?')
        .get('msg-cp-1') as { context_checkpoint: string | null };
      expect(JSON.parse(storedRow.context_checkpoint!)).toEqual(checkpoint);
    } finally {
      await host.close();
      harness.cleanup();
    }
  });
});
