import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { PluginAuthorizationObservation } from '@/shared/contracts/plugins';
import type {
  PluginCatalogEntry,
  PluginConnection,
  PluginInteractiveMethod,
} from '@/shared/data/types/plugin';

import { useInteractiveConnect } from '../useInteractiveConnect';

type OpenInAppOptions = {
  signal?: AbortSignal;
  fallbackToSystemBrowser?: boolean;
};

const mockToastShow = jest.fn();
const mockDismissTo = jest.fn();
const mockRefresh = jest.fn(async () => undefined);
const mockClearInitialURL = jest.fn();
const mockOpenAuthBrowserSession = jest.fn();
const mockOpenInAppBrowser = jest.fn();
const mockClipboardSet = jest.fn<Promise<boolean>, [string]>(async () => true);

let observerListener: ((observation: PluginAuthorizationObservation) => void) | null = null;
let lastOpenOptions: OpenInAppOptions | undefined;
const appStateListeners = new Set<(state: AppStateStatus) => void>();

const mockAuthorization = {
  observe: jest.fn(
    (
      _pluginId: string,
      _methodId: string,
      listener: (observation: PluginAuthorizationObservation) => void,
    ) => {
      observerListener = listener;
      return () => {
        if (observerListener === listener) observerListener = null;
      };
    },
  ),
  begin: jest.fn(),
  poll: jest.fn(),
  receiveCallback: jest.fn(),
  cancel: jest.fn(),
  check: jest.fn(),
  confirm: jest.fn(),
  useApplication: jest.fn(),
  resetApplication: jest.fn(),
};

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: (value: string) => mockClipboardSet(value),
}));

jest.mock('expo-linking', () => ({
  clearInitialURL: () => mockClearInitialURL(),
}));

jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(() => effect(), [effect]);
  },
  useRouter: () => ({ dismissTo: mockDismissTo }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const mockPluginsModule = { authorization: mockAuthorization };

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => mockPluginsModule,
}));

jest.mock('@/frontend/hooks/plugin/useRefreshPluginConnections', () => ({
  useRefreshPluginConnections: () => mockRefresh,
}));

jest.mock('@/frontend/utils/openExternalUrl', () => ({
  openAuthBrowserSession: (url: string, redirectUrl?: string | null, options?: unknown) =>
    mockOpenAuthBrowserSession(url, redirectUrl, options),
  openInAppBrowser: (url: string, options?: OpenInAppOptions) => {
    lastOpenOptions = options;
    return mockOpenInAppBrowser(url, options);
  },
}));

function makeEntry(
  id: PluginCatalogEntry['id'],
  method: PluginInteractiveMethod,
): PluginCatalogEntry {
  return {
    id,
    links: {
      credentials: 'https://example.com/credentials',
      website: 'https://example.com',
      privacy: 'https://example.com/privacy',
    },
    authMethods: [method],
  };
}

const pollingMethod: PluginInteractiveMethod = {
  id: 'dingtalk_user',
  kind: 'interactive',
  interaction: 'polling',
  stages: ['user'],
};

const callbackMethod: PluginInteractiveMethod = {
  id: 'github_user',
  kind: 'interactive',
  interaction: 'callback',
  stages: ['user'],
};

const waitingState = {
  status: 'waiting' as const,
  attemptId: 'attempt-1',
  stage: 'user',
  verificationUrl: 'https://example.com/verify',
  expiresAt: Date.now() + 60_000,
  nextPollAt: Date.now() + 5_000,
};

const registrationWaitingState = {
  ...waitingState,
  attemptId: 'attempt-reg',
  stage: 'registration',
};

const callbackState = {
  status: 'callback' as const,
  attemptId: 'attempt-cb',
  stage: 'user',
  authorizationUrl: 'https://github.com/login/oauth/authorize',
  redirectUrl: 'cherrystudio://plugins/github/callback',
  expiresAt: Date.now() + 60_000,
};

