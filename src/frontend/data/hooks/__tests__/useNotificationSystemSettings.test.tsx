import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { NotificationPermissionStatusLike } from '@/shared/notifications/notificationPermission';

import { useNotificationSystemSettings } from '../useNotificationSystemSettings';

const mockReadSettings = jest.fn();
const mockReadPermission = jest.fn<Promise<NotificationPermissionStatusLike>, []>();
jest.mock('../../BackendProvider', () => ({
  useBackendModule: () => ({ getSettings: mockReadSettings }),
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: () => mockReadPermission(),
}));

const allowed = { canAskAgain: true, granted: true };
const blocked = { canAskAgain: false, granted: false };
let query: ReturnType<typeof useNotificationSystemSettings>;
let client: QueryClient;
let renderer: ReactTestRenderer;

function Probe() {
  const state = useNotificationSystemSettings();
  useLayoutEffect(() => {
    query = state;
  }, [state]);
  return null;
}

async function mount() {
  await act(async () => {
    renderer = create(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    );
  });
}

async function flushQueryNotifications() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  mockReadSettings.mockReset().mockResolvedValue(null);
  mockReadPermission.mockReset().mockResolvedValue(blocked);
  client = new QueryClient();
});

afterEach(() => {
  act(() => renderer.unmount());
  client.clear();
  focusManager.setFocused(undefined);
});

it('reads device settings and permissions again when the app returns to the foreground', async () => {
  focusManager.setFocused(true);
  await mount();
  await flushQueryNotifications();
  expect(query.permission).toEqual(blocked);

  mockReadPermission.mockResolvedValue(allowed);
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  await flushQueryNotifications();

  expect(mockReadSettings).toHaveBeenCalledTimes(2);
  expect(query.permission).toEqual(allowed);
});

it('keeps a confirmed permission when an older system read resolves after the prompt', async () => {
  let resolveRead!: (status: NotificationPermissionStatusLike) => void;
  mockReadPermission.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveRead = resolve;
      }),
  );
  await mount();
  act(() => query.recordPermission(allowed));
  await act(async () => resolveRead(blocked));
  await flushQueryNotifications();

  expect(query.permission).toEqual(allowed);
});
