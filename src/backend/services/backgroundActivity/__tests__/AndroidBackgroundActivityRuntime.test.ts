import * as notifications from 'expo-notifications';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import background from 'react-native-background-actions';

import { devicePermissions } from '@/backend/services/permissions';
import type { GetTaskNotificationMode } from '@/shared/backgroundActivity/attention';
import type { BackgroundReplyActivityProps } from '@/shared/backgroundActivity/chatReply';
import { installAppFailureReporter } from '@/shared/core/logger/appFailureReporting';
import { installLogWriter } from '@/shared/core/logger/LoggerService';

import { BackgroundActivityManager } from '..';
import { AndroidBackgroundActivityRuntime } from '../AndroidBackgroundActivityRuntime';

jest.mock('react-native-background-actions', () => ({
  __esModule: true,
  default: {
    isRunning: jest.fn(),
    isProtected: jest.fn(() => true),
    on: jest.fn(),
    off: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
    updateNotification: jest.fn(),
  },
}));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 0 },
  dismissNotificationAsync: jest.fn(async () => {}),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(async ({ identifier }: { identifier: string }) => identifier),
  setNotificationChannelAsync: jest.fn(async () => {}),
}));

const mockTaskIds = new Map<string, number>();
const mockTaskNotifications = new Map<number, { ongoing: boolean; title: string }>();
const mockTaskNative = {
  getBackgroundTaskNotificationId: jest.fn((key: string) => {
    if (!mockTaskIds.has(key)) mockTaskIds.set(key, 100000 + mockTaskIds.size);
    return mockTaskIds.get(key)!;
  }),
  showBackgroundTaskNotification: jest.fn(
    async (
      id: number,
      title: string,
      _body: string,
      _url: string | null,
      ongoing: boolean,
      _alert: boolean,
      _channel: string,
      _options: { subText?: string; preserveAttention?: boolean; silentAttentionChannel?: string },
    ) => {
      mockTaskNotifications.set(id, { title, ongoing });
    },
  ),
  dismissBackgroundTaskNotification: jest.fn(async (id: number) => {
    mockTaskNotifications.delete(id);
  }),
  clearBackgroundTaskNotifications: jest.fn(async () => {}),
  dismissAllBackgroundTaskNotifications: jest.fn(async () => {
    mockTaskNotifications.clear();
  }),
};
jest.mock('../../../../../modules/system-integration', () => ({
  getSystemIntegration: () => mockTaskNative,
}));

const native = jest.mocked(background);
const notices = jest.mocked(notifications);
const foregroundAttention = jest.fn();
const getNotificationMode = jest.fn<
  ReturnType<GetTaskNotificationMode>,
  Parameters<GetTaskNotificationMode>
>();
const isAndroidBackgroundServiceEnabled = jest.fn(() => true);
const subscribeAndroidSettings = jest.fn((_listener: () => void) => () => {});
const environment = {
  translate: (key: string) => key,
  getNotificationMode,
  isAndroidBackgroundServiceEnabled,
  subscribeAndroidSettings,
  onForegroundAttention: foregroundAttention,
};
let running: boolean;
let runtime: AndroidBackgroundActivityRuntime;
const listeners = new Set<(state: AppStateStatus) => void>();
const serviceStoppedListeners = new Set<(reason?: 'start-denied' | 'timeout' | null) => void>();

beforeEach(async () => {
  jest.clearAllMocks();
  getNotificationMode.mockReturnValue('sound');
  isAndroidBackgroundServiceEnabled.mockReturnValue(true);
  mockTaskIds.clear();
  mockTaskNotifications.clear();
  mockTaskNative.showBackgroundTaskNotification.mockImplementation(
    async (id, title, _body, _url, ongoing) => {
      mockTaskNotifications.set(id, { title, ongoing });
    },
  );
  jest.useFakeTimers();
  running = false;
  listeners.clear();
  serviceStoppedListeners.clear();
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  Object.defineProperty(Platform, 'Version', { configurable: true, value: 35 });
  setAppState('active');
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  native.isRunning.mockImplementation(() => running);
  native.on.mockImplementation((event, listener) => {
    if (event === 'stopped') serviceStoppedListeners.add(listener);
    return background;
  });
  native.off.mockImplementation((_event, listener) => {
    if (listener) serviceStoppedListeners.delete(listener);
    return background;
  });
  native.start.mockImplementation(async () => {
    running = true;
  });
  native.stop.mockImplementation(async () => {
    running = false;
  });
  native.updateNotification.mockResolvedValue(undefined);
  notices.getPermissionsAsync.mockResolvedValue({
    granted: true,
  } as notifications.NotificationPermissionsStatus);
  notices.scheduleNotificationAsync.mockImplementation(async ({ identifier }) => identifier!);
  notices.requestPermissionsAsync.mockResolvedValue({
    granted: false,
  } as notifications.NotificationPermissionsStatus);
  runtime = new AndroidBackgroundActivityRuntime(environment);
  await runtime._doInit();
  await runtime._doAllReady();
});

