import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useCloudForegroundRefresh } from '../useCloud';

const mockRefresh = jest.fn().mockResolvedValue(undefined);

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({
    getState: jest.fn(),
    refresh: mockRefresh,
    subscribe: () => () => {},
  }),
}));

function Harness({ active }: { active: boolean }) {
  useCloudForegroundRefresh(active);
  return null;
}

describe('useCloudForegroundRefresh', () => {
  let previousState: typeof AppState.currentState;
  const listeners = new Set<(status: AppStateStatus) => void>();

  beforeEach(() => {
    jest.clearAllMocks();
    previousState = AppState.currentState;
    AppState.currentState = 'active';
    listeners.clear();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    });
  });

  afterEach(() => {
    AppState.currentState = previousState;
    jest.restoreAllMocks();
  });

  it('refreshes stale Cloud state when active in foreground and upon returning to active', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Harness active={false} />);
    });
    expect(mockRefresh).not.toHaveBeenCalled();

    act(() => renderer.update(<Harness active />));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefresh).toHaveBeenCalledWith('if-stale');

    act(() => listeners.forEach((listener) => listener('background')));
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    act(() => listeners.forEach((listener) => listener('active')));
    expect(mockRefresh).toHaveBeenCalledTimes(2);
    expect(mockRefresh).toHaveBeenLastCalledWith('if-stale');

    act(() => renderer.unmount());
    expect(listeners.size).toBe(0);
  });

  it('defers the initial refresh until the app transitions to active', () => {
    AppState.currentState = 'background';
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Harness active />);
    });
    expect(mockRefresh).not.toHaveBeenCalled();

    act(() => listeners.forEach((listener) => listener('active')));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefresh).toHaveBeenCalledWith('if-stale');

    act(() => renderer.unmount());
  });
});
