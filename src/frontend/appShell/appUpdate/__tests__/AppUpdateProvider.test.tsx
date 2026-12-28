import type { AlertConfirmOptions, ToastShowOptions } from '@cherrystudio/ui/shell';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { use, useLayoutEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { cacheService } from '@/frontend/data/CacheService';
import type {
  ApkUpdateRelease,
  AppUpdateDownload,
  AppUpdateModule,
  AppUpdateRelease,
  AppUpdateResult,
} from '@/shared/contracts/appUpdate';

import type { AppUpdateDialog } from '../AppUpdateDialog';
import { AppUpdateProvider, useAppUpdateActions } from '../AppUpdateProvider';
import { appUpdateQueryOptions } from '../appUpdateQueries';
import { RequiredUpdateContext } from '../requiredUpdate';

type AppUpdateDialogProps = Parameters<typeof AppUpdateDialog>[0];

let mockAlert = { confirm: jest.fn((_options: AlertConfirmOptions) => {}) };
const mockToast = { show: jest.fn((_options: ToastShowOptions) => 'update') };
const mockCheckListeners = new Set<(result: AppUpdateResult) => void>();
const mockUpdate = {
  channel: 'apk' as AppUpdateModule['channel'],
  isEnabled: true,
  checkRequiredVersion: jest.fn<Promise<string | null>, []>(),
  check: jest.fn<Promise<AppUpdateResult>, [AbortSignal?]>(),
  getLatestCheck: jest.fn<AppUpdateResult | null, []>(() => null),
  subscribeCheck: jest.fn((listener: (result: AppUpdateResult) => void) => {
    mockCheckListeners.add(listener);
    return () => {
      mockCheckListeners.delete(listener);
    };
  }),
  getDownload: jest.fn((): AppUpdateDownload => ({ status: 'idle' })),
  subscribeDownload: jest.fn(() => () => {}),
  download: jest.fn(async (_release: ApkUpdateRelease) => {}),
  cancelDownload: jest.fn(async () => {}),
  install: jest.fn(
    async (): Promise<'opened' | 'permissionRequired' | 'invalidPackage'> => 'opened',
  ),
  requestInstallPermission: jest.fn(async () => true),
  openStore: jest.fn(async () => {}),
  openBrowserDownload: jest.fn(async (_release: ApkUpdateRelease) => {}),
  releaseNotes: jest.fn(async () => null),
} satisfies AppUpdateModule;
const mockReadUpdateProperty = jest.fn<void, [PropertyKey]>();
const mockUpdatePort = new Proxy(mockUpdate, {
  get(target, property, receiver) {
    mockReadUpdateProperty(property);
    return Reflect.get(target, property, receiver);
  },
});

jest.mock('@cherrystudio/ui/shell', () => ({
  useAlert: () => ({ alert: mockAlert }),
  useOverlayNavigation: () => ({
    hasOverlays: () => false,
    subscribe: () => () => {},
  }),
  useToast: () => ({ toast: mockToast }),
}));
jest.mock('expo-router', () => ({
  usePathname: () => '/',
}));
jest.mock('@/frontend/appShell/account', () => ({
  isAccountRoute: (pathname: string) =>
    jest
      .requireActual<typeof import('@/frontend/appShell/account/accountRoute')>(
        '@/frontend/appShell/account/accountRoute',
      )
      .isAccountRoute(pathname),
  useAccount: () => ({
    state: {
      isSignedIn: false,
      isEnterprise: false,
      isRestoringSession: false,
      isRestoringCommunitySession: false,
      needsSignIn: false,
      hasPrompted: true,
      isBusy: false,
    },
  }),
}));
jest.mock('@/frontend/appShell/navigation', () => ({
  useFirstUseAdmission: () => 'admitted',
}));
jest.mock('@/frontend/appShell/systemEntry', () => ({
  useSystemEntryReceiving: () => false,
}));
jest.mock('@/frontend/data/BackendProvider', () => ({
  useBackendModule: () => mockUpdatePort,
}));
let mockDialog: AppUpdateDialogProps;
const mockDialogRendered = jest.fn();
jest.mock('../AppUpdateDialog', () => ({
  AppUpdateDialog: (props: AppUpdateDialogProps) => {
    mockDialog = props;
    mockDialogRendered();
    return null;
  },
}));
let mockPrivacyPending = false;
jest.mock('@/frontend/appShell/privacy', () => ({
  usePrivacyConsentPending: () => mockPrivacyPending,
}));
let mockCoverVisible = false;
let mockStartupIdle = false;
const mockCoverListeners = new Set<() => void>();
const mockIdleListeners = new Set<() => void>();
jest.mock('@/frontend/appShell/startup', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  const subscribeCover = (listener: () => void) => {
    mockCoverListeners.add(listener);
    return () => {
      mockCoverListeners.delete(listener);
    };
  };
  const subscribeIdle = (listener: () => void) => {
    mockIdleListeners.add(listener);
    return () => {
      mockIdleListeners.delete(listener);
    };
  };
  return {
    useAfterStartupIdle: () => useSyncExternalStore(subscribeIdle, () => mockStartupIdle),
    useStartupCoverVisible: () => useSyncExternalStore(subscribeCover, () => mockCoverVisible),
  };
});
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const oldRelease: ApkUpdateRelease = {
  channel: 'apk',
  id: 'apk:2.0.0',
  currentVersion: '1.0.0',
  notes: null,
  latestVersion: '2.0.0',
  downloadUrl:
    'https://gitcode.com/CherryHQ/cherry-studio-app/releases/download/v2.0.0/cherry-studio-2.0.0-android.apk',
  checksumUrl: 'https://gitcode.com/CherryHQ/cherry-studio-app/releases/download/v2.0.0/SHA256SUMS',
};
const latestRelease: ApkUpdateRelease = {
  ...oldRelease,
  id: 'apk:2.1.0',
  latestVersion: '2.1.0',
  downloadUrl: oldRelease.downloadUrl.replaceAll('2.0.0', '2.1.0'),
  checksumUrl: oldRelease.checksumUrl.replace('2.0.0', '2.1.0'),
};

