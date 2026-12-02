import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatSourceProvider, useChatSource } from '../ChatSourceProvider';

let mockPathname = '/';
let mockParams: Record<string, string | undefined> = {};
let mockLocalViewMode: 'sessions' | 'agents' = 'sessions';
let mockConnections: { id: string; status: string }[] = [];
const mockReplace = jest.fn();
const mockSetParams = jest.fn((params: Record<string, string | undefined>) => {
  mockParams = { ...mockParams, ...params };
});
const mockSetLocalViewMode = jest.fn(async (mode: 'sessions' | 'agents') => {
  mockLocalViewMode = mode;
});
let snapshot: ReturnType<typeof useChatSource>;

jest.mock('expo-router', () => ({
  useGlobalSearchParams: () => mockParams,
  usePathname: () => mockPathname,
  useRouter: () => ({ replace: mockReplace, setParams: mockSetParams }),
}));
jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => [mockLocalViewMode, mockSetLocalViewMode] as const,
}));
jest.mock('@/frontend/hooks/useDesktopConnections', () => ({
  useDesktopConnections: () => ({ connections: mockConnections }),
}));

function Probe() {
  const current = useChatSource();
  useEffect(() => {
    snapshot = current;
  }, [current]);
  return null;
}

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
  });

  afterEach(() => act(() => renderer.unmount()));

  function render() {
    act(() => {
      renderer = create(
        <ChatSourceProvider>
          <Probe />
        </ChatSourceProvider>,
      );
    });
  }

  function rerender() {
    act(() =>
      renderer.update(
        <ChatSourceProvider>
          <Probe />
        </ChatSourceProvider>,
      ),
    );
  }

  test('keeps the covered local chat while a page fills the content region', () => {
    navigate('/', { sessionId: 's1' });
    render();
    expect(snapshot).toMatchObject({
      isChatFocused: true,
      localChat: { kind: 'session', sessionId: 's1' },
      source: 'local',
    });

    // Plugins carries the same parameter names; they must not replace the chat identity.
    navigate('/plugins', { sessionId: 'other' });
    rerender();
    expect(snapshot).toMatchObject({
      isChatFocused: false,
      localChat: { kind: 'session', sessionId: 's1' },
      source: 'local',
    });
  });

  test('keeps a desktop source while settings fill the content region', () => {
    navigate('/remote', { connectionId: 'pc', sessionId: 'r1' });
    render();
    navigate('/settings', {});
    rerender();

    expect(snapshot.source).toBe('remote');
    expect(snapshot.remoteTarget).toMatchObject({ connectionId: 'pc', sessionId: 'r1' });
    expect(snapshot.localChat).toBeUndefined();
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
    expect(snapshot.localChat).toBeUndefined();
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
});
