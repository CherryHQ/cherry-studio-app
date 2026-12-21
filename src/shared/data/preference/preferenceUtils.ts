import type {
  ModelWebToolsPreference,
  PreferenceKeyType,
  PreferenceSchema,
} from './preferenceSchema';
import { PreferenceDefaults } from './preferenceSchema';

/**
 * Type guard: narrow a string to DB-backed preference keys.
 * Use in generic methods (get/set) where the true branch needs PreferenceKeyType narrowing.
 */
export function isPreferenceKey(key: string): key is PreferenceKeyType {
  return Object.hasOwn(PreferenceDefaults, key);
}

/** Default value lookup for mobile DB-backed preferences. */
export function getDefaultValue<K extends PreferenceKeyType>(key: K): PreferenceSchema[K] {
  return PreferenceDefaults[key];
}

export function getPreferenceKeys(): PreferenceKeyType[] {
  return Object.keys(PreferenceDefaults) as PreferenceKeyType[];
}

/** Missing values keep the default; malformed stored values never permit native tools. */
export function resolveModelWebToolsPreference(value: unknown): ModelWebToolsPreference {
  if (value === undefined) return 'preferred';
  return value === 'preferred' || value === 'fallback' || value === 'disabled' ? value : 'disabled';
}
