import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { cacheService } from '@/frontend/data/CacheService';
import type { AccountState } from '@/shared/contracts/account';
import type { AppUpdateModule, AppUpdateResult } from '@/shared/contracts/appUpdate';

import { AppUpdateObserver } from '../AppUpdateObserver';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const available: AppUpdateResult = {
  status: 'available',
  channel: 'app-store',
  id: 'app-store:1:2.0.0',
  currentVersion: '1.0.0',
  notes: null,
  latestVersion: '2.0.0',
  storeUrl: 'https://apps.apple.com/us/app/id1',
};

const mockUpdate = {
  channel: 'app-store',
  isEnabled: true,
  check: jest.fn<Promise<AppUpdateResult>, [AbortSignal?]>(),
  getDownload: jest.fn(() => ({ status: 'idle' }) as const),
} as unknown as Omit<AppUpdateModule, 'isEnabled'> & {
  isEnabled: boolean;
  check: jest.Mock;
  getDownload: jest.Mock;
};

const mockOpen = jest.fn();
const mockSettled = jest.fn();

let mockPathname = '/';
let mockAdmission: 'admitted' | 'checking' | 'new' | 'resume' = 'admitted';
let mockPrivacyPending = false;
let mockReceivingShare = false;
let mockHasOverlays = false;
const mockOverlayListeners = new Set<() => void>();
let mockAccountState: AccountState = {
  isSignedIn: false,
  isEnterprise: false,
  isRestoringSession: false,
  isRestoringCommunitySession: false,
  needsSignIn: false,
  hasPrompted: true,
  isBusy: false,
};

let appStateListeners = new Set<(state: AppStateStatus) => void>();

function setAppState(next: AppStateStatus) {
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: next });
  for (const listener of [...appStateListeners]) listener(next);
}

function setHasOverlays(next: boolean) {
  mockHasOverlays = next;
  for (const listener of [...mockOverlayListeners]) listener();
}

jest.mock('expo-router', () => ({
  usePathname: () => mockPathname,
}));
jest.mock('@/frontend/appShell/account', () => ({
  isAccountRoute: (pathname: string) =>
    jest
      .requireActual<typeof import('@/frontend/appShell/account/accountRoute')>(
        '@/frontend/appShell/account/accountRoute',
      )
      .isAccountRoute(pathname),
  useAccount: () => ({ state: mockAccountState }),
}));
jest.mock('@/frontend/appShell/navigation', () => ({
  useFirstUseAdmission: () => mockAdmission,
}));
jest.mock('@/frontend/appShell/privacy', () => ({
  usePrivacyConsentPending: () => mockPrivacyPending,
}));
jest.mock('@/frontend/appShell/systemEntry', () => ({
  useSystemEntryReceiving: () => mockReceivingShare,
}));
jest.mock('@/frontend/data/BackendProvider', () => ({
  useBackendModule: () => mockUpdate,
}));
jest.mock('@cherrystudio/ui/shell', () => ({
  useOverlayNavigation: () => ({
    hasOverlays: () => mockHasOverlays,
    subscribe: (listener: () => void) => {
      mockOverlayListeners.add(listener);
      return () => mockOverlayListeners.delete(listener);
    },
  }),
}));

let renderer: ReactTestRenderer;
let queryClient: QueryClient;

const tree = () => (
  <QueryClientProvider client={queryClient}>
    <AppUpdateObserver onOpen={mockOpen} onSettled={mockSettled} />
  </QueryClientProvider>
);

async function flush() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

async function mountObserver() {
  await act(async () => {
    renderer = create(tree());
  });
  await flush();
}

async function rerender() {
  await act(async () => {
    renderer.update(tree());
  });
  await flush();
}

beforeEach(() => {
  jest.clearAllMocks();
  appStateListeners = new Set();
  mockOverlayListeners.clear();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((type, listener: (state: AppStateStatus) => void) => {
      if (type === 'change') appStateListeners.add(listener);
      return {
        remove: () => {
          appStateListeners.delete(listener);
        },
      };
    });
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  mockUpdate.isEnabled = true;
  mockUpdate.check.mockReset().mockResolvedValue(available);
  mockUpdate.getDownload.mockReset().mockReturnValue({ status: 'idle' });
  mockPathname = '/';
  mockAdmission = 'admitted';
  mockPrivacyPending = false;
  mockReceivingShare = false;
  mockHasOverlays = false;
  mockAccountState = {
    isSignedIn: false,
    isEnterprise: false,
    isRestoringSession: false,
    isRestoringCommunitySession: false,
    needsSignIn: false,
    hasPrompted: true,
    isBusy: false,
  };
  cacheService.deletePersist('app_update.last_reminder');
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => renderer.unmount());
  queryClient.clear();
  jest.restoreAllMocks();
});

