import type {
  HapticCooldownBucket,
  HapticPlan,
  HapticPrimitive,
  HapticsSchedulerClock,
  HapticsTimerHandle,
} from './types';

export type HapticScheduler = {
  schedule: (plan: HapticPlan) => boolean;
  cancel: () => void;
  reset: () => void;
  hasPendingBeats: () => boolean;
};

const defaultClock: HapticsSchedulerClock = {
  clearTimeout: (handle) => clearTimeout(handle),
  now: () => Date.now(),
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
};

/**
 * Pure rhythm scheduler with synchronous beat-0 dispatch, per-bucket cooldown gating,
 * and generation-token cancellation for multi-beat haptic patterns.
 */
export function createHapticScheduler(options: {
  emit: (primitive: HapticPrimitive) => void;
  canEmit?: () => boolean;
  clock?: HapticsSchedulerClock;
}): HapticScheduler {
  const { emit, canEmit = () => true, clock = defaultClock } = options;
  const pendingTimers = new Set<HapticsTimerHandle>();
  const lastFiredAt: Partial<Record<HapticCooldownBucket, number>> = {};
  let activeSequenceId = 0;

  const cancel = () => {
    activeSequenceId += 1;
    for (const handle of pendingTimers) {
      clock.clearTimeout(handle);
    }
    pendingTimers.clear();
  };

  const reset = () => {
    cancel();
    delete lastFiredAt.tick;
    delete lastFiredAt.tap;
    delete lastFiredAt.complete;
    delete lastFiredAt.alert;
  };

  const schedule = (plan: HapticPlan): boolean => {
    if (plan.beats.length === 0 || !canEmit()) {
      return false;
    }

    const timestamp = clock.now();
    const previous = lastFiredAt[plan.bucket];
    if (plan.cooldownMs > 0 && previous !== undefined && timestamp - previous < plan.cooldownMs) {
      return false;
    }

    lastFiredAt[plan.bucket] = timestamp;

    if (plan.cancelsInFlight) {
      cancel();
    }

    const sequenceId = activeSequenceId;

    for (const beat of plan.beats) {
      if (beat.delayMs <= 0) {
        if (sequenceId === activeSequenceId && canEmit()) {
          emit(beat.primitive);
        }
        continue;
      }

      const handle = clock.setTimeout(() => {
        pendingTimers.delete(handle);
        if (sequenceId !== activeSequenceId || !canEmit()) {
          return;
        }
        emit(beat.primitive);
      }, beat.delayMs);
      pendingTimers.add(handle);
    }

    return true;
  };

  return {
    cancel,
    hasPendingBeats: () => pendingTimers.size > 0,
    reset,
    schedule,
  };
}
