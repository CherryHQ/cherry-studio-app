import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentProtocolError } from '@/shared/contracts/agent';

import type { AgentSessionChatState } from '../../runtime/AgentSessionChatClient';
import { LocalRuntimeStatus } from '../LocalRuntimeStatus';

type MockAction = { children?: unknown; onPress?: () => void };

let mockState: AgentSessionChatState;
let mockPrimaryAction: MockAction | undefined;
let mockSecondaryAction: MockAction | undefined;
let mockStateVersion = 0;
const mockRefresh = jest.fn(() => Promise.resolve());
const mockStartNewChat = jest.fn(() => Promise.resolve());
const mockOpenFeedback = jest.fn(() => Promise.resolve());
const mockStateListeners = new Set<() => void>();
jest.mock('../../runtime', () => ({
  useAgentChatClient: () => ({ client: { refresh: mockRefresh } }),
  useAgentRuntimeStatus: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
    useSyncExternalStore(
      (listener: () => void) => {
        mockStateListeners.add(listener);
        return () => mockStateListeners.delete(listener);
      },
      () => mockStateVersion,
    );
    return {
      status: mockState.status,
      error: mockState.error,
      isRetrying:
        mockState.activeTurn?.status === 'running' && mockState.activeTurn.isRetrying === true,
      isPaused:
        mockState.activeTurn?.status === 'running' && mockState.activeTurn.isPaused === true,
      contextStatus: mockState.contextStatus,
    };
  },
  useAgentSessionState: () => mockState,
}));
jest.mock('@/frontend/appShell/navigation/chat', () => ({
  useStartNewChat: () => mockStartNewChat,
}));
jest.mock('@/frontend/appShell/feedback', () => ({
  useFeedbackActions: () => ({ openFeedback: mockOpenFeedback }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@cherrystudio/ui/components', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    ContentState: {
      Error: ({
        title,
        primaryAction,
        secondaryAction,
      }: {
        title: string;
        primaryAction?: MockAction;
        secondaryAction?: MockAction;
      }) => {
        mockPrimaryAction = primaryAction;
        mockSecondaryAction = secondaryAction;
        return <Text>{title}</Text>;
      },
    },
  };
});

let renderer: ReactTestRenderer | undefined;

async function render() {
  await act(async () => {
    mockStateVersion += 1;
    mockStateListeners.forEach((listener) => listener());
    const tree = <LocalRuntimeStatus agentId="agent-1" sessionId="session" />;
    if (renderer) renderer.update(tree);
    else renderer = create(tree);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPrimaryAction = undefined;
  mockSecondaryAction = undefined;
  mockState = {
    activeTurn: null,
    queuedInputs: [],
    liveMessages: [],
    pendingApprovals: [],
    pendingQuestion: null,
    sessionId: 'session',
    status: 'ready',
  };
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
});

function activeTurn(isRetrying: boolean): AgentSessionChatState['activeTurn'] {
  return {
    id: 'turn',
    sessionId: 'session',
    status: 'running',
    assistantMessageId: 'assistant',
    error: null,
    isRetrying,
    startedAt: '2026-10-14T00:00:00.000Z',
    endedAt: null,
  };
}

function text() {
  return JSON.stringify(renderer?.toJSON() ?? null);
}

test('shows automatic retry until the next attempt answers', async () => {
  mockState.activeTurn = activeTurn(true);
  await render();
  expect(text()).toContain('chat.runtime.retrying');

  mockState.activeTurn = activeTurn(false);
  await render();
  expect(renderer?.toJSON()).toBeNull();
});

test('waiting for compaction outranks retry, and retry outranks an earlier compaction failure', async () => {
  mockState.activeTurn = activeTurn(true);
  mockState.contextStatus = 'compacting';
  await render();
  expect(text()).toContain('chat.compaction.compacting');

  mockState.contextStatus = 'compaction-failed';
  await render();
  expect(text()).toContain('chat.runtime.retrying');

  mockState.activeTurn = activeTurn(false);
  await render();
  expect(text()).toContain('chat.compaction.failed');
});

test.each([
  {
    title: 'chat.runtime.failed',
    code: 'EXECUTION_UNAVAILABLE',
    retryable: true,
    actions: ['common.retry'],
  },
  {
    title: 'chat.runtime.sessionRecoveryFailed',
    code: 'SESSION_RECOVERY_FAILED',
    retryable: false,
    actions: ['navigation.newChat', 'diagnosis.feedback'],
  },
  {
    title: 'chat.runtime.sessionUnavailable',
    code: 'EXECUTION_UNAVAILABLE',
    retryable: false,
    actions: ['diagnosis.feedback'],
  },
] as const)(
  'renders $title with the available recovery actions',
  async ({ title, code, retryable, actions }) => {
    mockState.activeTurn = activeTurn(true);
    mockState.status = 'error';
    mockState.error = new AgentProtocolError({
      code,
      message: 'private storage details',
      retryable,
    });

    await render();

    expect(text()).toContain(title);
    expect(text()).not.toContain('private storage details');
    expect(text()).not.toContain('chat.runtime.retrying');
    const buttons = [mockPrimaryAction, mockSecondaryAction].filter(Boolean);
    expect(buttons.map((action) => action?.children)).toEqual(actions);

    for (const action of buttons) action?.onPress?.();
    if (retryable) {
      expect(mockRefresh).toHaveBeenCalledWith('session');
      expect(mockOpenFeedback).not.toHaveBeenCalled();
    } else {
      expect(mockRefresh).not.toHaveBeenCalled();
      expect(mockOpenFeedback).toHaveBeenCalledWith({
        agentId: 'agent-1',
        error: { code },
        executionSource: 'local',
        feature: 'chat',
        sessionId: expect.any(String),
      });
    }
    expect(mockStartNewChat).toHaveBeenCalledTimes(code === 'SESSION_RECOVERY_FAILED' ? 1 : 0);
  },
);

test('a paused execution takes precedence over retry and compaction until it resumes', async () => {
  mockState.activeTurn = { ...activeTurn(true)!, isPaused: true };
  mockState.contextStatus = 'compacting';
  await render();
  expect(text()).toContain('chat.runtime.paused');
  expect(text()).not.toContain('chat.runtime.retrying');
  expect(text()).not.toContain('chat.compaction.compacting');

  mockState.activeTurn = activeTurn(false);
  mockState.contextStatus = null;
  await render();
  expect(renderer?.toJSON()).toBeNull();
});