test.each(['/', '/home', '/search', '/settings/about'])(
  'a cold start on admitted main route %s checks once and offers the release',
  async (route) => {
    mockPathname = route;
    await mountObserver();

    expect(mockUpdate.check).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledWith(available);
    expect(mockSettled).toHaveBeenCalledTimes(1);
  },
);

test('throttles the same release within 24 hours, prompts after 24 hours, and prompts immediately for a newer release', async () => {
  const now = 1_700_000_000_000;
  jest.spyOn(Date, 'now').mockReturnValue(now);

  cacheService.setPersist('app_update.last_reminder', {
    releaseId: available.id,
    remindedAt: now - ONE_DAY_MS + 1_000,
  });
  await mountObserver();
  expect(mockOpen).not.toHaveBeenCalled();
  expect(mockSettled).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());

  jest.clearAllMocks();
  queryClient.clear();
  cacheService.setPersist('app_update.last_reminder', {
    releaseId: available.id,
    remindedAt: now - ONE_DAY_MS,
  });
  await mountObserver();
  expect(mockOpen).toHaveBeenCalledWith(available);
  expect(mockSettled).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());

  jest.clearAllMocks();
  queryClient.clear();
  cacheService.setPersist('app_update.last_reminder', {
    releaseId: 'app-store:1:1.9.0',
    remindedAt: now - 1_000,
  });
  await mountObserver();
  expect(mockOpen).toHaveBeenCalledWith(available);
  expect(mockSettled).toHaveBeenCalledTimes(1);
});

test.each<AppUpdateResult>([
  { status: 'upToDate', currentVersion: '1.0.0' },
  { status: 'unavailable', reason: 'noRelease' },
])('settles silently for non-available result %o', async (result) => {
  mockUpdate.check.mockResolvedValue(result);
  await mountObserver();

  expect(mockOpen).not.toHaveBeenCalled();
  expect(mockSettled).toHaveBeenCalledTimes(1);
});

test('settles silently when the automatic check fails or a transfer is already active', async () => {
  mockUpdate.check.mockRejectedValueOnce(new Error('Offline'));
  await mountObserver();
  expect(mockOpen).not.toHaveBeenCalled();
  expect(mockSettled).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());

  jest.clearAllMocks();
  queryClient.clear();
  mockUpdate.check.mockResolvedValue(available);
  mockUpdate.getDownload.mockReturnValue({
    status: 'downloading',
    release: available,
    receivedBytes: 1,
    totalBytes: 10,
  });
  await mountObserver();
  expect(mockOpen).not.toHaveBeenCalled();
  expect(mockSettled).toHaveBeenCalledTimes(1);
});

test('waits through onboarding, enterprise sign-in, and SSO backgrounding until entering main UI', async () => {
  mockAdmission = 'new';
  mockPathname = '/onboarding';
  await mountObserver();
  expect(mockUpdate.check).not.toHaveBeenCalled();
  expect(mockSettled).not.toHaveBeenCalled();

  mockAdmission = 'admitted';
  mockPathname = '/login';
  mockAccountState = { ...mockAccountState, isEnterprise: true, needsSignIn: true };
  await rerender();
  expect(mockUpdate.check).not.toHaveBeenCalled();

  // Enterprise browser SSO backgrounds the app before returning to the main UI.
  await act(async () => setAppState('background'));
  expect(mockSettled).not.toHaveBeenCalled();

  mockPathname = '/auth/callback';
  await act(async () => setAppState('active'));
  await rerender();
  expect(mockUpdate.check).not.toHaveBeenCalled();

  mockPathname = '/';
  mockAccountState = { ...mockAccountState, isSignedIn: true, needsSignIn: false };
  await rerender();
  expect(mockUpdate.check).toHaveBeenCalledTimes(1);
  expect(mockOpen).toHaveBeenCalledWith(available);
  expect(mockSettled).toHaveBeenCalledTimes(1);
});

