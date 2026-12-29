import { getProviderBaseUrlIssue } from '@cherrystudio/universal/utils/url';

import type { OidcConfig, ProviderAddress } from '@/frontend/types/providerConfiguration';
import { isOpenAiOidcProvider } from '@/shared/data/providerOAuth';
import type { Provider } from '@/shared/data/types/provider';
import { parseOidcSettings } from '@/shared/utils/oidcSettings';

const EMPTY_OIDC_CONFIG: OidcConfig = { issuer: '', clientId: '' };

/** The editable identity provider, for the one preset that signs in to the user's own. */
export function getOidcConfig(provider: Provider): OidcConfig | undefined {
  return isOpenAiOidcProvider(provider) ? (provider.settings.oidc ?? EMPTY_OIDC_CONFIG) : undefined;
}

/** Signing in needs somewhere to sign in and somewhere to send the token. */
export function canStartOidcSignIn(config: OidcConfig, address: ProviderAddress): boolean {
  return (
    parseOidcSettings(config) !== undefined &&
    address.kind === 'primary' &&
    Boolean(address.baseUrl.trim()) &&
    getProviderBaseUrlIssue(address.baseUrl) === null
  );
}
