import {
  dismissNotificationAsync,
  getPermissionsAsync,
  getPresentedNotificationsAsync,
  requestPermissionsAsync,
  scheduleNotificationAsync,
  setNotificationCategoryAsync,
  setNotificationHandler,
  type NotificationPermissionsStatus,
} from 'expo-notifications';
import { AppState, type AppStateStatus } from 'react-native';

import { devicePermissions } from '@/backend/services/permissions';
import type { GetTaskNotificationMode } from '@/shared/backgroundActivity/attention';

import type { ReplyCompletionNotificationEvent } from '../replyCompletionNotifications';
import { createReplyCompletionNotifier } from '../replyCompletionNotifications';

jest.mock('expo-notifications', () => ({
  setNotificationCategoryAsync: jest.fn(async () => {}),
  dismissNotificationAsync: jest.fn(async () => {}),
  getPresentedNotificationsAsync: jest.fn(async () => []),
  getPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  scheduleNotificationAsync: jest.fn(
    async ({ identifier }: { identifier?: string }) => identifier ?? '',
  ),
  setNotificationHandler: jest.fn(),
}));

const notices = jest.mocked(scheduleNotificationAsync);
const dismissals = jest.mocked(dismissNotificationAsync);
const permissions = jest.mocked(getPermissionsAsync);
const permissionRequest = jest.mocked(requestPermissionsAsync);
const enabled = jest.fn(() => true);
const hasProgressActivity = jest.fn(() => false);
const getNotificationMode = jest.fn<
  ReturnType<GetTaskNotificationMode>,
  Parameters<GetTaskNotificationMode>
>();
const environment = {
  hasProgressActivity,
  hasEnabledReplyNotifications: () => true,
  getNotificationMode,
};

function setAppState(state: AppStateStatus): void {
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: state });
}

function event(
  overrides: Partial<ReplyCompletionNotificationEvent> = {},
): ReplyCompletionNotificationEvent {
  return {
    deepLinkUrl: 'cherrystudio:///?sessionId=session-1',
    detail: 'Done',
    occurredInBackground: true,
    outcome: 'completed',
    title: 'First session',
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  setAppState('background');
  enabled.mockReturnValue(true);
  getNotificationMode.mockImplementation((phase) =>
    phase === 'completed' && !enabled() ? 'off' : 'sound',
  );
  hasProgressActivity.mockReturnValue(false);
  notices.mockImplementation(async ({ identifier }) => identifier ?? '');
  permissions.mockResolvedValue({ granted: true } as NotificationPermissionsStatus);
  permissionRequest.mockResolvedValue({ granted: true } as NotificationPermissionsStatus);
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  setAppState('active');
});