afterEach(async () => {
  await runtime._doStop();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('defers native listener registration and notification sweep from initialization to all-ready', async () => {
  await runtime._doStop();
  jest.clearAllMocks();
  const coldRuntime = new AndroidBackgroundActivityRuntime(environment);
  try {
    await coldRuntime._doInit();
    expect(native.on).not.toHaveBeenCalled();
    expect(AppState.addEventListener).not.toHaveBeenCalled();
    expect(mockTaskNative.clearBackgroundTaskNotifications).not.toHaveBeenCalled();

    await coldRuntime._doAllReady();
    expect(native.on).toHaveBeenCalledTimes(2);
    expect(AppState.addEventListener).toHaveBeenCalledTimes(1);
    expect(mockTaskNative.clearBackgroundTaskNotifications).toHaveBeenCalledTimes(1);
  } finally {
    await coldRuntime._doStop();
  }
});

test('retires cancelled all-ready registrations without stopping or clearing a replacement', async () => {
  await runtime._doStop();
  runtime = new AndroidBackgroundActivityRuntime(environment);
  let finishSweep!: () => void;
  let markSweeping!: () => void;
  const sweeping = new Promise<void>((resolve) => {
    markSweeping = resolve;
  });
  mockTaskNative.clearBackgroundTaskNotifications.mockImplementationOnce(() => {
    markSweeping();
    return new Promise<void>((resolve) => {
      finishSweep = resolve;
    });
  });
  await runtime._doInit();
  const allReady = runtime._doAllReady();
  await sweeping;
  const stopping = runtime._doStop();
  expect(listeners.size).toBe(0);
  expect(serviceStoppedListeners.size).toBe(0);

  const replacement = new AndroidBackgroundActivityRuntime(environment);
  try {
    await replacement._doInit();
    await replacement._doAllReady();
    replacement.acquire('replacement');
    await flush();
    expect(running).toBe(true);
    const stopCalls = native.stop.mock.calls.length;
    finishSweep();
    await allReady;
    await stopping;

    expect(native.stop).toHaveBeenCalledTimes(stopCalls);
    expect(running).toBe(true);
  } finally {
    finishSweep();
    await allReady.catch(() => {});
    await stopping.catch(() => {});
    await replacement._doStop();
  }
});

test('a failed service start leaves work running unprotected and retries after the next foreground entry', async () => {
  notices.getPermissionsAsync.mockResolvedValue({
    status: 'undetermined',
    granted: false,
  } as notifications.NotificationPermissionsStatus);
  native.start.mockRejectedValueOnce(new Error('Native service admission failed'));
  const interrupted = jest.fn();
  const surface = runtime.createPresenter('reply').start(props('preparing'));
  runtime.acquire('chat', interrupted);
  await flush();
  expect(running).toBe(false);
  expect(notices.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  // Content updates must not turn one failed admission into a retry loop.
  await surface.update(props('responding'));
  expect(native.start).toHaveBeenCalledTimes(1);
  setAppState('background');
  setAppState('active');
  await flush();
  expect(native.start).toHaveBeenCalledTimes(2);
  expect(running).toBe(true);
  expect(interrupted).not.toHaveBeenCalled();
});

test('a late wake lock refusal keeps the task alive and retries protection on foreground entry', async () => {
  const interrupted = jest.fn();
  const surface = runtime.createPresenter('reply').start(props('preparing'));
  runtime.acquire('chat', interrupted);
  await flush();
  running = false;
  for (const listener of serviceStoppedListeners) listener('start-denied');
  await surface.update(props('responding'));
  expect(native.start).toHaveBeenCalledTimes(1);
  setAppState('background');
  setAppState('active');
  await flush();
  expect(native.start).toHaveBeenCalledTimes(2);
  expect(interrupted).not.toHaveBeenCalled();
});

test('a failed start does not block protection for work admitted after the unprotected work ends', async () => {
  native.start.mockRejectedValueOnce(new Error('Native service admission failed'));
  const unprotected = runtime.acquire('chat');
  await flush();
  unprotected.release();
  runtime.acquire('next-task');
  await flush();
  expect(native.start).toHaveBeenCalledTimes(2);
  expect(running).toBe(true);
});

test.each(['foreground', 'replacement lease'] as const)(
  'retries when %s arrives before the pending native start rejects',
  async (trigger) => {
    const interrupted = jest.fn();
    const lease = runtime.acquire('chat', interrupted);
    native.start.mockImplementationOnce(async () => {
      if (trigger === 'foreground') {
        setAppState('background');
        setAppState('active');
      } else {
        lease.release();
        runtime.acquire('next-task', interrupted);
      }
      throw new Error('Native admission refused');
    });
    await flush();

    expect(native.start).toHaveBeenCalledTimes(2);
    expect(runtime.getStatus()).toBe('active');
    expect(interrupted).not.toHaveBeenCalled();
  },
);

test('coalesces foreground return and a replacement lease before retrying a refused start', async () => {
  const lease = runtime.acquire('chat');
  native.start
    .mockImplementationOnce(async () => {
      setAppState('background');
      setAppState('active');
      lease.release();
      runtime.acquire('next-task');
      throw new Error('First refusal');
    })
    .mockRejectedValueOnce(new Error('Retry refused'));
  await flush();
  expect(native.start).toHaveBeenCalledTimes(2);
  expect(runtime.getStatus()).toBe('limited');

  setAppState('background');
  setAppState('active');
  await flush();
  expect(native.start).toHaveBeenCalledTimes(3);
  expect(runtime.getStatus()).toBe('active');
});

test('checks the latest decision after a settings prompt without blocking service start', async () => {
  const sheet = Promise.withResolvers<notifications.NotificationPermissionsStatus>();
  notices.requestPermissionsAsync.mockReturnValueOnce(sheet.promise);
  const pending = devicePermissions.requestNotificationPermission();
  notices.getPermissionsAsync.mockResolvedValue({
    status: 'undetermined',
  } as notifications.NotificationPermissionsStatus);
  runtime.acquire('chat');
  await flush();
  const startedWhileQueued = running;
  const denied = {
    status: 'denied',
    granted: false,
  } as notifications.NotificationPermissionsStatus;
  notices.getPermissionsAsync.mockResolvedValue(denied);
  sheet.resolve(denied);
  await pending;
  await flush();
  expect(startedWhileQueued).toBe(true);
  expect(notices.getPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(notices.requestPermissionsAsync).toHaveBeenCalledTimes(1);
});

test.each(['background', 'released', 'stopped', 'disabled'])(
  'skips a queued notification prompt when %s',
  async (reason) => {
    const sheet = Promise.withResolvers<void>();
    const pending = devicePermissions.runWithSystemPrompt(() => sheet.promise);
    notices.getPermissionsAsync.mockResolvedValue({
      status: 'undetermined',
    } as notifications.NotificationPermissionsStatus);
    const lease = runtime.acquire('chat');
    await flush();
    if (reason === 'stopped') await runtime._doStop();
    if (reason === 'disabled') getNotificationMode.mockReturnValue('off');
    if (reason === 'released') lease.release();
    if (reason === 'background') setAppState('background');
    sheet.resolve();
    await pending;
    await flush();
    expect(notices.requestPermissionsAsync).not.toHaveBeenCalled();
    if (reason === 'background') {
      setAppState('active');
      await flush();
      expect(notices.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    }
  },
);

test('returning while the service runs requests permission skipped during startup', async () => {
  notices.getPermissionsAsync.mockResolvedValue({
    status: 'undetermined',
    granted: false,
  } as notifications.NotificationPermissionsStatus);
  native.start.mockImplementationOnce(async () => {
    running = true;
    setAppState('background');
  });
  runtime.acquire('chat');
  await flush();
  expect(notices.requestPermissionsAsync).not.toHaveBeenCalled();
  setAppState('active');
  await flush();
  expect(notices.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(native.start).toHaveBeenCalledTimes(1);
});

test('a notification update failure does not interrupt a service that is still running', async () => {
  notices.getPermissionsAsync.mockResolvedValue({
    status: 'undetermined',
    granted: false,
  } as notifications.NotificationPermissionsStatus);
  const interrupted = jest.fn();
  native.updateNotification.mockRejectedValueOnce(new Error('Update failed'));
  runtime.acquire('chat', interrupted);
  await flush();
  expect(running).toBe(true);
  expect(interrupted).not.toHaveBeenCalled();
  expect(notices.requestPermissionsAsync).toHaveBeenCalledTimes(1);
});

test('returning retries a failed permission request without repeatedly prompting after denial', async () => {
  notices.getPermissionsAsync.mockResolvedValue({
    status: 'undetermined',
    granted: false,
  } as notifications.NotificationPermissionsStatus);
  notices.requestPermissionsAsync.mockRejectedValueOnce(
    new Error('Permission activity unavailable'),
  );
  runtime.acquire('chat');
  await flush();
  expect(notices.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  setAppState('background');
  setAppState('active');
  await flush();
  expect(notices.requestPermissionsAsync).toHaveBeenCalledTimes(2);
  setAppState('background');
  setAppState('active');
  await flush();
  expect(notices.requestPermissionsAsync).toHaveBeenCalledTimes(2);
});

test('shares the library service across concurrent tasks and stops on the last release', async () => {
  runtime
    .createPresenter('reply')
    .start(props('responding'), 'cherrystudio:///?agentId=a&sessionId=s');
  const chat = runtime.acquire('chat');
  const painting = runtime.acquire('painting');
  await flush();
  expect(native.start).toHaveBeenCalledTimes(1);
  expect(native.start).toHaveBeenCalledWith(
    expect.any(Function),
    expect.objectContaining({
      foregroundServiceType: ['dataSync'],
      taskIcon: { name: 'notification_icon', type: 'drawable' },
      // Conversation titles must not rename the shared notification channel.
      channelName: 'notifications.android.runningTitle',
      taskTitle: 'Chat',
    }),
  );
  expect(native.updateNotification).toHaveBeenLastCalledWith(
    expect.objectContaining({ linkingURI: 'cherrystudio:///?agentId=a&sessionId=s' }),
  );
  chat.release();
  chat.release();
  await flush();
  expect(running).toBe(true);
  painting.release();
  await flush();
  expect(running).toBe(false);
  expect(native.stop).toHaveBeenCalledTimes(1);
});

test('work admitted while hidden runs unprotected until the app returns, then continues in background', async () => {
  setAppState('background');
  const interrupted = jest.fn();
  const surface = runtime.createPresenter('reply').start(props('preparing'));
  runtime.acquire('chat', interrupted);
  await flush();
  expect(native.start).not.toHaveBeenCalled();
  expect(interrupted).not.toHaveBeenCalled();
  setAppState('active');
  await flush();
  setAppState('background');
  await surface.update(props('responding'));
  expect(native.start).toHaveBeenCalledTimes(1);
  expect(interrupted).not.toHaveBeenCalled();
  expect(native.updateNotification).toHaveBeenLastCalledWith(
    expect.objectContaining({ taskDesc: 'responding' }),
  );
});

test('keeps only the required generic service notification when notifications are disabled', async () => {
  getNotificationMode.mockReturnValue('off');
  const interrupted = jest.fn();
  runtime.acquire('chat', interrupted);
  const surface = runtime.createPresenter('reply').start(props('responding'), 'private-url');
  await runtime.setRemoteConnections([connectionNotification]);
  await surface.update(props('awaiting-approval'));
  setAppState('background');
  await surface.end('default', props('failed'));
  expect(running).toBe(true);
  expect(native.updateNotification).toHaveBeenCalledTimes(1);
  expect(native.updateNotification).toHaveBeenCalledWith({
    notificationId: 92901,
    taskOngoing: true,
    taskTitle: 'notifications.android.runningTitle',
    taskDesc: '',
    linkingURI: undefined,
  });
  expect(mockTaskNative.showBackgroundTaskNotification).not.toHaveBeenCalled();
  expect(notices.getPermissionsAsync).not.toHaveBeenCalled();
  expect(interrupted).not.toHaveBeenCalled();
  expect(foregroundAttention).not.toHaveBeenCalled();
});

test('moves running work to the generic service notification before clearing old results', async () => {
  runtime.acquire('chat');
  runtime.createPresenter('reply').start(props('responding'), 'private-url');
  await runtime.setRemoteConnections([connectionNotification]);
  expect(mockTaskNotifications.size).toBe(2);
  getNotificationMode.mockReturnValue('off');
  subscribeAndroidSettings.mock.lastCall![0]();
  await flush();
  expect(native.updateNotification).toHaveBeenLastCalledWith(
    expect.objectContaining({ notificationId: 92901, linkingURI: undefined }),
  );
  expect(native.updateNotification.mock.invocationCallOrder.at(-1)).toBeLessThan(
    mockTaskNative.dismissAllBackgroundTaskNotifications.mock.invocationCallOrder[0]!,
  );
  expect(mockTaskNotifications.size).toBe(0);
  expect(native.stop).not.toHaveBeenCalled();
  expect(running).toBe(true);
});

test('stops and restarts protection without cancelling the task or silencing alerts', async () => {
  const interrupted = jest.fn();
  const surface = runtime.createPresenter('reply').start(props('responding'));
  runtime.acquire('chat', interrupted);
  await flush();
  isAndroidBackgroundServiceEnabled.mockReturnValue(false);
  subscribeAndroidSettings.mock.lastCall![0]();
  await flush();
  expect(runtime.getStatus()).toBe('disabled');
  expect(native.stop).toHaveBeenCalledTimes(1);
  setAppState('background');
  await surface.update(props('awaiting-approval'));
  expect(mockTaskNative.showBackgroundTaskNotification.mock.lastCall?.[5]).toBe(true);
  setAppState('active');
  await flush();
  expect(running).toBe(false);
  isAndroidBackgroundServiceEnabled.mockReturnValue(true);
  subscribeAndroidSettings.mock.lastCall![0]();
  await flush();
  expect(native.start).toHaveBeenCalledTimes(2);
  expect(runtime.getStatus()).toBe('active');
  expect(interrupted).not.toHaveBeenCalled();
});

test('delivers muted decisions and results without another service or audible updates', async () => {
  getNotificationMode.mockReturnValue('silent');
  isAndroidBackgroundServiceEnabled.mockReturnValue(false);
  const surface = runtime.createPresenter('reply').start(props('responding'));
  runtime.acquire('chat');
  await flush();
  setAppState('background');
  await surface.update(props('awaiting-answer'));
  await surface.end('default', props('completed'));
  const calls = mockTaskNative.showBackgroundTaskNotification.mock.calls.slice(-2);
  expect(calls).toHaveLength(2);
  for (const call of calls) {
    expect(call[5]).toBe(false);
    expect(call[7]).toMatchObject({
      silentAttentionChannel: 'notifications.android.attentionChannel',
    });
  }
  expect(native.start).not.toHaveBeenCalled();
});

test.each(['completed', 'failed', 'awaiting-approval', 'awaiting-answer'] as const)(
  'a disabled %s notification cannot leak through the service notification',
  async (phase) => {
    getNotificationMode.mockImplementation((current) => (current === phase ? 'off' : 'sound'));
    const surface = runtime.createPresenter('reply').start(props('responding'), 'session');
    runtime.acquire('chat');
    await flush();
    setAppState('background');
    await surface.update(props(phase));
    if (phase === 'completed' || phase === 'failed') await surface.end('default', props(phase));
    expect(mockTaskNotifications.size).toBe(0);
    expect(native.updateNotification).toHaveBeenLastCalledWith(
      expect.objectContaining({ notificationId: 92901 }),
    );
    expect(
      native.updateNotification.mock.calls.some(([content]) => content.taskDesc === phase),
    ).toBe(false);
    expect(native.stop).not.toHaveBeenCalled();
  },
);

test.each(['sound', 'silent', 'off'] as const)(
  'painting completion follows the task notification mode (%s) with reply completion off',
  async (mode) => {
    getNotificationMode.mockImplementation((phase) => (phase === 'completed' ? 'off' : mode));
    const painting = {
      title: 'Painting',
      detail: 'Generating',
      compactIcon: 'paintbrush',
      icon: 'paintbrush',
      startedAtEpochMs: 1000,
    } as const;
    const surface = runtime.createPresenter('painting').start({ ...painting, phase: 'generating' });
    runtime.acquire('painting');
    await flush();
    setAppState('background');
    await surface.end('default', { ...painting, phase: 'completed', detail: 'Done' });

    if (mode === 'off') {
      expect(mockTaskNative.showBackgroundTaskNotification).not.toHaveBeenCalled();
      expect(native.updateNotification).toHaveBeenLastCalledWith(
        expect.objectContaining({ notificationId: 92901 }),
      );
      return;
    }
    expect([...mockTaskNotifications.values()]).toEqual([{ title: 'Painting', ongoing: false }]);
    expect(mockTaskNative.showBackgroundTaskNotification.mock.lastCall?.[5]).toBe(mode === 'sound');
    expect(native.updateNotification).toHaveBeenLastCalledWith(
      expect.objectContaining({ taskTitle: 'Painting', taskOngoing: false }),
    );
  },
);

test('notification permission denial does not stop execution and the prompt follows service start', async () => {
  notices.getPermissionsAsync.mockResolvedValue({
    status: 'undetermined',
    granted: false,
  } as notifications.NotificationPermissionsStatus);
  expect(notices.requestPermissionsAsync).not.toHaveBeenCalled();
  runtime.acquire('chat');
  await flush();
  expect(running).toBe(true);
  expect(native.start.mock.invocationCallOrder[0]).toBeLessThan(
    notices.requestPermissionsAsync.mock.invocationCallOrder[0]!,
  );
});

test.each(['denied', 'granted'] as const)(
  'does not repeat a %s notification decision from setup',
  async (status) => {
    notices.getPermissionsAsync.mockResolvedValue({
      status,
      granted: status === 'granted',
    } as notifications.NotificationPermissionsStatus);
    runtime.acquire('chat');
    await flush();
    expect(running).toBe(true);
    expect(notices.requestPermissionsAsync).not.toHaveBeenCalled();
  },
);

test('the service task cannot later auto-stop a replacement when the old service is released', async () => {
  const first = runtime.acquire('first');
  await flush();
  let completed = false;
  void native.start.mock.calls[0]![0]().then(() => {
    completed = true;
  });
  first.release();
  await flush();
  runtime.acquire('replacement');
  await flush();
  expect(completed).toBe(false);
  expect(running).toBe(true);
  expect(native.stop).toHaveBeenCalledTimes(1);
});

test('the background deadline drains cancellation before stopping and rejects more background work', async () => {
  let finishCancellation!: () => void;
  const interrupted = jest.fn(
    () =>
      new Promise<void>((resolve) => {
        finishCancellation = resolve;
      }),
  );
  runtime.acquire('chat', interrupted);
  await flush();
  setAppState('background');
  jest.advanceTimersByTime(359 * 60_000);
  await flush();
  expect(interrupted).toHaveBeenCalledWith(expect.any(Error));
  expect(running).toBe(true);
  finishCancellation();
  await flush();
  expect(running).toBe(false);
  const queued = jest.fn();
  runtime.acquire('queued', queued);
  await flush();
  expect(queued).toHaveBeenCalledWith(expect.any(Error));
  expect(native.start).toHaveBeenCalledTimes(1);
  setAppState('active');
  runtime.acquire('new-user-task');
  await flush();
  expect(native.start).toHaveBeenCalledTimes(2);
});

test('a cancellation that never settles releases the service after the drain grace', async () => {
  runtime.acquire('chat', () => new Promise<void>(() => {}));
  await flush();
  setAppState('background');
  jest.advanceTimersByTime(359 * 60_000);
  await flush();
  expect(running).toBe(true);
  jest.advanceTimersByTime(30_000);
  await flush();
  expect(running).toBe(false);
  expect(native.stop).toHaveBeenCalledTimes(1);
});

test('old deadline cancellation cannot stop work admitted after a foreground budget reset', async () => {
  let finishCancellation!: () => void;
  runtime.acquire(
    'old-task',
    () =>
      new Promise<void>((resolve) => {
        finishCancellation = resolve;
      }),
  );
  await flush();
  setAppState('background');
  jest.advanceTimersByTime(359 * 60_000);
  await flush();

  setAppState('active');
  const newTask = runtime.acquire('new-task');
  await flush();
  setAppState('background');
  finishCancellation();
  await flush();
  expect(running).toBe(true);
  expect(native.stop).not.toHaveBeenCalled();
  expect(native.start).toHaveBeenCalledTimes(1);
  newTask.release();
  await flush();
  expect(running).toBe(false);
});

test('returning to the foreground resets the Android background budget', async () => {
  const interrupted = jest.fn();
  runtime.acquire('chat', interrupted);
  await flush();
  setAppState('background');
  jest.advanceTimersByTime(300 * 60_000);
  setAppState('active');
  setAppState('background');
  jest.advanceTimersByTime(100 * 60_000);
  await flush();
  expect(interrupted).not.toHaveBeenCalled();
});

test('unexpected native destruction interrupts every protected task without restarting in background', async () => {
  const chatInterrupted = jest.fn();
  const paintingInterrupted = jest.fn();
  runtime.acquire('chat', chatInterrupted);
  runtime.acquire('painting', paintingInterrupted);
  await flush();
  setAppState('background');
  running = false;
  for (const listener of serviceStoppedListeners) listener();
  await flush();
  expect(chatInterrupted).toHaveBeenCalledWith(expect.any(Error));
  expect(paintingInterrupted).toHaveBeenCalledWith(expect.any(Error));
  expect(native.start).toHaveBeenCalledTimes(1);
  setAppState('active');
  await flush();
  expect(native.start).toHaveBeenCalledTimes(1);
  runtime.acquire('new-task');
  await flush();
  expect(native.start).toHaveBeenCalledTimes(2);
});

test('a native timeout enforces the background execution limit without restarting until foreground return', async () => {
  const reporter = jest.fn();
  const removeReporter = installAppFailureReporter(reporter);
  try {
    const interrupted = jest.fn();
    runtime.acquire('remote.connection', interrupted);
    await flush();
    setAppState('background');
    running = false;
    for (const listener of serviceStoppedListeners) listener('timeout');
    await flush();

    expect(interrupted).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'KeepAliveInterruptionError', reason: 'execution-limit' }),
    );
    expect(runtime.getStatus()).toBe('interrupted');
    expect(native.start).toHaveBeenCalledTimes(1);
    expect(reporter).not.toHaveBeenCalled();

    // Additional background work is immediately rejected with the same execution-limit reason.
    const queued = jest.fn();
    runtime.acquire('queued', queued);
    await flush();
    expect(queued).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'KeepAliveInterruptionError', reason: 'execution-limit' }),
    );
    expect(native.start).toHaveBeenCalledTimes(1);

    // Returning to foreground clears the background limit without auto-restarting old work.
    setAppState('active');
    await flush();
    expect(native.start).toHaveBeenCalledTimes(1);

    runtime.acquire('new-user-task');
    await flush();
    expect(native.start).toHaveBeenCalledTimes(2);
    expect(running).toBe(true);
  } finally {
    removeReporter();
  }
});

test('a native timeout arriving while active interrupts active leases without sticking the background limit', async () => {
  const interrupted = jest.fn();
  runtime.acquire('chat', interrupted);
  await flush();
  running = false;
  for (const listener of serviceStoppedListeners) listener('timeout');
  await flush();

  expect(interrupted).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'KeepAliveInterruptionError', reason: 'execution-limit' }),
  );
  expect(native.start).toHaveBeenCalledTimes(1);

  runtime.acquire('fresh-foreground-task');
  await flush();
  expect(native.start).toHaveBeenCalledTimes(2);
  expect(running).toBe(true);
});

