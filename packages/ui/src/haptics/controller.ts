import { resolveHapticPlan } from './policy';
import { createHapticScheduler } from './scheduler';
import type {
  HapticIntent,
  HapticPrimitive,
  HapticsHardwareTier,
  HapticsSchedulerClock,
  HapticTriggerOptions,
} from './types';

export type HapticsController = {
  trigger: (intent: HapticIntent, options?: HapticTriggerOptions) => void;
  cancel: () => void;
  setEnabled: (enabled: boolean) => void;
  isEnabled: () => boolean;
  getHardwareTier: () => HapticsHardwareTier;
  reset: () => void;
  hasPendingBeats: () => boolean;
};

/**
 * Platform-independent controller uniting user toggle state, hardware tier resolution,
 * intent policy lookup, and cancellable rhythm scheduling.
 */
export function createHapticsController(options: {
  emit: (primitive: HapticPrimitive) => void;
  resolveTier: () => HapticsHardwareTier;
  hasNativeNotificationPatterns: () => boolean;
  clock?: HapticsSchedulerClock;
  initialEnabled?: boolean;
}): HapticsController {
  const {
    clock,
    emit,
    hasNativeNotificationPatterns,
    initialEnabled = true,
    resolveTier,
  } = options;
  let enabled = initialEnabled;

  const scheduler = createHapticScheduler({
    canEmit: () => enabled,
    clock,
    emit,
  });

  const setEnabled = (next: boolean) => {
    enabled = next;
    if (!next) {
      scheduler.cancel();
    }
  };

  const trigger = (intent: HapticIntent, triggerOptions?: HapticTriggerOptions) => {
    if (!enabled) {
      return;
    }
    const tier = resolveTier();
    const plan = resolveHapticPlan(intent, tier, {
      continuous: triggerOptions?.continuous,
      hasNativeNotificationPatterns: hasNativeNotificationPatterns(),
    });
    if (!plan) {
      return;
    }
    scheduler.schedule(plan);
  };

  return {
    cancel: scheduler.cancel,
    getHardwareTier: resolveTier,
    hasPendingBeats: scheduler.hasPendingBeats,
    isEnabled: () => enabled,
    reset: () => {
      enabled = initialEnabled;
      scheduler.reset();
    },
    setEnabled,
    trigger,
  };
}
