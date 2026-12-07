import { createAccountsPortal, type AuthState } from '@cherryinternal/accounts-portal/client';
import { loggerService } from '@logger';
import { reloadAppAsync } from 'expo';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { createMMKV } from 'react-native-mmkv';

import { AccountRuntime } from '@/backend/services/enterprise/account/AccountRuntime';
import { createPrivateAccountApi } from '@/backend/services/enterprise/account/privateAccountApi';
import { createEnterpriseApi } from '@/backend/services/enterprise/enterpriseApi';
import { createFetchBridge } from '@/backend/services/http';
import { nativeCallbackUrl, randomOauthValue } from '@/backend/utils/oauth';
import { openAuthBrowserSession } from '@/frontend/utils/openExternalUrl';
import { AccountError, type AccountSessionContext } from '@/shared/contracts/account';
import { getActiveProfile } from '@/shared/data/activeProfile';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { setDiagnosticAccountReader } from '../runtime/diagnosticContext';
import {
  configOrigin,
  parseCloudLogin,
  resolveCloudLogin,
  sdkScopes,
  type CloudLoginConfig,
} from './cloudLoginConfig';
import { installationProfiles } from './installationProfiles';

const STORAGE_OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

let account: AccountRuntime | undefined;

/** Installation-owned: one Accounts Portal session serves every profile of this install. */
export function installationAccount(): AccountRuntime {
  account ??= createAccount();
  return account;
}

function createAccount(): AccountRuntime {
  const origin = configOrigin(Constants.expoConfig?.extra?.configServiceOrigin);
  const store = createMMKV({ id: 'cherry-installation-account' });
  const redirectUri = nativeCallbackUrl('auth/callback');
  const active = getActiveProfile();
  const bindingKey =
    origin && redirectUri
      ? `accounts-portal.registration.${sha256HexOfText(JSON.stringify([origin, redirectUri]))}`
      : undefined;
  const registrationStateKey = bindingKey ? `registration-state:${bindingKey}` : undefined;
  const registrationConfigKey = bindingKey ? `registration-config:${bindingKey}` : undefined;
  const expectedIssuer =
    active.identity && 'issuer' in active.identity ? active.identity.issuer : undefined;

  function cacheRegistration(serialized: string) {
    if (registrationConfigKey) store.set(registrationConfigKey, serialized);
    if (registrationStateKey) store.set(registrationStateKey, 'present');
  }

  function readCachedRegistration(): CloudLoginConfig | null | undefined {
    if (!redirectUri || !registrationConfigKey || !registrationStateKey) return null;
    try {
      const cached = store.getString(registrationConfigKey);
      if (cached !== undefined) {
        const registration = parseCloudLogin(JSON.parse(cached), redirectUri);
        if (!expectedIssuer || registration.endpoints.issuer === expectedIssuer)
          return registration;
      } else if (store.getString(registrationStateKey) === 'absent') return null;
    } catch {
      // A damaged cache can be rebuilt from the legacy registration.
    }
  }

  async function restoreLegacyRegistration() {
    if (!bindingKey || !redirectUri || !registrationConfigKey || !registrationStateKey) return null;
    try {
      const saved = await SecureStore.getItemAsync(bindingKey, STORAGE_OPTIONS);
      if (saved) {
        const registration = parseCloudLogin(JSON.parse(saved), redirectUri);
        cacheRegistration(JSON.stringify(registration));
        if (!expectedIssuer || registration.endpoints.issuer === expectedIssuer) {
          portal = createRegionalPortal(registration);
          config = registration;
          return portal;
        }
      } else {
        store.remove(registrationConfigKey);
        store.set(registrationStateKey, 'absent');
      }
    } catch {
      loggerService
        .withContext('AccountRuntime')
        .error('Could not read the cloud login registration');
    }
    return null;
  }
  const cached = readCachedRegistration();
  let config = cached ?? undefined;
  let portal = config ? createRegionalPortal(config) : null;
  const pendingPortal = cached === undefined ? restoreLegacyRegistration() : undefined;
  const sessionContext = (session: AuthState): AccountSessionContext | null =>
    config && session._tag === 'signedIn'
      ? {
          issuer: config.endpoints.issuer,
          enterpriseApiBaseUrl: config.endpoints.api_base_url,
          cloudApiOrigin: config.endpoints.cloud_api_origin,
        }
      : null;
  const runtime = new AccountRuntime({
    portal,
    pendingPortal,
    async preparePortal() {
      if (!origin || !redirectUri || !bindingKey) throw new AccountError('unavailable');
      if (pendingPortal) await pendingPortal;
      const next = await resolveCloudLogin(origin, Platform.OS, redirectUri, expectedIssuer);
      // Persist before beginSignIn saves PKCE and before handing control to the system browser.
      if (!portal || JSON.stringify(next) !== JSON.stringify(config)) {
        const serialized = JSON.stringify(next);
        await SecureStore.setItemAsync(bindingKey, serialized, STORAGE_OPTIONS);
        cacheRegistration(serialized);
        portal = createRegionalPortal(next);
        config = next;
      }
      return portal;
    },
    resolveSessionContext: sessionContext,
    async refreshSessionContext(isCurrent, signal) {
      const previous = config;
      if (!origin || !redirectUri || !bindingKey || !previous || !isCurrent()) return;
      const discovered = await resolveCloudLogin(
        origin,
        Platform.OS,
        redirectUri,
        previous.endpoints.issuer,
        { region: previous.region, signal },
      );
      signal.throwIfAborted();
      if (config !== previous || !isCurrent()) return;
      if (
        discovered.endpoints.portal_url !== previous.endpoints.portal_url ||
        discovered.oidc_client_id !== previous.oidc_client_id
      )
        throw new AccountError('unavailable');
      // Refresh product routing without replacing the SDK, its issuer, tokens or login state.
      const next: CloudLoginConfig = {
        ...previous,
        endpoints: {
          ...previous.endpoints,
          cloud_api_origin: discovered.endpoints.cloud_api_origin,
        },
      };
      if (JSON.stringify(next) !== JSON.stringify(previous)) {
        const serialized = JSON.stringify(next);
        await SecureStore.setItemAsync(bindingKey, serialized, STORAGE_OPTIONS);
        signal.throwIfAborted();
        if (config !== previous || !isCurrent()) return;
        cacheRegistration(serialized);
        config = next;
      }
    },
    active,
    profiles: installationProfiles(),
    prompt: {
      read: () => store.getBoolean('sign-in-prompted') ?? false,
      write: () => store.set('sign-in-prompted', true),
    },
    browserSession: {
      isStale: () => store.getBoolean('browser-session-stale') ?? false,
      setStale: (stale) => store.set('browser-session-stale', stale),
    },
    pendingCommunitySignIn: {
      mark: () => store.set('pending-community-sign-in', true),
      clear: () => store.remove('pending-community-sign-in'),
      consume: () => {
        const pending = store.getBoolean('pending-community-sign-in') ?? false;
        if (pending) store.remove('pending-community-sign-in');
        return pending;
      },
    },
    createApi: (baseUrl, session) => createEnterpriseApi({ baseUrl, session }),
    createPrivateApi: createPrivateAccountApi,
    credentials: {
      read: (id) => SecureStore.getItemAsync(`profile.${id}.private-account`, STORAGE_OPTIONS),
      write: (id, value) =>
        SecureStore.setItemAsync(`profile.${id}.private-account`, value, STORAGE_OPTIONS),
      delete: (id) => SecureStore.deleteItemAsync(`profile.${id}.private-account`, STORAGE_OPTIONS),
    },
    openBrowser: async (url, callbackUrl) => {
      const result = await openAuthBrowserSession(url, callbackUrl);
      return result.type === 'success' ? result.url : null;
    },
    privateSsoCallback: nativeCallbackUrl('auth/private-callback'),
    createSsoState: randomOauthValue,
    reload: () => reloadAppAsync('Switch data profile'),
  });
  setDiagnosticAccountReader(() => {
    const state = runtime.getState();
    const accountStatus = state.isRestoringSession
      ? 'restoring'
      : state.needsSignIn
        ? 'sign_in_required'
        : state.isSignedIn
          ? 'signed_in'
          : 'signed_out';
    if (accountStatus !== 'signed_in') return { accountStatus };
    if (active.identity && 'authentication' in active.identity)
      return { accountStatus, accountSubjectId: active.identity.subject };
    const session = portal?.getState();
    const context = session ? sessionContext(session) : null;
    return {
      accountStatus,
      ...(session?._tag === 'signedIn' && context
        ? {
            accountSubjectId: session.subject,
            accountIssuerHash: sha256HexOfText(context.issuer),
          }
        : {}),
    };
  });
  return runtime;
}