test('hidden admissions and failed service starts stay in local diagnostics without entering Sentry', async () => {
  const reporter = jest.fn();
  const writer = jest.fn();
  const removeReporter = installAppFailureReporter(reporter);
  const removeWriter = installLogWriter(writer);
  try {
    setAppState('background');
    const hidden = runtime.acquire('chat');
    await flush();
    expect(reporter).not.toHaveBeenCalled();
    hidden.release();
    await flush();
    setAppState('active');
    native.start.mockRejectedValueOnce(new Error('Native service admission failed'));
    runtime.acquire('next-task');
    await flush();

    expect(reporter).not.toHaveBeenCalled();
    expect(writer).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'error',
        message: 'Background execution is unprotected',
        data: [expect.objectContaining({ operation: 'background.start' })],
      }),
    );
  } finally {
    removeWriter();
    removeReporter();
  }
});

test('expected native interruption does not enter error reporting', async () => {
  const reporter = jest.fn();
  const removeReporter = installAppFailureReporter(reporter);
  try {
    runtime.acquire('chat');
    await flush();
    setAppState('background');
    running = false;
    for (const listener of serviceStoppedListeners) listener();
    await flush();

    expect(reporter).not.toHaveBeenCalled();
  } finally {
    removeReporter();
  }
});

test('a new foreground task survives cancellation draining after native service loss', async () => {
  let finishCancellation!: () => void;
  const cancellation = new Promise<void>((resolve) => {
    finishCancellation = resolve;
  });
  const oldLease = runtime.acquire('old-task', () => cancellation);
  await flush();
  setAppState('background');
  running = false;
  for (const listener of serviceStoppedListeners) listener();
  await flush();
  setAppState('active');
  runtime.acquire('new-task');
  await flush();
  expect(native.start).toHaveBeenCalledTimes(1);
  finishCancellation();
  await flush();
  oldLease.release();
  await flush();
  expect(native.start).toHaveBeenCalledTimes(2);
  expect(running).toBe(true);
  await runtime._doStop();
  expect(serviceStoppedListeners.size).toBe(0);
});

