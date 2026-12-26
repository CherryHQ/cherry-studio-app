import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AGENTS_MAX_LIMIT } from '@/shared/data/api/schemas/agents';

import { useStartNewChat } from '../useStartNewChat';

const mockGet = jest.fn();
const mockPush = jest.fn();
const mockSetParams = jest.fn();
const mockCreateChatComposerHandoff = jest.fn(() => 'blank-composer');
const mockParams = { sessionId: 'session-1' };
let mockIsFocused = true;

jest.mock('expo-router', () => ({
  useIsFocused: () => mockIsFocused,
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ setParams: mockSetParams }),
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('@/frontend/data', () => ({ useApiClient: () => ({ get: mockGet }) }));
jest.mock('@/frontend/hooks/agent', () => ({
  useAgentSession: () => ({ data: { agentId: 'current-agent' } }),
}));
jest.mock('../chatComposerHandoff', () => ({
  createChatComposerHandoff: () => mockCreateChatComposerHandoff(),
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

  const renderProbe = () => (
    <QueryClientProvider client={queryClient}>
      <Probe />
    </QueryClientProvider>
  );

  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockReset();
    mockParams.sessionId = 'session-1';
    mockIsFocused = true;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() => {
      renderer = create(renderProbe());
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

  it('uses a stale agent catalog immediately without fetching it again', async () => {
    const items = [{ id: 'first-agent' }, { id: 'current-agent' }];
    mockGet.mockResolvedValueOnce({ items });
    queryClient.setQueryData(['/agents', { limit: AGENTS_MAX_LIMIT }], { items }, { updatedAt: 1 });

    await act(async () => {
      const opening = startNewChat();
      const callsBeforeAwait = mockSetParams.mock.calls.length;
      await opening;
      expect(callsBeforeAwait).toBe(1);
    });

    expect(mockSetParams).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'current-agent', composerHandoff: 'blank-composer' }),
    );
    expect(mockGet).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the selected session changes',
      () => {
        mockParams.sessionId = 'session-2';
      },
    ],
    [
      'the chat route loses focus',
      () => {
        mockIsFocused = false;
      },
    ],
  ] as const)('ignores the catalog response when %s', async (_scenario, changeRoute) => {
    const catalog = Promise.withResolvers<{ items: { id: string }[] }>();
    mockGet.mockReturnValueOnce(catalog.promise);
    const opening = startNewChat();
    expect(mockGet).toHaveBeenCalledTimes(1);

    act(() => {
      changeRoute();
      renderer.update(renderProbe());
    });
    await act(async () => {
      catalog.resolve({ items: [{ id: 'current-agent' }] });
      await opening;
    });

    expect(mockCreateChatComposerHandoff).not.toHaveBeenCalled();
    expect(mockSetParams).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });
});
