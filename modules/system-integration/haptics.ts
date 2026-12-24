import { requireOptionalNativeModule } from 'expo';

import type { NativeHapticsMotorTier, SystemIntegrationNativeModule } from './types';

/**
 * Queries the optional Android vibrator motor-tier probe on `SystemIntegration`.
 * Returns `null` when the native module or method is unavailable (such as on iOS, Web,
 * or older native development clients), letting callers degrade safely.
 */
export function getNativeHapticsMotorTier(): NativeHapticsMotorTier | null {
  try {
    const native = requireOptionalNativeModule<SystemIntegrationNativeModule>('SystemIntegration');
    const tier = native?.getHapticsMotorCapability?.();
    if (tier === 'linear' || tier === 'rotor' || tier === 'none') {
      return tier;
    }
    return null;
  } catch {
    return null;
  }
}
