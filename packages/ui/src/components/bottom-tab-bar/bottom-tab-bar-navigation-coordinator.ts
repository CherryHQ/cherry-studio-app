const RAPID_TAP_WINDOW_MS = 260;
const RAPID_TAP_COALESCE_MS = 96;
const DEFAULT_RECONCILE_MS = 320;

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

  const reconcileMs = coordinatorOptions.reconcileMs ?? DEFAULT_RECONCILE_MS;
  let onReconcile = coordinatorOptions.onReconcile;

  const clearReconcile = () => {
    if (reconcileTimeout !== null) {
      clearTimeout(reconcileTimeout);
      reconcileTimeout = null;
    }
  };

  const cancel = () => {
    if (pendingRaf !== null) {
      cancelAnimationFrame(pendingRaf);
      pendingRaf = null;
    }
    if (pendingTimeout !== null) {
      clearTimeout(pendingTimeout);
      pendingTimeout = null;
    }
    clearReconcile();
  };

  return {
    beginScrub: () => {
      cancel();
      if (dispatchedTargetValue !== undefined) {
        supersededValues.add(dispatchedTargetValue);
      }
      pendingTargetValue = undefined;
      staleCommit = false;
      scrubActive = true;
    },
    cancel,
    getEffectiveValue: () => pendingTargetValue ?? currentValue,
    getLastAnimatedIndex: () => lastAnimatedIndex,
    getValue: () => currentValue,
    isScrubActive: () => scrubActive,
    isStaleCommit: () => staleCommit,
    scheduleNavigation: (
      nextValue: TValue,
      run: () => void,
      options: ScheduleNavigationOptions,
    ) => {
      const hadPendingNavigation = pendingRaf !== null || pendingTimeout !== null;
      cancel();

      const dispatch = () => {
        dispatchedTargetValue = nextValue;
        run();
        if (nextValue === currentValue && supersededValues.size === 0) {
          pendingTargetValue = undefined;
          dispatchedTargetValue = undefined;
          return;
        }
        if (nextValue !== currentValue) {
          reconcileTimeout = setTimeout(() => {
            reconcileTimeout = null;
            if (dispatchedTargetValue === nextValue && currentValue !== nextValue) {
              pendingTargetValue = undefined;
              dispatchedTargetValue = undefined;
              supersededValues.clear();
              staleCommit = false;
              onReconcile?.(currentValue);
            }
          }, reconcileMs);
        }
      };

      if (!options.isTabSwitch) {
        if (pendingTargetValue === undefined) {
          run();
        } else if (pendingTargetValue === nextValue && dispatchedTargetValue !== nextValue) {
          dispatch();
        }
        return;
      }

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
    setScrubActive: (active: boolean) => {
      scrubActive = active;
    },
    syncCommittedValue: (nextValue: TValue | undefined) => {
      currentValue = nextValue;
      if (nextValue !== undefined && supersededValues.has(nextValue)) {
        supersededValues.delete(nextValue);
        if (dispatchedTargetValue === nextValue) {
          dispatchedTargetValue = undefined;
        }
        staleCommit = true;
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
