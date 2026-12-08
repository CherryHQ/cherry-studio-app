import * as fc from 'fast-check';

import type {
  AgentApprovalView,
  AgentEvent,
  AgentMessageView,
  AgentProtocol,
  AgentSessionSnapshot,
  AgentTurnView,
} from '@/shared/contracts/agent';
import { fastCheckParams } from '@/shared/utils/__tests__/_fastCheck';

import { AgentSessionChatClient, isAgentSessionBusy } from '../AgentSessionChatClient';

function createEmptySnapshot(sessionId = 'session-1'): AgentSessionSnapshot {
  return {
    activeTurn: null,
    queuedInputs: [],
    activeUserMessage: null,
    agent: { id: 'agent-1', name: 'Agent' },
    capabilities: { approvals: true, attachments: false, reasoning: true, tools: true },
    pendingApprovals: [],
    pendingQuestion: null,
    hasHistoryBeforeActiveTurn: null,
    session: {
      agentId: 'agent-1',
      createdAt: '2026-08-25T00:00:00.000Z',
      forkBoundaryMessageId: null,
      forkedFromSessionId: null,
      id: sessionId,
      name: '',
      isNameManuallyEdited: false,
      updatedAt: '2026-08-25T00:00:00.000Z',
    },
    streamingMessage: null,
  };
}

function createAssistantMessage(
  id: string,
  turnId: string,
  status: AgentMessageView['status'],
  text: string,
): AgentMessageView {
  return {
    id,
    sessionId: 'session-1',
    turnId,
    role: 'assistant',
    status,
    parts: [
      {
        id: `${id}-text`,
        type: 'text',
        text,
        state: status === 'streaming' ? 'streaming' : 'done',
      },
    ],
    stats: null,
    modelId: null,
    inferenceSnapshot: null,
    createdAt: '2026-10-16T00:00:00.000Z',
    updatedAt: '2026-10-16T00:00:00.000Z',
  };
}

function createTurn(
  id: string,
  assistantMessageId: string,
  status: AgentTurnView['status'],
): AgentTurnView {
  return {
    id,
    sessionId: 'session-1',
    assistantMessageId,
    status,
    startedAt: '2026-10-16T00:00:00.000Z',
    endedAt: status === 'running' ? null : '2026-10-16T00:00:05.000Z',
    error: null,
  };
}

function createApproval(id: string, turnId: string): AgentApprovalView {
  return {
    id,
    sessionId: 'session-1',
    turnId,
    toolCallId: `call-${id}`,
    toolRef: { source: 'builtin', capabilityId: 'web_search' },
    displayName: 'Web Search',
    input: { query: 'test' },
    status: 'pending',
  };
}

function createMockProtocol(
  onObserve: (sessionId: string, listener: (event: AgentEvent) => void) => void,
): AgentProtocol {
  return {
    observeSession: jest.fn(async (sessionId, listener) => {
      onObserve(sessionId, listener);
      return {
        snapshot: createEmptySnapshot(sessionId),
        unsubscribe: jest.fn(),
      };
    }),
  } as unknown as AgentProtocol;
}

const TERMINAL_TURN_STATUSES: readonly AgentTurnView['status'][] = [
  'completed',
  'failed',
  'cancelled',
  'interrupted',
];

const action = fc.oneof(
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('message') }) },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('advance'), ms: fc.integer({ min: 50, max: 449 }) }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('request'), index: fc.integer({ min: 0, max: 2 }) }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('resolve'), index: fc.integer({ min: 0, max: 2 }) }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('finalize'),
      status: fc.constantFrom(...TERMINAL_TURN_STATUSES),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('delete') }) },
);

