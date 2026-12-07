import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { cacheService } from '@/frontend/data/CacheService';
import type { AgentTurnView } from '@/shared/contracts/agent';

import { useInterruptedSessionTracker } from '../useInterruptedSessionTracker';

const SESSION_ID = 'session-1';
const CACHE_KEY = 'chat.interrupted_session_id' as const;
const SETTLED_STATUSES = ['completed', 'failed', 'cancelled', 'interrupted'] as const;
const appStateListeners = new Set<(state: AppStateStatus) => void>();
const initialAppState = AppState.currentState;
let mockStatus: AgentTurnView['status'] | undefined;
let mockFocused: boolean;
let mockSidebarPresence: 'closed' | 'open' | 'persistent';
let renderer: ReactTestRenderer | undefined;

jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    const isFocused = mockFocused;
    useEffect(() => (isFocused ? effect() : undefined), [effect, isFocused]);
  },
}));

jest.mock('@/frontend/appShell/sidebar', () => ({ useSidebarPresence: () => mockSidebarPresence }));
jest.mock('@/frontend/hooks/agent', () => ({
  useAgentSessionStatus: () => ({ status: mockStatus }),
}));

function Probe({ isRouteCommitted }: { isRouteCommitted: boolean }) {
  useInterruptedSessionTracker(SESSION_ID, isRouteCommitted);
  return null;
}

function renderTracker(isRouteCommitted = true) {
  act(() => {
    const probe = <Probe isRouteCommitted={isRouteCommitted} />;
    if (renderer) renderer.update(probe);
    else renderer = create(probe);
  });
}

function changeAppState(state: AppStateStatus) {
  AppState.currentState = state;
  act(() => appStateListeners.forEach((listener) => listener(state)));
}

beforeEach(() => {
  mockStatus = undefined;
  mockFocused = true;
  mockSidebarPresence = 'closed';
  AppState.currentState = 'active';
  cacheService.setPersist(CACHE_KEY, null);
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    appStateListeners.add(listener);
    return { remove: () => appStateListeners.delete(listener) };
  });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  AppState.currentState = initialAppState;
  appStateListeners.clear();
  jest.restoreAllMocks();
});

test.each([undefined, ...SETTLED_STATUSES])(
  'does not persist an idle or settled turn (%s)',
  (status) => {
    mockStatus = status;
    const persist = jest.spyOn(cacheService, 'setPersist');

    renderTracker();

    expect(persist).not.toHaveBeenCalled();
    expect(cacheService.getPersist(CACHE_KEY)).toBeNull();
  },
);

test.each(['running', 'awaiting-approval', 'awaiting-input', 'cancelling'] as const)(
  'persists an active turn (%s) even while the drawer is open or the route is committing',
  (status) => {
    mockSidebarPresence = 'open';
    renderTracker(false);

    mockStatus = status;
    renderTracker(false);

    expect(cacheService.getPersist(CACHE_KEY)).toBe(SESSION_ID);
  },
);

test.each(SETTLED_STATUSES)('clears an active turn when it settles (%s) in view', (status) => {
  mockStatus = 'running';
  renderTracker();
  expect(cacheService.getPersist(CACHE_KEY)).toBe(SESSION_ID);

  mockStatus = status;
  renderTracker();

  expect(cacheService.getPersist(CACHE_KEY)).toBeNull();
});

test.each(['background', 'inactive'] as const)(
  'retains a turn that settles while %s until the app becomes active',
  (state) => {
    mockStatus = 'running';
    renderTracker();
    changeAppState(state);

    mockStatus = 'completed';
    renderTracker();

    expect(cacheService.getPersist(CACHE_KEY)).toBe(SESSION_ID);
    changeAppState('inactive');
    expect(cacheService.getPersist(CACHE_KEY)).toBe(SESSION_ID);
    changeAppState('active');
    expect(cacheService.getPersist(CACHE_KEY)).toBeNull();
  },
);

test('retains a hidden completion until the drawer closes and the route regains focus', () => {
  mockStatus = 'running';
  renderTracker();

  mockSidebarPresence = 'open';
  mockStatus = 'completed';
  renderTracker();
  changeAppState('active');
  expect(cacheService.getPersist(CACHE_KEY)).toBe(SESSION_ID);

  mockSidebarPresence = 'closed';
  mockFocused = false;
  renderTracker();
  changeAppState('active');
  expect(cacheService.getPersist(CACHE_KEY)).toBe(SESSION_ID);

  mockFocused = true;
  mockSidebarPresence = 'persistent';
  renderTracker();
  expect(cacheService.getPersist(CACHE_KEY)).toBeNull();
});

test('releases the foreground listener on blur and unmount', () => {
  AppState.currentState = 'background';
  cacheService.setPersist(CACHE_KEY, SESSION_ID);
  renderTracker();
  expect(appStateListeners.size).toBe(1);

  mockFocused = false;
  renderTracker();
  expect(appStateListeners.size).toBe(0);
  changeAppState('active');
  expect(cacheService.getPersist(CACHE_KEY)).toBe(SESSION_ID);

  mockFocused = true;
  renderTracker();
  expect(cacheService.getPersist(CACHE_KEY)).toBeNull();
  expect(appStateListeners.size).toBe(1);
  act(() => renderer?.unmount());
  renderer = undefined;
  expect(appStateListeners.size).toBe(0);
});

test('waits for the restored route to commit before clearing a settled turn', () => {
  cacheService.setPersist(CACHE_KEY, SESSION_ID);
  mockStatus = 'completed';
  renderTracker(false);

  changeAppState('active');
  expect(cacheService.getPersist(CACHE_KEY)).toBe(SESSION_ID);

  renderTracker();
  expect(cacheService.getPersist(CACHE_KEY)).toBeNull();
});

test('leaves another session’s recovery marker intact when viewing an idle chat', () => {
  cacheService.setPersist(CACHE_KEY, 'session-2');
  const persist = jest.spyOn(cacheService, 'setPersist');

  renderTracker();
  changeAppState('background');
  changeAppState('active');

  expect(persist).not.toHaveBeenCalled();
  expect(cacheService.getPersist(CACHE_KEY)).toBe('session-2');
});
