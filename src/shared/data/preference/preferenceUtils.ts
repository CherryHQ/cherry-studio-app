import {
  NAVIGATION_PINNABLE_TAB_IDS,
  parseMiniAppDockTabId,
  PreferenceDefaults,
  type ModelWebToolsPreference,
  type NavigationDockPinId,
  type NavigationPinTabId,
  type PreferenceKeyType,
  type PreferenceSchema,
} from './preferenceSchema';

export const MAX_NAVIGATION_PINNED_TABS = 3;

const PINNABLE_TAB_SET = new Set<string>(NAVIGATION_PINNABLE_TAB_IDS);
const LEGACY_PINNED_TAB_MIGRATION: Readonly<Record<string, NavigationPinTabId>> = {
  skills: 'marketplace',
  agentMarket: 'marketplace',
  mcp: 'plugins',
  ssh: 'plugins',
};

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

/** Sanitizes persisted middle tabs: migrates legacy IDs, keeps valid unique module or `miniApp:<id>` pins with `agents` first, capped at 3. */
export function normalizeNavigationPinnedTabs(raw: unknown): NavigationDockPinId[] {
  const unique: NavigationDockPinId[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const migrated = Object.hasOwn(LEGACY_PINNED_TAB_MIGRATION, item)
        ? LEGACY_PINNED_TAB_MIGRATION[item]
        : item;
      if (PINNABLE_TAB_SET.has(migrated) || parseMiniAppDockTabId(migrated) !== null) {
        const typed = migrated as NavigationDockPinId;
        if (!unique.includes(typed)) unique.push(typed);
      }
    }
  }
  if (!unique.includes('agents')) {
    return (['agents', ...unique] as NavigationDockPinId[]).slice(0, MAX_NAVIGATION_PINNED_TABS);
  }
  if (unique.indexOf('agents') >= MAX_NAVIGATION_PINNED_TABS) {
    return [...unique.slice(0, MAX_NAVIGATION_PINNED_TABS - 1), 'agents'];
  }
  return unique.slice(0, MAX_NAVIGATION_PINNED_TABS);
}
