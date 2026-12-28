import { useLayoutEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createChatComposerHandoff } from '@/frontend/appShell/navigation/chat';
import type { PendingSystemShare, SystemAction } from '@/shared/contracts/systemEntry';

import { SystemEntryBridge, useSystemShareDestination } from '../SystemEntryBridge';
import { useSystemEntryClaims } from '../useSystemEntryClaims';

let mockPathname = '/';
let mockNavigation: { key: string } | undefined;
let mockNeedsSignIn = false;
const mockRouteListeners = new Set<() => void>();
const mockSubscribeRoute = (listener: () => void) => {
  mockRouteListeners.add(listener);
  return () => mockRouteListeners.delete(listener);
};
const mockUseRouter = jest.fn(() => mockRouter);
const mockRouter = {
  back: jest.fn(),
  canGoBack: jest.fn(() => true),
  dismissTo: jest.fn(),
  push: jest.fn(),
  replace: jest.fn(),
};
let destination: ReturnType<typeof useSystemShareDestination>;

jest.mock('expo-router', () => ({
  usePathname: () =>
    jest.requireActual('react').useSyncExternalStore(mockSubscribeRoute, () => mockPathname),
  useRootNavigationState: () =>
    jest.requireActual('react').useSyncExternalStore(mockSubscribeRoute, () => mockNavigation),
  useRouter: () => mockUseRouter(),
}));

const mockToastShow = jest.fn();
const mockAccept = jest.fn<Promise<SystemAction>, [string]>();
const mockDiscard = jest.fn<Promise<void>, [string]>(async () => {});
const mockPendingListeners = new Set<() => void>();
const appStateListeners = new Set<(state: AppStateStatus) => void>();

jest.mock('@cherrystudio/ui/shell', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({
    accept: (id: string) => mockAccept(id),
    discard: (id: string) => mockDiscard(id),
    subscribePending(listener: () => void) {
      mockPendingListeners.add(listener);
      return () => mockPendingListeners.delete(listener);
    },
  }),
}));
jest.mock('@/frontend/appShell/account', () => ({
  isAccountRoute: jest.requireActual('@/frontend/appShell/account/accountRoute').isAccountRoute,
  useAccount: () => ({
    state: { isEnterprise: true, needsSignIn: mockNeedsSignIn, isRestoringSession: false },
  }),
}));
jest.mock('@/frontend/appShell/navigation/chat', () => ({
  ...jest.requireActual('@/frontend/appShell/navigation/chat/chatRoute'),
  createChatComposerHandoff: jest.fn(() => 'share-handoff'),
}));
jest.mock('../useSystemEntryClaims', () => ({
  useSystemEntryClaims: jest.fn(),
}));

const pendingShare = (id: string): PendingSystemShare => ({ kind: 'share.receive', id });

const shareAction = (text: string): SystemAction => ({
  files: [
    {
      fileEntryId: 'image-entry',
      mediaType: 'image/png',
      name: 'photo.png',
      size: 100,
      uri: 'file:///shared/photo.png',
    },
    {
      fileEntryId: 'pdf-entry',
      mediaType: 'application/pdf',
      name: 'notes.pdf',
      size: 200,
      uri: 'file:///shared/notes.pdf',
    },
  ],
  kind: 'share.receive',
  text,
});
let renderer: ReactTestRenderer | undefined;

function Probe() {
  const value = useSystemShareDestination();
  useLayoutEffect(() => {
    destination = value;
  }, [value]);
  return null;
}

function render() {
  act(() => {
    const element = (
      <SystemEntryBridge>
        <Probe />
      </SystemEntryBridge>
    );
    if (renderer) renderer.update(element);
    else renderer = create(element);
  });
}

function enterDestination() {
  mockPathname = '/share-destination';
  render();
}

function claimsProps() {
  return jest.mocked(useSystemEntryClaims).mock.calls.at(-1)![0];
}

function deliver(share: PendingSystemShare) {
  let accepted = false;
  act(() => {
    accepted = claimsProps().deliver(share);
  });
  return accepted;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useSystemEntryClaims).mockReturnValue('clear');
  mockPendingListeners.clear();
  appStateListeners.clear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    appStateListeners.add(listener);
    return { remove: () => appStateListeners.delete(listener) };
  });
  mockAccept.mockResolvedValue(shareAction('Shared text'));
  mockDiscard.mockResolvedValue(undefined);
  mockPathname = '/';
  mockNavigation = { key: 'root' };
  mockNeedsSignIn = false;
});