test('one notification identity survives approval, completion, and the next turn', async () => {
  const url = 'cherrystudio:///?sessionId=s';
  const first = runtime.createPresenter('reply').start(props('responding'), url);
  const lease = runtime.acquire('chat');
  await flush();
  setAppState('background');
  await first.update(props('awaiting-approval'));
  await first.update(props('responding'));
  await first.end('default', props('completed'));
  lease.release();
  await flush();
  const next = runtime
    .createPresenter('reply')
    .start({ ...props('preparing'), title: 'Next turn' }, url);
  runtime.acquire('next-turn');
  await flush();
  await first.dismiss();
  expect(mockTaskNotifications.size).toBe(1);
  expect([...mockTaskNotifications.values()]).toEqual([{ ongoing: true, title: 'Next turn' }]);
  expect(
    new Set(mockTaskNative.showBackgroundTaskNotification.mock.calls.map(([id]) => id)).size,
  ).toBe(1);
  expect(
    mockTaskNative.showBackgroundTaskNotification.mock.calls.filter((call) => call[5]),
  ).toHaveLength(2);
  await next.end('immediate', props('cancelled'));
});

test('concurrent conversations share execution and each retain one notification', async () => {
  const first = runtime
    .createPresenter('reply')
    .start(props('responding'), 'cherrystudio:///?sessionId=first');
  runtime.createPresenter('reply').start(props('responding'), 'cherrystudio:///?sessionId=second');
  runtime.acquire('tasks');
  await flush();
  expect(native.start).toHaveBeenCalledTimes(1);
  expect(mockTaskNotifications.size).toBe(2);
  const secondId = mockTaskIds.get('cherrystudio:///?sessionId=second');
  await first.end('default', props('completed'));
  expect(native.updateNotification).toHaveBeenLastCalledWith(
    expect.objectContaining({
      notificationId: secondId,
      linkingURI: 'cherrystudio:///?sessionId=second',
    }),
  );
  expect(mockTaskNotifications.size).toBe(2);
  expect([...mockTaskNotifications.values()].filter((notice) => notice.ongoing)).toHaveLength(1);
});

