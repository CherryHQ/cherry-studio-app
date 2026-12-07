import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DataApiErrorFactory } from '@/shared/data/api/errors';

import { useRestoreChatRoute } from '../useRestoreChatRoute';

const mockSetParams = jest.fn();
const mockSetQueryData = jest.fn();
const mockGetQueryData = jest.fn();
const mockSetLastSessionId = jest.fn();
let mockLastAgentId: string | null = null;
let mockLastSessionId: string | null = null;
let mockSessionResult: {
  data?: { agentId: string; id: string };
  error?: Error;
  isPending: boolean;
  refetch: jest.Mock;
};
let mockAgentByIdResults: Record<
  string,
  { data?: { id: string }; error?: Error; isPending: boolean; refetch: jest.Mock }
>;
let mockAgentsListResult: {
  data?: { items: { id: string }[] };
  error?: Error;
  isPending: boolean;
  refetch: jest.Mock;
};

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    getQueryData: mockGetQueryData,
    setQueryData: mockSetQueryData,
  }),
}));

jest.mock('expo-router', () => ({
  useNavigation: () => ({ setParams: mockSetParams }),
}));

jest.mock('@/frontend/data', () => ({
  queryKeys: {
    agents: {
      detail: (id: string) => ['/agents', id],
    },
  },
  usePersistCache: (key: string) =>
    key === 'chat.last_session_id'
      ? [mockLastSessionId, mockSetLastSessionId]
      : [mockLastAgentId, jest.fn()],
  useQuery: (path: string, options?: { enabled?: boolean; params?: { id?: string } }) => {
    if (path === '/agent-sessions/:id') {
      if (!options?.enabled) {
        return { data: undefined, error: undefined, isPending: false, refetch: jest.fn() };
      }
      return mockSessionResult;
    }
    if (path === '/agents') {
      if (!options?.enabled) {
        return { data: undefined, error: undefined, isPending: false, refetch: jest.fn() };
      }
      return mockAgentsListResult;
    }
    throw new Error(`Unexpected query path: ${path}`);
  },
}));

jest.mock('@/frontend/hooks/agent', () => ({
  useAgentApiById: (id: string | undefined) => {
    if (!id) {
      return {
        query: { data: undefined, error: undefined, isPending: false, refetch: jest.fn() },
      };
    }
    return {
      query: mockAgentByIdResults[id] ?? {
        data: undefined,
        error: undefined,
        isPending: false,
        refetch: jest.fn(),
      },
    };
  },
}));

let latestResult: ReturnType<typeof useRestoreChatRoute> | undefined;

function captureResult(result: ReturnType<typeof useRestoreChatRoute>) {
  latestResult = result;
}

function Probe() {
  const result = useRestoreChatRoute();
  useEffect(() => {
    captureResult(result);
  }, [result]);
  return null;
}

describe('useRestoreChatRoute', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    latestResult = undefined;
    mockLastAgentId = 'agent-1';
    mockLastSessionId = null;
    mockGetQueryData.mockReturnValue(undefined);
    mockSessionResult = {
      data: undefined,
      error: undefined,
      isPending: false,
      refetch: jest.fn(),
    };
    mockAgentByIdResults = {
      'agent-1': {
        data: { id: 'agent-1' },
        error: undefined,
        isPending: false,
        refetch: jest.fn(),
      },
    };
    mockAgentsListResult = {
      data: { items: [{ id: 'agent-1' }] },
      error: undefined,
      isPending: false,
      refetch: jest.fn(),
    };
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('restores the last active session on cold start when both session and owning agent exist', () => {
    mockLastSessionId = 'session-running';
    mockSessionResult = {
      data: { agentId: 'agent-2', id: 'session-running' },
      error: undefined,
      isPending: false,
      refetch: jest.fn(),
    };
    mockAgentByIdResults['agent-2'] = {
      data: { id: 'agent-2' },
      error: undefined,
      isPending: false,
      refetch: jest.fn(),
    };

    act(() => {
      renderer = create(<Probe />);
    });

    expect(latestResult?.restoreState).toEqual({
      status: 'ready',
      target: { kind: 'session', sessionId: 'session-running' },
    });
    expect(mockSetParams).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: undefined, sessionId: 'session-running' }),
    );
    expect(mockSetLastSessionId).not.toHaveBeenCalled();
  });

  test('falls back cleanly to draft and clears stale session id when the session was deleted', () => {
    mockLastSessionId = 'deleted-session';
    mockSessionResult = {
      data: undefined,
      error: DataApiErrorFactory.notFound('AgentSession', 'deleted-session'),
      isPending: false,
      refetch: jest.fn(),
    };

    act(() => {
      renderer = create(<Probe />);
    });

    expect(latestResult?.restoreState).toEqual({
      status: 'ready',
      target: { agentId: 'agent-1', kind: 'draft' },
    });
    expect(mockSetLastSessionId).toHaveBeenCalledWith(null);
    expect(mockSetParams).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'agent-1', sessionId: undefined }),
    );
  });

  test('falls back cleanly to draft and clears stale session id when the session belongs to a deleted agent', () => {
    mockLastAgentId = 'deleted-agent';
    mockLastSessionId = 'orphaned-session';
    mockSessionResult = {
      data: { agentId: 'deleted-agent', id: 'orphaned-session' },
      error: undefined,
      isPending: false,
      refetch: jest.fn(),
    };
    mockAgentByIdResults['deleted-agent'] = {
      data: undefined,
      error: DataApiErrorFactory.notFound('Agent', 'deleted-agent'),
      isPending: false,
      refetch: jest.fn(),
    };
    mockAgentsListResult = {
      data: { items: [{ id: 'agent-fallback' }] },
      error: undefined,
      isPending: false,
      refetch: jest.fn(),
    };

    act(() => {
      renderer = create(<Probe />);
    });

    expect(latestResult?.restoreState).toEqual({
      status: 'ready',
      target: { agentId: 'agent-fallback', kind: 'draft' },
    });
    expect(mockSetLastSessionId).toHaveBeenCalledWith(null);
    expect(mockSetParams).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'agent-fallback', sessionId: undefined }),
    );
  });
});
