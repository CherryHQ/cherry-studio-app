import type { HapticIntent, HapticPlan, HapticPlanOptions, HapticsHardwareTier } from './types';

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

/**
 * Pure policy table mapping a semantic haptic intent and device actuator tier to an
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
  const hasNativeNotificationPatterns = options?.hasNativeNotificationPatterns === true;

  if (tier === 'rotor') {
    return resolveRotorPlan(intent, continuous);
  }

  return resolveLinearPlan(intent, continuous, hasNativeNotificationPatterns);
}

function resolveLinearPlan(
  intent: HapticIntent,
  continuous: boolean,
  hasNativeNotificationPatterns: boolean,
): HapticPlan {
  switch (intent) {
    case 'selection':
      return {
        beats: [{ delayMs: 0, primitive: 'selection' }],
        bucket: 'tick',
        cancelsInFlight: false,
        cooldownMs: continuous ? CONTINUOUS_SELECTION_COOLDOWN_MS : 0,
      };
    case 'light':
      return {
        beats: [{ delayMs: 0, primitive: 'light' }],
        bucket: 'tap',
        cancelsInFlight: false,
        cooldownMs: continuous ? CONTINUOUS_LIGHT_COOLDOWN_MS : 0,
      };
    case 'medium':
      return {
        beats: [{ delayMs: 0, primitive: 'medium' }],
        bucket: 'tap',
        cancelsInFlight: false,
        cooldownMs: 0,
      };
    case 'threshold':
      return {
        beats: [{ delayMs: 0, primitive: 'threshold' }],
        bucket: 'tap',
        cancelsInFlight: false,
        cooldownMs: LINEAR_THRESHOLD_COOLDOWN_MS,
      };
    case 'send':
      return {
        beats: [{ delayMs: 0, primitive: 'light' }],
        bucket: 'tap',
        cancelsInFlight: true,
        cooldownMs: LINEAR_SEND_COOLDOWN_MS,
      };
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
      return {
        beats: [{ delayMs: 0, primitive: 'success' }],
        bucket: 'complete',
        cancelsInFlight: true,
        cooldownMs: 0,
      };
    case 'warning':
      return {
        beats: [{ delayMs: 0, primitive: 'warning' }],
        bucket: 'alert',
        cancelsInFlight: true,
        cooldownMs: 0,
      };
    case 'error':
      return hasNativeNotificationPatterns
        ? {
            beats: [{ delayMs: 0, primitive: 'error' }],
            bucket: 'alert',
            cancelsInFlight: true,
            cooldownMs: 0,
          }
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
      if (continuous) {
        return null;
      }
      return {
        beats: [{ delayMs: 0, primitive: 'light' }],
        bucket: 'tap',
        cancelsInFlight: false,
        cooldownMs: ROTOR_TAP_COOLDOWN_MS,
      };
    case 'medium':
      return {
        beats: [{ delayMs: 0, primitive: 'medium' }],
        bucket: 'tap',
        cancelsInFlight: false,
        cooldownMs: ROTOR_TAP_COOLDOWN_MS,
      };
    case 'threshold':
      return {
        beats: [{ delayMs: 0, primitive: 'light' }],
        bucket: 'tap',
        cancelsInFlight: false,
        cooldownMs: ROTOR_THRESHOLD_COOLDOWN_MS,
      };
    case 'send':
      return {
        beats: [{ delayMs: 0, primitive: 'light' }],
        bucket: 'tap',
        cancelsInFlight: true,
        cooldownMs: ROTOR_TAP_COOLDOWN_MS,
      };
    case 'complete':
      return {
        beats: [{ delayMs: 0, primitive: 'complete-accent' }],
        bucket: 'complete',
        cancelsInFlight: true,
        cooldownMs: ROTOR_COMPLETE_COOLDOWN_MS,
      };
    case 'attention':
      return {
        beats: [{ delayMs: 0, primitive: 'attention-rotor' }],
        bucket: 'alert',
        cancelsInFlight: true,
        cooldownMs: ROTOR_ATTENTION_COOLDOWN_MS,
      };
    case 'success':
      return {
        beats: [{ delayMs: 0, primitive: 'success' }],
        bucket: 'complete',
        cancelsInFlight: true,
        cooldownMs: ROTOR_OUTCOME_COOLDOWN_MS,
      };
    case 'warning':
      return {
        beats: [{ delayMs: 0, primitive: 'warning' }],
        bucket: 'alert',
        cancelsInFlight: true,
        cooldownMs: ROTOR_OUTCOME_COOLDOWN_MS,
      };
    case 'error':
      return {
        beats: [{ delayMs: 0, primitive: 'error' }],
        bucket: 'alert',
        cancelsInFlight: true,
        cooldownMs: ROTOR_OUTCOME_COOLDOWN_MS,
      };
  }
}