test('a finished anchor settles in place before service ownership moves to a survivor', async () => {
  const first = runtime
    .createPresenter('reply')
    .start(props('responding'), 'cherrystudio:///?sessionId=first');
  runtime.createPresenter('reply').start(props('responding'), 'cherrystudio:///?sessionId=second');
  runtime.acquire('tasks');
  await flush();
  const firstId = mockTaskIds.get('cherrystudio:///?sessionId=first');
  const secondId = mockTaskIds.get('cherrystudio:///?sessionId=second');
  expect(native.updateNotification).toHaveBeenLastCalledWith(
    expect.objectContaining({ notificationId: firstId, taskOngoing: true }),
  );
  await first.end('default', props('completed'));
  const anchors = native.updateNotification.mock.calls.map(([content]) => content);
  expect(anchors.slice(-2)).toEqual([
    expect.objectContaining({ notificationId: firstId, taskOngoing: false }),
    expect.objectContaining({ notificationId: secondId, taskOngoing: true }),
  ]);
});

test('late operations from a superseded generation cannot overwrite its successor', async () => {
  const url = 'cherrystudio:///?sessionId=s';
  const old = runtime.createPresenter('reply').start(props('responding'), url);
  runtime.acquire('old');
  await flush();
  runtime.createPresenter('reply').start({ ...props('thinking'), title: 'New generation' }, url);
  await old.end('default', props('failed'));
  await old.dismiss();
  await flush();
  expect([...mockTaskNotifications.values()]).toEqual([{ ongoing: true, title: 'New generation' }]);
});

