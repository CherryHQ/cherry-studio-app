import { createTabBarNavigationCoordinator } from '../bottom-tab-bar-navigation-coordinator';

describe('createTabBarNavigationCoordinator', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reconciles rejected navigations back to committed value and allows retrying the same tab', () => {
    const onReconcile = jest.fn();
    const coordinator = createTabBarNavigationCoordinator<'chat' | 'agents' | 'more'>('chat', {
      onReconcile,
      reconcileMs: 320,
    });
    const run = jest.fn();

    coordinator.scheduleNavigation('agents', run, { immediate: true, isTabSwitch: true });
    expect(run).toHaveBeenCalledTimes(1);
    expect(coordinator.getEffectiveValue()).toBe('agents');

    // Host rejects the switch so syncCommittedValue('agents') is never called.
    jest.advanceTimersByTime(320);
    expect(onReconcile).toHaveBeenCalledWith('chat');
    expect(coordinator.getEffectiveValue()).toBe('chat');

    // Tapping 'agents' again is treated as a fresh switch and dispatches again.
    coordinator.scheduleNavigation('agents', run, { immediate: true, isTabSwitch: true });
    expect(run).toHaveBeenCalledTimes(2);
    expect(coordinator.getEffectiveValue()).toBe('agents');

    coordinator.syncCommittedValue('agents');
    jest.advanceTimersByTime(500);
    expect(onReconcile).toHaveBeenCalledTimes(1);
    coordinator.cancel();
  });
});
