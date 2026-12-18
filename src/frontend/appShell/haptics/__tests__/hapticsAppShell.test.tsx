import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ConversationSnapshot } from '@/frontend/appShell/conversation';
import type { SidebarPresence } from '@/frontend/appShell/sidebar';

import { HapticsPreferenceObserver, useConversationHaptics } from '../index';

let mockHapticsEnabled = true;
let mockFocused = true;
const mockSetHapticsEnabled = jest.fn();
const mockCancelHaptics = jest.fn();
const mockHapticsComplete = jest.fn();
const mockHapticsAttention = jest.fn();
const mockHapticsError = jest.fn();
const appStateListeners = new Set<(state: AppStateStatus) => void>();

jest.mock('@/frontend/data/hooks', () => ({
  usePreference: (key: string) => {
    if (key !== 'ui.haptics.enabled') throw new Error(`Unexpected preference: ${key}`);
    return [mockHapticsEnabled, jest.fn()];
  },
}));

jest.mock('expo-router', () => ({
  useIsFocused: () => mockFocused,
}));

jest.mock('@cherrystudio/ui/haptics', () => ({
  cancelHaptics: () => mockCancelHaptics(),
  haptics: {
    attention: () => mockHapticsAttention(),
    complete: () => mockHapticsComplete(),
    error: () => mockHapticsError(),
  },
  setHapticsEnabled: (enabled: boolean) => mockSetHapticsEnabled(enabled),
}));

function setAppState(state: AppStateStatus) {
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: state });
  for (const listener of appStateListeners) listener(state);
}

function makeSnapshot(overrides: Partial<ConversationSnapshot> = {}): ConversationSnapshot {
  return {
    executions: [],
    freshness: { state: 'current' },
    interactions: [],
    liveMessages: [],
    title: 'Test',
    ...overrides,
  };
}

function ConversationProbe({
  scope,
  snapshot,
  sidebarPresence = 'closed',
}: {
  scope: string;
  snapshot: ConversationSnapshot;
  sidebarPresence?: SidebarPresence;
}) {
  useConversationHaptics(scope, snapshot, sidebarPresence);
  return null;
}

