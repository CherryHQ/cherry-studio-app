import Constants from 'expo-constants';
import { getLinkingURL } from 'expo-linking';
import { Platform } from 'react-native';

const PRIVATE_SSO_CALLBACK = 'auth/private-callback/';

/**
 * Routes a private single sign-on callback by its state alone. Its access token stays in the
 * original link, which the callback route reads, so route parameters and navigation state never
 * hold it.
 */
export function redirectAccountSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | undefined {
  const configured = Constants.expoConfig?.scheme;
  const schemes = Array.isArray(configured) ? configured : [configured];
  for (const scheme of schemes) {
    if (!scheme || !path.startsWith(`${scheme}://`)) continue;
    const target = path.slice(`${scheme}://`.length);
    const privateSso = target.startsWith(PRIVATE_SSO_CALLBACK);
    if (!privateSso && target.split(/[?#]/, 1)[0] !== 'auth/callback') return undefined;
    // Android Router reads the Activity's original intent again on JS reload. Once Expo's
    // one-use URL has been cleared, opening this route would leave it waiting forever.
    if (initial && Platform.OS === 'android' && getLinkingURL() === null) return '/';
    if (!privateSso) return undefined;
    const state = target.slice(PRIVATE_SSO_CALLBACK.length).split(/[/?#]/, 1)[0];
    return `/${PRIVATE_SSO_CALLBACK}${state || 'invalid'}`;
  }
  return undefined;
}