let actions: ReturnType<typeof useAppUpdateActions>;
let requiredUpdate: boolean;
let renderer: ReactTestRenderer;
let queryClient: QueryClient;
function Probe() {
  const current = useAppUpdateActions();
  const required = use(RequiredUpdateContext);
  useLayoutEffect(() => {
    actions = current;
    requiredUpdate = required;
  });
  return null;
}
const tree = () => (
  <QueryClientProvider client={queryClient}>
    <AppUpdateProvider>
      <Probe />
    </AppUpdateProvider>
  </QueryClientProvider>
);
const recordAvailable = (release: AppUpdateRelease) =>
  queryClient.setQueryData(appUpdateQueryOptions(mockUpdate).queryKey, {
    status: 'available',
    ...release,
  });

let appStateListeners = new Set<(state: AppStateStatus) => void>();

function setAppState(next: AppStateStatus) {
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: next });
  for (const listener of [...appStateListeners]) listener(next);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCheckListeners.clear();
  appStateListeners = new Set();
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
  mockPrivacyPending = false;
  mockCoverVisible = false;
  mockStartupIdle = false;
  mockUpdate.channel = 'apk';
  mockUpdate.checkRequiredVersion.mockReset().mockResolvedValue(null);
  mockUpdate.check.mockReset().mockResolvedValue({ status: 'available', ...latestRelease });
  mockUpdate.getLatestCheck.mockReset().mockReturnValue(null);
  mockUpdate.getDownload.mockReturnValue({ status: 'idle' });
  mockUpdate.install.mockResolvedValue('opened');
  cacheService.deletePersist('app_update.last_reminder');
  queryClient = new QueryClient();
});
async function launch() {
  await act(async () => {
    renderer = create(tree());
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

afterEach(() => {
  act(() => renderer.unmount());
  queryClient.clear();
  jest.restoreAllMocks();
});

test('starts the required-version query after the cover exits without rerendering the provider for no requirement', async () => {
  mockCoverVisible = true;
  await launch();
  expect(mockReadUpdateProperty).not.toHaveBeenCalledWith('isEnabled');
  expect(mockReadUpdateProperty).not.toHaveBeenCalledWith('checkRequiredVersion');
  const renders = mockDialogRendered.mock.calls.length;

  await act(async () => {
    mockCoverVisible = false;
    for (const listener of mockCoverListeners) listener();
  });
  expect(mockUpdate.checkRequiredVersion).toHaveBeenCalledTimes(1);
  expect(mockDialogRendered).toHaveBeenCalledTimes(renders);
});

test('starts the required-version query only after privacy consent is resolved', async () => {
  mockPrivacyPending = true;
  await launch();
  expect(mockReadUpdateProperty).not.toHaveBeenCalledWith('isEnabled');
  expect(mockReadUpdateProperty).not.toHaveBeenCalledWith('checkRequiredVersion');

  await act(async () => {
    mockPrivacyPending = false;
    renderer.update(tree());
  });
  expect(mockUpdate.checkRequiredVersion).toHaveBeenCalledTimes(1);
});

test('a recorded release opens the dialog without another request', async () => {
  await launch();
  recordAvailable(latestRelease);

  await act(async () => actions.check());

  expect(mockUpdate.check).not.toHaveBeenCalled();
  expect(mockDialog.release).toMatchObject({ id: latestRelease.id });
});

test('a backend check broadcast updates the shared query cache so manual update opens without refetching', async () => {
  await launch();
  recordAvailable(oldRelease);

  act(() => {
    for (const listener of mockCheckListeners) {
      listener({ status: 'available', ...latestRelease });
    }
  });

  await act(async () => actions.check());
  expect(mockUpdate.check).not.toHaveBeenCalled();
  expect(mockDialog.release).toMatchObject({ id: latestRelease.id });
});

test('a manual App Store check does not reopen an offer from a previous storefront', async () => {
  await launch();
  mockUpdate.channel = 'app-store';
  recordAvailable({
    channel: 'app-store',
    id: 'app-store:123:2.0',
    currentVersion: '1.0',
    latestVersion: '2.0',
    notes: null,
    storeUrl: 'https://apps.apple.com/jp/app/id123',
  });
  mockUpdate.check.mockResolvedValue({ status: 'unavailable', reason: 'storefrontUnavailable' });

  await act(async () => actions.check());

  expect(mockUpdate.check).toHaveBeenCalledTimes(1);
  expect(mockDialog.release).toBeNull();
  expect(mockToast.show).toHaveBeenLastCalledWith({ label: 'appUpdate.failed' });
});

test('an unknown result is checked, and an up-to-date result is reported without a dialog', async () => {
  await launch();
  mockUpdate.check.mockResolvedValue({ status: 'upToDate', currentVersion: '1.0.0' });

  await act(async () => actions.check());

  expect(mockDialog.release).toBeNull();
  expect(mockToast.show).toHaveBeenLastCalledWith({ label: 'appUpdate.upToDate' });
});

test('an active or finished transfer reopens its own release', async () => {
  await launch();
  mockUpdate.getDownload.mockReturnValue({
    status: 'failed',
    release: oldRelease,
    reason: 'download',
  });
  recordAvailable(latestRelease);

  await act(async () => actions.check());

  expect(mockUpdate.check).not.toHaveBeenCalled();
  expect(mockDialog.release).toMatchObject(oldRelease);
});

test('retrying a failed download refreshes discovery and downloads the latest release', async () => {
  await launch();
  recordAvailable(oldRelease);
  await act(async () => actions.check());

  await act(async () => mockDialog.actions.checkAndStart());

  expect(mockUpdate.check).toHaveBeenCalledTimes(1);
  expect(mockUpdate.check).toHaveBeenCalledWith(expect.any(AbortSignal), { force: true });
  expect(mockDialog.release).toMatchObject({ id: latestRelease.id });
  expect(mockUpdate.download).toHaveBeenCalledWith({ status: 'available', ...latestRelease });
});

test('a withdrawn release closes the dialog on retry instead of downloading it again', async () => {
  await launch();
  recordAvailable(oldRelease);
  await act(async () => actions.check());
  mockUpdate.check.mockResolvedValue({ status: 'unavailable', reason: 'noRelease' });

  await act(async () => mockDialog.actions.checkAndStart());

  expect(mockDialog.release).toBeNull();
  expect(mockUpdate.download).not.toHaveBeenCalled();
  expect(mockToast.show).toHaveBeenLastCalledWith({ label: 'appUpdate.noRelease' });
});

test('store releases close the dialog and open the store', async () => {
  await launch();
  const store = {
    channel: 'app-store',
    id: 'app-store:1:2.1.0',
    currentVersion: '1.0.0',
    notes: null,
    latestVersion: '2.1.0',
    storeUrl: 'https://apps.apple.com/us/app/id1',
  } as const;
  recordAvailable(store);
  await act(async () => actions.check());

  act(() => mockDialog.actions.start(store));

  expect(mockDialog.release).toBeNull();
  expect(mockUpdate.openStore).toHaveBeenCalledWith(store);
});

test('installation asks for permission outside the dialog and keeps it open for a rejected package', async () => {
  await launch();
  recordAvailable(oldRelease);
  await act(async () => actions.check());
  mockUpdate.install.mockResolvedValueOnce('invalidPackage');
  await act(async () => mockDialog.actions.install());
  expect(mockDialog.release).toMatchObject(oldRelease);
  expect(mockAlert.confirm).not.toHaveBeenCalled();

  mockUpdate.install.mockResolvedValueOnce('permissionRequired');
  await act(async () => mockDialog.actions.install());
  expect(mockDialog.release).toBeNull();
  expect(mockAlert.confirm).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'appUpdate.installPermissionTitle' }),
  );
});

