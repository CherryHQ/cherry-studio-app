import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

import { getNativeHapticsMotorTier } from '../../../../modules/system-integration/haptics';
import type { HapticPrimitive, HapticsHardwareTier } from './policy';

let cachedAndroidTier: HapticsHardwareTier | undefined;

/**
 * Resolves the active device's haptic motor tier:
 * - iOS -> `'linear'` (Taptic Engine on all supported iOS versions)
 * - Android -> native capability probe via `SystemIntegration`, degrading conservatively to
 *   `'rotor'` when an older development client lacks `getHapticsMotorCapability`
 * - Web / non-mobile -> `'none'`
 */
export function resolveHardwareTier(): HapticsHardwareTier {
  if (Platform.OS === 'ios') {
    return 'linear';
  }
  if (Platform.OS !== 'android') {
    return 'none';
  }
  if (cachedAndroidTier !== undefined) {
    return cachedAndroidTier;
  }

  let probed: HapticsHardwareTier | null = null;
  try {
    probed = getNativeHapticsMotorTier();
  } catch {
    probed = null;
  }

  cachedAndroidTier =
    probed === 'linear' || probed === 'rotor' || probed === 'none' ? probed : 'rotor';
  return cachedAndroidTier;
}

export function resetHardwareTierCache(): void {
  cachedAndroidTier = undefined;
}

function readAndroidApiLevel(): number {
  if (typeof Platform.Version === 'number') {
    return Platform.Version;
  }
  const parsed = Number.parseInt(String(Platform.Version), 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function androidEffect(
  primitive: HapticPrimitive,
  apiLevel: number,
): Haptics.AndroidHaptics | undefined {
  const effects = Haptics.AndroidHaptics;
  switch (primitive) {
    case 'selection':
    case 'tick':
      return apiLevel >= 34 ? effects.Segment_Tick : effects.Clock_Tick;
    case 'light':
      return effects.Virtual_Key;
    case 'medium':
      return effects.Context_Click;
    case 'threshold':
      return apiLevel >= 30 ? effects.Gesture_Start : effects.Context_Click;
    case 'complete-accent':
      return apiLevel >= 30 ? effects.Confirm : effects.Context_Click;
    case 'attention-rotor':
      return apiLevel >= 30 ? effects.Reject : effects.Context_Click;
    case 'success':
      return apiLevel >= 30 ? effects.Confirm : undefined;
    case 'warning':
    case 'error':
      return apiLevel >= 30 ? effects.Reject : undefined;
  }
}

function invokePrimitive(primitive: HapticPrimitive): Promise<void> | undefined {
  if (Platform.OS === 'android') {
    const effect = androidEffect(primitive, readAndroidApiLevel());
    return effect === undefined ? undefined : Haptics.performAndroidHapticsAsync(effect);
  }
  if (Platform.OS !== 'ios') {
    return undefined;
  }
  switch (primitive) {
    case 'selection':
      return Haptics.selectionAsync();
    case 'tick':
    case 'light':
      return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    case 'medium':
    case 'complete-accent':
      return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    case 'threshold':
      return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
    case 'success':
      return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    case 'warning':
    case 'attention-rotor':
      return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    case 'error':
      return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  }
}

/**
 * Executes one atomic haptic beat on native mobile platforms.
 * Silently swallows unsupported environments and native errors because visual and
 * accessible cues always stand alone.
 */
export function emitHapticPrimitive(primitive: HapticPrimitive): void {
  try {
    void invokePrimitive(primitive)?.catch(() => undefined);
  } catch {
    // Unsupported devices or test stubs must never break UI interaction.
  }
}
