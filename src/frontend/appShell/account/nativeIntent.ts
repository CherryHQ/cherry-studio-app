import Constants from 'expo-constants';

const PRIVATE_SSO_CALLBACK = 'auth/private-callback/';

/**
 * Routes a private single sign-on callback by its state alone. Its access token stays in the
 * original link, which the callback route reads, so route parameters and navigation state never
 * hold it.
 */
export function redirectPrivateSsoSystemPath({ path }: { path: string }): string | undefined {
  const configured = Constants.expoConfig?.scheme;
  const schemes = Array.isArray(configured) ? configured : [configured];
  for (const scheme of schemes) {
    const prefix = scheme ? `${scheme}://${PRIVATE_SSO_CALLBACK}` : undefined;
    if (!prefix || !path.startsWith(prefix)) continue;
    const state = path.slice(prefix.length).split(/[/?#]/, 1)[0];
    return `/${PRIVATE_SSO_CALLBACK}${state || 'invalid'}`;
  }
  return undefined;
}
