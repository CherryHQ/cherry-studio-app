import { createElement } from 'react';
import { AppState } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useConversationClientLifecycle } from '@/frontend/appShell/conversation/useConversationClientLifecycle';
import type {
  AgentEvent,
  AgentMessageView,
  AgentProtocol,
  AgentSessionObservation,
  AgentSessionSnapshot,
  AgentTurnView,
} from '@/shared/contracts/agent';
import { AgentProtocolError } from '@/shared/contracts/agent';
import { createUniqueModelId } from '@/shared/data/types/model';

import { AgentSessionChatClient, isAgentSessionBusy } from '../AgentSessionChatClient';

function deferred<TValue>() {
  let resolve!: (value: TValue) => void;
  const promise = new Promise<TValue>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function snapshot(): AgentSessionSnapshot {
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
      id: 'session-1',
      name: '',
      isNameManuallyEdited: false,
      updatedAt: '2026-08-25T00:00:00.000Z',
    },
    streamingMessage: null,
  };
}

test('sends a scope opt-in only with an explicit local session choice', async () => {
  const protocol = protocolWithObservation(async () => ({
    snapshot: {
      ...snapshot(),
      pendingApprovals: [
        {
          sessionId: 'session-1',
          id: 'approval',
          turnId: 'turn',
          toolCallId: 'call',
          status: 'pending',
          toolRef: { source: 'builtin', capabilityId: 'run_workspace' },
          displayName: 'Run',
          input: { action: 'npm', args: ['example'] },
          canRemember: true,
        },
      ],
    },
    unsubscribe() {},
  }));
  const client = new AgentSessionChatClient(protocol);
  const unsubscribe = client.subscribe('session-1', () => {});
  try {
    await client.observe('session-1');
    await client.respondApproval('session-1', 'approval', 'approve', true);
    expect(protocol.respondApproval).toHaveBeenCalledWith({
      sessionId: 'session-1',
      turnId: 'turn',
      approvalId: 'approval',
      decision: 'approve',
      rememberForSession: true,
    });
  } finally {
    unsubscribe();
    client.dispose();
  }
});

test('restores context usage and applies idle compaction updates without message events', async () => {
  let listener!: (event: AgentEvent) => void;
  const protocol = protocolWithObservation(
    jest.fn(async (_sessionId: string, next: typeof listener) => {
      listener = next;
      return {
        snapshot: {
          ...snapshot(),
          contextUsages: [{ messageId: 'answer', tokens: 90_000 }],
        },
        unsubscribe() {},
      };
    }),
  );
  const client = new AgentSessionChatClient(protocol);
  const unsubscribe = client.subscribe('session-1', () => {});
  try {
    await client.observe('session-1');
    expect(client.getState('session-1').contextUsages).toEqual([
      { messageId: 'answer', tokens: 90_000 },
    ]);
    listener({
      type: 'context.usage.updated',
      usages: [{ messageId: 'answer', tokens: 12_000 }],
    });
    expect(client.getState('session-1').contextUsages).toEqual([
      { messageId: 'answer', tokens: 12_000 },
    ]);
    expect(client.getState('session-1').activeTurn).toBeNull();
    expect(client.getState('session-1').liveMessages).toEqual([]);
    listener({ type: 'runtime.failed' });
    expect(client.getState('session-1').contextUsages).toEqual([]);
  } finally {
    unsubscribe();
    client.dispose();
  }
});

test('observes a removable queue without inventing an active execution and reconciles placement races', async () => {
  const queued = {
    turnId: 'waiting',
    userMessage: { ...userMessage(), id: 'waiting-user', turnId: 'waiting' },
    assistantMessageId: 'waiting-answer',
  };
  let listener: ((event: AgentEvent) => void) | undefined;
  let current: AgentSessionSnapshot = { ...snapshot(), queuedInputs: [queued] };
  const protocol = protocolWithObservation(
    jest.fn(async (_sessionId: string, next: (event: AgentEvent) => void) => {
      listener = next;
      return { snapshot: current, unsubscribe() {} };
    }),
  );
  const client = new AgentSessionChatClient(protocol);
  const unsubscribe = client.subscribe('session-1', () => {});
  try {
    await client.observe('session-1');
    expect(client.getState('session-1').activeTurn).toBeNull();
    expect(client.getState('session-1').queuedInputs).toEqual([queued]);
    expect(client.getState('session-1').liveMessages).toEqual([]);
    expect(isAgentSessionBusy(client.getState('session-1'))).toBe(true);
    listener!({ type: 'queue.updated', inputs: [] });
    expect(isAgentSessionBusy(client.getState('session-1'))).toBe(false);
    const active: AgentTurnView = {
      id: 'waiting',
      sessionId: 'session-1',
      assistantMessageId: 'waiting-answer',
      status: 'running',
      startedAt: '2026-10-16T00:00:00.000Z',
      endedAt: null,
      error: null,
    };
    current = { ...snapshot(), activeTurn: active, queuedInputs: [] };
    protocol.cancelQueuedInput.mockResolvedValueOnce('already-started');
    await expect(client.cancelQueuedInput('session-1', 'waiting')).resolves.toBe('already-started');
    expect(client.getState('session-1').activeTurn).toEqual(active);
    expect(protocol.cancelTurn).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
    client.dispose();
  }
});

test('moves an unplaced steer from the live transcript back to the ordinary queue', async () => {
  let listener!: (event: AgentEvent) => void;
  const protocol = protocolWithObservation(async (_sessionId, next) => {
    listener = next;
    return { snapshot: snapshot(), unsubscribe() {} };
  });
  const client = new AgentSessionChatClient(protocol);
  const unsubscribe = client.subscribe('session-1', () => {});
  try {
    await client.observe('session-1');
    const user = userMessage();
    const assistant = assistantMessage();
    listener({ type: 'message.created', message: user });
    listener({ type: 'message.created', message: assistant });
    expect(client.getState('session-1').liveMessages).toEqual([user, assistant]);

    const queued = { turnId: 'turn-1', userMessage: user, assistantMessageId: assistant.id };
    listener({ type: 'queue.updated', inputs: [queued] });
    expect(client.getState('session-1')).toMatchObject({
      liveMessages: [],
      queuedInputs: [queued],
      enteringUserMessageId: undefined,
    });

    listener({ type: 'queue.updated', inputs: [] });
    listener({ type: 'message.created', message: user });
    expect(client.getState('session-1').liveMessages).toEqual([user]);
  } finally {
    unsubscribe();
    client.dispose();
  }
});

function userMessage(): AgentMessageView {
  return {
    createdAt: '2026-08-25T00:00:00.000Z',
    id: 'user-1',
    parts: [{ id: 'input-0', state: 'done', text: 'Hello', type: 'text' }],
    role: 'user',
    sessionId: 'session-1',
    status: 'success',
    turnId: 'turn-1',
    updatedAt: '2026-08-25T00:00:00.000Z',
    stats: null,
    modelId: null,
    inferenceSnapshot: null,
  };
}

function assistantMessage(): AgentMessageView {
  return {
    createdAt: '2026-08-25T00:00:00.000Z',
    id: 'assistant-1',
    parts: [{ id: 'text-1', state: 'streaming', text: '', type: 'text' }],
    role: 'assistant',
    sessionId: 'session-1',
    status: 'streaming',
    turnId: 'turn-1',
    updatedAt: '2026-08-25T00:00:00.000Z',
    stats: null,
    modelId: null,
    inferenceSnapshot: null,
  };
}

function protocolWithObservation(
  observeSession: AgentProtocol['observeSession'],
): jest.Mocked<AgentProtocol> {
  return {
    cancelSubmission: jest.fn(),
    compactContext: jest.fn(),
    steerQueuedInput: jest.fn(),
    cancelTurn: jest.fn(),
    cancelQueuedInput: jest.fn<
      ReturnType<AgentProtocol['cancelQueuedInput']>,
      Parameters<AgentProtocol['cancelQueuedInput']>
    >(async () => 'withdrawn'),
    clearWorkingStorage: jest.fn(),
    isAccepting: jest.fn(() => true),
    subscribeAccepting: jest.fn((_listener: () => void) => () => {}),
    deleteSession: jest.fn(),
    deleteTurn: jest.fn(),
    editUserMessage: jest.fn(),
    forkSession: jest.fn(),
    retryMessage: jest.fn(),
    editMessage: jest.fn(),
    readReasoning: jest.fn(),
    readToolOutput: jest.fn(),
    selectMessage: jest.fn(),
    getWorkingStorageSize: jest.fn(),
    getSessionStatus: jest.fn<
      ReturnType<AgentProtocol['getSessionStatus']>,
      Parameters<AgentProtocol['getSessionStatus']>
    >(() => null),
    subscribeSessionStatus: jest.fn<
      ReturnType<AgentProtocol['subscribeSessionStatus']>,
      Parameters<AgentProtocol['subscribeSessionStatus']>
    >(() => () => undefined),
    getSessionStatusIds: jest.fn(() => []),
    subscribeSessionStatuses: jest.fn<
      ReturnType<AgentProtocol['subscribeSessionStatuses']>,
      Parameters<AgentProtocol['subscribeSessionStatuses']>
    >(() => () => undefined),
    observeSession: jest.fn(observeSession),
    renameSession: jest.fn(),
    respondApproval: jest.fn(),
    respondQuestion: jest.fn(),
    startSession: jest.fn(),
    submitMessage: jest.fn(),
  };
}

async function waitForCall(mock: { mock: { calls: unknown[] } }): Promise<void> {
  for (let attempt = 0; attempt < 20 && mock.mock.calls.length === 0; attempt += 1) {
    await Promise.resolve();
  }
  expect(mock.mock.calls.length).toBeGreaterThan(0);
}

