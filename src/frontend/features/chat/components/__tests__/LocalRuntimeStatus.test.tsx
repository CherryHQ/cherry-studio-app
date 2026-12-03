import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentProtocolError } from '@/shared/contracts/agent';

import type { AgentSessionChatState } from '../../runtime/AgentSessionChatClient';
import { LocalRuntimeStatus } from '../LocalRuntimeStatus';

let mockState: AgentSessionChatState;
let mockPrimaryAction: unknown;
let mockStateVersion = 0;
const mockStateListeners = new Set<() => void>();
jest.mock('../../runtime', () => ({
  useAgentChatClient: () => ({ client: { refresh: jest.fn() } }),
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
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@cherrystudio/ui/components', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    ContentState: {
      Error: ({ title, primaryAction }: { title: string; primaryAction?: unknown }) => {
        mockPrimaryAction = primaryAction;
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
    const tree = <LocalRuntimeStatus sessionId="session" />;
    if (renderer) renderer.update(tree);
    else renderer = create(tree);
  });
}

beforeEach(() => {
  mockPrimaryAction = undefined;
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

test('runtime recovery replaces transient notices', async () => {
  mockState.activeTurn = activeTurn(true);
  mockState.status = 'error';
  await render();
  expect(text()).toContain('chat.runtime.failed');
  expect(text()).not.toContain('chat.runtime.retrying');
  expect(mockPrimaryAction).toBeDefined();
});

test('explains isolated session data without offering an ineffective refresh loop', async () => {
  mockState.status = 'error';
  mockState.error = new AgentProtocolError({
    code: 'SESSION_RECOVERY_FAILED',
    message: 'private validation details',
    retryable: false,
  });

  await render();

  expect(text()).toContain('chat.runtime.sessionRecoveryFailed');
  expect(text()).not.toContain('private validation details');
  expect(mockPrimaryAction).toBeUndefined();
});

test('shows existing inline status without a retry action after automatic recovery fails', async () => {
  mockState.status = 'error';
  mockState.error = new AgentProtocolError({
    code: 'EXECUTION_UNAVAILABLE',
    message: 'private storage details',
    retryable: false,
  });

  await render();

  expect(text()).toContain('chat.runtime.sessionUnavailable');
  expect(mockPrimaryAction).toBeUndefined();
});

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
