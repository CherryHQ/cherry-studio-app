import { getSshNative } from '../../../../modules/ssh';

/** Lightweight native-module check that avoids loading `SshRuntime` on startup. */
export function isSshNativeAvailable(): boolean {
  return !!getSshNative();
}