const sampleConnection: PluginConnection = {
  pluginId: 'dingtalk',
  serverId: 'server-1',
  accountLabel: 'user@example.com',
  connectedAt: '2026-12-04T00:00:00Z',
};

describe('useInteractiveConnect', () => {
  let renderer: ReactTestRenderer | undefined;
  let task: Parameters<typeof useInteractiveConnect>[2];
  let hook!: ReturnType<typeof useInteractiveConnect>;

  function Probe({
    entry,
    method,
  }: {
    entry: PluginCatalogEntry;
    method: PluginInteractiveMethod;
  }) {
    hook = useInteractiveConnect(entry, method, task);
    return null;
  }

  function mount(
    entry: PluginCatalogEntry = makeEntry('dingtalk', pollingMethod),
    method: PluginInteractiveMethod = pollingMethod,
  ) {
    act(() => {
      renderer = create(<Probe entry={entry} method={method} />);
    });
  }

  function emit(observation: PluginAuthorizationObservation) {
    act(() => {
      observerListener?.(observation);
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    task = undefined;
    observerListener = null;
    lastOpenOptions = undefined;
    Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      appStateListeners.add(listener);
      return { remove: () => appStateListeners.delete(listener) };
    });
    mockRefresh.mockResolvedValue(undefined);
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    appStateListeners.clear();
    jest.restoreAllMocks();
  });

  it('finishes an embedded connection in its original task without navigating to settings', async () => {
    task = { signal: new AbortController().signal, check: jest.fn(), connected: jest.fn() };
    mount();
    await act(async () => {
      emit({
        state: { status: 'ready', attemptId: 'attempt-1' },
        connection: sampleConnection,
        busy: false,
      });
      await Promise.resolve();
    });
    expect(task.connected).toHaveBeenCalledTimes(1);
    expect(task.connected).toHaveBeenCalledWith();
    expect(mockDismissTo).not.toHaveBeenCalled();
  });

  it('binds a new login to the explicit cancellation of its chat decision', async () => {
    const owner = new AbortController();
    task = { signal: owner.signal, check: jest.fn(), connected: jest.fn() };
    mount();
    await act(async () => {
      await hook.begin();
    });
    expect(mockAuthorization.begin).toHaveBeenCalledWith('dingtalk', 'dingtalk_user', owner.signal);
    owner.abort();
    await act(async () => {
      await hook.begin();
    });
    expect(mockAuthorization.begin).toHaveBeenCalledTimes(1);
  });

  it('does not start plugin authorization from an expired decision', async () => {
    task = {
      signal: new AbortController().signal,
      check: jest.fn().mockRejectedValue(new Error('expired')),
      connected: jest.fn(),
    };
    mount();
    await act(async () => {
      await hook.begin();
    });
    expect(mockAuthorization.begin).not.toHaveBeenCalled();
    expect(task.connected).not.toHaveBeenCalled();
  });

  it('opens callback authorization via openAuthBrowserSession and completes on success', async () => {
    mockAuthorization.begin.mockResolvedValue(callbackState);
    mockAuthorization.receiveCallback.mockResolvedValue({
      status: 'ready',
      attemptId: 'attempt-cb',
    });
    mockOpenAuthBrowserSession.mockResolvedValue({
      type: 'success',
      url: 'cherrystudio://plugins/github/callback?code=abc',
    });

    mount(makeEntry('github', callbackMethod), callbackMethod);

    await act(async () => {
      await hook.begin();
    });
    await act(async () => Promise.resolve());

    expect(mockOpenAuthBrowserSession).toHaveBeenCalledWith(
      callbackState.authorizationUrl,
      callbackState.redirectUrl,
      undefined,
    );
    expect(mockClearInitialURL).toHaveBeenCalledTimes(1);
    expect(mockAuthorization.receiveCallback).toHaveBeenCalledWith(
      'github',
      'github_user',
      'attempt-cb',
      'cherrystudio://plugins/github/callback?code=abc',
    );
    expect(mockOpenInAppBrowser).not.toHaveBeenCalled();
  });

  it('opens polling verification via openInAppBrowser with AbortSignal and system fallback', async () => {
    mockAuthorization.begin.mockResolvedValue(waitingState);
    mockOpenInAppBrowser.mockResolvedValueOnce({ type: 'opened' });

    mount(makeEntry('feishu', pollingMethod), pollingMethod);

    await act(async () => {
      await hook.begin();
    });
    await act(async () => Promise.resolve());

    expect(mockAuthorization.check).toHaveBeenCalledWith('feishu', 'dingtalk_user');
    expect(mockOpenInAppBrowser).toHaveBeenCalledWith(waitingState.verificationUrl, {
      signal: expect.any(AbortSignal),
      fallbackToSystemBrowser: true,
    });
  });

  it.each<{
    label: string;
    next: PluginAuthorizationObservation;
  }>([
    {
      label: 'review state (DingTalk user or permission stage)',
      next: {
        state: {
          status: 'review',
          attemptId: 'attempt-1',
          accountLabel: 'Alice',
          requiresDisconnect: false,
        },
        busy: false,
      },
    },
    {
      label: 'application-ready state (Feishu registration stage)',
      next: {
        state: { status: 'application-ready', applicationId: 'cli_123' },
        busy: false,
      },
    },
    {
      label: 'ready state',
      next: {
        state: { status: 'ready', attemptId: 'attempt-1' },
        busy: false,
      },
    },
    {
      label: 'denied state',
      next: {
        state: { status: 'denied', attemptId: 'attempt-1' },
        busy: false,
      },
    },
    {
      label: 'expired state',
      next: {
        state: { status: 'expired', attemptId: 'attempt-1' },
        busy: false,
      },
    },
    {
      label: 'unsupported-account state',
      next: {
        state: { status: 'unsupported-account', attemptId: 'attempt-1' },
        busy: false,
      },
    },
    {
      label: 'observation error',
      next: {
        state: waitingState,
        busy: false,
        error: 'authorization',
      },
    },
    {
      label: 'committed connection',
      next: {
        state: { status: 'idle' },
        busy: false,
        connection: sampleConnection,
      },
    },
  ])('aborts the browser signal when polling transitions to $label', async ({ next }) => {
    let resolveBrowser!: () => void;
    mockAuthorization.begin.mockResolvedValue(waitingState);
    mockOpenInAppBrowser.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveBrowser = resolve;
        }),
    );

    mount();
    await act(async () => {
      await hook.begin();
    });

    emit({ state: waitingState, busy: false });
    expect(lastOpenOptions?.signal?.aborted).toBe(false);

    emit(next);
    expect(lastOpenOptions?.signal?.aborted).toBe(true);

    await act(async () => {
      resolveBrowser();
      await Promise.resolve();
    });
  });

  it('does not falsely abort on an initial stale idle emission before waiting is observed', async () => {
    let resolveBrowser!: () => void;
    mockAuthorization.begin.mockResolvedValue(waitingState);
    mockOpenInAppBrowser.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveBrowser = resolve;
        }),
    );

    mount();
    await act(async () => {
      await hook.begin();
    });

    emit({ state: { status: 'idle' }, busy: false });
    expect(lastOpenOptions?.signal?.aborted).toBe(false);

    emit({ state: waitingState, busy: false });
    expect(lastOpenOptions?.signal?.aborted).toBe(false);

    emit({ state: { status: 'application-ready', applicationId: 'cli_123' }, busy: false });
    expect(lastOpenOptions?.signal?.aborted).toBe(true);

    await act(async () => {
      resolveBrowser();
      await Promise.resolve();
    });
  });

  it('aborts the browser signal on unmount while a polling browser attempt is active', async () => {
    let resolveBrowser!: () => void;
    mockAuthorization.begin.mockResolvedValue(waitingState);
    mockOpenInAppBrowser.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveBrowser = resolve;
        }),
    );

    mount();
    await act(async () => {
      await hook.begin();
    });

    expect(lastOpenOptions?.signal?.aborted).toBe(false);
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;

    expect(lastOpenOptions?.signal?.aborted).toBe(true);

    await act(async () => {
      resolveBrowser();
      await Promise.resolve();
    });
  });

  it('aborts the browser signal when registration transitions directly to application-ready before waiting is observed', async () => {
    let resolveBrowser!: () => void;
    mockAuthorization.begin.mockResolvedValue(registrationWaitingState);
    mockOpenInAppBrowser.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveBrowser = resolve;
        }),
    );

    mount(makeEntry('feishu', pollingMethod), pollingMethod);
    await act(async () => {
      await hook.begin();
    });

    expect(lastOpenOptions?.signal?.aborted).toBe(false);
    emit({ state: { status: 'application-ready', applicationId: 'cli_123' }, busy: false });
    expect(lastOpenOptions?.signal?.aborted).toBe(true);

    await act(async () => {
      resolveBrowser();
      await Promise.resolve();
    });
  });

  it('does not falsely abort on an initial stale application-ready emission during user stage before waiting', async () => {
    let resolveBrowser!: () => void;
    mockAuthorization.begin.mockResolvedValue(waitingState);
    mockOpenInAppBrowser.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveBrowser = resolve;
        }),
    );

    mount(makeEntry('feishu', pollingMethod), pollingMethod);
    await act(async () => {
      await hook.begin();
    });

    emit({ state: { status: 'application-ready', applicationId: 'cli_123' }, busy: true });
    expect(lastOpenOptions?.signal?.aborted).toBe(false);

    emit({ state: waitingState, busy: false });
    expect(lastOpenOptions?.signal?.aborted).toBe(false);

    emit({ state: { status: 'application-ready', applicationId: 'cli_123' }, busy: false });
    expect(lastOpenOptions?.signal?.aborted).toBe(true);

    await act(async () => {
      resolveBrowser();
      await Promise.resolve();
    });
  });

  it('does not open the confirmation browser if focus cleanup runs while begin is pending', async () => {
    let resolveBegin!: (value: typeof waitingState) => void;
    mockAuthorization.begin.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveBegin = resolve;
        }),
    );

    mount();
    let pendingBegin!: Promise<void>;
    await act(async () => {
      pendingBegin = hook.begin();
    });

    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;

    await act(async () => {
      resolveBegin(waitingState);
      await pendingBegin;
    });

    expect(mockOpenInAppBrowser).not.toHaveBeenCalled();
    expect(mockOpenAuthBrowserSession).not.toHaveBeenCalled();
  });

  it('reports a request error when openInAppBrowser returns locked', async () => {
    mockAuthorization.begin.mockResolvedValue(waitingState);
    mockOpenInAppBrowser.mockResolvedValueOnce({ type: 'locked' });

    mount();
    await act(async () => {
      await hook.begin();
    });
    await act(async () => Promise.resolve());

    expect(hook.error).toBe('request');
  });

  it('does not abort a manually reopened browser on a retained observation error until a new error arrives', async () => {
    let resolveBrowser!: () => void;
    mockOpenInAppBrowser.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveBrowser = resolve;
        }),
    );

    mount();
    emit({ state: waitingState, busy: false, error: 'network' });

    mockAuthorization.check.mockImplementationOnce(() => {
      observerListener?.({ state: waitingState, busy: true, error: 'network' });
    });

    await act(async () => {
      void hook.openConfirmation(waitingState);
    });

    expect(mockOpenInAppBrowser).toHaveBeenCalledTimes(1);
    expect(lastOpenOptions?.signal?.aborted).toBe(false);

    emit({ state: waitingState, busy: false });
    expect(lastOpenOptions?.signal?.aborted).toBe(false);

    emit({ state: waitingState, busy: false, error: 'network' });
    expect(lastOpenOptions?.signal?.aborted).toBe(true);

    await act(async () => {
      resolveBrowser();
      await Promise.resolve();
    });
  });
});