function createRegionalPortal(config: CloudLoginConfig) {
  const { issuer, portal_url: origin, api_base_url: enterpriseApi } = config.endpoints;
  // An SDK instance must never find another issuer's tokens or pending PKCE transaction.
  const prefix = sha256HexOfText(
    JSON.stringify([issuer, origin, config.oidc_client_id, config.redirect_uri]),
  );
  const allowed = new Set([
    `${issuer}/oauth/v2/token`,
    `${issuer}/oauth/v2/revoke`,
    `${issuer}/oidc/v1/userinfo`,
    `${origin}/api/v1/logout`,
    `${origin}/api/v1/profiles`,
  ]);
  if (enterpriseApi) allowed.add(`${enterpriseApi}/accounts-portal/v1/enter`);
  return createAccountsPortal({
    issuer,
    origin,
    clientId: config.oidc_client_id,
    redirectUri: config.redirect_uri,
    scopes: config.scopes.filter((scope) => !sdkScopes.includes(scope)),
    storage: {
      get: (key) => SecureStore.getItemAsync(`${prefix}.${key}`, STORAGE_OPTIONS),
      set: (key, value) => SecureStore.setItemAsync(`${prefix}.${key}`, value, STORAGE_OPTIONS),
      delete: (key) => SecureStore.deleteItemAsync(`${prefix}.${key}`, STORAGE_OPTIONS),
    },
    crypto: {
      randomBytes: Crypto.getRandomBytes,
      sha256: async (value) =>
        new Uint8Array(
          await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(value)),
        ),
    },
    fetch: createFetchBridge({
      maxResponseBytes: 1024 * 1024,
      timeoutMs: 20_000,
      unsupportedMethodError: () => new AccountError('failed'),
      assertUrl(value) {
        const url = new URL(value);
        if (!allowed.has(url.toString())) throw new AccountError('address');
        return url;
      },
    }),
  });
}
