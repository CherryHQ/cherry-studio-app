import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setStringAsync } from 'expo-clipboard';
import { useFocusEffect } from 'expo-router';
import { Linking } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { queryKeys } from '@/frontend/data';
import {
  ProviderAccountError,
  type ProviderAccountsModule,
  type ProviderAccountStatus,
  type ProviderSignInEvent,
  type ProviderSignInInteraction,
} from '@/shared/contracts/providerAccounts';

import { useProviderAccount } from '../useProviderAccount';

const mockToast = jest.fn();
const mockDismissBrowser = jest.fn();
const mockOpenAuthSessionAsync = jest.fn();
const mockOpenBrowserAsync = jest.fn();
const mockAccounts = {
  getStatus: jest.fn<ReturnType<ProviderAccountsModule['getStatus']>, [string]>(),
  refresh: jest.fn<ReturnType<ProviderAccountsModule['refresh']>, [string]>(),
  signIn: jest.fn<
    ReturnType<ProviderAccountsModule['signIn']>,
    [string, ProviderSignInInteraction]
  >(),
  logout: jest.fn<ReturnType<ProviderAccountsModule['logout']>, [string]>(),
};

jest.mock('@/frontend/data', () => ({
  queryKeys: jest.requireActual('@/frontend/data/queryKeys').queryKeys,
  useBackendModule: () => ({ accounts: mockAccounts }),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-web-browser', () => ({
  dismissBrowser: () => mockDismissBrowser(),
  openAuthSessionAsync: (url: string, redirectUrl?: string | null, options?: unknown) =>
    mockOpenAuthSessionAsync(url, redirectUrl, options),
  openBrowserAsync: (url: string, options?: unknown) => mockOpenBrowserAsync(url, options),
  WebBrowserPresentationStyle: { PAGE_SHEET: 'pageSheet' },
}));
jest.mock('expo-linking', () => ({ clearInitialURL: jest.fn() }));
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToast } }),
}));

const deviceCode: ProviderSignInEvent = {
  type: 'device-code',
  code: '  AbCd-1234\n',
  url: 'https://example.com/device',
};
const signedOut: ProviderAccountStatus = {
  signedIn: false,
  balance: null,
  displayName: null,
  email: null,
  updatedAt: null,
};
const successToast = {
  label: 'settings.provider.account.deviceCodeCopied',
  variant: 'success',
};
const failureToast = {
  label: 'settings.provider.account.deviceCodeCopyFailed',
  variant: 'danger',
};

