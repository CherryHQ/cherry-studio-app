import { Platform } from 'react-native';

import { createHapticsController } from './haptics/controller';
import { emitHapticPrimitive } from './haptics/driver';
import { resolveHardwareTier } from './haptics/hardware-tier';
import type {
  HapticIntent,
  HapticsHardwareTier,
  HapticTriggerOptions,
  PressHapticIntent,
} from './haptics/types';

export type { HapticIntent, HapticsHardwareTier, HapticTriggerOptions, PressHapticIntent };

const defaultController = createHapticsController({
  emit: emitHapticPrimitive,
  hasNativeNotificationPatterns: () => Platform.OS === 'ios',
  resolveTier: () => resolveHardwareTier(),
});

/**
 * Triggers a semantic haptic on native mobile platforms at the causal frame of
 * an interaction. Respects the user preference toggle, device actuator tier, and
 * cooldown/rhythm rules, silently ignoring unsupported environments and hardware errors.
 */
export function triggerHaptic(intent: HapticIntent, options?: HapticTriggerOptions): void {
  defaultController.trigger(intent, options);
}

/** Enables or disables all CherryUI haptics. Disabling immediately cancels in-flight rhythms. */
export function setHapticsEnabled(enabled: boolean): void {
  defaultController.setEnabled(enabled);
}

export function isHapticsEnabled(): boolean {
  return defaultController.isEnabled();
}

export function getHapticsHardwareTier(): HapticsHardwareTier {
  return defaultController.getHardwareTier();
}

/** Cancels any pending beats from an active multi-beat haptic pattern. */
export function cancelHaptics(): void {
  defaultController.cancel();
}

export const haptics = {
  selection: (options?: HapticTriggerOptions) => triggerHaptic('selection', options),
  light: (options?: HapticTriggerOptions) => triggerHaptic('light', options),
  medium: () => triggerHaptic('medium'),
  threshold: () => triggerHaptic('threshold'),
  send: () => triggerHaptic('send'),
  complete: () => triggerHaptic('complete'),
  attention: () => triggerHaptic('attention'),
  success: () => triggerHaptic('success'),
  warning: () => triggerHaptic('warning'),
  error: () => triggerHaptic('error'),
  trigger: triggerHaptic,
  cancel: cancelHaptics,
} as const;