test('waits while enterprise session restoration, share overlay, or privacy gate is active', async () => {
  mockAccountState = { ...mockAccountState, isEnterprise: true, isRestoringSession: true };
  await mountObserver();
  expect(mockUpdate.check).not.toHaveBeenCalled();

  mockAccountState = { ...mockAccountState, isRestoringSession: false };
  mockReceivingShare = true;
  await rerender();
  expect(mockUpdate.check).not.toHaveBeenCalled();

  mockReceivingShare = false;
  mockPathname = '/share';
  await rerender();
  expect(mockUpdate.check).not.toHaveBeenCalled();

  mockPathname = '/home';
  await rerender();
  expect(mockUpdate.check).toHaveBeenCalledTimes(1);
  expect(mockOpen).toHaveBeenCalledWith(available);
});

test('waits for an active overlay to close and respects a reminder recorded in the meantime', async () => {
  mockHasOverlays = true;
  await mountObserver();
  expect(mockUpdate.check).toHaveBeenCalledTimes(1);
  expect(mockOpen).not.toHaveBeenCalled();
  expect(mockSettled).not.toHaveBeenCalled();

  await act(async () => setHasOverlays(false));
  expect(mockOpen).toHaveBeenCalledWith(available);
  expect(mockSettled).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());

  jest.clearAllMocks();
  queryClient.clear();
  mockHasOverlays = true;
  await mountObserver();
  expect(mockOpen).not.toHaveBeenCalled();

  // Simulates the user manually viewing the same release before closing the overlay.
  cacheService.setPersist('app_update.last_reminder', {
    releaseId: available.id,
    remindedAt: Date.now(),
  });
  await act(async () => setHasOverlays(false));
  expect(mockOpen).not.toHaveBeenCalled();
  expect(mockSettled).toHaveBeenCalledTimes(1);
});

test('never prompts on foreground resume after backgrounding from main UI', async () => {
  const pending = Promise.withResolvers<AppUpdateResult>();
  mockUpdate.check.mockReturnValue(pending.promise);
  await mountObserver();
  expect(mockUpdate.check).toHaveBeenCalledTimes(1);

  await act(async () => setAppState('background'));
  expect(mockSettled).toHaveBeenCalledTimes(1);

  await act(async () => {
    setAppState('active');
    pending.resolve(available);
  });
  await flush();
  expect(mockOpen).not.toHaveBeenCalled();
});

test('abandons the startup offer if already backgrounded on a main route before mounting', async () => {
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'background' });
  await mountObserver();

  expect(mockUpdate.check).not.toHaveBeenCalled();
  expect(mockOpen).not.toHaveBeenCalled();
  expect(mockSettled).toHaveBeenCalledTimes(1);
});

test.each(['/plugins/mcp/oauth-callback', '/plugins/github/callback'])(
  'waits on callback route %s until navigating to main UI',
  async (callbackRoute) => {
    mockPathname = callbackRoute;
    await mountObserver();
    expect(mockUpdate.check).not.toHaveBeenCalled();
    expect(mockSettled).not.toHaveBeenCalled();

    mockPathname = '/';
    await rerender();
    expect(mockUpdate.check).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledWith(available);
    expect(mockSettled).toHaveBeenCalledTimes(1);
  },
);

test('abandons the startup offer when backgroundedBeforeIdle is set on a main route, but allows login SSO', async () => {
  await act(async () => {
    renderer = create(
      <QueryClientProvider client={queryClient}>
        <AppUpdateObserver backgroundedBeforeIdle onOpen={mockOpen} onSettled={mockSettled} />
      </QueryClientProvider>,
    );
  });
  await flush();
  expect(mockUpdate.check).not.toHaveBeenCalled();
  expect(mockSettled).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());

  jest.clearAllMocks();
  queryClient.clear();
  mockPathname = '/login';
  mockAccountState = { ...mockAccountState, isEnterprise: true, needsSignIn: true };
  await act(async () => {
    renderer = create(
      <QueryClientProvider client={queryClient}>
        <AppUpdateObserver backgroundedBeforeIdle onOpen={mockOpen} onSettled={mockSettled} />
      </QueryClientProvider>,
    );
  });
  await flush();
  expect(mockUpdate.check).not.toHaveBeenCalled();
  expect(mockSettled).not.toHaveBeenCalled();

  mockPathname = '/';
  mockAccountState = { ...mockAccountState, isSignedIn: true, needsSignIn: false };
  await act(async () => {
    renderer.update(
      <QueryClientProvider client={queryClient}>
        <AppUpdateObserver backgroundedBeforeIdle onOpen={mockOpen} onSettled={mockSettled} />
      </QueryClientProvider>,
    );
  });
  await flush();
  expect(mockUpdate.check).toHaveBeenCalledTimes(1);
  expect(mockOpen).toHaveBeenCalledWith(available);
});
