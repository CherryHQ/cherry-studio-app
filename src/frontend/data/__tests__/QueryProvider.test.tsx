import { focusManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createMobileQueryClient, QueryProvider } from '../QueryProvider';

it('uses mobile defaults for freshness, garbage collection and focus behavior', () => {
  expect(createMobileQueryClient().getDefaultOptions().queries).toMatchObject({
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
    staleTime: 30_000,
  });
});

it('refreshes stale voice queries and explicit opt-ins on foreground', async () => {
  let onAppStateChange!: (status: AppStateStatus) => void;
  const remove = jest.fn();
  const subscription = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_, listener) => {
      onAppStateChange = listener;
      return { remove };
    });
  const readDefault = jest.fn(async () => 'local');
  const readVoice = jest.fn(async () => 'available');
  const readOptIn = jest.fn(async () => 'system');
  let client: ReturnType<typeof createMobileQueryClient> | undefined;
  let renderer: ReactTestRenderer | undefined;

  function Probe() {
    client = useQueryClient();
    useQuery({
      initialData: 'local',
      initialDataUpdatedAt: 1,
      queryFn: readDefault,
      queryKey: ['local'],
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
      initialData: 'system',
      queryFn: readOptIn,
      queryKey: ['system'],
      refetchOnWindowFocus: 'always',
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
    expect(readOptIn).not.toHaveBeenCalled();

    await act(async () => {
      onAppStateChange('background');
      expect(focusManager.isFocused()).toBe(false);
      onAppStateChange('active');
    });
    expect(focusManager.isFocused()).toBe(true);
    expect(readDefault).not.toHaveBeenCalled();
    expect(readVoice).toHaveBeenCalledTimes(1);
    expect(readOptIn).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => renderer?.unmount());
    client?.clear();
    subscription.mockRestore();
    focusManager.setFocused(undefined);
  }
  expect(remove).toHaveBeenCalledTimes(1);
});