test('foreground completions stay silent and disabling completion notices does not suppress failures', async () => {
  const first = runtime.createPresenter('reply').start(props('responding'));
  runtime.acquire('chat');
  await first.update(props('completed'));
  setAppState('background');
  await first.end('default', { ...props('completed'), title: 'Late title' });
  expect(mockTaskNative.showBackgroundTaskNotification.mock.calls.some((call) => call[5])).toBe(
    false,
  );
  getNotificationMode.mockImplementation((phase) => (phase === 'completed' ? 'off' : 'sound'));
  const second = runtime.createPresenter('reply').start(props('responding'));
  await second.update(props('completed'));
  expect(mockTaskNative.showBackgroundTaskNotification.mock.calls.some((call) => call[5])).toBe(
    false,
  );
  const failed = runtime.createPresenter('reply').start(props('responding'));
  await failed.update(props('failed'));
  expect(
    mockTaskNative.showBackgroundTaskNotification.mock.calls.filter((call) => call[5]),
  ).toHaveLength(1);
});

test('finishing a session does not redeliver the completion posted by an urgent update', async () => {
  const presenter = runtime.createPresenter('reply');
  const manager = new BackgroundActivityManager(runtime, {
    presenters: [presenter],
    getColorScheme: () => 'light',
    isPresentationEnabled: () => true,
    subscribePresentationEnabled: () => () => {},
    prepareLogos: async () => undefined,
    subscribeVisibleTask: () => () => {},
  });
  await manager._doInit();
  try {
    const session = manager.startSession({
      deepLinkUrl: 'cherrystudio:///?sessionId=s',
      keepAlive: true,
      presenter,
      props: props('responding'),
      tag: 'chat',
    });
    await flush();
    setAppState('background');
    const completed = props('completed');
    session.update(completed, { urgent: true });
    await flush();
    const delivery = mockTaskNative.showBackgroundTaskNotification;
    expect(delivery.mock.lastCall?.slice(4, 6)).toEqual([false, true]);
    const deliveryCount = delivery.mock.calls.length;

    await session.finish(completed);

    expect(delivery).toHaveBeenCalledTimes(deliveryCount);
  } finally {
    await manager._doStop();
  }
});

test('ending a failed task with a finish timestamp does not redeliver its notification', async () => {
  const surface = runtime.createPresenter('reply').start(props('responding'));
  runtime.acquire('chat');
  await flush();
  setAppState('background');
  await surface.update(props('failed'));
  const delivery = mockTaskNative.showBackgroundTaskNotification;
  expect(delivery.mock.lastCall?.slice(4, 6)).toEqual([false, true]);
  const deliveryCount = delivery.mock.calls.length;

  await surface.end('default', { ...props('failed'), finishedAtEpochMs: 2000 });

  expect(delivery).toHaveBeenCalledTimes(deliveryCount);
});

test('a completed task title update is silent and asks to retain the attention channel', async () => {
  const url = 'cherrystudio:///?sessionId=s';
  const surface = runtime.createPresenter('reply').start(props('responding'), url);
  runtime.acquire('chat');
  await flush();
  setAppState('background');
  await surface.update(props('completed'));
  const delivery = mockTaskNative.showBackgroundTaskNotification;
  expect(delivery.mock.lastCall?.slice(4, 6)).toEqual([false, true]);

  await surface.update({ ...props('completed'), title: 'Final title' });

  expect(delivery).toHaveBeenLastCalledWith(
    mockTaskIds.get(url),
    'Final title',
    'completed',
    url,
    false,
    false,
    'notifications.android.runningTitle',
    { subText: 'notifications.source.phone', preserveAttention: true },
  );
});

