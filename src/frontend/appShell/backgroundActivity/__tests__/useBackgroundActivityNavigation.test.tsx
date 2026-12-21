import type { NotificationResponse } from 'expo-notifications';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BACKGROUND_NOTIFICATION_OWNER } from '@/shared/backgroundActivity/types';

import { registerVisibleBackgroundTask } from '../foregroundActivityAttention';
import { useBackgroundActivityNavigation } from '../useBackgroundActivityNavigation/useBackgroundActivityNavigation';

const mockOpenConversation = jest.fn((_open: (id: string) => void) => jest.fn());
const mockPhone = { subscribeOpenConversation: mockOpenConversation };
jest.mock('@/frontend/data', () => ({ useBackendModule: () => mockPhone }));
const mockPhoneControlAvailable = jest.fn(() => true);
jest.mock('../../../../../modules/phone-control', () => ({
  isPhoneControlAvailable: () => mockPhoneControlAvailable(),
}));

let mockResponse: NotificationResponse | null;
let mockNavigationKey: string | undefined;
let mockPathname: string;
const mockRouter = { dismissTo: jest.fn(), navigate: jest.fn() };
const mockClear = jest.fn(() => {
  mockResponse = null;
});
const mockDismiss = jest.fn(async (_id: string) => {});
let renderer: ReactTestRenderer | undefined;

jest.mock('expo-linking', () => ({ resolveScheme: () => 'cherrystudio' }));
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'default',
  useLastNotificationResponse: () => mockResponse,
  clearLastNotificationResponse: () => mockClear(),
  dismissNotificationAsync: (id: string) => mockDismiss(id),
}));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  usePathname: () => mockPathname,
  useRootNavigationState: () => ({ key: mockNavigationKey }),
}));

function Probe() {
  useBackgroundActivityNavigation();
  return null;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockNavigationKey = 'root';
  mockPathname = '/';
  mockResponse = response('cherrystudio://paintings/p');
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

test('retains a cold-start response until navigation mounts, then opens the task once', async () => {
  mockNavigationKey = undefined;
  await act(async () => {
    renderer = create(<Probe />);
  });
  expect(mockClear).not.toHaveBeenCalled();
  expect(mockRouter.navigate).not.toHaveBeenCalled();
  mockNavigationKey = 'root';
  await act(async () => renderer?.update(<Probe />));
  expect(mockRouter.navigate).toHaveBeenCalledWith({
    pathname: '/paintings',
    params: { paintingId: 'p' },
  });
  expect(mockDismiss).toHaveBeenCalledWith('notice');
  await act(async () => renderer?.update(<Probe />));
  expect(mockRouter.navigate).toHaveBeenCalledTimes(1);
});

test('dismisses Settings to the existing content scene when a notification opens a task', async () => {
  mockPathname = '/settings/profile';
  await act(async () => {
    renderer = create(<Probe />);
  });
  expect(mockRouter.dismissTo).toHaveBeenCalledWith({
    pathname: '/paintings',
    params: { paintingId: 'p' },
  });
  expect(mockRouter.navigate).not.toHaveBeenCalled();
});

test('consumes a tap for the already visible task without adding navigation history', async () => {
  const release = registerVisibleBackgroundTask({ kind: 'painting', paintingId: 'p' });
  try {
    await act(async () => {
      renderer = create(<Probe />);
    });
    expect(mockRouter.navigate).not.toHaveBeenCalled();
    expect(mockClear).toHaveBeenCalledTimes(1);
    expect(mockDismiss).toHaveBeenCalledWith('notice');
  } finally {
    release();
  }
});

test('ignores unrelated notifications and consumes invalid owned destinations without navigation', async () => {
  mockResponse = response('cherrystudio://settings', 'other');
  await act(async () => {
    renderer = create(<Probe />);
  });
  expect(mockClear).not.toHaveBeenCalled();
  expect(mockDismiss).not.toHaveBeenCalled();
  mockResponse = response('cherrystudio://settings');
  await act(async () => renderer?.update(<Probe />));
  expect(mockRouter.navigate).not.toHaveBeenCalled();
  expect(mockClear).toHaveBeenCalledTimes(1);
});

function response(
  url: string,
  owner = BACKGROUND_NOTIFICATION_OWNER,
  terminal = true,
): NotificationResponse {
  return {
    actionIdentifier: 'default',
    notification: {
      date: 0,
      request: {
        identifier: 'notice',
        trigger: null,
        content: {
          title: null,
          subtitle: null,
          body: null,
          categoryIdentifier: null,
          threadIdentifier: null,
          sound: null,
          data: { owner, url, terminal },
        },
      },
    },
  };
}

test('opens ongoing work without clearing its execution notification', async () => {
  mockResponse = response('cherrystudio:///?sessionId=s', BACKGROUND_NOTIFICATION_OWNER, false);
  await act(async () => {
    renderer = create(<Probe />);
  });
  expect(mockRouter.navigate).toHaveBeenCalled();
  expect(mockClear).toHaveBeenCalled();
  expect(mockDismiss).not.toHaveBeenCalled();
});

test('inline decisions stay with the runtime without opening or dismissing the chat', async () => {
  mockResponse = { ...response('cherrystudio:///?sessionId=s'), actionIdentifier: 'approve' };
  await act(async () => {
    renderer = create(<Probe />);
  });
  expect(mockRouter.navigate).not.toHaveBeenCalled();
  expect(mockClear).not.toHaveBeenCalled();
  expect(mockDismiss).not.toHaveBeenCalled();
});

test('opens and dismisses a pending decision notice without treating it as a terminal execution', async () => {
  mockResponse = response(
    'cherrystudio://remote?connectionId=pc&sessionId=s',
    BACKGROUND_NOTIFICATION_OWNER,
    false,
  );
  mockResponse.notification.request.content.data = {
    ...mockResponse.notification.request.content.data,
    attention: true,
  };
  await act(async () => {
    renderer = create(<Probe />);
  });
  expect(mockRouter.navigate).toHaveBeenCalledWith({
    pathname: '/remote',
    params: { connectionId: 'pc', sessionId: 's' },
  });
  expect(mockDismiss).toHaveBeenCalledWith('notice');
});

test('does not initialize phone task navigation on distributions without Phone Control', () => {
  mockPhoneControlAvailable.mockReturnValueOnce(false);
  mockResponse = null;
  act(() => {
    renderer = create(<Probe />);
  });
  expect(mockOpenConversation).not.toHaveBeenCalled();
});

test('opens the phone task conversation from another chat and reuses the visible conversation', () => {
  mockResponse = null;
  act(() => {
    renderer = create(<Probe />);
  });
  const release = registerVisibleBackgroundTask({ kind: 'chat', sessionId: 'visible' });
  try {
    const [open] = mockOpenConversation.mock.calls[0]!;
    open('visible');
    expect(mockRouter.navigate).not.toHaveBeenCalled();
    open('task');
    expect(mockRouter.navigate).toHaveBeenCalledWith({
      pathname: '/',
      params: { sessionId: 'task' },
    });
  } finally {
    release();
  }
});
