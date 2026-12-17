import type {
  SshCodingAgentConversation,
  SshCodingAgentConversationState,
} from '@/shared/contracts/sshCodingAgent';

import { createSshAgentConversationProjector } from '../sshAgentConversationView';

function makeConversation(): jest.Mocked<SshCodingAgentConversation> {
  return {
    profileId: 'prof-1',
    sessionId: 'ca_1',
    getState: jest.fn(),
    subscribe: jest.fn(() => () => {}),
    refresh: jest.fn().mockResolvedValue(undefined),
    send: jest.fn().mockResolvedValue(undefined),
    cancel: jest.fn().mockResolvedValue(undefined),
    respond: jest.fn().mockResolvedValue(undefined),
    setPermissionMode: jest.fn().mockResolvedValue(undefined),
    setReasoningEffort: jest.fn().mockResolvedValue(undefined),
    dispose: jest.fn(),
  };
}

describe('createSshAgentConversationProjector', () => {
  it('isolates remote tools under ssh_agent_tool and projects structured file_diff cards', () => {
    const conversation = makeConversation();
    const state: SshCodingAgentConversationState = {
      phase: 'current',
      profileId: 'prof-1',
      profileName: 'Build Box',
      sessionId: 'ca_1',
      engineId: 'claude-code',
      workingDirectory: '/srv/app',
      supervisor: 'tmux',
      permissionMode: 'auto-edit',
      lifecycleState: 'idle',
      alive: false,
      lastSeq: 8,
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          status: 'success',
          createdAt: '2026-12-17T10:00:00.000Z',
          parts: [
            { id: 'm1:r', type: 'reasoning', text: 'Check tests first', state: 'done' },
            { id: 'm1:t1', type: 'tool', toolId: 'bash_1' },
            { id: 'm1:missing', type: 'tool', toolId: 'missing_tool_id' },
            { id: 'm1:t2', type: 'tool', toolId: 'edit_1' },
            { id: 'm1:txt', type: 'text', text: 'Updated index.ts.', state: 'done' },
          ],
          tools: [
            {
              id: 'bash_1',
              name: 'read_file',
              title: 'Read package.json',
              state: 'completed',
              input: { path: '/etc/hosts' },
              output: 'remote stdout',
            },
            {
              id: 'edit_1',
              name: 'Edit',
              title: 'Edit src/index.ts',
              state: 'completed',
              diff: {
                path: 'src/index.ts',
                kind: 'modify',
                unifiedDiff: '--- a/src/index.ts\n+++ b/src/index.ts\n@@ -1,1 +1,1 @@\n-a\n+b',
                additions: 1,
                deletions: 1,
              },
            },
          ],
        },
      ],
      pendingInteractions: [],
      queuedPrompts: [],
      slashCommands: [],
      submitting: false,
    };

    const project = createSshAgentConversationProjector('prof-1:ca_1');
    const snapshot = project(state, conversation, 'Claude Code · Build Box');

    expect(snapshot.freshness).toEqual({ state: 'current' });
    expect(snapshot.liveMessages).toHaveLength(1);
    const projected = snapshot.liveMessages[0];
    expect(projected.state).toBe('success');
    expect(projected.display.status).toBe('success');
    expect(projected.actions).toEqual({});

    const parts = projected.display.data.parts ?? [];
    expect(projected.display.data.partKeys).toHaveLength(parts.length);
    expect(parts[0]).toEqual({ type: 'reasoning', text: 'Check tests first', state: 'done' });
    expect(parts[1]).toMatchObject({
      type: 'dynamic-tool',
      toolName: 'ssh_agent_tool',
      state: 'output-available',
      input: undefined,
    });
    expect(parts[2]).toMatchObject({
      type: 'dynamic-tool',
      toolName: 'file_diff',
      state: 'output-available',
    });

    expect(projected.tools?.[0]).toMatchObject({
      title: 'Read package.json',
      state: 'completed',
    });
    expect(projected.tools?.[1]?.output).toEqual({
      kind: 'inline',
      value: {
        kind: 'json',
        complete: true,
        value: {
          kind: 'file-diff',
          path: 'src/index.ts',
          diffKind: 'modify',
          unifiedDiff: '--- a/src/index.ts\n+++ b/src/index.ts\n@@ -1,1 +1,1 @@\n-a\n+b',
          additions: 1,
          deletions: 1,
        },
      },
    });
  });

  it('projects pending approvals and questions and forwards responses to the conversation', async () => {
    const conversation = makeConversation();
    const state: SshCodingAgentConversationState = {
      phase: 'current',
      profileId: 'prof-1',
      profileName: 'Build Box',
      sessionId: 'ca_1',
      engineId: 'codex',
      workingDirectory: '/srv/app',
      supervisor: 'nohup',
      permissionMode: 'ask',
      lifecycleState: 'awaiting-approval',
      alive: true,
      lastSeq: 4,
      messages: [],
      pendingInteractions: [
        {
          id: 'appr_1',
          kind: 'approval',
          title: 'Run git status',
          toolName: 'bash',
          input: { command: 'git status' },
          createdAt: '2026-12-17T10:00:00.000Z',
        },
        {
          id: 'q_1',
          kind: 'question',
          title: 'Target branch',
          questions: [
            {
              id: 'branch',
              question: 'Which branch?',
              options: [{ id: 'main', label: 'main' }],
            },
          ],
          createdAt: '2026-12-17T10:00:01.000Z',
        },
      ],
      queuedPrompts: [],
      slashCommands: [],
      submitting: false,
    };

    const project = createSshAgentConversationProjector('prof-1:ca_1');
    const snapshot = project(state, conversation, 'Codex · Build Box');

    expect(snapshot.executions).toHaveLength(1);
    expect(snapshot.executions[0].state).toBe('awaiting-approval');
    expect(snapshot.interactions).toHaveLength(2);
    expect(snapshot.interactions[0].kind).toBe('decision');
    expect(snapshot.interactions[1].kind).toBe('question');

    const approvalOutcome = await snapshot.interactions[0].respond?.execute({ kind: 'approve' });
    expect(approvalOutcome).toEqual({ state: 'applied', value: undefined });
    expect(conversation.respond).toHaveBeenCalledWith('appr_1', { kind: 'approve' });

    const answerOutcome = await snapshot.interactions[1].respond?.execute({
      kind: 'answer',
      answers: { 'Which branch?': 'main' },
    });
    expect(answerOutcome).toEqual({ state: 'applied', value: undefined });
    expect(conversation.respond).toHaveBeenCalledWith('q_1', {
      kind: 'answer',
      answers: { 'Which branch?': 'main' },
    });
  });
});
