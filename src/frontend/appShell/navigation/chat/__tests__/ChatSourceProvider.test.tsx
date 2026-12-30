import { memo, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  ChatSourceProvider,
  useChatSource,
  useIsChatFocused,
  useLocalChat,
} from '../ChatSourceProvider';

let mockPathname = '/';
let mockParams: Record<string, string | undefined> = {};
let mockLocalViewMode: 'sessions' | 'agents' = 'sessions';
let mockConnections: { id: string; status: string }[] = [];
let mockConnectionsLoading = false;
let mockConnectionsError: unknown = undefined;
const mockReplace = jest.fn();
const mockSetParams = jest.fn((params: Record<string, string | undefined>) => {
  mockParams = { ...mockParams, ...params };
});
const mockSetLocalViewMode = jest.fn(async (mode: 'sessions' | 'agents') => {
  mockLocalViewMode = mode;
});
const mockRouter = { replace: mockReplace, setParams: mockSetParams };
const localTargets: ReturnType<typeof useLocalChat>[] = [];
const sourceRenders = jest.fn();
const focusRenders = jest.fn();
let snapshot: ReturnType<typeof useChatSource>;

jest.mock('expo-router', () => ({
  useGlobalSearchParams: () => mockParams,
  usePathname: () => mockPathname,
  useRouter: () => mockRouter,
}));
jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => [mockLocalViewMode, mockSetLocalViewMode] as const,
}));
jest.mock('@/frontend/hooks/useDesktopConnections', () => ({
  useDesktopConnections: () => ({
    connections: mockConnections,
    error: mockConnectionsError,
    isLoading: mockConnectionsLoading,
  }),
}));

const Probe = memo(function Probe() {
  sourceRenders();
  const current = useChatSource();
  useEffect(() => {
    snapshot = current;
  }, [current]);
  return null;
});

const LocalChatProbe = memo(function LocalChatProbe() {
  localTargets.push(useLocalChat());
  return null;
});

const ChatFocusProbe = memo(function ChatFocusProbe() {
  focusRenders(useIsChatFocused());
  return null;
});

function navigate(pathname: string, params: Record<string, string>) {
  mockPathname = pathname;
  mockParams = params;
}