describe('provider account interactions', () => {
  let queryClient: QueryClient;
  let renderer: ReactTestRenderer;
  let account: ReturnType<typeof useProviderAccount>;
  let interaction: ProviderSignInInteraction;
  let finishSignIn: (() => void) | undefined;
  let pendingLogin: Promise<void> | undefined;
  const onSignedIn = jest.fn();
  const onBusyChange = jest.fn();
  const clipboard = jest.mocked(setStringAsync);

  function AccountProbe({ automatic = false }: { automatic?: boolean }) {
    account = useProviderAccount({
      providerId: 'copilot',
      onSignedIn,
      onBusyChange,
      interactive: true,
      browserPolicy: automatic ? 'automatic' : undefined,
    });
    return null;
  }

  async function emit(event: ProviderSignInEvent) {
    await act(async () => interaction.notify(event));
  }

  async function startLogin(event = deviceCode) {
    await act(async () => {
      pendingLogin = account.login();
    });
    await emit(event);
    expect(account.busy).toBe(true);
  }

  beforeEach(async () => {
    jest.resetAllMocks();
    finishSignIn = undefined;
    pendingLogin = undefined;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockAccounts.getStatus.mockResolvedValue(signedOut);
    mockAccounts.refresh.mockResolvedValue(signedOut);
    mockAccounts.logout.mockResolvedValue(undefined);
    mockAccounts.signIn.mockImplementation((_providerId, nextInteraction) => {
      interaction = nextInteraction;
      return new Promise<void>((resolve) => {
        finishSignIn = resolve;
      });
    });
    clipboard.mockResolvedValue(true);
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <AccountProbe />
        </QueryClientProvider>,
      );
    });
  });

  afterEach(async () => {
    await act(async () => {
      finishSignIn?.();
      await pendingLogin;
      renderer.unmount();
    });
    queryClient.clear();
  });

  it.each(['success', 'authorization'] as const)(
    'keeps manual logout authoritative after an older refresh returns %s',
    async (outcome) => {
      const previous = { ...signedOut, signedIn: true, updatedAt: 100 };
      await act(async () => {
        queryClient.setQueryData(queryKeys.providers.account('copilot'), previous);
      });
      let resolveRefresh!: (status: ProviderAccountStatus) => void;
      let rejectRefresh!: (error: Error) => void;
      mockAccounts.refresh.mockImplementationOnce(
        () =>
          new Promise<ProviderAccountStatus>((resolve, reject) => {
            resolveRefresh = resolve;
            rejectRefresh = reject;
          }),
      );
      let pendingRefresh!: Promise<void>;
      await act(async () => {
        pendingRefresh = account.refresh();
      });
      await act(async () => account.logout());
      expect(account.status.data?.signedIn).toBe(false);

      await act(async () => {
        if (outcome === 'success') resolveRefresh(previous);
        else rejectRefresh(new ProviderAccountError('authorization'));
        await pendingRefresh;
      });
      expect(account.status.data?.signedIn).toBe(false);
      expect(account.error).toBeNull();
      expect(account.refreshing).toBe(false);
    },
  );

  it('does not restore a stale status read after logout clears the account cache', async () => {
    let resolveStatus!: (status: ProviderAccountStatus) => void;
    mockAccounts.refresh.mockRejectedValueOnce(new ProviderAccountError('authorization'));
    mockAccounts.getStatus.mockImplementationOnce(
      () => new Promise<ProviderAccountStatus>((resolve) => (resolveStatus = resolve)),
    );
    let pendingRefresh!: Promise<void>;
    await act(async () => {
      pendingRefresh = account.refresh();
    });
    expect(account.error).toBe('authorization');

    await act(async () => account.logout());
    await act(async () => {
      resolveStatus({ ...signedOut, signedIn: true, updatedAt: 100 });
      await pendingRefresh;
    });
    expect(account.status.data?.signedIn).toBe(false);
    expect(account.error).toBeNull();
  });

  it('cancels an outstanding account query before logout so it cannot restore cached state', async () => {
    let resolveStatus!: (status: ProviderAccountStatus) => void;
    let pendingStatus!: Promise<ProviderAccountStatus | undefined>;
    await act(async () => {
      pendingStatus = queryClient
        .fetchQuery({
          queryKey: queryKeys.providers.account('copilot'),
          queryFn: () => new Promise<ProviderAccountStatus>((resolve) => (resolveStatus = resolve)),
        })
        .catch(() => undefined);
    });
    await act(async () => account.logout());
    await act(async () => {
      resolveStatus({ ...signedOut, signedIn: true, updatedAt: 100 });
      await pendingStatus;
    });
    expect(account.status.data?.signedIn).toBe(false);
    expect(account.error).toBeNull();
  });

  it('notifies the initiating editor only after confirming sign-in', async () => {
    await startLogin();
    const confirmed = { ...signedOut, signedIn: true, updatedAt: 200 };
    mockAccounts.getStatus.mockResolvedValue(confirmed);
    await act(async () => {
      finishSignIn?.();
      await pendingLogin;
    });
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData(queryKeys.providers.account('copilot'))).toEqual(confirmed);
  });

  it('does not complete sign-in if the stored account is signed out after authorization', async () => {
    await startLogin();
    await act(async () => {
      finishSignIn?.();
      await pendingLogin;
    });
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('synchronizes the account after logout finishes offscreen without calling the old editor', async () => {
    const logout = Promise.withResolvers<void>();
    const key = queryKeys.providers.account('copilot');
    mockAccounts.logout.mockReturnValueOnce(logout.promise);
    let pending!: Promise<void>;
    await act(async () => {
      queryClient.setQueryData(key, { ...signedOut, signedIn: true });
      pending = account.logout();
    });
    expect(mockAccounts.logout).toHaveBeenCalled();
    act(() => renderer.unmount());
    logout.resolve();
    await pending;
    expect(queryClient.getQueryData(key)).toEqual(signedOut);
    expect(onSignedIn).not.toHaveBeenCalled();
    expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
  });

  it('does not start a focus refresh while logout is clearing the account', async () => {
    let finishLogout!: () => void;
    mockAccounts.logout.mockImplementationOnce(
      () => new Promise<void>((resolve) => (finishLogout = resolve)),
    );
    let pendingLogout!: Promise<void>;
    await act(async () => {
      pendingLogout = account.logout();
    });
    await act(async () => {
      jest.mocked(useFocusEffect).mock.calls.at(-1)![0]();
      finishLogout();
      await pendingLogout;
    });
    expect(mockAccounts.refresh).not.toHaveBeenCalled();
    expect(account.status.data?.signedIn).toBe(false);
  });

  it('clears an expired-login error on logout and allows another device-code login', async () => {
    mockAccounts.refresh.mockRejectedValueOnce(new ProviderAccountError('authorization'));
    await act(async () => account.refresh());
    expect(account.error).toBe('authorization');

    await act(async () => account.logout());
    expect(account.status.data?.signedIn).toBe(false);
    expect(account.error).toBeNull();
    await startLogin();
    expect(account.loginEvent).toEqual(deviceCode);
    expect(account.error).toBeNull();
  });

  it('copies the exact code and reports success only after the write settles', async () => {
    await startLogin();
    let finishWrite!: (value: boolean) => void;
    clipboard.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (finishWrite = resolve)),
    );
    let pendingCopy!: Promise<void>;
    await act(async () => {
      pendingCopy = account.copyLoginCode();
    });
    expect(clipboard).toHaveBeenCalledTimes(1);
    expect(clipboard).toHaveBeenCalledWith(deviceCode.code);
    expect(mockToast).not.toHaveBeenCalled();

    await act(async () => {
      finishWrite(true);
      await pendingCopy;
    });
    expect(mockToast.mock.calls).toEqual([[successToast]]);
  });

  it('resolves a rejected write and reports exactly one failure toast', async () => {
    await startLogin();
    clipboard.mockRejectedValueOnce(new Error('clipboard unavailable'));
    await act(async () => {
      await expect(account.copyLoginCode()).resolves.toBeUndefined();
    });
    expect(mockToast.mock.calls).toEqual([[failureToast]]);
  });

  it('keeps the account error null after a rejected write', async () => {
    await startLogin();
    clipboard.mockRejectedValueOnce(new Error('clipboard unavailable'));
    await act(async () => account.copyLoginCode());
    expect(account.error).toBeNull();
  });

  it('allows a successful retry while sign-in stays busy', async () => {
    await startLogin();
    clipboard.mockRejectedValueOnce(new Error('clipboard unavailable'));
    await act(async () => account.copyLoginCode());
    expect(account.busy).toBe(true);

    let finishWrite!: (value: boolean) => void;
    clipboard.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (finishWrite = resolve)),
    );
    let pendingCopy!: Promise<void>;
    await act(async () => {
      pendingCopy = account.copyLoginCode();
    });
    expect(account.busy).toBe(true);
    await act(async () => {
      finishWrite(true);
      await pendingCopy;
    });
    expect(account.busy).toBe(true);
    expect(onBusyChange.mock.calls).toEqual([[true]]);
    expect(clipboard.mock.calls).toEqual([[deviceCode.code], [deviceCode.code]]);
    expect(mockToast.mock.calls).toEqual([[failureToast], [successToast]]);
  });

  it.each<{ event: ProviderSignInEvent | null; name: string }>([
    { event: null, name: 'no event' },
    { event: { type: 'progress' }, name: 'a progress event' },
    { event: { type: 'browser', url: 'https://example.com/login' }, name: 'a browser event' },
  ])('does nothing with $name', async ({ event }) => {
    if (event) await startLogin(event);
    await act(async () => account.copyLoginCode());
    expect(clipboard).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('reports both successful copies when tapped twice', async () => {
    await startLogin();
    await act(async () => {
      await Promise.all([account.copyLoginCode(), account.copyLoginCode()]);
    });
    expect(clipboard.mock.calls).toEqual([[deviceCode.code], [deviceCode.code]]);
    expect(mockToast.mock.calls).toEqual([[successToast], [successToast]]);
  });

  it.each([false, true])(
    'preserves an existing account error when copy rejects: %s',
    async (reject) => {
      await startLogin();
      mockAccounts.refresh.mockRejectedValueOnce(new ProviderAccountError('network'));
      await act(async () => account.refresh());
      expect(account.error).toBe('network');

      if (reject) clipboard.mockRejectedValueOnce(new Error('clipboard unavailable'));
      await act(async () => account.copyLoginCode());
      expect(account.error).toBe('network');
      expect(clipboard.mock.calls).toEqual([[deviceCode.code]]);
      expect(mockToast.mock.calls).toEqual([[reject ? failureToast : successToast]]);
    },
  );

  it('opens the approved browser prompt directly and leaves manual authorization codes out of account callbacks', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    try {
      await act(async () => {
        renderer.update(
          <QueryClientProvider client={queryClient}>
            <AccountProbe automatic />
          </QueryClientProvider>,
        );
      });
      await startLogin({ type: 'browser', url: 'https://openrouter.ai/auth' });
      expect(open).toHaveBeenCalledWith('https://openrouter.ai/auth');
      let answer: Promise<string> | undefined;
      await act(async () => {
        answer = interaction.prompt({ type: 'authorization-code' });
      });
      await act(async () => {
        account.answerPrompt('private-code');
      });
      expect(await answer).toBe('private-code');
      expect(account.loginPrompt).toBeNull();
      expect(onSignedIn).not.toHaveBeenCalled();
      expect(
        JSON.stringify(
          queryClient
            .getQueryCache()
            .getAll()
            .map((q) => q.state),
        ),
      ).not.toContain('private-code');
    } finally {
      open.mockRestore();
    }
  });
  it('opens device-code login in the shared in-app browser and dismisses it when sign-in finishes', async () => {
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    let resolveBrowser!: (result: { type: string }) => void;
    mockOpenBrowserAsync.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBrowser = resolve;
        }),
    );

    try {
      await startLogin();
      let pendingOpen!: Promise<void>;
      await act(async () => {
        pendingOpen = account.openLoginBrowser();
      });

      expect(mockOpenBrowserAsync).toHaveBeenCalledWith(
        deviceCode.url,
        expect.objectContaining({
          createTask: false,
          showInRecents: false,
          presentationStyle: 'pageSheet',
        }),
      );
      expect(openUrlSpy).not.toHaveBeenCalled();

      await act(async () => {
        finishSignIn?.();
        await pendingLogin;
      });

      expect(mockDismissBrowser).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveBrowser({ type: 'dismiss' });
        await pendingOpen;
      });
    } finally {
      openUrlSpy.mockRestore();
    }
  });

  it('opens browser-type login via Linking without launching the in-app browser', async () => {
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    try {
      await startLogin({ type: 'browser', url: 'https://example.com/oauth' });
      await act(async () => account.openLoginBrowser());

      expect(openUrlSpy).toHaveBeenCalledWith('https://example.com/oauth');
      expect(mockOpenBrowserAsync).not.toHaveBeenCalled();
    } finally {
      openUrlSpy.mockRestore();
    }
  });

  it('sets a request error when opening the device-code browser returns locked', async () => {
    mockOpenBrowserAsync.mockResolvedValueOnce({ type: 'locked' });

    await startLogin();
    await act(async () => account.openLoginBrowser());

    expect(mockOpenBrowserAsync).toHaveBeenCalledWith(deviceCode.url, expect.any(Object));
    expect(account.error).toBe('request');
  });
});
