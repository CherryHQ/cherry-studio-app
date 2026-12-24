const RAPID_TAP_WINDOW_MS = 260;
const RAPID_TAP_COALESCE_MS = 96;
const DEFAULT_RECONCILE_MS = 320;
const TOUCH_TAP_DEDUP_WINDOW_MS = 120;

export type TabCommitSource = 'touch' | 'press';

export type ScheduleNavigationOptions = {
  immediate: boolean;
  isTabSwitch: boolean;
  skipCoalesce?: boolean;
};

export type TabBarNavigationCoordinatorOptions<TValue extends string> = {
  onReconcile?: (committedValue: TValue | undefined) => void;
  reconcileMs?: number;
};

/**
 * Coordinates optimistic tab indicator transitions against deferred parent `value` commits,
 * coalescing rapid taps and reconciling visual state if the host rejects a navigation request.
 */
export function createTabBarNavigationCoordinator<TValue extends string>(
  initialValue: TValue | undefined,
  coordinatorOptions: TabBarNavigationCoordinatorOptions<TValue> = {},
) {
  let currentValue: TValue | undefined = initialValue;
  let pendingTargetValue: TValue | undefined;
  let dispatchedTargetValue: TValue | undefined;
  const supersededValues = new Set<TValue>();
  let staleCommit = false;
  let lastTapTimestamp = 0;
  let lastAnimatedIndex = -1;
  let scrubActive = false;
  let pendingRaf: number | null = null;
  let pendingTimeout: ReturnType<typeof setTimeout> | null = null;
  let reconcileTimeout: ReturnType<typeof setTimeout> | null = null;
  let transitionPending = false;
  let deferredReconcileTarget: TValue | undefined;
  const recentCommits = new Map<TValue, { at: number; source: TabCommitSource }>();

  const reconcileMs = coordinatorOptions.reconcileMs ?? DEFAULT_RECONCILE_MS;
  let onReconcile = coordinatorOptions.onReconcile;

  const cancelScheduledDispatch = () => {
    if (pendingRaf !== null) {
      cancelAnimationFrame(pendingRaf);
      pendingRaf = null;
    }
    if (pendingTimeout !== null) {
      clearTimeout(pendingTimeout);
      pendingTimeout = null;
    }
  };

  const clearReconcile = () => {
    if (reconcileTimeout !== null) {
      clearTimeout(reconcileTimeout);
      reconcileTimeout = null;
    }
    deferredReconcileTarget = undefined;
  };

  const clearCommitDedup = () => {
    recentCommits.clear();
  };

  const cancel = () => {
    cancelScheduledDispatch();
    clearReconcile();
  };

  const runReconcile = (targetValue: TValue) => {
    if (
      pendingTargetValue === targetValue ||
      dispatchedTargetValue === targetValue ||
      supersededValues.size > 0
    ) {
      pendingTargetValue = undefined;
      dispatchedTargetValue = undefined;
      supersededValues.clear();
      staleCommit = false;
      onReconcile?.(currentValue);
    }
  };

  const scheduleReconcile = (targetValue: TValue) => {
    clearReconcile();
    reconcileTimeout = setTimeout(() => {
      reconcileTimeout = null;
      if (transitionPending) {
        deferredReconcileTarget = targetValue;
        return;
      }
      runReconcile(targetValue);
    }, reconcileMs);
  };

  return {
    beginScrub: () => {
      cancel();
      clearCommitDedup();
      if (dispatchedTargetValue !== undefined) {
        supersededValues.add(dispatchedTargetValue);
      }
      pendingTargetValue = undefined;
      staleCommit = false;
      scrubActive = true;
    },
    cancel,
    clearCommitDedup,
    consumeOppositeCommitSource: (value: TValue, source: TabCommitSource) => {
      const entry = recentCommits.get(value);
      if (!entry) return false;
      if (Date.now() - entry.at > TOUCH_TAP_DEDUP_WINDOW_MS) {
        recentCommits.delete(value);
        return false;
      }
      if (entry.source !== source) {
        recentCommits.delete(value);
        return true;
      }
      return false;
    },
    getEffectiveValue: () => pendingTargetValue ?? currentValue,
    getLastAnimatedIndex: () => lastAnimatedIndex,
    getValue: () => currentValue,
    isScrubActive: () => scrubActive,
    isStaleCommit: () => staleCommit,
    recordCommitSource: (value: TValue, source: TabCommitSource) => {
      const now = Date.now();
      for (const [key, entry] of recentCommits) {
        if (now - entry.at > TOUCH_TAP_DEDUP_WINDOW_MS) {
          recentCommits.delete(key);
        }
      }
      recentCommits.set(value, { at: now, source });
    },
    scheduleNavigation: (
      nextValue: TValue,
      run: () => void,
      options: ScheduleNavigationOptions,
    ) => {
      const dispatch = () => {
        dispatchedTargetValue = nextValue;
        run();
        if (nextValue === currentValue && supersededValues.size === 0) {
          pendingTargetValue = undefined;
          dispatchedTargetValue = undefined;
          return;
        }
        scheduleReconcile(nextValue);
      };

      if (!options.isTabSwitch) {
        if (pendingTargetValue === undefined) {
          cancelScheduledDispatch();
          run();
        } else if (pendingTargetValue === nextValue && dispatchedTargetValue !== nextValue) {
          cancelScheduledDispatch();
          dispatch();
        } else if (pendingTargetValue === nextValue && dispatchedTargetValue === nextValue) {
          // Preserve or ensure active rollback timing if the host rejects repeat taps on the pending tab.
          if (reconcileTimeout === null && deferredReconcileTarget === undefined) {
            scheduleReconcile(nextValue);
          }
        }
        return;
      }

      const hadPendingNavigation = pendingRaf !== null || pendingTimeout !== null;
      cancel();

      const now = Date.now();
      const hasInFlightDispatch =
        dispatchedTargetValue !== undefined && dispatchedTargetValue !== currentValue;
      const isRapidBurst =
        !options.skipCoalesce &&
        (hasInFlightDispatch ||
          hadPendingNavigation ||
          (lastTapTimestamp > 0 && now - lastTapTimestamp < RAPID_TAP_WINDOW_MS));
      lastTapTimestamp = now;

      if (dispatchedTargetValue !== undefined && dispatchedTargetValue !== nextValue) {
        supersededValues.add(dispatchedTargetValue);
      }
      supersededValues.delete(nextValue);

      if (
        nextValue === currentValue &&
        dispatchedTargetValue === undefined &&
        supersededValues.size === 0
      ) {
        pendingTargetValue = undefined;
        staleCommit = false;
        return;
      }

      pendingTargetValue = nextValue;
      staleCommit = false;

      if (options.immediate) {
        dispatch();
        return;
      }

      if (!isRapidBurst) {
        pendingRaf = requestAnimationFrame(() => {
          pendingRaf = null;
          dispatch();
        });
        return;
      }

      pendingTimeout = setTimeout(() => {
        pendingTimeout = null;
        dispatch();
      }, RAPID_TAP_COALESCE_MS);
    },
    setLastAnimatedIndex: (index: number) => {
      lastAnimatedIndex = index;
    },
    setOnReconcile: (listener: ((committedValue: TValue | undefined) => void) | undefined) => {
      onReconcile = listener;
    },
    endScrub: (willNavigate = false) => {
      scrubActive = false;
      if (!willNavigate && pendingTargetValue === undefined) {
        supersededValues.clear();
        staleCommit = false;
      }
    },
    setTransitionPending: (pending: boolean) => {
      transitionPending = pending;
      if (!pending && deferredReconcileTarget !== undefined) {
        const targetValue = deferredReconcileTarget;
        deferredReconcileTarget = undefined;
        runReconcile(targetValue);
      }
    },
    syncCommittedValue: (nextValue: TValue | undefined) => {
      currentValue = nextValue;
      if (nextValue !== undefined && supersededValues.has(nextValue)) {
        supersededValues.delete(nextValue);
        if (dispatchedTargetValue === nextValue) {
          dispatchedTargetValue = undefined;
        }
        staleCommit = true;
        if (
          pendingTargetValue !== undefined &&
          reconcileTimeout === null &&
          deferredReconcileTarget === undefined
        ) {
          scheduleReconcile(pendingTargetValue);
        }
        return;
      }

      clearReconcile();
      staleCommit = false;
      if (pendingTargetValue === undefined) {
        if (dispatchedTargetValue === nextValue) {
          dispatchedTargetValue = undefined;
        }
        supersededValues.clear();
        return;
      }

      if (nextValue === pendingTargetValue) {
        pendingTargetValue = undefined;
        if (dispatchedTargetValue === nextValue) {
          dispatchedTargetValue = undefined;
        }
        supersededValues.clear();
        return;
      }

      cancel();
      pendingTargetValue = undefined;
      dispatchedTargetValue = undefined;
      supersededValues.clear();
    },
  };
}
