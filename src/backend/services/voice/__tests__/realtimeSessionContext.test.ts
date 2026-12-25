import type { AgentMessageView } from '@/shared/contracts/agent';

import {
  buildRealtimeVoiceInstructions,
  loadRealtimeSessionContext,
  summarizeRecentSessionHistory,
} from '../realtimeSessionContext';

function makeMessage(
  id: string,
  role: 'user' | 'assistant',
  text: string,
  options: {
    status?: AgentMessageView['status'];
    voiceTurn?: { callId: string; turnId: string };
    compacted?: boolean;
  } = {},
): AgentMessageView {
  return {
    id,
    sessionId: 'session-1',
    turnId: options.voiceTurn ? null : `turn-${id}`,
    role,
    status: options.status ?? 'success',
    parts: [
      ...(options.compacted
        ? [
            {
              id: `${id}:compact`,
              type: 'data-compaction-anchor' as const,
              data: { status: 'done' as const, phase: 'in-loop' as const },
            },
          ]
        : []),
      {
        id: `${id}:0`,
        type: 'text',
        text,
        state: 'done',
        ...(options.voiceTurn ? { voiceTurn: options.voiceTurn } : {}),
      },
    ],
    stats: null,
    modelId: null,
    inferenceSnapshot: null,
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
  };
}

test('builds dual-brain instructions with agent, session, workspace, status, and history', () => {
  const instructions = buildRealtimeVoiceInstructions(
    {
      agentName: 'Code Reviewer',
      agentInstructions: 'Focus on correctness.',
      sessionTitle: 'PR Audit',
      workspace: { name: 'Docs', files: ['spec.md', 'plan.md'] },
      workStatus: 'Background agent status: running.',
      history: 'Read-only prior session context.\nuser: Hi',
    },
    true,
  );

  expect(instructions).toContain('isolated from the background Agent');
  expect(instructions).toContain('Active agent: Code Reviewer.');
  expect(instructions).toContain('Active session title: PR Audit.');
  expect(instructions).toContain('Background agent status: running.');
  expect(instructions).toContain('Active workspace: Docs (files: spec.md, plan.md)');
  expect(instructions).toContain('Agent instructions:\nFocus on correctness.');
  expect(instructions).toContain('Read-only prior session context.');

  const noTools = buildRealtimeVoiceInstructions({ workspace: null }, false);
  expect(noTools).toContain('cannot run tools or modify files directly');
  expect(noTools).toContain('Active workspace: None');
});

test('summarizes newest-first settled messages in chronological order and stops at compaction', () => {
  const summary = summarizeRecentSessionHistory([
    makeMessage('m3', 'assistant', 'Done checking.', { voiceTurn: { callId: 'c1', turnId: 'a1' } }),
    makeMessage('m2', 'user', 'Check spec.md', { compacted: true }),
    makeMessage('m1', 'user', 'Old message before compaction'),
  ]);

  expect(summary).toContain('user: Check spec.md\nassistant (voice): Done checking.');
  expect(summary).not.toContain('Old message before compaction');
});

test('loads session context and gracefully falls back when metadata is unavailable', async () => {
  const context = await loadRealtimeSessionContext('session-1', {
    getSession: async () => ({
      agentId: 'agent-1',
      name: 'Sprint Review',
      workspaceFolderId: 'folder-1',
    }),
    getAgent: async () => ({ name: 'Planner', instructions: 'Keep replies brief.' }),
    listRecentMessages: async () => [makeMessage('m1', 'user', 'Hello')],
    getWorkspace: async () => ({ name: 'Project', files: ['README.md'] }),
    getSessionStatus: () => ({ turnId: 't1', status: 'running' }),
  });

  expect(context).toMatchObject({
    agentName: 'Planner',
    agentInstructions: 'Keep replies brief.',
    sessionTitle: 'Sprint Review',
    workspace: { name: 'Project', files: ['README.md'] },
    workStatus: 'Background agent status: running.',
  });
  expect(context?.history).toContain('user: Hello');

  await expect(
    loadRealtimeSessionContext('missing', {
      getSession: async () => {
        throw new Error('not found');
      },
      getAgent: async () => ({ name: '', instructions: '' }),
      listRecentMessages: async () => [],
    }),
  ).resolves.toBeUndefined();
});