test('reopens the dialog with the failed release when post-permission install fails validation', async () => {
  await launch();
  recordAvailable(oldRelease);
  await act(async () => actions.check());

  mockUpdate.install.mockResolvedValueOnce('permissionRequired');
  await act(async () => mockDialog.actions.install());
  expect(mockDialog.release).toBeNull();

  const onConfirm = mockAlert.confirm.mock.calls[0]?.[0]?.onConfirm;
  expect(onConfirm).toBeDefined();

  mockToast.show.mockClear();
  mockUpdate.requestInstallPermission.mockResolvedValueOnce(true);
  mockUpdate.install.mockResolvedValueOnce('invalidPackage');
  mockUpdate.getDownload.mockReturnValue({
    status: 'failed',
    release: oldRelease,
    reason: 'incompatiblePackage',
  });

  await act(async () => {
    await onConfirm?.();
  });

  expect(mockDialog.release).toMatchObject(oldRelease);
  expect(mockToast.show).not.toHaveBeenCalled();
});

test('concurrent manual checks share one request and one dialog even across provider rerenders', async () => {
  await launch();
  const response = Promise.withResolvers<AppUpdateResult>();
  mockUpdate.check.mockReturnValue(response.promise);
  let first!: Promise<void>;
  let second!: Promise<void>;
  act(() => {
    first = actions.check();
    second = actions.check();
  });
  expect(second).toBe(first);
  // A locale/context change can recreate the actions while a request is still pending.
  mockAlert = { ...mockAlert };
  act(() => renderer.update(tree()));
  expect(actions.check()).toBe(first);

  await act(async () => {
    response.resolve({ status: 'available', ...latestRelease });
    await first;
  });

  expect(mockUpdate.check).toHaveBeenCalledTimes(1);
  expect(mockToast.show).toHaveBeenCalledTimes(1);
});

