/**
 * Press-level semantic haptic intents accepted by `Button`, `ButtonGroup`, and pressable controls.
 */
export type PressHapticIntent = 'selection' | 'light' | 'medium';

/**
 * Semantic haptic intents shared by CherryUI controls and product workflows.
 * Callers describe the interaction meaning rather than picking platform actuator styles.
 */
export type HapticIntent =
  | PressHapticIntent
  | 'threshold'
  | 'send'
  | 'complete'
  | 'attention'
  | 'success'
  | 'warning'
  | 'error';

/**
 * Classified device actuator tier:
 * - `'linear'`: iOS Taptic Engine or Android API 30+ linear resonant actuator.
 * - `'rotor'`: Basic Android eccentric rotating mass motor or conservative fallback on older clients.
 * - `'none'`: Web, non-mobile, or hardware without a vibrator.
 */
export type HapticsHardwareTier = 'linear' | 'rotor' | 'none';

/**
 * Platform-neutral atomic beat emitted by the policy and rhythm scheduler.
 * The native driver translates each primitive to iOS CoreHaptics/UIKit or Android HapticFeedbackConstants.
 */
export type HapticPrimitive =
  | 'selection'
  | 'tick'
  | 'light'
  | 'medium'
  | 'threshold'
  | 'complete-accent'
  | 'attention-rotor'
  | 'success'
  | 'warning'
  | 'error';

export type HapticCooldownBucket = 'tick' | 'tap' | 'complete' | 'alert';

export type HapticBeat = {
  readonly delayMs: number;
  readonly primitive: HapticPrimitive;
};

export type HapticPlan = {
  /** Ordered beats with relative delays from the start of the cue (`delayMs >= 0`). */
  readonly beats: readonly HapticBeat[];
  /** Minimum interval in ms before another cue in the same cooldown bucket may fire. */
  readonly cooldownMs: number;
  /** Isolates rapid ticks from taps, completions, and urgent alerts. */
  readonly bucket: HapticCooldownBucket;
  /** Whether firing this plan cancels any in-flight delayed beats from an earlier pattern. */
  readonly cancelsInFlight: boolean;
};

export type HapticTriggerOptions = {
  /**
   * Marks high-frequency continuous detents (slider scrubbing, streaming ticks, index scrubbing).
   * Suppressed on `'rotor'` motors and micro-throttled on `'linear'` actuators.
   */
  readonly continuous?: boolean;
};

export type HapticPlanOptions = HapticTriggerOptions & {
  /**
   * True when the platform natively plays tuned multi-beat notification waveforms
   * (iOS `UINotificationFeedbackGenerator`), false when notification constants are single-shot (Android).
   */
  readonly hasNativeNotificationPatterns?: boolean;
};

export type HapticsTimerHandle = ReturnType<typeof setTimeout>;

export type HapticsSchedulerClock = {
  readonly now: () => number;
  readonly setTimeout: (callback: () => void, delayMs: number) => HapticsTimerHandle;
  readonly clearTimeout: (handle: HapticsTimerHandle) => void;
};