describe('createReplyCompletionNotifier', () => {
  it('keeps notices that arrive in the foreground out of the open app', async () => {
    const notifier = createReplyCompletionNotifier(environment);
    await notifier.notifyTurnFinished(event());

    const handler = jest.mocked(setNotificationHandler).mock.lastCall?.[0];
    await expect(handler?.handleNotification({} as never)).resolves.toEqual({
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: false,
      shouldShowList: false,
    });
  });
  it('keeps the notification center silent without dropping the notice or its actions', async () => {
    getNotificationMode.mockReturnValue('silent');
    const notifier = createReplyCompletionNotifier(environment);
    await notifier.notifyTurnFinished(event());
    await notifier.notifyTurnFinished(event({ outcome: 'failed' }));
    await notifier.notifyAttention({
      ...event(),
      phase: 'awaiting-approval',
      isCurrent: () => true,
      actions: { token: 'id', prompt: 'Continue?', buttons: [{ id: 'approve', label: 'Approve' }] },
    });
    expect(notices.mock.calls.map(([request]) => request.content.sound)).toEqual([
      false,
      false,
      false,
    ]);
    expect(notices.mock.lastCall?.[0].content.categoryIdentifier).toBeDefined();
  });

  it('does not request permission or issue foreground or background attention when disabled', async () => {
    const onForegroundAttention = jest.fn();
    const notifier = createReplyCompletionNotifier({
      ...environment,
      hasEnabledReplyNotifications: () => false,
      onForegroundAttention,
    });
    getNotificationMode.mockReturnValue('off');
    const decision = { ...event(), phase: 'awaiting-answer' as const, isCurrent: () => true };
    setAppState('active');
    await notifier.requestPermissionOnce(() => true);
    await notifier.notifyAttention(decision);
    await notifier.notifyTurnFinished(event({ outcome: 'failed' }));
    setAppState('background');
    await notifier.notifyAttention(decision);
    await notifier.notifyTurnFinished(event({ outcome: 'failed' }));
    await notifier.notifyTurnFinished(event());
    expect(onForegroundAttention).not.toHaveBeenCalled();
    expect(permissions).not.toHaveBeenCalled();
    expect(notices).not.toHaveBeenCalled();
  });

  it('rechecks preferences while retiring progress and after submitting a decision', async () => {
    const notifier = createReplyCompletionNotifier(environment);
    await notifier.notifyTurnFinished(
      event({
        beforeDelivery: async () => {
          getNotificationMode.mockReturnValue('off');
        },
      }),
    );
    expect(notices).not.toHaveBeenCalled();
    getNotificationMode.mockReturnValue('sound');
    notices.mockImplementationOnce(async ({ identifier }) => {
      getNotificationMode.mockReturnValue('off');
      return identifier ?? '';
    });
    await notifier.notifyAttention({ ...event(), phase: 'awaiting-answer', isCurrent: () => true });
    expect(dismissals).toHaveBeenCalledWith(notices.mock.lastCall?.[0].identifier);
  });

  function delivered(identifier: string, data: Record<string, unknown>) {
    return {
      date: 0,
      request: {
        identifier,
        trigger: null,
        content: {
          title: null,
          subtitle: null,
          body: null,
          data,
          categoryIdentifier: null,
          sound: null,
          image: null,
          launchImageName: null,
          badge: null,
          attachments: [],
          threadIdentifier: null,
        },
      },
    };
  }

  it.each(['master', 'decisions'] as const)(
    'clears only the notices covered by the disabled %s switch',
    async (setting) => {
      const notifier = createReplyCompletionNotifier(environment);
      getNotificationMode.mockImplementation((phase) =>
        setting === 'master' || phase === 'awaiting-answer' || phase === 'awaiting-approval'
          ? 'off'
          : 'sound',
      );
      jest.mocked(getPresentedNotificationsAsync).mockResolvedValueOnce([
        delivered('old-task', { owner: 'cherry-background-activity', terminal: true }),
        delivered('decision', {
          owner: 'cherry-background-activity',
          attention: true,
          actionToken: 'token',
        }),
        delivered('other', { attention: true }),
      ]);
      await notifier.dismissDisabledNotifications();
      expect(dismissals.mock.calls).toEqual(
        setting === 'master' ? [['old-task'], ['decision']] : [['decision']],
      );
    },
  );

  it('keeps decisions re-enabled while the system lists delivered notifications', async () => {
    const notifier = createReplyCompletionNotifier(environment);
    getNotificationMode.mockImplementation((phase) =>
      phase === 'awaiting-answer' ? 'off' : 'sound',
    );
    jest.mocked(getPresentedNotificationsAsync).mockImplementationOnce(async () => {
      getNotificationMode.mockReturnValue('sound');
      return [delivered('decision', { owner: 'cherry-background-activity', attention: true })];
    });
    await notifier.dismissDisabledNotifications();
    expect(getPresentedNotificationsAsync).toHaveBeenCalledTimes(1);
    expect(dismissals).not.toHaveBeenCalled();
  });

  it('registers background approval and text reply controls with their request token', async () => {
    const notifier = createReplyCompletionNotifier(environment);
    const actions = {
      token: 'request-token',
      prompt: 'Which topic?',
      buttons: [{ id: 'option:snow', label: 'Snow' }],
      reply: { label: 'Reply', placeholder: 'Your answer', choices: ['Snow'] },
    };
    await notifier.notifyAttention({
      deepLinkUrl: event().deepLinkUrl,
      detail: 'Waiting',
      phase: 'awaiting-answer',
      title: 'Question',
      isCurrent: () => true,
      actions,
    });
    expect(setNotificationCategoryAsync).toHaveBeenCalledWith(expect.any(String), [
      {
        identifier: 'option:snow',
        buttonTitle: 'Snow',
        options: { opensAppToForeground: false, isAuthenticationRequired: true },
      },
      {
        identifier: 'reply',
        buttonTitle: 'Reply',
        textInput: { submitButtonTitle: 'Reply', placeholder: 'Your answer' },
        options: { opensAppToForeground: false, isAuthenticationRequired: true },
      },
    ]);
    expect(notices).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          body: 'Waiting\nWhich topic?',
          categoryIdentifier: expect.any(String),
          data: expect.objectContaining({ actionToken: 'request-token' }),
        }),
      }),
    );
  });
  it('delivers one notification for a background completion', async () => {
    const notifier = createReplyCompletionNotifier(environment);

    await expect(notifier.notifyTurnFinished(event())).resolves.toBe(true);
    expect(notices).toHaveBeenCalledTimes(1);
    expect(notices).toHaveBeenCalledWith(
      expect.objectContaining({
        identifier: 'cherry-reply-cherrystudio_____sessionId_session_1',
        trigger: null,
        content: expect.objectContaining({
          title: 'First session',
          data: {
            owner: 'cherry-background-activity',
            terminal: true,
            url: 'cherrystudio:///?sessionId=session-1',
          },
        }),
      }),
    );
  });

  it('delivers completions and decisions passively while progress is visible, then alerts when the area is free', async () => {
    const notifier = createReplyCompletionNotifier(environment);
    hasProgressActivity.mockReturnValue(true);
    await notifier.notifyTurnFinished(event());
    await notifier.notifyAttention({
      deepLinkUrl: event().deepLinkUrl,
      title: 'Second session',
      detail: 'Approval needed',
      phase: 'awaiting-approval',
      isCurrent: () => true,
    });
    expect(notices.mock.calls.map(([request]) => request.content.interruptionLevel)).toEqual([
      'passive',
      'passive',
    ]);
    expect(notices.mock.calls.every(([request]) => request.content.sound === false)).toBe(true);
    hasProgressActivity.mockReturnValue(false);
    await notifier.notifyTurnFinished(event());
    expect(notices.mock.lastCall?.[0].content).toMatchObject({ sound: 'default' });
    expect(notices.mock.lastCall?.[0].content.interruptionLevel).toBeUndefined();
  });

  it('awaits retirement of the activity before delivering its replacement', async () => {
    const notifier = createReplyCompletionNotifier(environment);
    let retired!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const retirement = new Promise<void>((resolve) => {
      retired = resolve;
    });
    const delivery = notifier.notifyTurnFinished(
      event({
        beforeDelivery: async () => {
          entered();
          await retirement;
        },
      }),
    );
    await started;
    expect(notices).not.toHaveBeenCalled();
    retired();
    await expect(delivery).resolves.toBe(true);
  });

  it('does not deliver a predecessor after a new turn takes over during retirement', async () => {
    const notifier = createReplyCompletionNotifier(environment);
    let current = true;
    await expect(
      notifier.notifyTurnFinished(
        event({
          isCurrent: () => current,
          beforeDelivery: async () => {
            current = false;
          },
        }),
      ),
    ).resolves.toBe(false);
    expect(notices).not.toHaveBeenCalled();
  });

  it('stays silent for cancellations, foreground endings, and a disabled preference', async () => {
    const notifier = createReplyCompletionNotifier(environment);

    await expect(notifier.notifyTurnFinished(event({ outcome: 'cancelled' }))).resolves.toBe(false);
    await expect(notifier.notifyTurnFinished(event({ occurredInBackground: false }))).resolves.toBe(
      false,
    );
    enabled.mockReturnValue(false);
    await expect(notifier.notifyTurnFinished(event())).resolves.toBe(false);
    enabled.mockReturnValue(true);
    expect(notices).not.toHaveBeenCalled();
  });

  it('alerts a failure regardless of the completion preference, and in the open app', async () => {
    const onForegroundAttention = jest.fn();
    const notifier = createReplyCompletionNotifier({
      ...environment,
      onForegroundAttention,
    });
    enabled.mockReturnValue(false);

    await expect(
      notifier.notifyTurnFinished(
        event({ outcome: 'failed', detail: 'Failed', occurredInBackground: false }),
      ),
    ).resolves.toBe(true);
    expect(notices).toHaveBeenCalledTimes(1);

    setAppState('active');
    await expect(
      notifier.notifyTurnFinished(event({ outcome: 'failed', detail: 'Failed' })),
    ).resolves.toBe(false);
    expect(onForegroundAttention).toHaveBeenCalledWith({
      detail: 'Failed',
      phase: 'failed',
      title: 'First session',
      url: 'cherrystudio:///?sessionId=session-1',
    });
    expect(notices).toHaveBeenCalledTimes(1);
  });

  it('stays silent once the user is back at delivery time', async () => {
    const notifier = createReplyCompletionNotifier(environment);
    setAppState('active');

    await expect(notifier.notifyTurnFinished(event())).resolves.toBe(false);
    expect(notices).not.toHaveBeenCalled();
  });

  it('honors provisional and ephemeral iOS authorization, not bare denial', async () => {
    const notifier = createReplyCompletionNotifier(environment);

    permissions.mockResolvedValue({
      canAskAgain: true,
      granted: false,
      ios: { status: 3 }, // PROVISIONAL
    } as unknown as NotificationPermissionsStatus);
    await expect(notifier.notifyTurnFinished(event())).resolves.toBe(true);

    permissions.mockResolvedValue({
      canAskAgain: false,
      granted: false,
      ios: { status: 1 }, // DENIED
    } as unknown as NotificationPermissionsStatus);
    await expect(notifier.notifyTurnFinished(event())).resolves.toBe(false);
  });

  it('replaces the previous notice for one destination', async () => {
    const notifier = createReplyCompletionNotifier(environment);

    await notifier.notifyTurnFinished(event());
    await notifier.notifyTurnFinished(event({ title: 'Second round' }));

    // Every delivery first retires the destination's previous notice, by
    // the same deterministic identifier.
    expect(dismissals).toHaveBeenCalledTimes(4);
    expect(dismissals).toHaveBeenCalledWith('cherry-reply-cherrystudio_____sessionId_session_1');
    expect(notices).toHaveBeenCalledTimes(2);
  });

  it('retires a delivered notice when its destination opens or a new reply starts', async () => {
    const notifier = createReplyCompletionNotifier(environment);

    await notifier.notifyTurnFinished(event());
    notifier.dismissDestination('cherrystudio:///?sessionId=session-1');
    expect(dismissals).toHaveBeenCalledWith('cherry-reply-cherrystudio_____sessionId_session_1');

    // Dismissal rides the deterministic identifier, so it also retires a
    // notice delivered before a process restart, with no in-memory record.
    notifier.dismissDestination('cherrystudio:///?sessionId=session-2');
    expect(dismissals).toHaveBeenCalledWith('cherry-reply-cherrystudio_____sessionId_session_2');
  });

  it('skips a retired reply while queued and lets the next reply ask', async () => {
    setAppState('active');
    permissions.mockResolvedValue({ status: 'undetermined' } as NotificationPermissionsStatus);
    const sheet = Promise.withResolvers<void>();
    const pending = devicePermissions.runWithSystemPrompt(() => sheet.promise);
    const notifier = createReplyCompletionNotifier(environment);
    let active = true;
    const request = notifier.requestPermissionOnce(() => active);
    active = false;
    sheet.resolve();
    await pending;
    await request;
    expect(permissionRequest).not.toHaveBeenCalled();
    await notifier.requestPermissionOnce(() => true);
    expect(permissionRequest).toHaveBeenCalledTimes(1);
  });

  it('rechecks foreground state after reading permission and retries on the next active reply', async () => {
    setAppState('active');
    const notifier = createReplyCompletionNotifier(environment);
    permissions.mockImplementationOnce(async () => {
      setAppState('background');
      return { status: 'undetermined' } as NotificationPermissionsStatus;
    });
    await notifier.requestPermissionOnce(() => true);
    expect(permissionRequest).not.toHaveBeenCalled();
    setAppState('active');
    permissions.mockResolvedValue({ status: 'undetermined' } as NotificationPermissionsStatus);
    await notifier.requestPermissionOnce(() => true);
    expect(permissionRequest).toHaveBeenCalledTimes(1);
  });

  it('requests permission for decisions even when completion alerts are disabled', async () => {
    permissions.mockResolvedValue({
      status: 'undetermined',
      granted: false,
    } as NotificationPermissionsStatus);
    const notifier = createReplyCompletionNotifier(environment);

    setAppState('background');
    await notifier.requestPermissionOnce(() => true);
    expect(permissionRequest).not.toHaveBeenCalled();

    setAppState('active');
    enabled.mockReturnValue(false);
    await notifier.requestPermissionOnce(() => true);
    expect(permissionRequest).toHaveBeenCalledTimes(1);

    enabled.mockReturnValue(true);
    await notifier.requestPermissionOnce(() => true);
    await notifier.requestPermissionOnce(() => true);
    expect(permissionRequest).toHaveBeenCalledTimes(1);
  });

  it.each(['denied', 'granted'] as const)(
    'does not repeat a %s permission decision from setup',
    async (status) => {
      permissions.mockResolvedValue({
        status,
        granted: status === 'granted',
      } as NotificationPermissionsStatus);
      const notifier = createReplyCompletionNotifier(environment);
      setAppState('active');
      await notifier.requestPermissionOnce(() => true);
      expect(permissionRequest).not.toHaveBeenCalled();
    },
  );
});

