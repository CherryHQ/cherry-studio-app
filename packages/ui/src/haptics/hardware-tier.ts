import { Platform } from 'react-native';

import { getNativeHapticsMotorTier } from '../../../../modules/system-integration/haptics';
import type { HapticsHardwareTier } from './types';

let cachedAndroidTier: HapticsHardwareTier | undefined;

/**
 * Resolves the active device's haptic motor tier:
 * - iOS -> `'linear'` (Taptic Engine on all supported iOS versions)
 * - Android -> native capability probe via `SystemIntegration`, safely degrading to `'rotor'`
 *   when an older development client lacks `getHapticsMotorCapability`
 * - Web / non-mobile -> `'none'`
 */
export function resolveHardwareTier(
  probeAndroidTier: () => HapticsHardwareTier | null = getNativeHapticsMotorTier,
): HapticsHardwareTier {
  if (Platform.OS === 'ios') {
    return 'linear';
  }
  if (Platform.OS !== 'android') {
    return 'none';
  }
  if (probeAndroidTier === getNativeHapticsMotorTier && cachedAndroidTier !== undefined) {
    return cachedAndroidTier;
  }

  let probed: HapticsHardwareTier | null = null;
  try {
    probed = probeAndroidTier();
  } catch {
    probed = null;
  }

  const resolved: HapticsHardwareTier =
    probed === 'linear' || probed === 'rotor' || probed === 'none' ? probed : 'rotor';

  if (probeAndroidTier === getNativeHapticsMotorTier) {
    cachedAndroidTier = resolved;
  }

  return resolved;
}

export function resetHardwareTierCache(): void {
  cachedAndroidTier = undefined;
}
