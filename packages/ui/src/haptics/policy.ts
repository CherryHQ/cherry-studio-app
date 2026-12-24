/**
 * Press-level semantic haptic intents accepted by `Button`, `ButtonGroup`, and pressable controls.
 */
export type PressHapticIntent = 'selection' | 'light' | 'medium';

/**
 * Semantic haptic intents shared by CherryUI controls and product workflows.
 * Callers describe interaction meaning rather than platform actuator styles.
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
 * The platform driver translates each primitive to iOS UIKit or Android HapticFeedbackConstants.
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
  /** Ordered beats with relative delays from cue start (`delayMs >= 0`). */
  readonly beats: readonly HapticBeat[];
  /** Minimum interval in ms before another cue in the same bucket may fire. */
  readonly cooldownMs: number;
  /** Isolates rapid ticks from taps, completions, and urgent alerts. */
  readonly bucket: HapticCooldownBucket;
  /** Whether firing this plan cancels in-flight delayed beats from an earlier pattern. */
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

const CONTINUOUS_SELECTION_COOLDOWN_MS = 35;
const CONTINUOUS_LIGHT_COOLDOWN_MS = 45;
const LINEAR_THRESHOLD_COOLDOWN_MS = 80;
const LINEAR_SEND_COOLDOWN_MS = 40;
const LINEAR_COMPLETE_COOLDOWN_MS = 200;
const LINEAR_ATTENTION_COOLDOWN_MS = 250;

const ROTOR_TAP_COOLDOWN_MS = 120;
const ROTOR_THRESHOLD_COOLDOWN_MS = 150;
const ROTOR_OUTCOME_COOLDOWN_MS = 200;
const ROTOR_COMPLETE_COOLDOWN_MS = 250;
const ROTOR_ATTENTION_COOLDOWN_MS = 300;

function singleBeat(
  primitive: HapticPrimitive,
  bucket: HapticCooldownBucket,
  cooldownMs: number,
  cancelsInFlight = false,
): HapticPlan {
  return {
    beats: [{ delayMs: 0, primitive }],
    bucket,
    cancelsInFlight,
    cooldownMs,
  };
}

/**
 * Pure policy mapping a semantic haptic intent and device actuator tier to an
 * executable beat plan, or `null` when the intent should stay silent on that hardware.
 */
export function resolveHapticPlan(
  intent: HapticIntent,
  tier: HapticsHardwareTier,
  options?: HapticPlanOptions,
): HapticPlan | null {
  if (tier === 'none') {
    return null;
  }

  const continuous = options?.continuous === true;
  if (tier === 'rotor') {
    return resolveRotorPlan(intent, continuous);
  }

  return resolveLinearPlan(intent, continuous, options?.hasNativeNotificationPatterns === true);
}

function resolveLinearPlan(
  intent: HapticIntent,
  continuous: boolean,
  hasNativeNotificationPatterns: boolean,
): HapticPlan {
  switch (intent) {
    case 'selection':
      return singleBeat('selection', 'tick', continuous ? CONTINUOUS_SELECTION_COOLDOWN_MS : 0);
    case 'light':
      return singleBeat('light', 'tap', continuous ? CONTINUOUS_LIGHT_COOLDOWN_MS : 0);
    case 'medium':
      return singleBeat('medium', 'tap', 0);
    case 'threshold':
      return singleBeat('threshold', 'tap', LINEAR_THRESHOLD_COOLDOWN_MS);
    case 'send':
      return singleBeat('light', 'tap', LINEAR_SEND_COOLDOWN_MS, true);
    case 'complete':
      return {
        beats: [
          { delayMs: 0, primitive: 'light' },
          { delayMs: 75, primitive: 'complete-accent' },
        ],
        bucket: 'complete',
        cancelsInFlight: true,
        cooldownMs: LINEAR_COMPLETE_COOLDOWN_MS,
      };
    case 'attention':
      return {
        beats: [
          { delayMs: 0, primitive: 'tick' },
          { delayMs: 65, primitive: 'tick' },
          { delayMs: 130, primitive: 'medium' },
        ],
        bucket: 'alert',
        cancelsInFlight: true,
        cooldownMs: LINEAR_ATTENTION_COOLDOWN_MS,
      };
    case 'success':
      return singleBeat('success', 'complete', 0, true);
    case 'warning':
      return singleBeat('warning', 'alert', 0, true);
    case 'error':
      return hasNativeNotificationPatterns
        ? singleBeat('error', 'alert', 0, true)
        : {
            beats: [
              { delayMs: 0, primitive: 'light' },
              { delayMs: 55, primitive: 'light' },
              { delayMs: 110, primitive: 'attention-rotor' },
            ],
            bucket: 'alert',
            cancelsInFlight: true,
            cooldownMs: 0,
          };
  }
}

function resolveRotorPlan(intent: HapticIntent, continuous: boolean): HapticPlan | null {
  switch (intent) {
    case 'selection':
      // Basic rotor motors cannot stop cleanly for short ticks or slider detents.
      return null;
    case 'light':
      return continuous ? null : singleBeat('light', 'tap', ROTOR_TAP_COOLDOWN_MS);
    case 'medium':
      return singleBeat('medium', 'tap', ROTOR_TAP_COOLDOWN_MS);
    case 'threshold':
      return singleBeat('light', 'tap', ROTOR_THRESHOLD_COOLDOWN_MS);
    case 'send':
      return singleBeat('light', 'tap', ROTOR_TAP_COOLDOWN_MS, true);
    case 'complete':
      return singleBeat('complete-accent', 'complete', ROTOR_COMPLETE_COOLDOWN_MS, true);
    case 'attention':
      return singleBeat('attention-rotor', 'alert', ROTOR_ATTENTION_COOLDOWN_MS, true);
    case 'success':
      return singleBeat('success', 'complete', ROTOR_OUTCOME_COOLDOWN_MS, true);
    case 'warning':
      return singleBeat('warning', 'alert', ROTOR_OUTCOME_COOLDOWN_MS, true);
    case 'error':
      return singleBeat('error', 'alert', ROTOR_OUTCOME_COOLDOWN_MS, true);
  }
}