describe('AgentSessionChatClient', () => {
  test('hands the retry overlay to its reserved message before admission finishes', async () => {
    let publish!: (event: AgentEvent) => void;
    const protocol = protocolWithObservation(async (_id, listener) => {
      publish = listener;
      return { snapshot: snapshot(), unsubscribe: jest.fn() };
    });
    const admission = deferred<void>();
    protocol.retryMessage.mockImplementation(() => admission.promise);
    const client = new AgentSessionChatClient(protocol);
    const unsubscribe = client.subscribe('session-1', () => undefined);
    await client.observe('session-1');
    const retry = client.retryMessage({ sessionId: 'session-1', messageId: 'assistant-1' });
    expect(client.getState('session-1').pendingRetryMessageId).toBe('assistant-1');
    await waitForCall(protocol.retryMessage);
    const replacement: AgentMessageView = {
      ...assistantMessage(),
      turnId: 'retry-turn',
      status: 'pending',
      parts: [],
    };
    publish({ type: 'message.created', message: replacement });
    expect(client.getState('session-1').pendingRetryMessageId).toBeUndefined();
    expect(client.getState('session-1').isSubmitting).toBe(true);
    expect(client.getState('session-1').liveMessages).toEqual([replacement]);
    admission.resolve();
    await retry;
    expect(client.getState('session-1').isSubmitting).toBe(false);
    unsubscribe();
  });

  test('keeps live text on runtime failure and clears the error after refreshing the observation', async () => {
    let publish!: (event: AgentEvent) => void;
    const protocol = protocolWithObservation(async (_id, listener) => {
      publish = listener;
      return {
        snapshot: {
          ...snapshot(),
          contextStatus: 'compacting',
          streamingMessage: assistantMessage(),
        },
        unsubscribe: jest.fn(),
      };
    });
    const client = new AgentSessionChatClient(protocol);
    const release = client.subscribe('session-1', () => undefined);
    await client.observe('session-1');
    expect(client.getState('session-1').contextStatus).toBe('compacting');
    publish({ type: 'context.updated', status: 'compaction-failed' });
    expect(client.getState('session-1').contextStatus).toBe('compaction-failed');
    const stateBeforeDelta = client.getState('session-1');
    const text = 'An unfinished reference [cite:source-';
    publish({
      type: 'message.delta',
      messageId: 'assistant-1',
      delta: { op: 'text.append', partId: 'text-1', text },
    });
    expect(client.getState('session-1')).toBe(stateBeforeDelta);

    publish({ type: 'runtime.failed' });
    expect(client.getState('session-1')).toMatchObject({
      status: 'error',
      contextStatus: null,
      liveMessages: [
        {
          id: 'assistant-1',
          status: 'streaming',
          parts: [{ id: 'text-1', text, state: 'streaming' }],
        },
      ],
      error: { view: { code: 'EXECUTION_UNAVAILABLE' } },
    });
    await client.refresh('session-1');
    expect(protocol.observeSession).toHaveBeenCalledTimes(2);
    expect(client.getState('session-1')).toMatchObject({
      status: 'ready',
      contextStatus: 'compacting',
    });
    expect(client.getState('session-1').error).toBeUndefined();
    release();
    client.dispose();
  });

  test('reconciles the mounted transcript after storage recovers automatically', async () => {
    let publish!: (event: AgentEvent) => void;
    let current: AgentSessionSnapshot = { ...snapshot(), streamingMessage: assistantMessage() };
    const protocol = protocolWithObservation(async (_id, listener) => {
      publish = listener;
      return { snapshot: current, unsubscribe() {} };
    });
    const refreshed = deferred<void>();
    const onTranscriptChanged = jest.fn().mockImplementationOnce(() => {});
    onTranscriptChanged.mockImplementation(() => refreshed.resolve());
    const client = new AgentSessionChatClient(protocol, { onTranscriptChanged });
    const unsubscribe = client.subscribe('session-1', () => {});
    try {
      await client.observe('session-1');
      expect(client.getState('session-1').liveMessages).toEqual([assistantMessage()]);
      current = snapshot();
      publish({ type: 'runtime.recovered' });
      await refreshed.promise;
      expect(client.getState('session-1')).toMatchObject({
        liveMessages: [],
        status: 'ready',
      });
      expect(protocol.observeSession).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
      client.dispose();
    }
  });

  test('clears stale observation on runtime.failed so submitting a message reobserves and recovers state', async () => {
    let publish!: (event: AgentEvent) => void;
    const protocol = protocolWithObservation(async (_id, listener) => {
      publish = listener;
      return { snapshot: snapshot(), unsubscribe() {} };
    });
    const client = new AgentSessionChatClient(protocol);
    const unsubscribe = client.subscribe('session-1', () => {});
    try {
      await client.observe('session-1');
      publish({ type: 'runtime.failed' });
      expect(client.getState('session-1')).toMatchObject({
        status: 'error',
        error: { view: { code: 'EXECUTION_UNAVAILABLE', retryable: true } },
      });

      await client.submitMessage({
        sessionId: 'session-1',
        userMessageId: 'user-2',
        assistantMessageId: 'assistant-2',
        parts: [{ type: 'text', text: 'Retry after failure' }],
      });

      expect(protocol.observeSession).toHaveBeenCalledTimes(2);
      expect(protocol.submitMessage).toHaveBeenCalledTimes(1);
      expect(client.getState('session-1')).toMatchObject({
        status: 'ready',
      });
      expect(client.getState('session-1').error).toBeUndefined();
    } finally {
      unsubscribe();
      client.dispose();
    }
  });

  test.each([
    ['session-isolated', 'SESSION_RECOVERY_FAILED'],
    ['storage-unavailable', 'EXECUTION_UNAVAILABLE'],
  ] as const)(
    'preserves the terminal %s failure across foreground observation',
    async (reason, code) => {
      let publish!: (event: AgentEvent) => void;
      const error = new AgentProtocolError({ code, message: 'Unavailable', retryable: false });
      const protocol = protocolWithObservation(async (_id, listener) => {
        publish = listener;
        return { snapshot: snapshot(), unsubscribe() {} };
      });
      const client = new AgentSessionChatClient(protocol);
      const release = client.subscribe('session-1', () => {});
      try {
        await client.observe('session-1');
        publish({ type: 'runtime.failed', reason });
        const terminal = { status: 'error', error: { view: { code, retryable: false } } };
        expect(client.getState('session-1')).toMatchObject(terminal);

        client.pauseObservedSessions();
        await client.observe('session-1');
        expect(protocol.observeSession).toHaveBeenCalledTimes(1);

        jest.mocked(protocol.observeSession).mockRejectedValueOnce(error);
        await client.resumeObservedSessions();
        expect(client.getState('session-1')).toMatchObject(terminal);
      } finally {
        release();
        client.dispose();
      }
    },
  );

  test('admits a follow-up without replacing the streaming turn and keeps retries blocked', async () => {
    const activeTurn = {
      id: 'turn-1',
      sessionId: 'session-1',
      status: 'running' as const,
      assistantMessageId: 'assistant-1',
      startedAt: '2026-08-25T00:00:00.000Z',
      endedAt: null,
      error: null,
    };
    const protocol = protocolWithObservation(async () => ({
      snapshot: { ...snapshot(), activeTurn, streamingMessage: assistantMessage() },
      unsubscribe: jest.fn(),
    }));
    const client = new AgentSessionChatClient(protocol);
    const unsubscribe = client.subscribe('session-1', () => undefined);
    await client.observe('session-1');
    const before = client.getState('session-1');
    await client.submitMessage({
      sessionId: 'session-1',
      userMessageId: 'queued-user',
      assistantMessageId: 'queued-answer',
      parts: [{ type: 'text', text: 'Follow up' }],
    });
    expect(client.getState('session-1').activeTurn).toEqual(activeTurn);
    expect(client.getState('session-1').liveMessages).toEqual(before.liveMessages);
    expect(isAgentSessionBusy(client.getState('session-1'))).toBe(true);
    await expect(
      client.retryMessage({ sessionId: 'session-1', messageId: 'assistant-1' }),
    ).rejects.toMatchObject({ view: { code: 'SESSION_BUSY' } });
    expect(protocol.submitMessage).toHaveBeenCalledTimes(1);
    unsubscribe();
    client.dispose();
  });

  test('reobserving restores a completed selected answer beside its running sibling', async () => {
    const first = { ...assistantMessage(), parentId: userMessage().id };
    const second = { ...first, id: 'assistant-2' };
    let current: AgentSessionSnapshot = {
      ...snapshot(),
      session: { ...snapshot().session, activeNodeId: first.id },
      activeUserMessage: userMessage(),
      streamingMessage: first,
      additionalMessages: [second],
    };
    const client = new AgentSessionChatClient(
      protocolWithObservation(async () => ({ snapshot: current, unsubscribe() {} })),
    );
    const release = client.subscribe('session-1', () => {});
    try {
      await client.observe('session-1');
      client.pauseObservedSessions();
      const completed: AgentMessageView = {
        ...first,
        status: 'success',
        parts: [{ id: 'text-1', type: 'text', text: 'Completed answer', state: 'done' }],
      };
      current = { ...current, streamingMessage: second, additionalMessages: [completed] };
      await client.resumeObservedSessions();
      expect(client.getState('session-1').snapshot?.session.activeNodeId).toBe(first.id);
      expect(client.getState('session-1').liveMessages).toEqual([userMessage(), completed, second]);
      expect(isAgentSessionBusy(client.getState('session-1'))).toBe(true);
    } finally {
      release();
      client.dispose();
    }
  });

  test('only refreshes subscribed sessions after observation has been paused', async () => {
    const protocol = protocolWithObservation(async () => ({
      snapshot: snapshot(),
      unsubscribe() {},
    }));
    const client = new AgentSessionChatClient(protocol);
    const refresh = jest.spyOn(client, 'refresh');
    const subscribeAppState = jest
      .spyOn(AppState, 'addEventListener')
      .mockReturnValue({ remove: jest.fn() });
    const release = client.subscribe('session-1', () => {});
    let lifecycle: ReactTestRenderer | undefined;
    function Lifecycle() {
      useConversationClientLifecycle(client);
      return null;
    }

    try {
      await act(async () => {
        lifecycle = create(createElement(Lifecycle));
      });
      const [, changeAppState] = subscribeAppState.mock.calls[0]!;
      await client.observe('session-1');
      const originalRevision = client.getState('session-1').transcriptRevision;

      await client.resumeObservedSessions();
      await act(async () => {
        changeAppState('inactive');
        changeAppState('active');
      });
      expect(refresh).not.toHaveBeenCalled();
      expect(protocol.observeSession).toHaveBeenCalledTimes(1);
      expect(client.getState('session-1').transcriptRevision).toBe(originalRevision);

      client.pauseObservedSessions();
      await client.resumeObservedSessions();
      const resumedRevision = client.getState('session-1').transcriptRevision;
      expect(resumedRevision).toBe((originalRevision ?? 0) + 1);
      await client.resumeObservedSessions();
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(protocol.observeSession).toHaveBeenCalledTimes(2);
      expect(client.getState('session-1').transcriptRevision).toBe(resumedRevision);
    } finally {
      release();
      await act(async () => lifecycle?.unmount());
      subscribeAppState.mockRestore();
    }
  });

  test('pauses live observation in background and restores missed text from the next snapshot', async () => {
    let publish!: (event: AgentEvent) => void;
    let snapshotText = 'before';
    const unsubscribeObservation = jest.fn();
    const protocol = protocolWithObservation(async (_sessionId, listener) => {
      publish = listener;
      return {
        snapshot: {
          ...snapshot(),
          streamingMessage: {
            ...assistantMessage(),
            parts: [{ id: 'text-1', state: 'streaming', text: snapshotText, type: 'text' }],
          },
        },
        unsubscribe: unsubscribeObservation,
      };
    });
    const refreshed = deferred<void>();
    const client = new AgentSessionChatClient(protocol, {
      onSnapshotInstalled: (_id, _snapshot, { isRefresh }) => {
        if (isRefresh) refreshed.resolve();
      },
    });
    function Lifecycle() {
      useConversationClientLifecycle(client);
      return null;
    }
    const subscribeAppState = jest
      .spyOn(AppState, 'addEventListener')
      .mockReturnValue({ remove: jest.fn() });
    let lifecycle: ReactTestRenderer | undefined;
    const release = client.subscribe('session-1', () => undefined);
    try {
      await act(async () => {
        lifecycle = create(createElement(Lifecycle));
      });
      const [, changeAppState] = subscribeAppState.mock.calls[0]!;
      await client.observe('session-1');
      const originalRevision = client.getState('session-1').transcriptRevision;
      const stalePublish = publish;
      changeAppState('background');
      expect(unsubscribeObservation).toHaveBeenCalledTimes(1);
      snapshotText = 'before and after';
      stalePublish({
        type: 'message.delta',
        messageId: 'assistant-1',
        delta: { op: 'text.append', partId: 'text-1', text: ' stale' },
      });
      await client.observe('session-1');
      expect(protocol.observeSession).toHaveBeenCalledTimes(1);
      expect(client.getState('session-1').liveMessages[0]?.parts[0]).toMatchObject({
        text: 'before',
      });

      changeAppState('active');
      await refreshed.promise;
      expect(protocol.observeSession).toHaveBeenCalledTimes(2);
      expect(client.getState('session-1').transcriptRevision).toBe((originalRevision ?? 0) + 1);
      expect(client.getState('session-1').liveMessages[0]?.parts[0]).toMatchObject({
        text: 'before and after',
      });
    } finally {
      release();
      await act(async () => lifecycle?.unmount());
      subscribeAppState.mockRestore();
    }
  });

  test('restores a live question from observation and rejects responses after it resolves', async () => {
    const question = {
      turnId: 'turn-1',
      toolCallId: 'question-1',
      question: {
        questions: [
          {
            id: 'focus',
            question: 'Choose a focus',
            selection: 'single' as const,
            options: [
              { id: 'a', label: 'Writing' },
              { id: 'b', label: 'Reading' },
            ],
          },
        ],
      },
    };
    let publish!: (event: AgentEvent) => void;
    const protocol = protocolWithObservation(async (_id, listener) => {
      publish = listener;
      return { snapshot: { ...snapshot(), pendingQuestion: question }, unsubscribe: jest.fn() };
    });
    protocol.respondQuestion.mockImplementation(async () => {
      publish({ type: 'question.updated', question: null });
    });
    const client = new AgentSessionChatClient(protocol);
    await client.observe('session-1');
    expect(client.getState('session-1').pendingQuestion).toEqual(question);
    const answer = {
      answers: [{ questionId: 'focus', selectedOptionIds: ['a'], text: '', skipped: false }],
    };
    await client.respondQuestion('session-1', 'question-1', answer);
    expect(protocol.respondQuestion).toHaveBeenCalledWith({
      sessionId: 'session-1',
      turnId: 'turn-1',
      toolCallId: 'question-1',
      answer,
    });
    expect(client.getState('session-1').pendingQuestion).toBeNull();
    await expect(client.respondQuestion('session-1', 'question-1', answer)).rejects.toThrow();
    expect(protocol.respondQuestion).toHaveBeenCalledTimes(1);
    client.dispose();
  });

  test('rejects a second retry or send during retry admission and releases the guard on failure', async () => {
    const protocol = protocolWithObservation(async () => ({
      snapshot: snapshot(),
      unsubscribe: jest.fn(),
    }));
    let rejectRetry!: (error: Error) => void;
    protocol.retryMessage.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectRetry = reject;
        }),
    );
    const client = new AgentSessionChatClient(protocol);
    const unsubscribe = client.subscribe('session-1', () => undefined);
    const first = client.retryMessage({ sessionId: 'session-1', messageId: 'assistant-1' });
    const rejected = expect(first).rejects.toThrow('preflight failed');
    await client.observe('session-1');
    await client.refresh('session-1');
    expect(client.getState('session-1').isSubmitting).toBe(true);
    expect(client.getState('session-1').pendingRetryMessageId).toBe('assistant-1');
    await expect(
      client.retryMessage({ sessionId: 'session-1', messageId: 'assistant-1' }),
    ).rejects.toMatchObject({ view: { code: 'SESSION_BUSY' } });
    await expect(
      client.submitMessage({
        sessionId: 'session-1',
        userMessageId: 'new-user',
        assistantMessageId: 'new-answer',
        parts: [{ type: 'text', text: 'next' }],
      }),
    ).rejects.toMatchObject({ view: { code: 'SESSION_BUSY' } });
    rejectRetry(new Error('preflight failed'));
    await rejected;
    expect(client.getState('session-1').isSubmitting).toBe(false);
    expect(client.getState('session-1').pendingRetryMessageId).toBeUndefined();
    expect(protocol.retryMessage).toHaveBeenCalledTimes(1);
    expect(protocol.submitMessage).not.toHaveBeenCalled();
    unsubscribe();
  });

  test('keeps explicit model selection outside the retry overlay across a refresh', async () => {
    const protocol = protocolWithObservation(async () => ({
      snapshot: snapshot(),
      unsubscribe: jest.fn(),
    }));
    let admitRetry!: () => void;
    protocol.retryMessage.mockImplementation(
      () =>
        new Promise((resolve) => {
          admitRetry = () => resolve();
        }),
    );
    const client = new AgentSessionChatClient(protocol);
    const unsubscribe = client.subscribe('session-1', () => undefined);
    const retry = client.retryMessage({
      sessionId: 'session-1',
      messageId: 'assistant-1',
      modelId: createUniqueModelId('provider', 'other'),
    });

    expect(client.getState('session-1').isSubmitting).toBe(true);
    await client.refresh('session-1');
    expect(client.getState('session-1').isSubmitting).toBe(true);
    expect(client.getState('session-1').pendingRetryMessageId).toBeUndefined();

    admitRetry();
    await retry;
    expect(client.getState('session-1').isSubmitting).toBe(false);
    unsubscribe();
  });

  test('admits an edit while the original exchange stays visible', async () => {
    const protocol = protocolWithObservation(async () => ({
      snapshot: snapshot(),
      unsubscribe: jest.fn(),
    }));
    const changed: string[] = [];
    let admitEdit!: () => void;
    protocol.editUserMessage.mockImplementation(
      () =>
        new Promise((resolve) => {
          admitEdit = () => resolve();
        }),
    );
    const client = new AgentSessionChatClient(protocol, {
      onTranscriptChanged: (sessionId) => changed.push(sessionId),
    });
    const unsubscribe = client.subscribe('session-1', () => undefined);
    const edit = client.editUserMessage({
      sessionId: 'session-1',
      messageId: 'user-1',
      text: 'Edited question',
    });

    expect(client.getState('session-1').isSubmitting).toBe(true);
    await client.refresh('session-1');
    expect(client.getState('session-1').isSubmitting).toBe(true);

    changed.length = 0;
    admitEdit();
    await edit;
    expect(protocol.editUserMessage).toHaveBeenCalledWith({
      sessionId: 'session-1',
      messageId: 'user-1',
      text: 'Edited question',
    });
    expect(changed).toEqual(['session-1']);
    expect(client.getState('session-1').isSubmitting).toBe(false);
    unsubscribe();
  });

  test('starts a durable Session without leaving an ownerless observation before navigation', async () => {
    const protocol = protocolWithObservation(async () => ({
      snapshot: snapshot(),
      unsubscribe: jest.fn(),
    }));
    protocol.startSession.mockResolvedValue(snapshot().session);
    const client = new AgentSessionChatClient(protocol);

    await client.startSession({
      agentId: 'agent-1',
      sessionId: 'session-1',
      userMessageId: 'user-1',
      assistantMessageId: 'assistant-1',
      parts: [{ text: 'Hello', type: 'text' }],
    });

    expect(protocol.startSession).toHaveBeenCalledWith({
      agentId: 'agent-1',
      sessionId: 'session-1',
      userMessageId: 'user-1',
      assistantMessageId: 'assistant-1',
      parts: [{ text: 'Hello', type: 'text' }],
    });
    expect(protocol.observeSession).not.toHaveBeenCalled();
  });

  test('keeps first-message admission busy and cancellable without observing an uncreated session', async () => {
    const admission = deferred<AgentSessionSnapshot['session']>();
    const protocol = protocolWithObservation(async () => ({
      snapshot: snapshot(),
      unsubscribe: jest.fn(),
    }));
    protocol.startSession.mockImplementation(() => admission.promise);
    const client = new AgentSessionChatClient(protocol);
    const input = {
      agentId: 'agent-1',
      sessionId: 'session-1',
      userMessageId: 'user-1',
      assistantMessageId: 'assistant-1',
      parts: [{ text: 'Hello', type: 'text' as const }],
    };
    const starting = client.startSession(input);
    try {
      expect(isAgentSessionBusy(client.getState(input.sessionId))).toBe(true);
      await expect(client.startSession(input)).rejects.toMatchObject({
        view: { code: 'SESSION_BUSY' },
      });
      await client.cancelTurn(input.sessionId);
      await client.cancelTurn(input.sessionId);
      expect(protocol.cancelSubmission).toHaveBeenCalledTimes(1);
      expect(protocol.cancelSubmission).toHaveBeenCalledWith({ sessionId: input.sessionId });
      expect(protocol.cancelTurn).not.toHaveBeenCalled();
      expect(protocol.observeSession).not.toHaveBeenCalled();
    } finally {
      // Reservation can already have committed when Stop arrives. A successful
      // admission stays navigable so its cancelled durable turn is not orphaned.
      admission.resolve(snapshot().session);
      await starting;
      expect(isAgentSessionBusy(client.getState(input.sessionId))).toBe(false);
      client.dispose();
    }
  });

  test('keeps an admitted Draft submission independent from destination observation', async () => {
    const protocol = protocolWithObservation(async () => {
      throw new Error('observation unavailable');
    });
    protocol.startSession.mockResolvedValue(snapshot().session);
    const client = new AgentSessionChatClient(protocol);

    await expect(
      client.startSession({
        agentId: 'agent-1',
        sessionId: 'session-1',
        userMessageId: 'user-1',
        assistantMessageId: 'assistant-1',
        parts: [{ text: 'Hello', type: 'text' }],
      }),
    ).resolves.toEqual(snapshot().session);
    expect(protocol.observeSession).not.toHaveBeenCalled();
  });

  test('forwards composer turn overrides with the submitted message', async () => {
    const protocol = protocolWithObservation(async () => ({
      snapshot: snapshot(),
      unsubscribe: jest.fn(),
    }));
    const client = new AgentSessionChatClient(protocol);

    await client.submitMessage({
      sessionId: 'session-1',
      userMessageId: 'user-1',
      assistantMessageId: 'assistant-1',
      parts: [{ text: 'Hello', type: 'text' }],
      modelId: 'provider::model-b',
      reasoningEffort: 'high',
    });

    expect(protocol.submitMessage).toHaveBeenCalledWith({
      modelId: 'provider::model-b',
      userMessageId: 'user-1',
      assistantMessageId: 'assistant-1',
      parts: [{ text: 'Hello', type: 'text' }],
      reasoningEffort: 'high',
      sessionId: 'session-1',
    });
  });

  test('applies events emitted after subscription but before the snapshot promise resolves', async () => {
    const observation = deferred<AgentSessionObservation>();
    let listener: ((event: AgentEvent) => void) | undefined;
    const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
      listener = nextListener;
      return observation.promise;
    });
    const client = new AgentSessionChatClient(protocol);

    const observing = client.observe('session-1');
    listener?.({ type: 'message.created', message: assistantMessage() });
    listener?.({
      type: 'message.delta',
      messageId: 'assistant-1',
      delta: { op: 'text.append', partId: 'text-1', text: 'Hello' },
    });
    observation.resolve({ snapshot: snapshot(), unsubscribe: jest.fn() });
    await observing;

    expect(client.getState('session-1')).toMatchObject({
      liveMessages: [
        {
          id: 'assistant-1',
          parts: [{ id: 'text-1', state: 'streaming', text: 'Hello', type: 'text' }],
        },
      ],
      status: 'ready',
    });
  });

  test('invalidates the durable transcript after installing a fresh observation snapshot', async () => {
    const protocol = protocolWithObservation(async () => ({
      snapshot: snapshot(),
      unsubscribe: jest.fn(),
    }));
    const onTranscriptChanged = jest.fn();
    const client = new AgentSessionChatClient(protocol, { onTranscriptChanged });

    await client.observe('session-1');

    expect(onTranscriptChanged).toHaveBeenCalledWith('session-1');
  });

  test('distinguishes initial snapshots from refreshes and preserves initial transcriptRevision', async () => {
    const firstSnapshot = snapshot();
    const protocol = protocolWithObservation(async () => ({
      snapshot: firstSnapshot,
      unsubscribe: jest.fn(),
    }));
    const onSnapshotInstalled = jest.fn();
    const onTranscriptChanged = jest.fn();
    const client = new AgentSessionChatClient(protocol, {
      onSnapshotInstalled,
      onTranscriptChanged,
    });

    await client.observe('session-1');
    expect(onSnapshotInstalled).toHaveBeenCalledWith('session-1', firstSnapshot, {
      isRefresh: false,
    });
    expect(onTranscriptChanged).not.toHaveBeenCalled();
    expect(client.getState('session-1').transcriptRevision).toBe(0);
    expect(client.getState('session-1').citationHistoryRevision).toBe(0);

    await client.refresh('session-1');
    expect(onSnapshotInstalled).toHaveBeenLastCalledWith('session-1', firstSnapshot, {
      isRefresh: true,
    });
    expect(client.getState('session-1').transcriptRevision).toBe(1);
    expect(client.getState('session-1').citationHistoryRevision).toBe(1);
  });

  test('invalidates Session queries when a user message advances conversation activity', async () => {
    let listener: ((event: AgentEvent) => void) | undefined;
    const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
      listener = nextListener;
      return { snapshot: snapshot(), unsubscribe: jest.fn() };
    });
    const onSessionChanged = jest.fn();
    const client = new AgentSessionChatClient(protocol, { onSessionChanged });
    await client.observe('session-1');

    listener?.({ type: 'message.created', message: userMessage() });
    listener?.({ type: 'message.created', message: assistantMessage() });

    expect(onSessionChanged).toHaveBeenCalledTimes(1);
    expect(onSessionChanged).toHaveBeenCalledWith('session-1');
  });

  test('refreshes the durable transcript when a message settles, not when it is created', async () => {
    let listener: ((event: AgentEvent) => void) | undefined;
    const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
      listener = nextListener;
      return { snapshot: snapshot(), unsubscribe: jest.fn() };
    });
    const onTranscriptChanged = jest.fn();
    const client = new AgentSessionChatClient(protocol, { onTranscriptChanged });
    await client.observe('session-1');
    onTranscriptChanged.mockClear();

    listener?.({ type: 'message.created', message: userMessage() });
    listener?.({ type: 'message.created', message: assistantMessage() });
    expect(client.getState('session-1').liveMessages.map((message) => message.id)).toEqual([
      'user-1',
      'assistant-1',
    ]);
    expect(onTranscriptChanged).not.toHaveBeenCalled();

    listener?.({
      type: 'message.finalized',
      message: { ...assistantMessage(), status: 'success' },
    });
    expect(onTranscriptChanged).toHaveBeenCalledTimes(1);
    expect(onTranscriptChanged).toHaveBeenCalledWith('session-1');
    expect(client.getState('session-1').transcriptRevision).toBe(1);
    expect(client.getState('session-1').citationHistoryRevision).toBe(0);

    listener?.({ type: 'message.edited', message: { ...assistantMessage(), status: 'success' } });
    expect(client.getState('session-1').transcriptRevision).toBe(2);
    expect(client.getState('session-1').citationHistoryRevision).toBe(1);
  });

  test('revises citation history on branch selection and overwrite retries', async () => {
    const initialSnapshot = snapshot();
    const protocol = protocolWithObservation(async () => ({
      snapshot: initialSnapshot,
      unsubscribe: jest.fn(),
    }));
    protocol.selectMessage.mockResolvedValue(initialSnapshot.session);
    const client = new AgentSessionChatClient(protocol);
    const unsubscribe = client.subscribe('session-1', () => undefined);
    await client.observe('session-1');

    await client.selectMessage('session-1', 'assistant-1');
    expect(client.getState('session-1').citationHistoryRevision).toBe(1);
    await client.retryMessage({ sessionId: 'session-1', messageId: 'assistant-1' });
    expect(client.getState('session-1').citationHistoryRevision).toBe(2);

    await client.retryMessage({
      sessionId: 'session-1',
      messageId: 'assistant-1',
      modelId: createUniqueModelId('provider', 'other'),
    });
    expect(client.getState('session-1').citationHistoryRevision).toBe(2);
    unsubscribe();
  });

  test('refreshes the transcript once the last parallel answer settles', async () => {
    let listener: ((event: AgentEvent) => void) | undefined;
    const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
      listener = nextListener;
      return { snapshot: snapshot(), unsubscribe: jest.fn() };
    });
    const onTranscriptChanged = jest.fn();
    const client = new AgentSessionChatClient(protocol, { onTranscriptChanged });
    await client.observe('session-1');
    onTranscriptChanged.mockClear();
    const revision = client.getState('session-1').transcriptRevision ?? 0;
    const second = { ...assistantMessage(), id: 'assistant-2' };
    listener?.({ type: 'message.created', message: userMessage() });
    listener?.({ type: 'message.created', message: assistantMessage() });
    listener?.({ type: 'message.created', message: second });

    // Settled history omits the turn until every answer settles, so reading it now shows nothing.
    listener?.({
      type: 'message.finalized',
      message: { ...assistantMessage(), status: 'success' },
    });
    expect(onTranscriptChanged).not.toHaveBeenCalled();
    expect(client.getState('session-1').transcriptRevision).toBe(revision);
    listener?.({ type: 'message.finalized', message: { ...second, status: 'success' } });
    expect(onTranscriptChanged).toHaveBeenCalledTimes(1);
    expect(onTranscriptChanged).toHaveBeenCalledWith('session-1');
    expect(client.getState('session-1').transcriptRevision).toBe(revision + 1);
  });

  test('drops a deleted turn from live state and refreshes the durable transcript', async () => {
    let listener: ((event: AgentEvent) => void) | undefined;
    const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
      listener = nextListener;
      return { snapshot: snapshot(), unsubscribe: jest.fn() };
    });
    const onSessionChanged = jest.fn();
    const onTranscriptChanged = jest.fn();
    const client = new AgentSessionChatClient(protocol, { onSessionChanged, onTranscriptChanged });
    await client.observe('session-1');
    listener?.({ type: 'message.created', message: userMessage() });
    listener?.({
      type: 'message.finalized',
      message: { ...assistantMessage(), status: 'success' },
    });
    expect(client.getState('session-1').liveMessages).toHaveLength(2);
    listener?.({
      type: 'turn.updated',
      turn: {
        id: 'turn-1',
        sessionId: 'session-1',
        assistantMessageId: 'assistant-1',
        status: 'completed',
        error: null,
        startedAt: '2026-09-22T00:00:00.000Z',
        endedAt: '2026-09-22T00:00:01.000Z',
      },
    });
    expect(client.getState('session-1').activeTurn?.id).toBe('turn-1');

    await client.deleteTurn('session-1', 'turn-1');
    expect(protocol.deleteTurn).toHaveBeenCalledWith({
      sessionId: 'session-1',
      turnId: 'turn-1',
    });
    expect(client.getState('session-1').liveMessages).toHaveLength(2);
    expect(client.getState('session-1').activeTurn?.id).toBe('turn-1');

    onTranscriptChanged.mockClear();
    onSessionChanged.mockClear();
    const revisionBeforeDelete = client.getState('session-1').transcriptRevision ?? 0;
    const event = {
      type: 'turn.deleted',
      turnId: 'turn-1',
      messageIds: ['user-1', 'assistant-1'],
    } satisfies AgentEvent;
    listener?.(event);

    // The rows are gone from the live overlay, so the refetched window is the
    // only thing left describing the transcript.
    expect(client.getState('session-1').liveMessages).toEqual([]);
    expect(client.getState('session-1').activeTurn).toBeNull();
    expect(client.getState('session-1').transcriptRevision).toBe(revisionBeforeDelete + 1);
    expect(client.getState('session-1').citationHistoryRevision).toBe(1);
    expect(onTranscriptChanged).toHaveBeenCalledWith('session-1', event);
    expect(onTranscriptChanged.mock.lastCall?.[1]).toBe(event);
    expect(onSessionChanged).toHaveBeenCalledWith('session-1');
  });

  test('a branch deletion retains the question and other answers sharing its turn', async () => {
    let listener: ((event: AgentEvent) => void) | undefined;
    const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
      listener = nextListener;
      return { snapshot: snapshot(), unsubscribe: jest.fn() };
    });
    const onTranscriptChanged = jest.fn();
    const client = new AgentSessionChatClient(protocol, { onTranscriptChanged });
    await client.observe('session-1');
    listener?.({ type: 'message.created', message: userMessage() });
    listener?.({ type: 'message.finalized', message: assistantMessage() });
    listener?.({
      type: 'message.finalized',
      message: { ...assistantMessage(), id: 'another-answer' },
    });
    listener?.({
      type: 'turn.updated',
      turn: {
        id: 'turn-1',
        sessionId: 'session-1',
        assistantMessageId: 'assistant-1',
        status: 'completed',
        error: null,
        startedAt: '2026-09-22T00:00:00.000Z',
        endedAt: '2026-09-22T00:00:01.000Z',
      },
    });
    const revisionBeforeDelete = client.getState('session-1').transcriptRevision ?? 0;
    onTranscriptChanged.mockClear();
    const event = { type: 'messages.deleted', messageIds: ['another-answer'] } satisfies AgentEvent;
    listener?.(event);
    expect(onTranscriptChanged).toHaveBeenCalledWith('session-1', event);
    expect(onTranscriptChanged.mock.lastCall?.[1]).toBe(event);
    expect(client.getState('session-1').transcriptRevision).toBe(revisionBeforeDelete + 1);
    expect(client.getState('session-1').citationHistoryRevision).toBe(1);
    expect(client.getState('session-1').activeTurn?.assistantMessageId).toBe('assistant-1');
    expect(client.getState('session-1').liveMessages.map(({ id }) => id)).toEqual([
      'user-1',
      'assistant-1',
    ]);
  });

  test('cancels the active turn with the correlated session and turn ids', async () => {
    let listener: ((event: AgentEvent) => void) | undefined;
    const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
      listener = nextListener;
      return { snapshot: snapshot(), unsubscribe: jest.fn() };
    });
    const client = new AgentSessionChatClient(protocol);
    await client.observe('session-1');
    listener?.({
      type: 'turn.updated',
      turn: {
        assistantMessageId: 'assistant-1',
        endedAt: null,
        error: null,
        id: 'turn-1',
        sessionId: 'session-1',
        startedAt: '2026-08-25T00:00:00.000Z',
        status: 'running',
      },
    });

    await client.cancelTurn('session-1');

    expect(protocol.cancelTurn).toHaveBeenCalledWith({
      sessionId: 'session-1',
      turnId: 'turn-1',
    });
  });

  test.each(['streaming', 'success'] as const)(
    'cancels a selected %s answer by its own turn without stopping another active turn',
    async (status) => {
      const selected = { ...assistantMessage(), status };
      const activeTurn: AgentTurnView = {
        id: 'background-turn',
        sessionId: 'session-1',
        assistantMessageId: 'background-answer',
        status: 'running',
        startedAt: selected.createdAt,
        endedAt: null,
        error: null,
      };
      const protocol = protocolWithObservation(async () => ({
        snapshot: { ...snapshot(), activeTurn, streamingMessage: selected },
        unsubscribe: jest.fn(),
      }));
      const client = new AgentSessionChatClient(protocol);
      try {
        await client.observe('session-1');
        await client.cancelTurn('session-1', selected.id);
        if (status === 'streaming')
          expect(protocol.cancelTurn).toHaveBeenCalledWith({
            sessionId: 'session-1',
            turnId: selected.turnId,
            messageId: selected.id,
          });
        else expect(protocol.cancelTurn).not.toHaveBeenCalled();
      } finally {
        client.dispose();
      }
    },
  );

  test('stops a submission after leaving and reopening the session during admission', async () => {
    const protocol = protocolWithObservation(async () => ({
      snapshot: snapshot(),
      unsubscribe: jest.fn(),
    }));
    let rejectSubmission!: (error: Error) => void;
    protocol.submitMessage.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectSubmission = reject;
        }),
    );
    protocol.cancelSubmission.mockImplementation(async () => {
      rejectSubmission(
        new AgentProtocolError({ code: 'CANCELLED', message: 'cancelled', retryable: false }),
      );
    });
    const client = new AgentSessionChatClient(protocol);
    const unsubscribe = client.subscribe('session-1', () => undefined);
    const submission = client.submitMessage({
      sessionId: 'session-1',
      userMessageId: 'user-1',
      assistantMessageId: 'assistant-1',
      parts: [{ type: 'text', text: 'Hello' }],
    });
    const rejected = expect(submission).rejects.toMatchObject({ view: { code: 'CANCELLED' } });
    await waitForCall(protocol.submitMessage);
    unsubscribe();
    const release = client.subscribe('session-1', jest.fn());
    expect(client.getState('session-1').isSubmitting).toBe(true);

    await client.cancelTurn('session-1');
    await client.cancelTurn('session-1');

    await rejected;
    expect(protocol.cancelSubmission).toHaveBeenCalledTimes(1);
    expect(protocol.cancelSubmission).toHaveBeenCalledWith({ sessionId: 'session-1' });
    expect(protocol.cancelTurn).not.toHaveBeenCalled();
    expect(client.getState('session-1').isSubmitting).toBe(false);
    await client.cancelTurn('session-1');
    expect(protocol.cancelSubmission).toHaveBeenCalledTimes(1);
    release();
  });

  test('never submits when stopped before the Host receives the submission', async () => {
    const observation = deferred<AgentSessionObservation>();
    const protocol = protocolWithObservation(() => observation.promise);
    const client = new AgentSessionChatClient(protocol);
    const submission = client.submitMessage({
      sessionId: 'session-1',
      userMessageId: 'user-1',
      assistantMessageId: 'assistant-1',
      parts: [{ type: 'text', text: 'Hello' }],
    });

    await client.cancelTurn('session-1');
    observation.resolve({ snapshot: snapshot(), unsubscribe: jest.fn() });

    await expect(submission).rejects.toMatchObject({ view: { code: 'CANCELLED' } });
    expect(protocol.submitMessage).not.toHaveBeenCalled();
    expect(client.getState('session-1').isSubmitting).toBeFalsy();
  });

  test('unsubscribes the Host observation when the final React subscriber leaves', async () => {
    const unsubscribe = jest.fn();
    const protocol = protocolWithObservation(async () => ({ snapshot: snapshot(), unsubscribe }));
    const client = new AgentSessionChatClient(protocol);
    const release = client.subscribe('session-1', jest.fn());
    await client.observe('session-1');

    release();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(client.getState('session-1')).toMatchObject({ liveMessages: [], status: 'idle' });
  });

  test('coalesces text deltas without duplicate turn updates notifying session subscribers', async () => {
    jest.useFakeTimers();
    let release = () => {};
    try {
      let listener: ((event: AgentEvent) => void) | undefined;
      const activeTurn: AgentTurnView = {
        id: 'turn-1',
        sessionId: 'session-1',
        status: 'running',
        assistantMessageId: 'assistant-1',
        startedAt: '2026-08-25T00:00:00.000Z',
        endedAt: null,
        error: null,
      };
      const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
        listener = nextListener;
        return { snapshot: { ...snapshot(), activeTurn }, unsubscribe: jest.fn() };
      });
      const client = new AgentSessionChatClient(protocol);
      await client.observe('session-1');
      const onChange = jest.fn();
      release = client.subscribe('session-1', onChange);
      listener?.({ type: 'message.created', message: assistantMessage() });
      onChange.mockClear();
      const before = client.getState('session-1');

      listener?.({
        type: 'message.delta',
        messageId: 'assistant-1',
        delta: { op: 'text.append', partId: 'text-1', text: 'Hello' },
      });
      listener?.({ type: 'turn.updated', turn: { ...activeTurn } });
      listener?.({
        type: 'message.delta',
        messageId: 'assistant-1',
        delta: { op: 'text.append', partId: 'text-1', text: ' world' },
      });

      listener?.({ type: 'turn.updated', turn: { ...activeTurn } });
      expect(client.getState('session-1')).toBe(before);
      expect(onChange).not.toHaveBeenCalled();
      jest.advanceTimersByTime(0);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(client.getState('session-1').liveMessages[0]?.parts).toEqual([
        { id: 'text-1', state: 'streaming', text: 'Hello world', type: 'text' },
      ]);
    } finally {
      release();
      jest.useRealTimers();
    }
  });

  test.each<Partial<AgentTurnView>>([
    { id: 'turn-2' },
    { sessionId: 'session-2' },
    { assistantMessageId: 'assistant-2' },
    { startedAt: '2026-08-25T00:01:00.000Z' },
    { endedAt: '2026-08-25T00:02:00.000Z' },
    { error: { code: 'EXECUTION_FAILED', message: 'Failed', retryable: true } },
    { status: 'awaiting-approval' },
    { status: 'awaiting-input' },
    { status: 'cancelling' },
    { status: 'completed' },
    { status: 'cancelled' },
    { status: 'interrupted' },
    { status: 'failed' },
  ])('immediately publishes a changed turn field: %j', async (patch) => {
    let listener: ((event: AgentEvent) => void) | undefined;
    const activeTurn: AgentTurnView = {
      id: 'turn-1',
      sessionId: 'session-1',
      status: 'running',
      assistantMessageId: 'assistant-1',
      startedAt: '2026-08-25T00:00:00.000Z',
      endedAt: null,
      error: null,
    };
    const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
      listener = nextListener;
      return { snapshot: { ...snapshot(), activeTurn }, unsubscribe: jest.fn() };
    });
    const client = new AgentSessionChatClient(protocol);
    await client.observe('session-1');
    const onChange = jest.fn();
    const release = client.subscribe('session-1', onChange);
    const turn = { ...activeTurn, ...patch };
    listener?.({ type: 'turn.updated', turn });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(client.getState('session-1').activeTurn).toEqual(turn);
    release();
    client.dispose();
  });

  test('a full message snapshot supersedes only its own queued text when the host adds a part', async () => {
    let listener: ((event: AgentEvent) => void) | undefined;
    const message = assistantMessage();
    const client = new AgentSessionChatClient(
      protocolWithObservation(async (_sessionId, nextListener) => {
        listener = nextListener;
        return { snapshot: { ...snapshot(), streamingMessage: message }, unsubscribe: jest.fn() };
      }),
    );
    try {
      await client.observe('session-1');
      listener?.({ type: 'message.created', message: { ...message, id: 'parallel' } });
      listener?.({
        type: 'message.delta',
        messageId: 'parallel',
        delta: { op: 'text.append', partId: 'text-1', text: 'Other answer' },
      });
      listener?.({
        type: 'message.delta',
        messageId: message.id,
        delta: { op: 'text.append', partId: 'text-1', text: 'Hello' },
      });
      listener?.({
        type: 'message.created',
        message: {
          ...message,
          parts: [
            { id: 'text-1', state: 'streaming', type: 'text', text: 'Hello' },
            { id: 'text-2', state: 'streaming', type: 'text', text: '' },
          ],
        },
      });
      const messages = client.getState('session-1').liveMessages;
      expect(messages[0].parts[0]).toMatchObject({ text: 'Hello' });
      expect(messages[1].parts[0]).toMatchObject({ text: 'Other answer' });
    } finally {
      client.dispose();
    }
  });

  test('a new answer does not inherit a long reasoning deadline', async () => {
    jest.useFakeTimers();
    let listener: ((event: AgentEvent) => void) | undefined;
    const message: AgentMessageView = {
      ...assistantMessage(),
      parts: [
        { id: 'long', state: 'streaming', text: 'r'.repeat(75_000), type: 'reasoning' },
        ...assistantMessage().parts,
      ],
    };
    const client = new AgentSessionChatClient(
      protocolWithObservation(async (_sessionId, nextListener) => {
        listener = nextListener;
        return { snapshot: { ...snapshot(), streamingMessage: message }, unsubscribe: jest.fn() };
      }),
    );
    const append = (partId: string, text: string) =>
      listener?.({
        type: 'message.delta',
        messageId: message.id,
        delta: { op: 'text.append', partId, text },
      });
    try {
      await client.observe('session-1');
      append('long', '!');
      append('text-1', '首');
      append('text-1', '字');
      jest.advanceTimersByTime(0);
      const parts = () => client.getState('session-1').liveMessages[0].parts;
      expect(parts()[0]).toMatchObject({ text: expect.stringMatching(/^r{75000}!$/) });
      expect(parts()[1]).toMatchObject({ text: '首字' });
      append('text-1', '接');
      jest.advanceTimersByTime(24);
      append('text-1', '续');
      jest.advanceTimersByTime(7);
      expect(parts()[1]).toMatchObject({ text: '首字' });
      jest.advanceTimersByTime(1);
      expect(parts()[1]).toMatchObject({ text: '首字接续' });
      jest.advanceTimersByTime(200);
      append('text-1', '。');
      jest.advanceTimersByTime(0);
      expect(parts()[1]).toMatchObject({ text: '首字接续。' });
    } finally {
      client.dispose();
      jest.useRealTimers();
    }
  });

  test.each([
    [2_000, 32],
    [6_000, 40],
    [30_000, 48],
    [75_000, 48],
    [600_000, 48],
  ])(
    'spaces out %i characters without postponing an existing %i ms deadline',
    async (length, interval) => {
      jest.useFakeTimers();
      let release = () => {};
      try {
        let listener: ((event: AgentEvent) => void) | undefined;
        const text = 'a'.repeat(length);
        const message: AgentMessageView = {
          ...assistantMessage(),
          parts: [{ id: 'reasoning-1', state: 'streaming', text, type: 'reasoning' }],
        };
        const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
          listener = nextListener;
          return { snapshot: { ...snapshot(), streamingMessage: message }, unsubscribe: jest.fn() };
        });
        const client = new AgentSessionChatClient(protocol);
        await client.observe('session-1');
        const onChange = jest.fn();
        release = client.subscribe('session-1', onChange);
        const append = (value: string) =>
          listener?.({
            type: 'message.delta',
            messageId: 'assistant-1',
            delta: { op: 'text.append', partId: 'reasoning-1', text: value },
          });
        onChange.mockClear();
        append('b');
        jest.advanceTimersByTime(interval - 1);
        expect(onChange).not.toHaveBeenCalled();
        append('c');
        jest.advanceTimersByTime(2);
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(client.getState('session-1').liveMessages[0]?.parts[0]).toMatchObject({
          text: `${text}bc`,
        });

        append('d');
        listener?.({
          type: 'message.finalized',
          message: {
            ...message,
            status: 'cancelled',
            parts: [{ id: 'reasoning-1', type: 'reasoning', state: 'done', text: `${text}bcd` }],
          },
        });
        expect(onChange).toHaveBeenCalledTimes(2);
        expect(client.getState('session-1').liveMessages[0]?.parts[0]).toMatchObject({
          text: `${text}bcd`,
        });
        jest.advanceTimersByTime(3000);
        expect(onChange).toHaveBeenCalledTimes(2);
      } finally {
        release();
        jest.useRealTimers();
      }
    },
  );

  test('publishes tool previews only to the matching content subscriber and preserves list identity', async () => {
    let listener: ((event: AgentEvent) => void) | undefined;
    const message = {
      ...assistantMessage(),
      parts: [
        {
          id: 'tool-1',
          type: 'dynamic-tool',
          toolCallId: 'call-1',
          toolRef: { source: 'builtin', capabilityId: 'write_file' },
          toolName: 'write_file',
          title: 'Write file',
          state: 'input-streaming',
        },
      ],
    } as AgentMessageView;
    const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
      listener = nextListener;
      return { snapshot: { ...snapshot(), streamingMessage: message }, unsubscribe: jest.fn() };
    });
    const client = new AgentSessionChatClient(protocol);
    await client.observe('session-1');
    const onListChange = jest.fn();
    const onPreviewChange = jest.fn();
    const onOtherPreviewChange = jest.fn();
    const release = client.subscribe('session-1', onListChange);
    const releasePreview = client.toolInputPreviews.subscribe(
      'assistant-1',
      'call-1',
      onPreviewChange,
    );
    const releaseOther = client.toolInputPreviews.subscribe(
      'assistant-1',
      'call-2',
      onOtherPreviewChange,
    );
    const stateBefore = client.getState('session-1');
    try {
      for (const text of ['first', 'newest']) {
        listener?.({
          type: 'message.delta',
          messageId: 'assistant-1',
          delta: {
            op: 'tool.input.preview',
            partId: 'tool-1',
            preview: { text, truncated: false },
          },
        });
      }
      expect(client.toolInputPreviews.getSnapshot('assistant-1', 'call-1')).toEqual({
        text: 'newest',
        truncated: false,
      });
      expect(onPreviewChange).toHaveBeenCalledTimes(2);
      expect(onOtherPreviewChange).not.toHaveBeenCalled();
      expect(onListChange).not.toHaveBeenCalled();
      expect(client.getState('session-1')).toBe(stateBefore);

      listener?.({
        type: 'message.delta',
        messageId: 'assistant-1',
        delta: {
          op: 'part.replace',
          part: {
            ...message.parts[0],
            state: 'input-available',
            input: { content: 'complete' },
          } as AgentMessageView['parts'][number],
        },
      });
      listener?.({
        type: 'message.delta',
        messageId: 'assistant-1',
        delta: {
          op: 'tool.input.preview',
          partId: 'tool-1',
          preview: { text: 'late stale content', truncated: false },
        },
      });
      expect(client.toolInputPreviews.getSnapshot('assistant-1', 'call-1')).toBeUndefined();
      expect(client.getState('session-1').liveMessages[0]?.parts[0]).toMatchObject({
        input: { content: 'complete' },
      });
    } finally {
      releasePreview();
      releaseOther();
      release();
      client.dispose();
    }
  });

  test('restores a preview from an observation snapshot and releases it with the session', async () => {
    const preview = { text: 'already generated', name: 'page.html', truncated: false };
    const protocol = protocolWithObservation(async () => ({
      snapshot: {
        ...snapshot(),
        streamingMessage: {
          ...assistantMessage(),
          parts: [
            {
              id: 'tool-1',
              type: 'dynamic-tool',
              toolCallId: 'call-1',
              toolRef: { source: 'builtin', capabilityId: 'write_file' },
              toolName: 'write_file',
              title: 'Write file',
              state: 'input-streaming',
              inputPreview: preview,
            },
          ],
        },
      },
      unsubscribe: jest.fn(),
    }));
    const client = new AgentSessionChatClient(protocol);
    await client.observe('session-1');
    const release = client.subscribe('session-1', () => {});
    expect(client.toolInputPreviews.getSnapshot('assistant-1', 'call-1')).toEqual(preview);
    release();
    expect(client.toolInputPreviews.getSnapshot('assistant-1', 'call-1')).toBeUndefined();
    client.dispose();
  });

  test('publishes a terminal message immediately and cancels its pending text flush', async () => {
    jest.useFakeTimers();
    let release = () => {};
    try {
      let listener: ((event: AgentEvent) => void) | undefined;
      const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
        listener = nextListener;
        return { snapshot: snapshot(), unsubscribe: jest.fn() };
      });
      const client = new AgentSessionChatClient(protocol);
      await client.observe('session-1');
      const onChange = jest.fn();
      release = client.subscribe('session-1', onChange);
      listener?.({ type: 'message.created', message: assistantMessage() });
      onChange.mockClear();
      listener?.({
        type: 'message.delta',
        messageId: 'assistant-1',
        delta: { op: 'text.append', partId: 'text-1', text: 'Partial' },
      });
      listener?.({
        type: 'message.finalized',
        message: {
          ...assistantMessage(),
          parts: [{ id: 'text-1', state: 'done', text: 'Complete', type: 'text' }],
          status: 'success',
        },
      });

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(client.getState('session-1').liveMessages[0]).toMatchObject({
        parts: [{ text: 'Complete' }],
        status: 'success',
      });
      jest.advanceTimersByTime(100);
      expect(onChange).toHaveBeenCalledTimes(1);
    } finally {
      release();
      jest.useRealTimers();
    }
  });

  test.each(['message', 'turn', 'both'] as const)(
    'unlocks the session after receiving terminal state for %s',
    async (received) => {
      const assistant = assistantMessage();
      const activeTurn: AgentTurnView = {
        assistantMessageId: assistant.id,
        endedAt: null,
        error: null,
        id: 'turn-1',
        sessionId: assistant.sessionId,
        startedAt: assistant.createdAt,
        status: 'running',
      };
      let current: AgentSessionSnapshot = {
        ...snapshot(),
        activeTurn,
        streamingMessage: assistant,
      };
      let publish!: (event: AgentEvent) => void;
      const protocol = protocolWithObservation(async (_id, listener) => {
        publish = listener;
        return { snapshot: current, unsubscribe() {} };
      });
      const client = new AgentSessionChatClient(protocol);
      const release = client.subscribe(assistant.sessionId, () => {});
      try {
        await client.observe(assistant.sessionId);
        expect(isAgentSessionBusy(client.getState(assistant.sessionId))).toBe(true);

        current = snapshot();
        if (received !== 'turn')
          publish({ type: 'message.finalized', message: { ...assistant, status: 'success' } });
        if (received !== 'message')
          publish({
            type: 'turn.updated',
            turn: { ...activeTurn, status: 'completed', endedAt: '2026-08-25T00:00:01.000Z' },
          });
        await Promise.resolve();
        await client.observe(assistant.sessionId);

        expect(isAgentSessionBusy(client.getState(assistant.sessionId))).toBe(false);
        expect(protocol.observeSession).toHaveBeenCalledTimes(received === 'both' ? 1 : 2);
      } finally {
        release();
        client.dispose();
      }
    },
  );

  test('reobserves a terminal turn when an unrelated live answer still looks active', async () => {
    const assistant = assistantMessage();
    const sibling = { ...assistant, id: 'assistant-2' };
    const turn: AgentTurnView = {
      assistantMessageId: assistant.id,
      endedAt: null,
      error: null,
      id: assistant.turnId!,
      sessionId: assistant.sessionId,
      startedAt: assistant.createdAt,
      status: 'running',
    };
    let current: AgentSessionSnapshot = {
      ...snapshot(),
      activeTurn: turn,
      streamingMessage: assistant,
      additionalMessages: [sibling],
    };
    let publish!: (event: AgentEvent) => void;
    const protocol = protocolWithObservation(async (_id, listener) => {
      publish = listener;
      return { snapshot: current, unsubscribe() {} };
    });
    const client = new AgentSessionChatClient(protocol);
    const release = client.subscribe(assistant.sessionId, () => {});
    try {
      await client.observe(assistant.sessionId);
      current = snapshot();
      publish({ type: 'message.finalized', message: { ...assistant, status: 'success' } });
      publish({
        type: 'turn.updated',
        turn: { ...turn, status: 'completed', endedAt: assistant.updatedAt },
      });
      await Promise.resolve();
      await client.observe(assistant.sessionId);
      expect(isAgentSessionBusy(client.getState(assistant.sessionId))).toBe(false);
      expect(protocol.observeSession).toHaveBeenCalledTimes(2);
    } finally {
      release();
      client.dispose();
    }
  });

  test('drops terminal live copies once the durable transcript contains the same versions', async () => {
    let listener: ((event: AgentEvent) => void) | undefined;
    const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
      listener = nextListener;
      return { snapshot: snapshot(), unsubscribe: jest.fn() };
    });
    const client = new AgentSessionChatClient(protocol);
    await client.observe('session-1');
    const finalizedAssistant = {
      ...assistantMessage(),
      parts: [{ id: 'text-1', state: 'done' as const, text: 'Hello', type: 'text' as const }],
      status: 'success' as const,
      updatedAt: '2026-08-25T00:00:01.000Z',
    };
    listener?.({ type: 'message.created', message: userMessage() });
    listener?.({ type: 'message.created', message: assistantMessage() });
    listener?.({ type: 'message.finalized', message: finalizedAssistant });

    client.reconcilePersistedMessages('session-1', [
      { ...finalizedAssistant, turnId: 'previous-attempt' },
    ]);
    expect(client.getState('session-1').liveMessages).toContain(finalizedAssistant);

    client.reconcilePersistedMessages('session-1', [userMessage(), finalizedAssistant]);

    expect(client.getState('session-1').liveMessages).toEqual([]);
  });

  test('releases a terminal live copy when late usage advances the durable message', async () => {
    let listener: ((event: AgentEvent) => void) | undefined;
    const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
      listener = nextListener;
      return { snapshot: snapshot(), unsubscribe: jest.fn() };
    });
    const client = new AgentSessionChatClient(protocol);
    await client.observe('session-1');
    const finalized: AgentMessageView = {
      ...assistantMessage(),
      status: 'cancelled',
      stats: { requestCount: 1 },
      updatedAt: '2026-08-25T00:00:01.000Z',
    };
    const persisted: AgentMessageView = {
      ...finalized,
      stats: { requestCount: 2, unpricedRequestCount: 1 },
      updatedAt: '2026-08-25T00:00:02.000Z',
    };
    listener?.({ type: 'message.finalized', message: finalized });

    client.reconcilePersistedMessages('session-1', [persisted]);

    expect(client.getState('session-1').liveMessages).toEqual([]);
  });

  test('releases admitted user input even when its live timestamp follows the stored row', async () => {
    let publish!: (event: AgentEvent) => void;
    const protocol = protocolWithObservation(async (_sessionId, listener) => {
      publish = listener;
      return { snapshot: snapshot(), unsubscribe: jest.fn() };
    });
    const client = new AgentSessionChatClient(protocol);
    await client.observe('session-1');
    const persisted = userMessage();
    const live = { ...persisted, updatedAt: '2026-08-25T00:00:01.000Z' };
    publish({ type: 'message.created', message: live });

    client.reconcilePersistedMessages('session-1', [{ ...persisted, turnId: 'previous-attempt' }]);
    expect(client.getState('session-1').liveMessages).toEqual([live]);

    client.reconcilePersistedMessages('session-1', [persisted]);
    expect(client.getState('session-1').liveMessages).toEqual([]);
    client.dispose();
  });

  test('keeps a regenerated question and its previous answer live while its new answer runs', async () => {
    let publish!: (event: AgentEvent) => void;
    const protocol = protocolWithObservation(async (_sessionId, listener) => {
      publish = listener;
      return { snapshot: snapshot(), unsubscribe: jest.fn() };
    });
    const client = new AgentSessionChatClient(protocol);
    await client.observe('session-1');
    const question = userMessage();
    const previous = { ...assistantMessage(), parentId: question.id, status: 'success' as const };
    const answer = { ...assistantMessage(), id: 'assistant-2', parentId: question.id };
    publish({ type: 'message.created', message: question });
    publish({ type: 'message.created', message: previous });
    publish({ type: 'message.created', message: answer });

    // A page read before the regeneration still holds the question with its earlier answer.
    client.reconcilePersistedMessages('session-1', [question, previous]);
    expect(client.getState('session-1').liveMessages.map(({ id }) => id)).toEqual([
      question.id,
      previous.id,
      answer.id,
    ]);

    const settled = { ...answer, status: 'success' as const };
    publish({ type: 'message.finalized', message: settled });
    client.reconcilePersistedMessages('session-1', [question, previous, settled]);
    expect(client.getState('session-1').liveMessages).toEqual([]);
    client.dispose();
  });

  test.each([
    {
      liveStatus: 'cancelled',
      persistedStatus: 'cancelled',
      updatedAt: '2026-08-25T00:00:00.000Z',
    },
    {
      liveStatus: 'cancelled',
      persistedStatus: 'streaming',
      updatedAt: '2026-08-25T00:00:02.000Z',
    },
    { liveStatus: 'cancelled', persistedStatus: 'error', updatedAt: '2026-08-25T00:00:02.000Z' },
    { liveStatus: 'streaming', persistedStatus: 'success', updatedAt: '2026-08-25T00:00:02.000Z' },
  ] satisfies {
    liveStatus: AgentMessageView['status'];
    persistedStatus: AgentMessageView['status'];
    updatedAt: string;
  }[])(
    'keeps a $liveStatus live copy for incompatible durable state $persistedStatus at $updatedAt',
    async ({ liveStatus, persistedStatus, updatedAt }) => {
      let listener: ((event: AgentEvent) => void) | undefined;
      const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
        listener = nextListener;
        return { snapshot: snapshot(), unsubscribe: jest.fn() };
      });
      const client = new AgentSessionChatClient(protocol);
      await client.observe('session-1');
      const live: AgentMessageView = {
        ...assistantMessage(),
        status: liveStatus,
        updatedAt: '2026-08-25T00:00:01.000Z',
      };
      listener?.({ type: 'message.created', message: live });
      const state = client.getState('session-1');

      client.reconcilePersistedMessages('session-1', [
        { ...live, status: persistedStatus, updatedAt },
      ]);

      expect(client.getState('session-1')).toBe(state);
      expect(state.liveMessages).toEqual([live]);
    },
  );

  test('applies Session title events and invalidates Session queries', async () => {
    let listener: ((event: AgentEvent) => void) | undefined;
    const protocol = protocolWithObservation(async (_sessionId, nextListener) => {
      listener = nextListener;
      return { snapshot: snapshot(), unsubscribe: jest.fn() };
    });
    const onSessionChanged = jest.fn();
    const client = new AgentSessionChatClient(protocol, { onSessionChanged });
    await client.observe('session-1');

    listener?.({
      type: 'session.updated',
      session: { ...snapshot().session, name: 'Lunar eclipses' },
    });

    expect(client.getState('session-1').snapshot?.session.name).toBe('Lunar eclipses');
    expect(onSessionChanged).toHaveBeenCalledWith('session-1');
  });

  test('rejects an explicit observation after exposing its error state', async () => {
    const protocol = protocolWithObservation(async () => {
      throw new Error('observation failed');
    });
    const client = new AgentSessionChatClient(protocol);

    await expect(client.observe('session-1')).rejects.toThrow('observation failed');

    expect(client.getState('session-1')).toMatchObject({
      error: new Error('observation failed'),
      status: 'error',
    });
  });

  test('getState returns a shared frozen idle snapshot without creating a session entry', () => {
    const protocol = protocolWithObservation(async () => ({
      snapshot: snapshot(),
      unsubscribe: jest.fn(),
    }));
    const client = new AgentSessionChatClient(protocol);

    const first = client.getState('unobserved-session');
    const second = client.getState('unobserved-session');
    const other = client.getState('another-unobserved-session');

    expect(first).toBe(second);
    expect(first).toBe(other);
    expect(Object.isFrozen(first)).toBe(true);
    expect(first).toMatchObject({
      activeTurn: null,
      liveMessages: [],
      pendingApprovals: [],
      pendingQuestion: null,
      queuedInputs: [],
      status: 'idle',
    });
    expect(client['sessions'].size).toBe(0);
  });

  test('cancelTurn awaits an in-flight observation and targets the requested answer messageId', async () => {
    const observation = deferred<AgentSessionObservation>();
    const protocol = protocolWithObservation(() => observation.promise);
    const client = new AgentSessionChatClient(protocol);
    const release = client.subscribe('session-1', () => undefined);

    try {
      const observing = client.observe('session-1');
      expect(client.getState('session-1').status).toBe('observing');
      expect(client.getState('session-1').activeTurn).toBeNull();

      const cancelling = client.cancelTurn('session-1', 'assistant-1');
      expect(protocol.cancelTurn).not.toHaveBeenCalled();

      const primary = { ...assistantMessage(), id: 'assistant-1', turnId: 'turn-1' };
      const sibling = { ...assistantMessage(), id: 'assistant-2', turnId: 'turn-2' };
      const activeTurn: AgentTurnView = {
        assistantMessageId: primary.id,
        endedAt: null,
        error: null,
        id: 'turn-1',
        sessionId: 'session-1',
        startedAt: '2026-08-25T00:00:00.000Z',
        status: 'running',
      };
      observation.resolve({
        snapshot: {
          ...snapshot(),
          activeTurn,
          streamingMessage: primary,
          additionalMessages: [sibling],
        },
        unsubscribe: jest.fn(),
      });

      await Promise.all([observing, cancelling]);

      expect(protocol.cancelTurn).toHaveBeenCalledTimes(1);
      expect(protocol.cancelTurn).toHaveBeenCalledWith({
        sessionId: 'session-1',
        turnId: 'turn-1',
        messageId: 'assistant-1',
      });
    } finally {
      release();
      client.dispose();
    }
  });

  test.each(['switch-session', 'background'] as const)(
    'cancelTurn completes via a detached snapshot read when %s interrupts observation',
    async (interruption) => {
      const initialObservation = deferred<AgentSessionObservation>();
      const detachedUnsubscribe = jest.fn();
      const activeTurn: AgentTurnView = {
        assistantMessageId: 'assistant-1',
        endedAt: null,
        error: null,
        id: 'turn-1',
        sessionId: 'session-1',
        startedAt: '2026-08-25T00:00:00.000Z',
        status: 'running',
      };
      let callCount = 0;
      const protocol = protocolWithObservation(() => {
        callCount += 1;
        if (callCount === 1) return initialObservation.promise;
        return Promise.resolve({
          snapshot: {
            ...snapshot(),
            activeTurn,
            streamingMessage: { ...assistantMessage(), id: 'assistant-1', turnId: 'turn-1' },
          },
          unsubscribe: detachedUnsubscribe,
        });
      });
      const client = new AgentSessionChatClient(protocol);
      const release = client.subscribe('session-1', () => undefined);

      try {
        const cancelling = client.cancelTurn('session-1', 'assistant-1');
        if (interruption === 'switch-session') {
          release();
        } else {
          client.pauseObservedSessions();
        }
        initialObservation.resolve({ snapshot: snapshot(), unsubscribe: jest.fn() });
        await cancelling;

        expect(protocol.cancelTurn).toHaveBeenCalledTimes(1);
        expect(protocol.cancelTurn).toHaveBeenCalledWith({
          sessionId: 'session-1',
          turnId: 'turn-1',
          messageId: 'assistant-1',
        });
        expect(detachedUnsubscribe).toHaveBeenCalledTimes(1);
      } finally {
        release();
        client.dispose();
      }
    },
  );

  test('cancelTurn propagates observation errors instead of silently dropping Stop', async () => {
    const protocol = protocolWithObservation(async () => {
      throw new Error('host unreachable');
    });
    const client = new AgentSessionChatClient(protocol);
    const release = client.subscribe('session-1', () => undefined);
    try {
      await expect(client.cancelTurn('session-1', 'assistant-1')).rejects.toThrow(
        'host unreachable',
      );
      expect(protocol.cancelTurn).not.toHaveBeenCalled();
    } finally {
      release();
      client.dispose();
    }
  });
});