test('a failed manual check releases its guard so a later attempt can succeed', async () => {
  await launch();
  mockUpdate.check.mockRejectedValueOnce(new Error('Offline'));

  await act(async () => actions.check());

  expect(mockDialog.release).toBeNull();
  expect(mockToast.show).toHaveBeenLastCalledWith({ label: 'appUpdate.failed', variant: 'danger' });
  await act(async () => actions.check());
  expect(mockDialog.release).toMatchObject({ id: latestRelease.id });
  expect(mockUpdate.check).toHaveBeenCalledTimes(2);
  expect(mockUpdate.check).toHaveBeenNthCalledWith(1, expect.any(AbortSignal), { force: true });
  expect(mockUpdate.check).toHaveBeenNthCalledWith(2, expect.any(AbortSignal), { force: true });
});

test('another trigger preserves the open prompt until it closes', async () => {
  await launch();
  recordAvailable(oldRelease);
  await act(async () => actions.check());
  recordAvailable(latestRelease);
  await act(async () => actions.check());
  expect(mockDialog.release).toMatchObject(oldRelease);
  act(() => mockDialog.actions.close());
  recordAvailable(oldRelease);
  await act(async () => actions.check());
  expect(mockDialog.release).toMatchObject({ id: oldRelease.id });
});

test('domestic updates use the existing dialog and only open the store after confirmation', async () => {
  await launch();
  const release = {
    channel: 'domestic-stores',
    store: 'oppo',
    id: 'domestic-stores:oppo:apk:2.1.0',
    currentVersion: '1.0.0',
    latestVersion: '2.1.0',
    notesSource: 'gitcode',
    notes: null,
  } as const;
  mockUpdate.check.mockResolvedValue({ status: 'available', ...release });
  await act(async () => actions.check());
  expect(mockDialog.release).toMatchObject(release);
  expect(mockUpdate.openStore).not.toHaveBeenCalled();
  expect(mockUpdate.download).not.toHaveBeenCalled();
  act(() => mockDialog.actions.start(release));
  expect(mockDialog.release).toBeNull();
  expect(mockUpdate.openStore).toHaveBeenCalledWith(release);
  expect(mockUpdate.download).not.toHaveBeenCalled();
});