test.each(['new surface', 'reused surface'] as const)(
  'a silent terminal update on the next turn does not retain the previous attention channel (%s)',
  async (surfaceKind) => {
    const url = 'cherrystudio:///?sessionId=s';
    const presenter = runtime.createPresenter('reply');
    const first = presenter.start(props('responding'), url);
    runtime.acquire('chat');
    await flush();
    setAppState('background');
    const completed = props('completed');
    await first.update(completed);
    if (surfaceKind === 'new surface') await first.end('default', completed);

    setAppState('active');
    const next = surfaceKind === 'new surface' ? presenter.start(props('responding'), url) : first;
    if (next === first) await next.update(props('responding'));
    await next.update({ ...completed, title: 'Next turn' });
    await next.update({ ...completed, title: 'Renamed next turn' });

    const terminalCalls = mockTaskNative.showBackgroundTaskNotification.mock.calls.filter(
      (call) => !call[4],
    );
    expect(new Set(terminalCalls.map((call) => call[0]))).toEqual(new Set([mockTaskIds.get(url)]));
    expect(terminalCalls.map((call) => [call[5], call[7].preserveAttention])).toEqual([
      [true, undefined],
      [false, undefined],
      [false, undefined],
    ]);
  },
);

test('ending a task retries a rejected terminal notification with its alert', async () => {
  const surface = runtime.createPresenter('reply').start(props('responding'));
  runtime.acquire('chat');
  await flush();
  setAppState('background');
  await flush();
  const delivery = mockTaskNative.showBackgroundTaskNotification;
  delivery.mockRejectedValueOnce(new Error('Notification delivery failed'));
  await surface.update(props('completed'));
  expect(delivery.mock.lastCall?.slice(4, 6)).toEqual([false, true]);

  await surface.end('default', { ...props('completed'), finishedAtEpochMs: 2000 });

  expect(delivery.mock.calls.filter((call) => !call[4]).map((call) => call[5])).toEqual([
    true,
    true,
  ]);
});

test.each(['failed', 'awaiting-approval'] as const)(
  'retrying a rejected %s notification does not repeat foreground attention',
  async (phase) => {
    const surface = runtime.createPresenter('reply').start(props('responding'));
    runtime.acquire('chat');
    await flush();
    const delivery = mockTaskNative.showBackgroundTaskNotification;
    delivery.mockClear().mockRejectedValueOnce(new Error('Notification delivery failed'));
    const update = props(phase);

    await surface.update(update);

    expect(delivery).toHaveBeenCalledTimes(1);
    expect(foregroundAttention).toHaveBeenCalledTimes(1);

    await surface.update(update);

    expect(delivery).toHaveBeenCalledTimes(2);
    expect(foregroundAttention).toHaveBeenCalledTimes(1);
  },
);

test('notification submission settles before final delivery resolves', async () => {
  let submit!: () => void;
  mockTaskNative.showBackgroundTaskNotification.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        submit = resolve;
      }),
  );
  const surface = runtime.createPresenter('reply').start(props('completed'));
  let settled = false;
  const delivery = surface.end('default', props('completed')).then(() => {
    settled = true;
  });
  await flush();
  expect(settled).toBe(false);
  submit();
  await delivery;
  expect(settled).toBe(true);
});

test('actual admission failure is observable without cancelling foreground work', async () => {
  native.start.mockRejectedValueOnce(new Error('Admission refused'));
  runtime.acquire('chat');
  await flush();
  expect(runtime.getStatus()).toBe('limited');
  setAppState('background');
  setAppState('active');
  await flush();
  expect(runtime.getStatus()).toBe('active');
});

test('pre-Android-15 execution does not inherit the dataSync timeout', async () => {
  Object.defineProperty(Platform, 'Version', { configurable: true, value: 34 });
  const interrupted = jest.fn();
  runtime.acquire('chat', interrupted);
  await flush();
  setAppState('background');
  jest.advanceTimersByTime(360 * 60_000);
  await flush();
  expect(interrupted).not.toHaveBeenCalled();
});

function props(phase: BackgroundReplyActivityProps['phase']): BackgroundReplyActivityProps {
  return {
    phase,
    title: 'Chat',
    detail: phase,
    compactIcon: 'bubble-ellipsis',
    icon: 'bubble-ellipsis',
    startedAtEpochMs: 1000,
  };
}

function setAppState(state: AppStateStatus): void {
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: state });
  for (const listener of listeners) listener(state);
}

async function flush(): Promise<void> {
  for (let index = 0; index < 30; index++) await Promise.resolve();
}

const connectionNotification = {
  connectionId: 'pc',
  key: 'remote-connection:pc',
  title: 'PC',
  body: 'Connected',
  url: 'cherrystudio-dev://remote?connectionId=pc',
  token: 'connection-generation',
  disconnectLabel: 'Disconnect',
};

test('a connection stays foreground after a remote task completes and keeps its disconnect action', async () => {
  const delivery = runtime.setRemoteConnections([connectionNotification]);
  const connectionLease = runtime.acquire('remote.connection');
  await delivery;
  const connectionId = mockTaskIds.get(connectionNotification.key)!;
  const task = runtime.createPresenter('reply').start(props('responding'), 'task');
  const taskLease = runtime.acquire('remote.chat');
  await flush();
  await task.end('default', props('completed'));
  taskLease.release();
  await flush();
  expect(running).toBe(true);
  expect(native.start.mock.calls[0][1]).toMatchObject({
    notificationId: connectionId,
    taskOngoing: true,
  });
  expect(mockTaskNotifications.get(connectionId)).toEqual({
    title: 'PC',
    ongoing: true,
  });
  expect(mockTaskNative.showBackgroundTaskNotification).toHaveBeenCalledWith(
    connectionId,
    connectionNotification.title,
    '',
    connectionNotification.url,
    true,
    false,
    'notifications.android.runningTitle',
    {
      subText: connectionNotification.body,
      connection: true,
      actions: {
        promoted: false,
        token: connectionNotification.token,
        prompt: '',
        buttons: [{ id: 'disconnect', label: 'Disconnect' }],
      },
    },
  );
  await runtime.setRemoteConnections([]);
  connectionLease.release();
  await flush();
  expect(running).toBe(false);
  expect(mockTaskNotifications.has(connectionId)).toBe(false);
  expect(mockTaskNotifications.get(mockTaskIds.get('task')!)).toEqual({
    title: 'Chat',
    ongoing: false,
  });
});

