export const PROVIDER_LOGO_KEY_PREFIX = 'icon:';

const PROVIDER_LOGO_KEY_PATTERN = /^icon:[a-z0-9._-]+$/i;

/** Formats a built-in provider icon id as the persisted `icon:<id>` logoKey. */
export function formatProviderLogoKey(iconId: string): string {
  const trimmed = iconId.trim();
  if (!trimmed) {
    throw new Error('Provider icon id cannot be empty');
  }
  return `${PROVIDER_LOGO_KEY_PREFIX}${trimmed}`;
}

/** Extracts the built-in icon id from a valid `icon:<id>` logoKey. */
export function parseProviderLogoKey(logoKey: string | null | undefined): string | undefined {
  if (typeof logoKey !== 'string') {
    return undefined;
  }
  const trimmed = logoKey.trim();
  if (!trimmed.startsWith(PROVIDER_LOGO_KEY_PREFIX)) {
    return undefined;
  }
  const iconId = trimmed.slice(PROVIDER_LOGO_KEY_PREFIX.length).trim();
  return iconId.length > 0 ? iconId : undefined;
}

/** Validates and normalizes an incoming `logoKey` (`icon:<id>` or null/undefined). */
export function normalizeProviderLogoKey(
  logoKey: string | null | undefined,
): { ok: true; value: string | null } | { ok: false } {
  if (logoKey == null) {
    return { ok: true, value: null };
  }
  const trimmed = logoKey.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  if (!PROVIDER_LOGO_KEY_PATTERN.test(trimmed)) {
    return { ok: false };
  }
  return { ok: true, value: trimmed };
}

/**
 * Resolves the effective built-in brand icon id for a provider:
 * chosen `logoKey` -> `presetProviderId` -> `providerId`.
 */
export function resolveProviderIconId(
  logoKey: string | null | undefined,
  presetProviderId?: string | null,
  providerId?: string,
): string | undefined {
  return parseProviderLogoKey(logoKey) ?? presetProviderId ?? providerId;
}