test('a supported launch defers the optional channel check until startup idle, opens a cancelable dialog, and records the reminder', async () => {
  await launch();
  expect(mockDialog.requiredVersion).toBeNull();
  expect(requiredUpdate).toBe(false);
  expect(mockDialog.release).toBeNull();
  expect(mockUpdate.checkRequiredVersion).toHaveBeenCalledTimes(1);
  expect(mockUpdate.check).not.toHaveBeenCalled();

  await act(async () => {
    mockStartupIdle = true;
    for (const listener of mockIdleListeners) listener();
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

  expect(mockUpdate.check).toHaveBeenCalledTimes(1);
  expect(mockDialog.requiredVersion).toBeNull();
  expect(mockDialog.release).toMatchObject({ id: latestRelease.id });
  expect(cacheService.getPersist('app_update.last_reminder')).toMatchObject({
    releaseId: latestRelease.id,
  });

  act(() => mockDialog.actions.close());
  expect(mockDialog.release).toBeNull();
});

test('a supported launch with no newer release stays silent without rerendering the dialog after startup idle', async () => {
  mockUpdate.check.mockResolvedValue({ status: 'upToDate', currentVersion: '1.0.0' });
  await launch();
  const renders = mockDialogRendered.mock.calls.length;

  await act(async () => {
    mockStartupIdle = true;
    for (const listener of mockIdleListeners) listener();
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

  expect(mockUpdate.check).toHaveBeenCalledTimes(1);
  expect(mockDialog.release).toBeNull();
  expect(mockDialogRendered).toHaveBeenCalledTimes(renders);
  expect(cacheService.getPersist('app_update.last_reminder')).toBeNull();
});

test('a required launch skips the optional check even after startup idle and keeps its store destination on return', async () => {
  mockUpdate.checkRequiredVersion.mockResolvedValue('2.0.0');
  mockUpdate.channel = 'app-store';
  const store = {
    channel: 'app-store',
    id: 'app-store:123:2.0.0',
    currentVersion: '1.0.0',
    latestVersion: '2.0.0',
    notes: null,
    storeUrl: 'https://apps.apple.com/us/app/id123',
  } as const;
  mockUpdate.check.mockResolvedValue({ status: 'available', ...store });
  await launch();
  await act(async () => {
    mockStartupIdle = true;
    for (const listener of mockIdleListeners) listener();
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(mockDialog.requiredVersion).toBe('2.0.0');
  expect(requiredUpdate).toBe(true);
  expect(mockUpdate.check).not.toHaveBeenCalled();
  await act(async () => mockDialog.actions.checkAndStart());
  expect(mockUpdate.openStore).toHaveBeenCalledWith(expect.objectContaining(store));
  expect(cacheService.getPersist('app_update.last_reminder')).toBeNull();
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  expect(mockUpdate.checkRequiredVersion).toHaveBeenCalledTimes(1);
  expect(mockUpdate.check).toHaveBeenCalledTimes(1);
  expect(mockDialog.release).toMatchObject(store);
  focusManager.setFocused(undefined);
});

test('never prompts on foreground resume after backgrounding before startup idle or while required-version check is pending', async () => {
  // Case 1: background + resume before useAfterStartupIdle fires.
  await launch();
  await act(async () => {
    setAppState('background');
    setAppState('active');
    mockStartupIdle = true;
    for (const listener of mockIdleListeners) listener();
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(mockUpdate.check).not.toHaveBeenCalled();
  expect(mockDialog.release).toBeNull();
  act(() => renderer.unmount());

  // Case 2: background + resume after startup idle while checkRequiredVersion is still in flight.
  jest.clearAllMocks();
  queryClient.clear();
  mockStartupIdle = false;
  const required = Promise.withResolvers<string | null>();
  mockUpdate.checkRequiredVersion.mockReturnValue(required.promise);
  await launch();
  await act(async () => {
    mockStartupIdle = true;
    for (const listener of mockIdleListeners) listener();
  });
  expect(mockUpdate.check).not.toHaveBeenCalled();
  await act(async () => {
    setAppState('background');
    setAppState('active');
    required.resolve(null);
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(mockUpdate.check).not.toHaveBeenCalled();
  expect(mockDialog.release).toBeNull();
});

test('browser download closes an optional dialog on success and keeps it open with a toast on failure', async () => {
  await launch();
  recordAvailable(oldRelease);
  await act(async () => actions.check());

  mockUpdate.openBrowserDownload.mockRejectedValueOnce(new Error('Cannot open'));
  await act(async () => mockDialog.actions.openBrowserDownload(oldRelease));
  expect(mockUpdate.openBrowserDownload).toHaveBeenCalledWith(oldRelease);
  expect(mockDialog.release).toMatchObject(oldRelease);
  expect(mockToast.show).toHaveBeenLastCalledWith({
    label: 'appUpdate.openDownloadFailed',
    variant: 'danger',
  });

  await act(async () => mockDialog.actions.openBrowserDownload(oldRelease));
  expect(mockDialog.release).toBeNull();
});

test('browser download keeps a mandatory update dialog open after opening the browser', async () => {
  mockUpdate.checkRequiredVersion.mockResolvedValue('2.0.0');
  await launch();
  await act(async () => mockDialog.actions.checkAndStart());
  expect(mockDialog.release).toMatchObject(latestRelease);

  await act(async () => mockDialog.actions.openBrowserDownload(latestRelease));
  expect(mockUpdate.openBrowserDownload).toHaveBeenCalledWith(latestRelease);
  expect(mockDialog.release).toMatchObject(latestRelease);
});
