import * as z from 'zod';

import { createHttpClient, isHttpError } from '@/backend/services/http';
import { nativeCallbackUrl } from '@/backend/utils/oauth';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import { OPENAI_OIDC_PROVIDER_ID } from '@/shared/data/providerOAuth';
import { DEFAULT_OIDC_SCOPE, parseOidcSettings } from '@/shared/utils/oidcSettings';

import type { ProviderAccountDefinition } from '../providerAccountDefinition';
import { createProviderOauthClient } from '../providerOauth';

const DiscoverySchema = z.object({
  issuer: z.string(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
});
const ClaimsSchema = z.object({
  name: z.string().optional(),
  preferred_username: z.string().optional(),
  email: z.string().optional(),
});

const withoutTrailingSlash = (value: string) => value.replace(/\/+$/, '');

async function discover(issuer: string, signal: AbortSignal) {
  const url = new URL(`${withoutTrailingSlash(issuer)}/.well-known/openid-configuration`);
  const response = await createHttpClient({ baseUrl: url.origin, timeoutMs: 15_000 })
    .request<unknown>({
      method: 'GET',
      path: url.pathname,
      redirect: 'error',
      maxResponseBytes: 262_144,
      signal,
    })
    .catch((error: unknown) => {
      // An answer other than a discovery document means the address is wrong, not the network.
      if (isHttpError(error) && error.status && error.status < 500 && error.status !== 429)
        throw new ProviderAccountError('discovery', { statusCode: error.status });
      throw error;
    });
  const document = DiscoverySchema.safeParse(response.data).data;
  // Tokens are only as trustworthy as the issuer that names itself in its own document.
  if (!document || withoutTrailingSlash(document.issuer) !== withoutTrailingSlash(issuer))
    throw new ProviderAccountError('discovery');
  return document;
}

/** Display only: the gateway verifies the token, this app never does. */
function readClaims(token: string) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(payload), (character) => character.charCodeAt(0));
    return ClaimsSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return {};
  }
}

/** Signs in to the user's own identity provider; the access token authenticates model requests. */
export const openAiOidcAccountDefinition = {
  id: OPENAI_OIDC_PROVIDER_ID,
  session: true,
  get redirectUrl() {
    return nativeCallbackUrl('oauth/callback');
  },
  async connect({ oidc }, signal) {
    const settings = parseOidcSettings(oidc);
    const redirectUrl = nativeCallbackUrl('oauth/callback');
    if (!settings || !redirectUrl) throw new ProviderAccountError('configuration');
    const document = await discover(settings.issuer, signal);
    return {
      issuer: settings.issuer,
      application: { clientId: settings.clientId, redirectUrl },
      oauth: createProviderOauthClient({
        authorizationUrl: document.authorization_endpoint,
        tokenUrl: document.token_endpoint,
        scopes: settings.scope || DEFAULT_OIDC_SCOPE,
      }),
    };
  },
  isCurrent(account, { oidc }) {
    const settings = parseOidcSettings(oidc);
    return (
      settings?.issuer === account.issuer && settings?.clientId === account.application.clientId
    );
  },
  async getProfile(token) {
    const claims = readClaims(token);
    return {
      displayName: claims.name ?? claims.preferred_username ?? null,
      email: claims.email ?? null,
    };
  },
} satisfies ProviderAccountDefinition;