describe('appShell/haptics', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockHapticsEnabled = true;
    mockFocused = true;
    appStateListeners.clear();
    setAppState('active');
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      appStateListeners.add(listener);
      return { remove: () => appStateListeners.delete(listener) };
    });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  test('HapticsPreferenceObserver syncs ui.haptics.enabled and cancels on backgrounding', () => {
    act(() => {
      renderer = create(<HapticsPreferenceObserver />);
    });
    expect(mockSetHapticsEnabled).toHaveBeenLastCalledWith(true);

    mockHapticsEnabled = false;
    act(() => renderer!.update(<HapticsPreferenceObserver />));
    expect(mockSetHapticsEnabled).toHaveBeenLastCalledWith(false);

    act(() => setAppState('background'));
    expect(mockCancelHaptics).toHaveBeenCalledTimes(1);

    act(() => setAppState('active'));
    expect(mockCancelHaptics).toHaveBeenCalledTimes(1);
  });

  test('useConversationHaptics ignores historical mounts and fires on live foreground transitions', () => {
    // Historical failed/completed executions on initial mount must remain silent.
    act(() => {
      renderer = create(
        <ConversationProbe
          scope="session-1"
          snapshot={makeSnapshot({
            executions: [
              { id: 'old-1', state: 'completed' },
              { id: 'old-2', state: 'failed' },
              { id: 'run-1', state: 'running' },
            ],
          })}
        />,
      );
    });
    expect(mockHapticsComplete).not.toHaveBeenCalled();
    expect(mockHapticsAttention).not.toHaveBeenCalled();
    expect(mockHapticsError).not.toHaveBeenCalled();

    // Execution awaiting approval + pending interaction arriving together emits one attention cue.
    act(() =>
      renderer!.update(
        <ConversationProbe
          scope="session-1"
          snapshot={makeSnapshot({
            executions: [{ id: 'run-1', state: 'awaiting-approval' }],
            interactions: [
              {
                id: 'approval-1',
                input: { kind: 'inline', value: { kind: 'text', text: 'ok', complete: true } },
                kind: 'decision',
                state: 'pending',
                title: 'Run tool',
              },
            ],
          })}
        />,
      ),
    );
    expect(mockHapticsAttention).toHaveBeenCalledTimes(1);

    // Resumed and completed triggers complete double-pulse.
    act(() =>
      renderer!.update(
        <ConversationProbe
          scope="session-1"
          snapshot={makeSnapshot({
            executions: [{ id: 'run-1', state: 'completed' }],
          })}
        />,
      ),
    );
    expect(mockHapticsComplete).toHaveBeenCalledTimes(1);

    // New run failing triggers error cue.
    act(() =>
      renderer!.update(
        <ConversationProbe
          scope="session-1"
          snapshot={makeSnapshot({
            executions: [{ id: 'run-2', state: 'running' }],
          })}
        />,
      ),
    );
    act(() =>
      renderer!.update(
        <ConversationProbe
          scope="session-1"
          snapshot={makeSnapshot({
            executions: [{ id: 'run-2', state: 'failed' }],
          })}
        />,
      ),
    );
    expect(mockHapticsError).toHaveBeenCalledTimes(1);

    // Cancelled active run cancels any lingering multi-beat pattern.
    act(() =>
      renderer!.update(
        <ConversationProbe
          scope="session-1"
          snapshot={makeSnapshot({
            executions: [{ id: 'run-3', state: 'running' }],
          })}
        />,
      ),
    );
    act(() =>
      renderer!.update(
        <ConversationProbe
          scope="session-1"
          snapshot={makeSnapshot({
            executions: [{ id: 'run-3', state: 'cancelled' }],
          })}
        />,
      ),
    );
    expect(mockCancelHaptics).toHaveBeenCalledTimes(1);
  });

  test('leaves failures behind the drawer to notifications without replaying them on close', () => {
    const running = makeSnapshot({ executions: [{ id: 'run-1', state: 'running' }] });
    const failed = makeSnapshot({ executions: [{ id: 'run-1', state: 'failed' }] });
    const chat = (snapshot: ConversationSnapshot, sidebarPresence: SidebarPresence) => (
      <ConversationProbe scope="session-1" snapshot={snapshot} sidebarPresence={sidebarPresence} />
    );

    act(() => {
      renderer = create(chat(running, 'closed'));
    });
    act(() => renderer!.update(chat(running, 'open')));
    act(() => renderer!.update(chat(failed, 'open')));
    act(() => renderer!.update(chat(failed, 'closed')));
    expect(mockHapticsError).not.toHaveBeenCalled();

    act(() => renderer!.update(chat(running, 'persistent')));
    act(() => renderer!.update(chat(failed, 'persistent')));
    expect(mockHapticsError).toHaveBeenCalledTimes(1);
  });

  test('useConversationHaptics stays silent when backgrounded or unfocused', () => {
    act(() => {
      renderer = create(
        <ConversationProbe
          scope="session-2"
          snapshot={makeSnapshot({
            executions: [{ id: 'run-1', state: 'running' }],
          })}
        />,
      );
    });

    setAppState('background');
    act(() =>
      renderer!.update(
        <ConversationProbe
          scope="session-2"
          snapshot={makeSnapshot({
            executions: [{ id: 'run-1', state: 'completed' }],
          })}
        />,
      ),
    );
    expect(mockHapticsComplete).not.toHaveBeenCalled();

    setAppState('active');
    mockFocused = false;
    act(() =>
      renderer!.update(
        <ConversationProbe
          scope="session-2"
          snapshot={makeSnapshot({
            executions: [{ id: 'run-2', state: 'failed' }],
          })}
        />,
      ),
    );
    expect(mockHapticsError).not.toHaveBeenCalled();
  });
});
