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

    // Repeating tap on the already-dispatched target within 320ms must preserve the rollback timer.
    jest.advanceTimersByTime(150);
    coordinator.scheduleNavigation('agents', run, { immediate: true, isTabSwitch: false });
    expect(run).toHaveBeenCalledTimes(1);

    // Rollback timer still fires at 320ms from initial dispatch.
    jest.advanceTimersByTime(170);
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

  it('terminates A -> B (dispatched) -> A transitions cleanly even when a late B commit arrives', () => {
    const onReconcile = jest.fn();
    const coordinator = createTabBarNavigationCoordinator<'chat' | 'agents' | 'more'>('chat', {
      onReconcile,
      reconcileMs: 320,
    });
    const runAgents = jest.fn();
    const runChat = jest.fn();

    // Step 1: A -> B dispatched, host has not committed yet.
    coordinator.scheduleNavigation('agents', runAgents, { immediate: true, isTabSwitch: true });
    expect(runAgents).toHaveBeenCalledTimes(1);

    // Step 2: Rapidly tap back to A ('chat') while currentValue is still 'chat'.
    jest.advanceTimersByTime(50);
    coordinator.scheduleNavigation('chat', runChat, { immediate: true, isTabSwitch: true });
    expect(runChat).toHaveBeenCalledTimes(1);
    expect(coordinator.getEffectiveValue()).toBe('chat');

    // Step 3: Late 'agents' commit arrives as superseded staleCommit.
    coordinator.syncCommittedValue('agents');
    expect(coordinator.isStaleCommit()).toBe(true);

    // Deterministically reconciles back to 'agents' / clears pending & superseded state after 320ms.
    jest.advanceTimersByTime(320);
    expect(onReconcile).toHaveBeenCalledWith('agents');
    expect(coordinator.isStaleCommit()).toBe(false);
    expect(coordinator.getEffectiveValue()).toBe('agents');
    coordinator.cancel();
  });

  it('defers rollback while a navigation transition is still pending and avoids bouncing on slow commits', () => {
    const onReconcile = jest.fn();
    const coordinator = createTabBarNavigationCoordinator<'chat' | 'agents' | 'more'>('chat', {
      onReconcile,
      reconcileMs: 320,
    });
    const run = jest.fn();

    coordinator.scheduleNavigation('agents', run, { immediate: true, isTabSwitch: true });
    coordinator.setTransitionPending(true);

    jest.advanceTimersByTime(500);
    expect(onReconcile).not.toHaveBeenCalled();
    expect(coordinator.getEffectiveValue()).toBe('agents');

    // Slow commit succeeds before transition finishes settling: no bounce-back.
    coordinator.syncCommittedValue('agents');
    coordinator.setTransitionPending(false);
    expect(onReconcile).not.toHaveBeenCalled();
    expect(coordinator.getEffectiveValue()).toBe('agents');

    // If the transition finishes after the timeout without committing, reconcile runs immediately.
    coordinator.scheduleNavigation('more', run, { immediate: true, isTabSwitch: true });
    coordinator.setTransitionPending(true);
    jest.advanceTimersByTime(400);
    expect(onReconcile).not.toHaveBeenCalled();

    coordinator.setTransitionPending(false);
    expect(onReconcile).toHaveBeenCalledTimes(1);
    expect(onReconcile).toHaveBeenCalledWith('agents');
    expect(coordinator.getEffectiveValue()).toBe('agents');
    coordinator.cancel();
  });

  it('does not reset an elapsed deferred rollback when the pending tab is tapped again', () => {
    const onReconcile = jest.fn();
    const coordinator = createTabBarNavigationCoordinator<'chat' | 'agents' | 'more'>('chat', {
      onReconcile,
      reconcileMs: 320,
    });
    const run = jest.fn();

    coordinator.scheduleNavigation('agents', run, { immediate: true, isTabSwitch: true });
    coordinator.setTransitionPending(true);
    jest.advanceTimersByTime(350);
    expect(onReconcile).not.toHaveBeenCalled();

    // Tapping the same pending tab after 320ms must keep the deferred rollback armed.
    coordinator.scheduleNavigation('agents', run, { immediate: true, isTabSwitch: false });
    coordinator.setTransitionPending(false);
    expect(onReconcile).toHaveBeenCalledTimes(1);
    expect(onReconcile).toHaveBeenCalledWith('chat');
    expect(coordinator.getEffectiveValue()).toBe('chat');
    coordinator.cancel();
  });

  it('clears superseded markers when a scrub ends without replacement navigation so late commits stay synced', () => {
    const onReconcile = jest.fn();
    const coordinator = createTabBarNavigationCoordinator<'chat' | 'agents' | 'more'>('chat', {
      onReconcile,
      reconcileMs: 320,
    });
    const runAgents = jest.fn();
    const runMore = jest.fn();

    // Tap Chat -> Agents, then scrub back to Chat (no replacement navigation dispatched).
    coordinator.scheduleNavigation('agents', runAgents, { immediate: true, isTabSwitch: true });
    coordinator.beginScrub();
    coordinator.endScrub(false);

    // Late commit of the in-flight Agents navigation must NOT be discarded as stale.
    coordinator.syncCommittedValue('agents');
    expect(coordinator.isStaleCommit()).toBe(false);
    expect(coordinator.getEffectiveValue()).toBe('agents');

    // When scrub DOES commit a replacement target, the superseded navigation stays stale.
    coordinator.scheduleNavigation('chat', runAgents, { immediate: true, isTabSwitch: true });
    coordinator.beginScrub();
    coordinator.endScrub(true);
    coordinator.scheduleNavigation('more', runMore, { immediate: true, isTabSwitch: true });

    coordinator.syncCommittedValue('chat');
    expect(coordinator.isStaleCommit()).toBe(true);
    expect(coordinator.getEffectiveValue()).toBe('more');
    coordinator.cancel();
  });

  it('tracks touch-preview release reconciliation, matching consumption, expiration, and clearing', () => {
    const coordinator = createTabBarNavigationCoordinator<'chat' | 'agents' | 'more'>('chat');
    const onExpire = jest.fn();

    coordinator.markTouchPreviewRelease(2, onExpire, 120);
    expect(coordinator.consumeTouchPreviewRelease(1)).toBe(false);
    expect(coordinator.consumeTouchPreviewRelease(2)).toBe(false);
    jest.advanceTimersByTime(200);
    expect(onExpire).not.toHaveBeenCalled();

    coordinator.markTouchPreviewRelease(2, onExpire, 120);
    expect(coordinator.consumeTouchPreviewRelease(2)).toBe(true);
    jest.advanceTimersByTime(200);
    expect(onExpire).not.toHaveBeenCalled();

    coordinator.markTouchPreviewRelease(2, onExpire, 120);
    jest.advanceTimersByTime(119);
    expect(onExpire).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledTimes(1);

    coordinator.markTouchPreviewRelease(2, onExpire, 120);
    coordinator.beginScrub();
    jest.advanceTimersByTime(200);
    expect(onExpire).toHaveBeenCalledTimes(1);

    coordinator.markTouchPreviewRelease(2, onExpire, 120);
    coordinator.cancel();
    jest.advanceTimersByTime(200);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });
});
