import { randomUUID } from 'node:crypto';

/* eslint-disable @typescript-eslint/no-restricted-imports, import/no-restricted-paths -- This integration test assembles both production endpoints of the Agent protocol. */
import { DurableAgentHost } from '@/backend/ai/agent/host/DurableAgentHost';
import type { MobileAgentHostPorts } from '@/backend/ai/agent/host/MobileAgentHost';
import {
  type DurableAgentRuntime,
  FakeRuntime,
  type RuntimeConversationEvent,
  type RuntimeDurableTurn,
} from '@/backend/ai/agent/runtime';
import { createSqliteStoreHarness } from '@/backend/ai/agent/sessionStore/__tests__/_sqliteStoreHarness';
/* eslint-enable @typescript-eslint/no-restricted-imports, import/no-restricted-paths */
import type { AgentEvent, AgentInferenceSnapshotV1 } from '@/shared/contracts/agent';
import { createUniqueModelId } from '@/shared/data/types/model';

import { AgentSessionChatClient } from '../AgentSessionChatClient';

test('routes real host tool preview deltas only to the matching preview subscriber', async () => {
  const harness = createSqliteStoreHarness();
  const sessionId = randomUUID();
  const agentId = harness.seedAgent();
  const lane = { sessionId, slot: 0 };
  const modelId = createUniqueModelId('provider', 'model');
  const inferenceSnapshot: AgentInferenceSnapshotV1 = {
    version: 1,
    model: { uniqueModelId: modelId, providerId: 'provider', modelId: 'model', name: 'Model' },
    parameters: {},
    tools: [],
  };
  harness.seedModel(modelId);
  const userParts = [
    { id: 'question', type: 'text' as const, text: 'Write some notes', state: 'done' as const },
  ];
  const reserved = await harness.store.reserveInitialSubmission({
    sessionId,
    agentId,
    userMessageId: randomUUID(),
    assistantMessageId: randomUUID(),
    userParts,
    modelId,
    inferenceSnapshot,
  });
  const messageId = reserved.assistantMessage.id;
  const tool = {
    id: 'tool-part',
    type: 'tool',
    toolCallId: 'tool-call',
    toolRef: { source: 'builtin', capabilityId: 'write_file' },
    providerName: 'write_file',
    displayName: 'Write file',
    state: 'input-streaming',
    inputPreview: { text: '', truncated: false },
  } satisfies RuntimeDurableTurn['parts'][number];
  const turn: RuntimeDurableTurn = {
    identity: { ...lane, turnId: reserved.turnId, requestId: reserved.turnId },
    userMessageId: reserved.userMessage.id,
    assistantMessageId: messageId,
    inputBoundary: 'pi:1',
    answerBoundary: null,
    status: 'running',
    hasAssistant: true,
    usage: null,
    error: null,
    createdAt: 20,
    updatedAt: 30,
    parts: [tool],
    metadata: {
      userParts,
      referencedFileEntryIds: [],
      hasHistoryBeforeActiveTurn: false,
      inferenceSnapshot,
      workspaceFolderId: null,
    },
  };
  let emit!: (event: RuntimeConversationEvent) => void;
  const nothing = () => {};
  const asyncNothing = async () => {};
  const copies = [{ lane, revision: 0 }];
  const runtime: Partial<DurableAgentRuntime> = {
    descriptor: new FakeRuntime().descriptor,
    initialize: asyncNothing,
    resume: nothing,
    close: asyncNothing,
    sessions: async () => copies,
    lanes: async () => copies,
    revision: async () => 0,
    unfinishedLanes: async () => [lane],
    observe: async (_lane, listener) => {
      emit = listener;
      return { snapshot: { activeTurn: turn, queue: [] }, unsubscribe: asyncNothing };
    },
    message: async () => ({ turn, role: 'assistant' }),
    inputParents: async () => [],
    drainUsage: asyncNothing,
    watchWork: async () => ({ active: false, unsubscribe: asyncNothing }),
  };
  const ports: Partial<MobileAgentHostPorts> = {
    agents: {
      getAgent: async () => ({
        id: agentId,
        name: 'Agent',
        instructions: '',
        mode: 'standard',
        model: { providerId: 'provider', modelId: 'model' },
        options: {},
        toolApprovalMode: 'default',
      }),
    },
    naming: () => ({
      drain: asyncNothing,
      maybeRenameFromFirstUserMessage: async () => null,
      maybeRenameFromConversationSummary: async () => null,
    }),
    durableStorage: {
      open: async () => ({
        close: asyncNothing,
        exec: asyncNothing,
        run: asyncNothing,
        runCounted: async () => 0,
        get: async () => undefined,
        all: async () => [],
        transaction: async () => {
          throw new Error('Unexpected runtime storage write');
        },
      }),
      size: () => 0,
      discard: nothing,
      notifyTranscript: nothing,
    },
    recordDurableUsage: asyncNothing,
  };
  const host = new DurableAgentHost(
    harness.store,
    ports as MobileAgentHostPorts,
    {
      prepareSession: () => nothing,
      clearSession: nothing,
      updateSessionTitle: nothing,
      startTurn: () => ({
        setInteraction: nothing,
        updateContent: nothing,
        awaitApproval: nothing,
        finish: nothing,
        retire: nothing,
        update: nothing,
      }),
    },
    runtime as DurableAgentRuntime,
  );
  const seenDeltas: Extract<AgentEvent, { type: 'message.delta' }>['delta'][] = [];
  const observe = host.observeSession.bind(host);
  jest.spyOn(host, 'observeSession').mockImplementation((id, listener) =>
    observe(id, (event) => {
      if (event.type === 'message.delta') seenDeltas.push(event.delta);
      listener(event);
    }),
  );
  const client = new AgentSessionChatClient(host);
  try {
    await host.initialize();
    await client.observe(sessionId);
    const onListChange = jest.fn();
    const onOtherTool = jest.fn();
    const onOtherMessage = jest.fn();
    const previews = client.toolInputPreviews;
    const onPreview = jest.fn(() => previews.getSnapshot(messageId, tool.toolCallId));
    const release = [
      client.subscribe(sessionId, onListChange),
      previews.subscribe(messageId, tool.toolCallId, onPreview),
      previews.subscribe(messageId, 'other-call', onOtherTool),
      previews.subscribe('other-message', tool.toolCallId, onOtherMessage),
    ];
    try {
      const liveBefore = client.getState(sessionId).liveMessages;
      const answerBefore = liveBefore.find(({ id }) => id === messageId);
      expect(answerBefore?.parts).toMatchObject([{ id: tool.id, state: 'input-streaming' }]);
      const previewsToEmit = ['# Notes', '# Notes\nGenerated'].map((text) => ({
        text,
        name: 'notes.md',
        truncated: false,
      }));
      for (const preview of previewsToEmit) {
        const frame = { ...turn, parts: [{ ...tool, inputPreview: preview }] };
        emit({ type: 'turn.updated', turn: frame });
        expect(previews.getSnapshot(messageId, tool.toolCallId)).toEqual(preview);
        const live = client.getState(sessionId).liveMessages;
        expect(live).toBe(liveBefore);
        expect(live.find(({ id }) => id === messageId)).toBe(answerBefore);
      }
      expect(seenDeltas).toEqual(
        previewsToEmit.map((preview) => ({
          op: 'tool.input.preview',
          partId: tool.id,
          preview,
        })),
      );
      expect(onPreview.mock.results.map(({ value }) => value)).toEqual(previewsToEmit);
      expect(onListChange).not.toHaveBeenCalled();
      expect(onOtherTool).not.toHaveBeenCalled();
      expect(onOtherMessage).not.toHaveBeenCalled();
    } finally {
      for (const unsubscribe of release) unsubscribe();
    }
  } finally {
    client.dispose();
    try {
      await host.close();
    } finally {
      harness.cleanup();
    }
  }
});
