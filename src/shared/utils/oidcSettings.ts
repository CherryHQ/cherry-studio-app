import { z } from 'zod';

import type { ProviderSettings } from '@/shared/data/types/provider';

export const DEFAULT_OIDC_SCOPE = 'openid profile email offline_access';

function isIssuerUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

/** The user's identity provider and the public client this app signs in with. */
export const OidcSettingsSchema = z.object({
  issuer: z.string().trim().max(2048).refine(isIssuerUrl),
  clientId: z.string().trim().max(256).regex(/^\S+$/),
  /** Empty selects the default scopes. */
  scope: z.string().trim().max(2048).default(''),
});
export type OidcSettings = z.infer<typeof OidcSettingsSchema>;
export type OidcField = keyof OidcSettings;

export function parseOidcSettings(value: ProviderSettings['oidc']): OidcSettings | undefined {
  return OidcSettingsSchema.safeParse(value).data;
}
