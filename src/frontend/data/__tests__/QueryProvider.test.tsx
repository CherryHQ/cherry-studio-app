import { focusManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createMobileQueryClient, QueryProvider } from '../QueryProvider';

it('uses mobile defaults for freshness, garbage collection and focus behavior', () => {
  expect(createMobileQueryClient().getDefaultOptions()).toEqual({
    queries: { gcTime: 10 * 60 * 1000, retry: 1, staleTime: 30_000 },
    mutations: { retry: 0 },
  });
});

it('refreshes stale queries, including voice, on foreground', async () => {
  let onAppStateChange!: (status: AppStateStatus) => void;
  const remove = jest.fn();
  const subscription = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_, listener) => {
      onAppStateChange = listener;
      return { remove };
    });
  const readDefault = jest.fn(async () => 'updated');
  const readVoice = jest.fn(async () => 'available');
  const readFresh = jest.fn(async () => 'fresh');
  let client: ReturnType<typeof createMobileQueryClient> | undefined;
  let renderer: ReactTestRenderer | undefined;

  function Probe() {
    client = useQueryClient();
    useQuery({
      initialData: 'cached',
      initialDataUpdatedAt: 1,
      queryFn: readDefault,
      queryKey: ['status'],
      refetchOnMount: false,
    });
    useQuery({
      initialData: 'unavailable',
      queryFn: readVoice,
      queryKey: ['voice', 'engine-status', 'dictation', 'system'],
      refetchOnMount: false,
      staleTime: 0,
    });
    useQuery({
      initialData: 'fresh',
      queryFn: readFresh,
      queryKey: ['fresh-status'],
    });
    return null;
  }

  try {
    focusManager.setFocused(true);
    await act(async () => {
      renderer = create(
        <QueryProvider>
          <Probe />
        </QueryProvider>,
      );
    });
    expect(readDefault).not.toHaveBeenCalled();
    expect(readVoice).not.toHaveBeenCalled();
    expect(readFresh).not.toHaveBeenCalled();

    await act(async () => {
      onAppStateChange('background');
      expect(focusManager.isFocused()).toBe(false);
      onAppStateChange('active');
    });
    expect(focusManager.isFocused()).toBe(true);
    expect(readDefault).toHaveBeenCalledTimes(1);
    expect(readVoice).toHaveBeenCalledTimes(1);
    expect(readFresh).not.toHaveBeenCalled();
  } finally {
    await act(async () => renderer?.unmount());
    client?.clear();
    subscription.mockRestore();
    focusManager.setFocused(undefined);
  }
  expect(remove).toHaveBeenCalledTimes(1);
});