describe('AgentSessionChatClient state-machine invariants', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('preserves invariants I1-I5 across generated event sequences', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(action, { maxLength: 35, size: 'max' }),
        fc.boolean(),
        async (actions, failRuntime) => {
          let listener!: (event: AgentEvent) => void;
          const protocol = createMockProtocol((_sessionId, nextListener) => {
            listener = nextListener;
          });
          const client = new AgentSessionChatClient(protocol);
          client.subscribe('session-1', () => {});

          await client.observe('session-1');

          const turnId = 'turn-1';
          const messageId = 'assistant-1';
          const partId = `${messageId}-text`;

          // Reference model for lossless text tracking and approval uniqueness.
          let expectedText = '';
          let isCreated = false;
          let isFinalized = false;
          let isDeleted = false;
          let isRuntimeFailed = false;
          const expectedApprovals = new Set<string>();

          const sequence = failRuntime ? [...actions, { kind: 'runtimeFailed' } as const] : actions;
          try {
            for (const [step, action] of sequence.entries()) {
              if (!isCreated && action.kind === 'message') {
                isCreated = true;
                listener({ type: 'turn.updated', turn: createTurn(turnId, messageId, 'running') });
                listener({
                  type: 'message.created',
                  message: createAssistantMessage(messageId, turnId, 'streaming', ''),
                });
              } else if (isCreated && !isFinalized && !isDeleted && action.kind === 'message') {
                const chunk = `c${step}_`;
                expectedText += chunk;
                listener({
                  type: 'message.delta',
                  messageId,
                  delta: { op: 'text.append', partId, text: chunk },
                });
              } else if (action.kind === 'advance') {
                jest.advanceTimersByTime(action.ms);
              } else if (isCreated && !isDeleted && action.kind === 'request') {
                const approvalId = `approval-${action.index}`;
                // Still emit late approval.requested after finalization to verify I2 rejects zombie gates.
                if (!isFinalized) {
                  expectedApprovals.add(approvalId);
                }
                listener({
                  type: 'approval.requested',
                  approval: createApproval(approvalId, turnId),
                });
              } else if (expectedApprovals.size > 0 && action.kind === 'resolve') {
                const approvalId = [...expectedApprovals][action.index % expectedApprovals.size];
                expectedApprovals.delete(approvalId);
                listener({
                  type: 'approval.resolved',
                  approval: { ...createApproval(approvalId, turnId), status: 'approved' },
                });
              } else if (isCreated && !isFinalized && !isDeleted && action.kind === 'finalize') {
                isFinalized = true;
                listener({
                  type: 'message.finalized',
                  message: createAssistantMessage(messageId, turnId, 'success', expectedText),
                });
                listener({
                  type: 'turn.updated',
                  turn: createTurn(turnId, messageId, action.status),
                });
                expectedApprovals.clear();
              } else if (isCreated && isFinalized && !isDeleted && action.kind === 'delete') {
                isDeleted = true;
                listener({
                  type: 'turn.deleted',
                  turnId,
                  messageIds: [messageId],
                });
                expectedApprovals.clear();
              } else if (action.kind === 'runtimeFailed') {
                isRuntimeFailed = true;
                listener({ type: 'runtime.failed' });
                expectedApprovals.clear();
              }

              const state = client.getState('session-1');

              // I3: pendingApprovals never has duplicate IDs and matches the reference set.
              const approvalIds = state.pendingApprovals.map((a) => a.id);
              expect(new Set(approvalIds).size).toBe(approvalIds.length);
              if (!isRuntimeFailed && !isDeleted) {
                expect(new Set(approvalIds)).toEqual(expectedApprovals);
              }

              // I2: terminal turns always clear pending approvals and pending questions.
              if (state.activeTurn && TERMINAL_TURN_STATUSES.includes(state.activeTurn.status)) {
                expect(state.pendingApprovals).toEqual([]);
                expect(state.pendingQuestion).toBeNull();
                expect(isAgentSessionBusy(state)).toBe(false);
              }

              // I4: deleted turns remove their messages and clear activeTurn.
              if (isDeleted) {
                expect(state.liveMessages.some((m) => m.id === messageId)).toBe(false);
                expect(state.activeTurn).toBeNull();
                expect(state.pendingApprovals).toEqual([]);
                expect(state.pendingQuestion).toBeNull();
              }

              // I5: runtime.failed moves status to error and clears contextUsages.
              if (isRuntimeFailed) {
                expect(state.status).toBe('error');
                expect(state.contextUsages).toEqual([]);
              }
            }

            // Flush all pending timers and verify I1 (lossless text) for non-deleted messages.
            jest.runAllTimers();
            const settledState = client.getState('session-1');
            if (isCreated && !isDeleted && !isRuntimeFailed) {
              const msg = settledState.liveMessages.find((m) => m.id === messageId);
              expect(msg).toBeDefined();
              const textPart = msg?.parts.find((p) => p.type === 'text');
              expect(textPart && textPart.type === 'text' ? textPart.text : undefined).toBe(
                expectedText,
              );
            }
          } finally {
            client.dispose();
          }
        },
      ),
      fastCheckParams(9973, 60),
    );
  });

  it('cancels a pending message flush when disposing an observed session (I6)', async () => {
    let listener!: (event: AgentEvent) => void;
    const client = new AgentSessionChatClient(
      createMockProtocol((_sessionId, nextListener) => {
        listener = nextListener;
      }),
    );
    const onChange = jest.fn();
    client.subscribe('session-1', onChange);
    await client.observe('session-1');
    const message = createAssistantMessage('assistant', 'turn', 'streaming', '');
    listener({ type: 'message.created', message });
    const timersBeforeDelta = jest.getTimerCount();
    listener({
      type: 'message.delta',
      messageId: message.id,
      delta: { op: 'text.append', partId: 'assistant-text', text: 'pending' },
    });
    expect(jest.getTimerCount()).toBe(timersBeforeDelta + 1);
    onChange.mockClear();

    client.dispose();

    expect(jest.getTimerCount()).toBe(timersBeforeDelta);
    jest.advanceTimersByTime(10_000);
    expect(onChange).not.toHaveBeenCalled();
  });
});
