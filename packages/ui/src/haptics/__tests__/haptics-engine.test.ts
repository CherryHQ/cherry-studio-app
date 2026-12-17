import { createHapticsController } from '../controller';
import { resolveHapticPlan } from '../policy';
import { createHapticScheduler } from '../scheduler';
import type {
  HapticIntent,
  HapticPrimitive,
  HapticsHardwareTier,
  HapticsSchedulerClock,
  HapticsTimerHandle,
} from '../types';

type ScheduledTimer = {
  readonly id: number;
  readonly fireAt: number;
  readonly callback: () => void;
  cleared: boolean;
};

function createManualClock(initialTime = 1_000) {
  let currentTime = initialTime;
  let nextId = 1;
  const timers = new Map<number, ScheduledTimer>();

  const clock: HapticsSchedulerClock = {
    clearTimeout: (handle) => {
      const id = handle as unknown as number;
      const entry = timers.get(id);
      if (entry) {
        entry.cleared = true;
        timers.delete(id);
      }
    },
    now: () => currentTime,
    setTimeout: (callback, delayMs) => {
      const id = nextId++;
      timers.set(id, {
        callback,
        cleared: false,
        fireAt: currentTime + delayMs,
        id,
      });
      return id as unknown as HapticsTimerHandle;
    },
  };

  const advanceBy = (ms: number) => {
    const target = currentTime + ms;
    while (true) {
      let nextTimer: ScheduledTimer | undefined;
      for (const entry of timers.values()) {
        if (!entry.cleared && entry.fireAt <= target) {
          if (!nextTimer || entry.fireAt < nextTimer.fireAt || entry.id < nextTimer.id) {
            nextTimer = entry;
          }
        }
      }
      if (!nextTimer) {
        break;
      }
      currentTime = nextTimer.fireAt;
      timers.delete(nextTimer.id);
      nextTimer.callback();
    }
    currentTime = target;
  };

  return {
    advanceBy,
    clock,
    pendingCount: () => timers.size,
  };
}

describe('resolveHapticPlan', () => {
  const allIntents: HapticIntent[] = [
    'selection',
    'light',
    'medium',
    'threshold',
    'send',
    'complete',
    'attention',
    'success',
    'warning',
    'error',
  ];

  test('returns null for every semantic intent on none tier', () => {
    for (const intent of allIntents) {
      expect(resolveHapticPlan(intent, 'none')).toBeNull();
    }
  });

  test('plans full crisp ticks, thresholds, and multi-beat rhythms on linear actuators', () => {
    expect(resolveHapticPlan('selection', 'linear')).toEqual({
      beats: [{ delayMs: 0, primitive: 'selection' }],
      bucket: 'tick',
      cancelsInFlight: false,
      cooldownMs: 0,
    });
    expect(resolveHapticPlan('selection', 'linear', { continuous: true })?.cooldownMs).toBe(35);
    expect(resolveHapticPlan('threshold', 'linear')?.beats).toEqual([
      { delayMs: 0, primitive: 'threshold' },
    ]);
    expect(resolveHapticPlan('send', 'linear')).toMatchObject({
      beats: [{ delayMs: 0, primitive: 'light' }],
      cancelsInFlight: true,
    });
    expect(resolveHapticPlan('complete', 'linear')?.beats).toEqual([
      { delayMs: 0, primitive: 'light' },
      { delayMs: 75, primitive: 'complete-accent' },
    ]);
    expect(resolveHapticPlan('attention', 'linear')?.beats).toEqual([
      { delayMs: 0, primitive: 'tick' },
      { delayMs: 65, primitive: 'tick' },
      { delayMs: 130, primitive: 'medium' },
    ]);
    // iOS uses native Taptic Engine multi-pulse error notification; Android linear schedules 3 beats.
    expect(
      resolveHapticPlan('error', 'linear', { hasNativeNotificationPatterns: true })?.beats,
    ).toEqual([{ delayMs: 0, primitive: 'error' }]);
    expect(
      resolveHapticPlan('error', 'linear', { hasNativeNotificationPatterns: false })?.beats,
    ).toEqual([
      { delayMs: 0, primitive: 'light' },
      { delayMs: 55, primitive: 'light' },
      { delayMs: 110, primitive: 'attention-rotor' },
    ]);
  });

  test('suppresses ticks and continuous detents and collapses multi-beat patterns on rotor motors', () => {
    expect(resolveHapticPlan('selection', 'rotor')).toBeNull();
    expect(resolveHapticPlan('selection', 'rotor', { continuous: true })).toBeNull();
    expect(resolveHapticPlan('light', 'rotor', { continuous: true })).toBeNull();

    expect(resolveHapticPlan('light', 'rotor')).toMatchObject({
      beats: [{ delayMs: 0, primitive: 'light' }],
      cooldownMs: 120,
    });
    expect(resolveHapticPlan('complete', 'rotor')?.beats).toEqual([
      { delayMs: 0, primitive: 'complete-accent' },
    ]);
    expect(resolveHapticPlan('attention', 'rotor')?.beats).toEqual([
      { delayMs: 0, primitive: 'attention-rotor' },
    ]);
    expect(resolveHapticPlan('error', 'rotor')?.beats).toEqual([
      { delayMs: 0, primitive: 'error' },
    ]);
  });
});