test('disconnecting a remote connection transfers protection to local work without ending its task', async () => {
  const connectionLease = runtime.acquire('remote.connection');
  await runtime.setRemoteConnections([connectionNotification]);
  const connectionId = mockTaskIds.get(connectionNotification.key)!;
  const local = runtime.createPresenter('reply').start(props('responding'), 'local');
  const interrupted = jest.fn();
  const localLease = runtime.acquire('local.chat', interrupted);
  await flush();
  await runtime.setRemoteConnections([]);
  connectionLease.release();
  await flush();
  expect(running).toBe(true);
  expect(interrupted).not.toHaveBeenCalled();
  expect(mockTaskNotifications.has(connectionId)).toBe(false);
  expect(mockTaskNotifications.get(mockTaskIds.get('local')!)).toEqual({
    title: 'Chat',
    ongoing: true,
  });
  expect(native.updateNotification).toHaveBeenLastCalledWith(
    expect.objectContaining({
      notificationId: mockTaskIds.get('local'),
      taskOngoing: true,
    }),
  );
  await local.end('default', props('completed'));
  localLease.release();
});

test('connection state updates reuse their notification identity and identical updates do not post again', async () => {
  runtime.acquire('remote.connection');
  await runtime.setRemoteConnections([connectionNotification]);
  const count = mockTaskNative.showBackgroundTaskNotification.mock.calls.length;
  await runtime.setRemoteConnections([{ ...connectionNotification }]);
  expect(mockTaskNative.showBackgroundTaskNotification.mock.calls.length).toBe(count);
  const next = { ...connectionNotification, body: 'Connecting' };
  await runtime.setRemoteConnections([next]);
  expect(mockTaskIds.size).toBe(1);
  expect(mockTaskNative.showBackgroundTaskNotification.mock.calls.length).toBe(count + 1);
  expect(mockTaskNotifications.size).toBe(1);
});

test('PC connection status follows its unfinished sessions and returns to connected after the last ends', async () => {
  runtime.acquire('remote.connection');
  await runtime.setRemoteConnections([connectionNotification]);
  const id = mockTaskIds.get(connectionNotification.key)!;
  const presenter = runtime.createPresenter('reply');
  const first = presenter.start(
    props('preparing'),
    'cherrystudio-dev://remote?connectionId=pc&sessionId=first',
  );
  await flush();
  const bodies = () =>
    mockTaskNative.showBackgroundTaskNotification.mock.calls
      .filter((call) => call[0] === id)
      .map((call) => call[7].subText);
  expect(bodies().at(-1)).toBe('session.status.running');
  expect(native.updateNotification).toHaveBeenLastCalledWith(
    expect.objectContaining({
      taskDesc: 'session.status.running',
    }),
  );
  const second = presenter.start(
    props('responding'),
    'cherrystudio-dev://remote?connectionId=pc&sessionId=second',
  );
  await flush();
  const count = bodies().length;
  await first.update({ ...props('responding'), preview: 'Streaming text' });
  await first.end('default', props('completed'));
  expect(bodies()).toHaveLength(count);
  await second.update(props('awaiting-approval'));
  expect(bodies()).toHaveLength(count);
  await second.end('default', props('failed'));
  expect(bodies().at(-1)).toBe(connectionNotification.body);
  expect(
    mockTaskNative.showBackgroundTaskNotification.mock.calls
      .filter((call) => call[0] === id)
      .every((call) => call[5] === false),
  ).toBe(true);
});

test('local and other PC sessions do not change a connection status; cancellation releases its running status', async () => {
  runtime.acquire('remote.connection');
  await runtime.setRemoteConnections([connectionNotification]);
  const id = mockTaskIds.get(connectionNotification.key)!;
  const presenter = runtime.createPresenter('reply');
  presenter.start(props('responding'), 'cherrystudio-dev:///?sessionId=local');
  presenter.start(
    props('responding'),
    'cherrystudio-dev://remote?connectionId=other&sessionId=remote',
  );
  await flush();
  const body = () =>
    mockTaskNative.showBackgroundTaskNotification.mock.calls.findLast((call) => call[0] === id)?.[7]
      .subText;
  expect(body()).toBe(connectionNotification.body);
  const own = presenter.start(
    props('thinking'),
    'cherrystudio-dev://remote?connectionId=pc&sessionId=own',
  );
  await flush();
  expect(body()).toBe('session.status.running');
  await own.end('immediate', props('cancelled'));
  expect(body()).toBe(connectionNotification.body);
});

test('task notices mark whether the task runs on the PC or on this phone', async () => {
  const presenter = runtime.createPresenter('reply');
  presenter.start(props('responding'), 'cherrystudio-dev:///?sessionId=local');
  presenter.start(
    props('responding'),
    'cherrystudio-dev://remote?connectionId=pc&sessionId=remote',
  );
  await flush();
  const label = (key: string) =>
    mockTaskNative.showBackgroundTaskNotification.mock.calls.findLast(
      (call) => call[0] === mockTaskIds.get(key),
    )?.[7].subText;
  expect(label('cherrystudio-dev:///?sessionId=local')).toBe('notifications.source.phone');
  expect(label('cherrystudio-dev://remote?connectionId=pc&sessionId=remote')).toBe(
    'notifications.source.desktop',
  );
});

test('alerts once per request, including consecutive questions without an intervening running phase', async () => {
  const activity = runtime
    .createPresenter('reply')
    .start(props('responding'), 'cherrystudio:///?sessionId=s');
  runtime.acquire('chat');
  await flush();
  setAppState('background');
  await activity.update({ ...props('awaiting-approval'), attentionId: 'a1' });
  await activity.update({ ...props('awaiting-approval'), attentionId: 'a1', title: 'Renamed' });
  await activity.update({ ...props('awaiting-answer'), attentionId: 'q1' });
  await activity.update({ ...props('awaiting-answer'), attentionId: 'q2' });
  await activity.update({ ...props('awaiting-answer'), attentionId: 'q2' });
  expect(
    mockTaskNative.showBackgroundTaskNotification.mock.calls.filter((call) => call[5]),
  ).toHaveLength(3);
  expect(running).toBe(true);
});
