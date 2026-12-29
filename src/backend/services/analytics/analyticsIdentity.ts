import * as Crypto from 'expo-crypto';
import { validate as isUuid } from 'uuid';

/**
 * Whether a value can stand in as this install's analytics identity. Desktop
 * applies the same test to its own stored id before reusing it.
 */
export function isAnalyticsClientId(value: string): boolean {
  return isUuid(value);
}

// A failed first preference write may have left a reserved ID in the delivery checkpoint.
export function resolveClientId(stored: string, reserved?: string): string {
  if (isAnalyticsClientId(stored)) return stored;
  return reserved && isAnalyticsClientId(reserved) ? reserved : Crypto.randomUUID();
}