describe('ChatSourceProvider', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPathname = '/';
    mockParams = {};
    mockLocalViewMode = 'sessions';
    mockConnections = [];
    mockConnectionsLoading = false;
    mockConnectionsError = undefined;
    localTargets.length = 0;
    sourceRenders.mockClear();
    focusRenders.mockClear();
    mockReplace.mockClear();
    mockSetParams.mockClear();
  });

  afterEach(() => act(() => renderer.unmount()));

  function render() {
    act(() => {
      renderer = create(
        <ChatSourceProvider>
          <Probe />
          <LocalChatProbe />
          <ChatFocusProbe />
        </ChatSourceProvider>,
      );
    });
  }

  function rerender() {
    act(() =>
      renderer.update(
        <ChatSourceProvider>
          <Probe />
          <LocalChatProbe />
          <ChatFocusProbe />
        </ChatSourceProvider>,
      ),
    );
  }

  test('keeps the covered local chat while a page fills the content region', () => {
    navigate('/', { sessionId: 's1' });
    render();
    expect(snapshot.source).toBe('local');

    expect(localTargets.at(-1)).toEqual({ kind: 'session', sessionId: 's1' });

    // Plugins carries the same parameter names; they must not replace the chat identity.
    navigate('/plugins', { sessionId: 'other' });
    rerender();
    navigate('/', { sessionId: 's1' });
    rerender();
    expect(focusRenders.mock.calls).toEqual([[true], [false], [true]]);
    expect(sourceRenders).toHaveBeenCalledTimes(1);
    expect(localTargets).toEqual([{ kind: 'session', sessionId: 's1' }]);
  });

  test('preserves the local target for equal params and updates it for a different message', () => {
    navigate('/', { sessionId: 's1', messageId: 'm1' });
    render();
    navigate('/', { sessionId: 's1', messageId: 'm1' });
    rerender();
    expect(localTargets).toHaveLength(1);

    navigate('/', { sessionId: 's1', messageId: 'm2' });
    rerender();
    expect(localTargets.at(-1)).toMatchObject({ sessionId: 's1', messageId: 'm2' });
    expect(localTargets).toHaveLength(2);
  });

  test('updates only local chat consumers when switching local sessions', () => {
    mockConnections = [{ id: 'pc', status: 'paired' }];
    navigate('/', { sessionId: 's1' });
    render();
    const initial = snapshot;

    navigate('/', { sessionId: 's2' });
    rerender();

    expect(sourceRenders).toHaveBeenCalledTimes(1);
    expect(snapshot).toBe(initial);
    expect(localTargets).toEqual([
      { kind: 'session', sessionId: 's1' },
      { kind: 'session', sessionId: 's2' },
    ]);

    act(() => initial.selectDevice('pc'));
    navigate('/remote', { connectionId: 'pc' });
    rerender();
    act(() => snapshot.selectDevice());
    expect(mockReplace).toHaveBeenLastCalledWith({
      pathname: '/',
      params: expect.objectContaining({ sessionId: 's2' }),
    });
  });

  test('keeps a desktop source while settings fill the content region', () => {
    mockConnections = [{ id: 'pc', status: 'paired' }];
    navigate('/remote', { connectionId: 'pc', sessionId: 'r1' });
    render();
    navigate('/settings', {});
    rerender();

    expect(snapshot.source).toBe('remote');
    expect(snapshot.remoteTarget).toMatchObject({ connectionId: 'pc', sessionId: 'r1' });
    expect(localTargets.at(-1)).toBeUndefined();
  });

  test('keeps a team source while settings fill the content region', () => {
    navigate('/team', { bindingId: 'ent-1', agentId: 'a1', sessionId: 't1' });
    render();
    navigate('/settings', {});
    rerender();

    expect(snapshot.source).toBe('team');
    expect(snapshot.teamTarget).toMatchObject({
      bindingId: 'ent-1',
      agentId: 'a1',
      sessionId: 't1',
    });
    expect(localTargets.at(-1)).toBeUndefined();
  });

  test('clears the prior session when opening an agent draft on the team route', () => {
    navigate('/team', { bindingId: 'ent-1', sessionId: 't1' });
    render();
    expect(snapshot.teamTarget.sessionId).toBe('t1');

    act(() => snapshot.openTeam({ bindingId: 'ent-1', agentId: 'a1' }));
    rerender();

    expect(snapshot.teamTarget).toEqual({
      bindingId: 'ent-1',
      agentId: 'a1',
      sessionId: undefined,
    });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test('shares ui.sidebar.recent_view_mode across local and team while keeping remoteViewMode separate', async () => {
    navigate('/', {});
    render();
    expect(snapshot.viewMode).toBe('sessions');

    await act(async () => {
      await snapshot.setViewMode('agents');
    });
    expect(mockSetLocalViewMode).toHaveBeenCalledWith('agents');

    rerender();
    expect(snapshot.viewMode).toBe('agents');

    navigate('/team', { bindingId: 'ent-1', agentId: 'a1' });
    rerender();
    expect(snapshot.viewMode).toBe('agents');

    mockConnections = [{ id: 'pc', status: 'paired' }];
    navigate('/remote', { connectionId: 'pc', sessionId: 'r1' });
    rerender();
    expect(snapshot.remoteViewMode).toBe('agents');
    await act(async () => {
      await snapshot.setViewMode('sessions');
    });
    expect(snapshot.remoteViewMode).toBe('sessions');
    expect(mockLocalViewMode).toBe('agents');
  });

  test('restores the most recent phone source when leaving remote via selectDevice()', () => {
    mockConnections = [{ id: 'pc', status: 'paired' }];
    navigate('/team', { bindingId: 'ent-1', sessionId: 't1' });
    render();

    act(() => snapshot.selectDevice());
    expect(mockReplace).not.toHaveBeenCalled();

    act(() => snapshot.selectDevice('pc'));
    expect(mockReplace).toHaveBeenLastCalledWith({
      pathname: '/remote',
      params: { connectionId: 'pc' },
    });

    navigate('/remote', { connectionId: 'pc', sessionId: 'r1' });
    rerender();

    act(() => snapshot.selectDevice());
    expect(mockReplace).toHaveBeenLastCalledWith({
      pathname: '/team',
      params: { bindingId: 'ent-1', agentId: undefined, sessionId: 't1' },
    });

    act(() => snapshot.openLocal({ kind: 'session', sessionId: 'l1' }));
    expect(mockReplace).toHaveBeenLastCalledWith({ pathname: '/', params: { sessionId: 'l1' } });
    navigate('/', { sessionId: 'l1' });
    rerender();

    navigate('/remote', { connectionId: 'pc', sessionId: 'r1' });
    rerender();
    act(() => snapshot.selectDevice());
    expect(mockReplace).toHaveBeenLastCalledWith({ pathname: '/', params: { sessionId: 'l1' } });
  });

  test('replaces the /remote route cleanly without calling router.setParams when switching desktops', () => {
    mockConnections = [
      { id: 'pc1', status: 'paired' },
      { id: 'pc2', status: 'paired' },
    ];
    navigate('/remote', { connectionId: 'pc1', sessionId: 'r1' });
    render();
    act(() => snapshot.selectDevice('pc2'));

    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/remote',
      params: { connectionId: 'pc2' },
    });
    expect(mockSetParams).not.toHaveBeenCalled();
  });

  test('replaces the /remote route with the first paired desktop when no connectionId is set', () => {
    mockConnections = [{ id: 'pc1', status: 'paired' }];
    navigate('/remote', {});
    render();

    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/remote',
      params: { connectionId: 'pc1' },
    });
    expect(mockSetParams).not.toHaveBeenCalled();
  });

  test('falls back to another paired desktop when the active remote desktop is removed', () => {
    mockConnections = [
      { id: 'pc1', status: 'paired' },
      { id: 'pc2', status: 'paired' },
    ];
    navigate('/remote', { connectionId: 'pc1', sessionId: 'r1' });
    render();
    mockReplace.mockClear();

    mockConnections = [{ id: 'pc2', status: 'paired' }];
    rerender();

    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/remote',
      params: { connectionId: 'pc2' },
    });
  });

  test('switches back to local chat and navigates to / when the last paired desktop is removed', () => {
    mockConnections = [{ id: 'pc1', status: 'paired' }];
    navigate('/', { sessionId: 'local-1' });
    render();
    act(() => snapshot.selectDevice('pc1'));
    navigate('/remote', { connectionId: 'pc1', sessionId: 'r1' });
    rerender();
    mockReplace.mockClear();

    mockConnections = [];
    rerender();

    expect(snapshot.source).toBe('local');
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/',
      params: expect.objectContaining({ sessionId: 'local-1' }),
    });
  });

  test('waits until returning from settings to navigate away when removing the last desktop', () => {
    mockConnections = [{ id: 'pc1', status: 'paired' }];
    navigate('/remote', { connectionId: 'pc1', sessionId: 'r1' });
    render();
    navigate('/settings/device-connections/pc1', {});
    rerender();
    mockReplace.mockClear();

    mockConnections = [];
    rerender();

    expect(snapshot.source).toBe('local');
    expect(mockReplace).not.toHaveBeenCalled();

    navigate('/remote', { connectionId: 'pc1', sessionId: 'r1' });
    rerender();
    expect(mockReplace).toHaveBeenCalledWith('/');
  });

  test('does not redirect away from /remote while desktop connections are still loading', () => {
    mockConnections = [];
    mockConnectionsLoading = true;
    navigate('/remote', { connectionId: 'pc1', sessionId: 'r1' });
    render();

    expect(snapshot.source).toBe('remote');
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test('openRemote preserves the previous local session and navigates to the desktop agent', () => {
    mockConnections = [{ id: 'pc1', status: 'paired' }];
    navigate('/', { sessionId: 'local-1' });
    render();

    act(() => snapshot.openRemote({ connectionId: 'pc1', agentId: 'desktop-agent-1' }));
    expect(mockReplace).toHaveBeenLastCalledWith({
      pathname: '/remote',
      params: expect.objectContaining({ connectionId: 'pc1', agentId: 'desktop-agent-1' }),
    });

    navigate('/remote', { connectionId: 'pc1', agentId: 'desktop-agent-1' });
    rerender();
    act(() => snapshot.selectDevice());
    expect(mockReplace).toHaveBeenLastCalledWith({
      pathname: '/',
      params: expect.objectContaining({ sessionId: 'local-1' }),
    });
  });

  test('openRemote from team preserves team as the phone return target on selectDevice()', () => {
    mockConnections = [{ id: 'pc1', status: 'paired' }];
    navigate('/team', { bindingId: 'ent-1', sessionId: 'team-1' });
    render();

    act(() => snapshot.openRemote({ connectionId: 'pc1', agentId: 'desktop-agent-1' }));
    navigate('/remote', { connectionId: 'pc1', agentId: 'desktop-agent-1' });
    rerender();

    act(() => snapshot.selectDevice());
    expect(mockReplace).toHaveBeenLastCalledWith({
      pathname: '/team',
      params: { bindingId: 'ent-1', agentId: undefined, sessionId: 'team-1' },
    });
  });
});