it('updates claim readiness on navigation without re-rendering the bridge', () => {
  render();
  expect(destination.startupShareCheck).toBe('clear');
  const current = destination;
  const renders = mockUseRouter.mock.calls.length;
  act(() => {
    mockPathname = '/more';
    mockNavigation = { key: 'root' };
    mockRouteListeners.forEach((listener) => listener());
  });
  expect(claimsProps().isReady).toBe(true);
  act(() => {
    mockPathname = '/share-destination';
    mockRouteListeners.forEach((listener) => listener());
  });
  expect(claimsProps().isReady).toBe(false);
  expect(deliver(pendingShare('share-1'))).toBe(false);
  expect(mockUseRouter).toHaveBeenCalledTimes(renders);
  expect(destination).toBe(current);
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

it('opens the destination page without importing or modifying a composer or route', () => {
  render();
  expect(claimsProps().isReady).toBe(true);
  expect(deliver(pendingShare('share-1'))).toBe(true);

  expect(mockRouter.push.mock.calls).toEqual([['/share-destination']]);
  expect(destination.isPending).toBe(true);
  expect(claimsProps().isReady).toBe(false);
  expect(mockAccept).not.toHaveBeenCalled();
  expect(mockDiscard).not.toHaveBeenCalled();
  expect(createChatComposerHandoff).not.toHaveBeenCalled();
  expect(mockRouter.dismissTo).not.toHaveBeenCalled();
});

it('keeps shares queued until enterprise reauthentication has completed', () => {
  mockNeedsSignIn = true;
  render();
  expect(claimsProps().isReady).toBe(false);
  expect(deliver(pendingShare('share-wait'))).toBe(false);
  expect(mockRouter.push).not.toHaveBeenCalled();
  mockNeedsSignIn = false;
  render();
  expect(claimsProps().isReady).toBe(true);
});

it('retains an in-progress share selection while sign-in covers its route', async () => {
  mockAccept.mockResolvedValueOnce(shareAction('Pending selection'));
  render();
  deliver(pendingShare('share-auth'));
  enterDestination();
  mockNeedsSignIn = true;
  mockPathname = '/login';
  render();
  expect(destination.isPending).toBe(true);
  expect(mockDiscard).not.toHaveBeenCalled();
  mockNeedsSignIn = false;
  render();
  expect(destination.isPending).toBe(true);
  enterDestination();
  await act(async () => destination.select({ kind: 'draft', agentId: 'chosen-agent' }));
  expect(mockAccept).toHaveBeenCalledWith('share-auth');
  expect(createChatComposerHandoff).toHaveBeenCalledWith(
    expect.objectContaining({
      draft: 'Pending selection',
    }),
  );
});

it.each([
  { kind: 'draft' as const, agentId: 'chosen-agent' },
  { kind: 'session' as const, sessionId: 'chosen-session' },
])(
  'imports and hands shared text and attachments to the chosen $kind only once',
  async (target) => {
    render();
    deliver(pendingShare('share-accept'));
    enterDestination();
    await act(async () => {
      destination.select(target);
      destination.select(target);
    });

    expect(mockAccept).toHaveBeenCalledTimes(1);
    expect(mockAccept).toHaveBeenCalledWith('share-accept');
    expect(createChatComposerHandoff).toHaveBeenCalledTimes(1);
    expect(createChatComposerHandoff).toHaveBeenCalledWith({
      attachments: [
        {
          ...shareAction('').files[0],
          id: 'file-entry:image-entry',
          kind: 'image',
          status: 'ready',
        },
        { ...shareAction('').files[1], id: 'file-entry:pdf-entry', kind: 'file', status: 'ready' },
      ],
      draft: 'Shared text',
    });
    expect(mockRouter.dismissTo).toHaveBeenCalledWith({
      pathname: '/',
      params: expect.objectContaining({
        ...(target.kind === 'draft'
          ? { agentId: target.agentId }
          : { sessionId: target.sessionId }),
        composerHandoff: 'share-handoff',
      }),
    });
    mockPathname = '/';
    render();
    expect(mockDiscard).not.toHaveBeenCalled();
  },
);

it('admits one share and stays unavailable until the destination page exits', async () => {
  mockAccept.mockResolvedValueOnce(shareAction('first'));
  render();
  const receive = claimsProps().deliver;
  act(() => {
    expect(receive(pendingShare('share-1'))).toBe(true);
    expect(receive(pendingShare('share-2'))).toBe(false);
  });
  enterDestination();
  await act(async () => destination.select({ kind: 'draft', agentId: 'chosen-agent' }));
  expect(mockRouter.push).toHaveBeenCalledTimes(1);
  expect(createChatComposerHandoff).toHaveBeenCalledWith(
    expect.objectContaining({ draft: 'first' }),
  );
  expect(claimsProps().isReady).toBe(false);
  expect(claimsProps().deliver(pendingShare('share-2'))).toBe(false);
  mockPathname = '/';
  render();
  expect(claimsProps().isReady).toBe(true);
  expect(deliver(pendingShare('share-2'))).toBe(true);
});

it.each(['close', 'system back'])(
  'discards a share without importing on %s and restores delivery readiness',
  (exit) => {
    mockPathname = '/settings';
    render();
    deliver(pendingShare('share-cancel'));
    enterDestination();
    if (exit === 'close') {
      act(() => destination.cancel());
      expect(mockRouter.back).toHaveBeenCalledTimes(1);
    }

    mockPathname = '/settings';
    render();
    expect(mockAccept).not.toHaveBeenCalled();
    expect(mockDiscard).toHaveBeenCalledTimes(1);
    expect(mockDiscard).toHaveBeenCalledWith('share-cancel');
    expect(destination.isPending).toBe(false);
    expect(claimsProps().isReady).toBe(true);
    expect(createChatComposerHandoff).not.toHaveBeenCalled();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  },
);

it('pauses reclaim after accept failure until foreground/pending, including when covered by login', async () => {
  mockAccept.mockRejectedValueOnce(new Error('disk full'));
  render();
  deliver(pendingShare('share-fail'));
  enterDestination();

  await act(async () => destination.select({ kind: 'draft', agentId: 'chosen-agent' }));

  expect(mockToastShow).toHaveBeenCalledWith({ label: 'systemEntry.failed', variant: 'danger' });
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
  mockPathname = '/';
  render();
  expect(mockDiscard).not.toHaveBeenCalled();
  expect(destination.isPending).toBe(false);
  expect(claimsProps().isReady).toBe(false);

  act(() => appStateListeners.forEach((listener) => listener('active')));
  expect(claimsProps().isReady).toBe(true);

  mockAccept.mockRejectedValueOnce(new Error('disk full'));
  deliver(pendingShare('share-login-fail'));
  enterDestination();
  mockNeedsSignIn = true;
  mockPathname = '/login';
  render();
  await act(async () => destination.select({ kind: 'draft', agentId: 'chosen-agent' }));
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
  expect(destination.isPending).toBe(false);
  mockNeedsSignIn = false;
  enterDestination();
  mockPathname = '/';
  render();
  expect(claimsProps().isReady).toBe(false);
});

it('ignores a stale accept resolution if user already left and opened a newer share', async () => {
  let resolveFirst!: (action: SystemAction) => void;
  mockAccept.mockImplementationOnce(
    () =>
      new Promise<SystemAction>((resolve) => {
        resolveFirst = resolve;
      }),
  );
  render();
  deliver(pendingShare('share-a'));
  enterDestination();
  act(() => destination.select({ kind: 'draft', agentId: 'agent-a' }));

  mockPathname = '/';
  render();
  expect(mockDiscard).not.toHaveBeenCalled();
  expect(deliver(pendingShare('share-b'))).toBe(true);
  enterDestination();

  await act(async () => resolveFirst(shareAction('late a')));
  expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  expect(mockDiscard).not.toHaveBeenCalled();
  expect(destination.isPending).toBe(true);
});

it('declines delivery until root navigation is ready', () => {
  mockNavigation = undefined;
  render();
  expect(claimsProps().isReady).toBe(false);
  expect(deliver(pendingShare('share-waiting'))).toBe(false);
  expect(mockRouter.push).not.toHaveBeenCalled();
});
