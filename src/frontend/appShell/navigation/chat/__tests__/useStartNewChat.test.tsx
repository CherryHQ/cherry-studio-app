import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AGENTS_MAX_LIMIT } from '@/shared/data/api/schemas/agents';

import { useStartNewChat } from '../useStartNewChat';

const mockGet = jest.fn();
const mockPush = jest.fn();
const mockSetParams = jest.fn();
const mockParams = { sessionId: 'session-1' };

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: mockPush, setParams: mockSetParams }),
}));
jest.mock('@/frontend/data', () => ({ useApiClient: () => ({ get: mockGet }) }));
jest.mock('@/frontend/hooks/agent', () => ({
  useAgentSession: () => ({ data: { agentId: 'current-agent' } }),
}));
jest.mock('../chatComposerHandoff', () => ({
  createChatComposerHandoff: () => 'blank-composer',
}));

let startNewChat: ReturnType<typeof useStartNewChat>;
function Probe() {
  const start = useStartNewChat();
  useLayoutEffect(() => {
    startNewChat = start;
  }, [start]);
  return null;
}

describe('useStartNewChat', () => {
  let renderer: ReactTestRenderer;
  let queryClient: QueryClient;

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
    queryClient.clear();
  });

  it('fetches agents on demand and starts a draft with the current available agent', async () => {
    expect(mockGet).not.toHaveBeenCalled();
    const items = [{ id: 'first-agent' }, { id: 'current-agent' }];
    mockGet.mockResolvedValueOnce({ items });

    await act(() => startNewChat());

    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith('/agents', { query: { limit: AGENTS_MAX_LIMIT } });
    expect(queryClient.getQueryData(['/agents', { limit: AGENTS_MAX_LIMIT }])).toEqual({ items });
    expect(mockSetParams).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'current-agent', composerHandoff: 'blank-composer' }),
    );
  });

  it('opens the agent directory when the catalog is empty', async () => {
    mockGet.mockResolvedValueOnce({ items: [] });
    await act(() => startNewChat());
    expect(mockPush).toHaveBeenCalledWith('/agents');
  });
});
