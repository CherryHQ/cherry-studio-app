import { memo, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatSourceProvider, useChatSource, useLocalChat } from '../ChatSourceProvider';

let mockPathname = '/';
let mockParams: Record<string, string> = {};
let mockConnections: { id: string; status: string }[] = [];
const mockReplace = jest.fn();
const mockSetParams = jest.fn();
const mockRouter = { replace: mockReplace, setParams: mockSetParams };
const mockSetPreference = jest.fn();
const localTargets: ReturnType<typeof useLocalChat>[] = [];
const sourceRenders = jest.fn();
let snapshot: ReturnType<typeof useChatSource>;

jest.mock('expo-router', () => ({
  useGlobalSearchParams: () => mockParams,
  usePathname: () => mockPathname,
  useRouter: () => mockRouter,
}));
jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => ['sessions', mockSetPreference],
}));
jest.mock('@/frontend/hooks/useDesktopConnections', () => ({
  useDesktopConnections: () => ({ connections: mockConnections }),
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

function navigate(pathname: string, params: Record<string, string>) {
  mockPathname = pathname;
  mockParams = params;
}

describe('ChatSourceProvider', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    mockConnections = [];
    localTargets.length = 0;
    sourceRenders.mockClear();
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
        </ChatSourceProvider>,
      ),
    );
  }

  test('keeps the covered local chat while a page fills the content region', () => {
    navigate('/', { sessionId: 's1' });
    render();
    expect(snapshot).toMatchObject({
      isChatFocused: true,
      source: 'local',
    });

    expect(localTargets.at(-1)).toEqual({ kind: 'session', sessionId: 's1' });

    // Plugins carries the same parameter names; they must not replace the chat identity.
    navigate('/plugins', { sessionId: 'other' });
    rerender();
    expect(snapshot).toMatchObject({
      isChatFocused: false,
      source: 'local',
    });
    expect(localTargets.at(-1)).toEqual({ kind: 'session', sessionId: 's1' });
  });

  test('updates only local chat consumers when switching local sessions', () => {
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
    navigate('/remote', { connectionId: 'pc', sessionId: 'r1' });
    render();
    navigate('/settings', {});
    rerender();

    expect(snapshot.source).toBe('remote');
    expect(snapshot.remoteTarget).toMatchObject({ connectionId: 'pc', sessionId: 'r1' });
    expect(localTargets.at(-1)).toBeUndefined();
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
