import {
  type HapticCooldownBucket,
  type HapticIntent,
  type HapticPlan,
  type HapticPrimitive,
  type HapticsHardwareTier,
  type HapticTriggerOptions,
  resolveHapticPlan,
} from './policy';

export type HapticsTimerHandle = ReturnType<typeof setTimeout>;

export type HapticsSchedulerClock = {
  readonly now: () => number;
  readonly setTimeout: (callback: () => void, delayMs: number) => HapticsTimerHandle;
  readonly clearTimeout: (handle: HapticsTimerHandle) => void;
};

export type HapticScheduler = {
  schedule: (plan: HapticPlan) => boolean;
  cancel: () => void;
  hasPendingBeats: () => boolean;
};

export type HapticsController = {
  trigger: (intent: HapticIntent, options?: HapticTriggerOptions) => void;
  cancel: () => void;
  setEnabled: (enabled: boolean) => void;
  isEnabled: () => boolean;
  getHardwareTier: () => HapticsHardwareTier;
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
    schedule,
  };
}

/**
 * Platform-independent controller uniting user toggle state, hardware tier resolution,
 * intent policy lookup, and cancellable rhythm scheduling.
 */
export function createHapticsController(options: {
  emit: (primitive: HapticPrimitive) => void;
  resolveTier: () => HapticsHardwareTier;
  hasNativeNotificationPatterns: () => boolean;
  clock?: HapticsSchedulerClock;
}): HapticsController {
  const { clock, emit, hasNativeNotificationPatterns, resolveTier } = options;
  let enabled = true;

  const scheduler = createHapticScheduler({
    canEmit: () => enabled,
    clock,
    emit,
  });

  return {
    cancel: scheduler.cancel,
    getHardwareTier: resolveTier,
    hasPendingBeats: scheduler.hasPendingBeats,
    isEnabled: () => enabled,
    setEnabled: (next: boolean) => {
      enabled = next;
      if (!next) {
        scheduler.cancel();
      }
    },
    trigger: (intent: HapticIntent, triggerOptions?: HapticTriggerOptions) => {
      if (!enabled) {
        return;
      }
      const plan = resolveHapticPlan(intent, resolveTier(), {
        continuous: triggerOptions?.continuous,
        hasNativeNotificationPatterns: hasNativeNotificationPatterns(),
      });
      if (plan) {
        scheduler.schedule(plan);
      }
    },
  };
}