describe('createHapticScheduler', () => {
  test('fires beat 0 synchronously and schedules delayed beats in order', () => {
    const manual = createManualClock();
    const emitted: { at: number; primitive: HapticPrimitive }[] = [];
    const scheduler = createHapticScheduler({
      clock: manual.clock,
      emit: (primitive) => emitted.push({ at: manual.clock.now(), primitive }),
    });

    const plan = resolveHapticPlan('attention', 'linear')!;
    expect(scheduler.schedule(plan)).toBe(true);
    expect(emitted).toEqual([{ at: 1_000, primitive: 'tick' }]);
    expect(scheduler.hasPendingBeats()).toBe(true);

    manual.advanceBy(64);
    expect(emitted).toHaveLength(1);

    manual.advanceBy(1);
    expect(emitted).toEqual([
      { at: 1_000, primitive: 'tick' },
      { at: 1_065, primitive: 'tick' },
    ]);

    manual.advanceBy(65);
    expect(emitted).toEqual([
      { at: 1_000, primitive: 'tick' },
      { at: 1_065, primitive: 'tick' },
      { at: 1_130, primitive: 'medium' },
    ]);
    expect(scheduler.hasPendingBeats()).toBe(false);
  });

  test('cancels pending multi-beat timers immediately on rapid stop', () => {
    const manual = createManualClock();
    const emitted: HapticPrimitive[] = [];
    const scheduler = createHapticScheduler({
      clock: manual.clock,
      emit: (primitive) => emitted.push(primitive),
    });

    scheduler.schedule(resolveHapticPlan('complete', 'linear')!);
    expect(emitted).toEqual(['light']);
    expect(manual.pendingCount()).toBe(1);

    manual.advanceBy(30);
    scheduler.cancel();
    expect(manual.pendingCount()).toBe(0);
    expect(scheduler.hasPendingBeats()).toBe(false);

    manual.advanceBy(200);
    expect(emitted).toEqual(['light']);
  });

  test('isolates cooldown buckets and lets urgent alerts interrupt an in-flight completion', () => {
    const manual = createManualClock();
    const emitted: HapticPrimitive[] = [];
    const scheduler = createHapticScheduler({
      clock: manual.clock,
      emit: (primitive) => emitted.push(primitive),
    });

    const continuousTick = resolveHapticPlan('selection', 'linear', { continuous: true })!;
    expect(scheduler.schedule(continuousTick)).toBe(true);
    manual.advanceBy(10);
    expect(scheduler.schedule(continuousTick)).toBe(false);

    // Send uses the tap bucket and fires immediately even while tick cooldown is active.
    expect(scheduler.schedule(resolveHapticPlan('send', 'linear')!)).toBe(true);
    expect(emitted).toEqual(['selection', 'light']);

    // Start a 2-beat complete pattern, then interrupt with error before beat 2 lands.
    expect(scheduler.schedule(resolveHapticPlan('complete', 'linear')!)).toBe(true);
    manual.advanceBy(20);
    expect(
      scheduler.schedule(
        resolveHapticPlan('error', 'linear', { hasNativeNotificationPatterns: true })!,
      ),
    ).toBe(true);
    manual.advanceBy(200);
    expect(emitted).toEqual(['selection', 'light', 'light', 'error']);
  });

  test('does not cancel an in-flight pattern when a duplicate trigger is skipped by cooldown', () => {
    const manual = createManualClock();
    const emitted: HapticPrimitive[] = [];
    const scheduler = createHapticScheduler({
      clock: manual.clock,
      emit: (primitive) => emitted.push(primitive),
    });

    const completePlan = resolveHapticPlan('complete', 'linear')!;
    expect(scheduler.schedule(completePlan)).toBe(true);
    manual.advanceBy(20);
    // Duplicate complete within 200ms cooldown is ignored without cancelling beat 2.
    expect(scheduler.schedule(completePlan)).toBe(false);

    manual.advanceBy(60);
    expect(emitted).toEqual(['light', 'complete-accent']);
  });
});

describe('createHapticsController', () => {
  test('silences all intents and cancels in-flight rhythms when disabled via toggle', () => {
    const manual = createManualClock();
    const emitted: HapticPrimitive[] = [];
    let tier: HapticsHardwareTier = 'linear';
    const controller = createHapticsController({
      clock: manual.clock,
      emit: (primitive) => emitted.push(primitive),
      hasNativeNotificationPatterns: () => false,
      resolveTier: () => tier,
    });

    expect(controller.isEnabled()).toBe(true);
    expect(controller.getHardwareTier()).toBe('linear');

    controller.trigger('attention');
    expect(emitted).toEqual(['tick']);
    expect(controller.hasPendingBeats()).toBe(true);

    // Turning off haptics cancels beats 2 and 3 immediately.
    controller.setEnabled(false);
    expect(controller.isEnabled()).toBe(false);
    expect(controller.hasPendingBeats()).toBe(false);

    manual.advanceBy(200);
    controller.trigger('send');
    controller.trigger('error');
    expect(emitted).toEqual(['tick']);

    // Re-enabling restores normal tier-aware triggering.
    tier = 'rotor';
    controller.setEnabled(true);
    controller.trigger('selection');
    controller.trigger('complete');
    manual.advanceBy(200);
    expect(emitted).toEqual(['tick', 'complete-accent']);
  });
});