describe('session attention delivery', () => {
  const attention = () => ({
    deepLinkUrl: 'cherrystudio://remote?connectionId=pc&sessionId=s',
    detail: 'Waiting for your answer',
    phase: 'awaiting-answer' as const,
    title: 'Session',
    isCurrent: () => true,
  });

  it('delivers decisions with completion alerts disabled and preserves the session destination', async () => {
    enabled.mockReturnValue(false);
    const notifier = createReplyCompletionNotifier(environment);
    await expect(notifier.notifyAttention(attention())).resolves.toBe(true);
    expect(notices).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          body: 'Waiting for your answer',
          sound: 'default',
          data: {
            owner: 'cherry-background-activity',
            attention: true,
            url: attention().deepLinkUrl,
          },
        }),
      }),
    );
  });

  it('uses foreground attention without a system alert and honors denied permission in background', async () => {
    const onForegroundAttention = jest.fn();
    const notifier = createReplyCompletionNotifier({
      ...environment,
      onForegroundAttention,
    });
    setAppState('active');
    await notifier.notifyAttention(attention());
    expect(onForegroundAttention).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'awaiting-answer', url: attention().deepLinkUrl }),
    );
    setAppState('background');
    permissions.mockResolvedValue({ granted: false } as NotificationPermissionsStatus);
    await expect(notifier.notifyAttention(attention())).resolves.toBe(false);
    expect(notices).not.toHaveBeenCalled();
  });

  it('suppresses resolved requests while permission is loading', async () => {
    const notifier = createReplyCompletionNotifier(environment);
    let current = true;
    permissions.mockImplementationOnce(async () => {
      current = false;
      return { granted: true } as NotificationPermissionsStatus;
    });
    await expect(
      notifier.notifyAttention({ ...attention(), isCurrent: () => current }),
    ).resolves.toBe(false);
    expect(notices).not.toHaveBeenCalled();
  });

  it('retires a notification that becomes obsolete during native delivery', async () => {
    const notifier = createReplyCompletionNotifier(environment);
    let current = true;
    notices.mockImplementationOnce(async ({ identifier }) => {
      current = false;
      return identifier ?? '';
    });
    await expect(
      notifier.notifyAttention({ ...attention(), isCurrent: () => current }),
    ).resolves.toBe(false);
    expect(dismissals).toHaveBeenCalledWith(notices.mock.calls[0]?.[0].identifier);
  });
});
