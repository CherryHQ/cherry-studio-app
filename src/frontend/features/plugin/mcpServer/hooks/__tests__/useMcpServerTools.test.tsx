import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BackendProvider, queryKeys } from '@/frontend/data';
import { useMcpServerRuntimeSummaries } from '@/frontend/hooks/mcp/useMcpServers';
import type { Backend } from '@/shared/contracts';
import type { RemoteMcpServer } from '@/shared/data/types/mcpServer';

import { useMcpServerTools } from '../useMcpServerTools';

it('forces explicit retries and refreshes runtime summaries only when tools recover', async () => {
  const server: RemoteMcpServer = {
    createdAt: '2026-01-01T00:00:00.000Z',
    disabledTools: [],
    endpointUrl: 'https://a.example/mcp',
    id: 'server-1',
    isEnabled: true,
    name: 'Server',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const tools = [{ name: 'search' }];
  const retryError = new Error('still unavailable');
  const listTools = jest
    .fn()
    .mockRejectedValueOnce(new Error('connection refused'))
    .mockRejectedValueOnce(retryError)
    .mockResolvedValue(tools);
  const failedSummaries = { [server.id]: { state: 'error' } };
  const recoveredSummaries = { [server.id]: { state: 'connected', toolCount: 1 } };
  const getRuntimeSummaries = jest
    .fn()
    .mockResolvedValueOnce(failedSummaries)
    .mockResolvedValue(recoveredSummaries);
  const backend = { mcp: { getRuntimeSummaries, listTools } } as unknown as Backend;
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const queryKey = queryKeys.mcpServers.tools(server.id);
  const summaryKey = queryKeys.mcpServers.runtimeSummaries([server]);
  let retry!: ReturnType<typeof useMcpServerTools>['retry'];
  let renderer: ReactTestRenderer | undefined;

  function Probe() {
    useMcpServerRuntimeSummaries([server]);
    const result = useMcpServerTools(server);
    useLayoutEffect(() => {
      retry = result.retry;
    }, [result.retry]);
    return null;
  }

  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <BackendProvider backend={backend}>
            <Probe />
          </BackendProvider>
        </QueryClientProvider>,
      );
    });
    expect(queryClient.getQueryState(queryKey)?.status).toBe('error');
    expect(queryClient.getQueryData(summaryKey)).toEqual(failedSummaries);

    await act(async () => retry());
    expect(queryClient.getQueryState(queryKey)?.error).toBe(retryError);
    expect(getRuntimeSummaries).toHaveBeenCalledTimes(1);

    await act(async () => retry());
    expect(queryClient.getQueryData(queryKey)).toEqual(tools);
    expect(queryClient.getQueryData(summaryKey)).toEqual(recoveredSummaries);

    await act(async () => queryClient.invalidateQueries({ queryKey }));
    expect(listTools.mock.calls).toEqual([
      [server.id],
      [server.id, { force: true }],
      [server.id, { force: true }],
      [server.id],
    ]);
  } finally {
    await act(async () => renderer?.unmount());
    queryClient.clear();
  }
});
