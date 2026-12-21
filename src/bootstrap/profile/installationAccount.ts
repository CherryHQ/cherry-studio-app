import {
  type AccountsPortalStorage,
  type AuthState,
  createCherryAccount,
  parseResolved,
  type RegionEndpoints,
  type RegionRegistration,
} from '@cherryinternal/accounts-portal/client';
import { loggerService } from '@logger';
import { reloadAppAsync } from 'expo';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { createMMKV } from 'react-native-mmkv';
import * as z from 'zod';

import {
  AccountRuntime,
  type AccountRuntimeOptions,
} from '@/backend/services/enterprise/account/AccountRuntime';
import { createPrivateAccountApi } from '@/backend/services/enterprise/account/privateAccountApi';
import { createEnterpriseApi } from '@/backend/services/enterprise/enterpriseApi';
import { createFetchBridge } from '@/backend/services/http';
import {
  configOrigin,
  ConfigServiceHttpsEndpointSchema,
} from '@/backend/services/region/configServiceResolve';
import { createPkceChallenge, nativeCallbackUrl, randomOauthValue } from '@/backend/utils/oauth';
import { openAuthBrowserSession } from '@/frontend/utils/openExternalUrl';
import { AccountError, type AccountSessionContext } from '@/shared/contracts/account';
import { getActiveProfile } from '@/shared/data/activeProfile';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { setDiagnosticAccountReader } from '../runtime/diagnosticContext';
import { configServiceFailure } from './cloudLoginConfig';
import { installationProfiles } from './installationProfiles';

type MMKVStore = ReturnType<typeof createMMKV>;
type CloudSignIn = {
  portal: NonNullable<AccountRuntimeOptions['portal']>;
  sessionContext(session: AuthState): AccountSessionContext | null;
};

const STORAGE_OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
/** SDK key prefix of a sign-in stored by single-region builds; the SDK moves it under its region. */
const LEGACY_SDK_KEY_PREFIX = 'accounts-portal.';
/** Paths the SDK calls under a region's IdP, Portal and enterprise API. */
const SDK_PATHS = {
  issuer: ['/oauth/v2/token', '/oauth/v2/revoke', '/oidc/v1/userinfo'],
  portalUrl: ['/api/v1/logout', '/api/v1/profiles'],
  apiBaseUrl: ['/accounts-portal/v1/enter'],
} satisfies Partial<Record<keyof RegionEndpoints, string[]>>;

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
  const platform = Platform.OS;
  const cloud =
    origin && redirectUri && (platform === 'ios' || platform === 'android')
      ? createCloudSignIn({
          configOrigin: origin,
          redirectUri,
          platform,
          appVersion: Constants.expoConfig?.version,
          store,
          issuer:
            active.identity && 'issuer' in active.identity ? active.identity.issuer : undefined,
        })
      : undefined;
  const runtime = new AccountRuntime({
    portal: cloud?.portal ?? null,
    resolveSessionContext: (session) => cloud?.sessionContext(session) ?? null,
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
    createPkceChallenge,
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
    const session = cloud?.portal.getState();
    const context = session ? cloud?.sessionContext(session) : null;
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

/**
 * Official cloud sign-in. The SDK resolves the region through Config Service, stays in the region
 * it signed in to, and lets the login page offer the other region when the device settings point
 * there.
 */
function createCloudSignIn(options: {
  configOrigin: string;
  redirectUri: string;
  platform: 'ios' | 'android';
  appVersion?: string;
  store: MMKVStore;
  /** Issuer of the open enterprise profile, which reauthenticates only there. */
  issuer?: string;
}): CloudSignIn {
  const { redirectUri } = options;
  // One namespace per Config Service and callback, so another environment's sign-in never loads.
  const namespace = sha256HexOfText(JSON.stringify([options.configOrigin, redirectUri]));
  const allowlist = sdkAllowlist(options.store, `sign-in-urls:${namespace}`, redirectUri);
  const legacy = legacyRegistration(options.store, options.configOrigin, redirectUri);
  allowlist.add(legacy.cached);
  const readLegacy = async () => {
    const saved = await legacy.read();
    allowlist.add(saved);
    return saved;
  };
  const secureKey = async (key: string) => {
    if (!key.startsWith(LEGACY_SDK_KEY_PREFIX)) return `${namespace}.${key}`;
    const saved = await readLegacy();
    return `${saved ? legacyPrefix(saved) : namespace}.${key}`;
  };
  const storage: AccountsPortalStorage = {
    get: async (key) => SecureStore.getItemAsync(await secureKey(key), STORAGE_OPTIONS),
    set: async (key, value) =>
      SecureStore.setItemAsync(await secureKey(key), value, STORAGE_OPTIONS),
    delete: async (key) => SecureStore.deleteItemAsync(await secureKey(key), STORAGE_OPTIONS),
  };
  const resolveUrl = `${options.configOrigin}/v1/resolve`;
  // The SDK authenticates with tokens, and Config Service lookups stay anonymous.
  const bridge = createFetchBridge({
    maxResponseBytes: 1024 * 1024,
    timeoutMs: 20_000,
    credentials: 'omit',
    unsupportedMethodError: () => new AccountError('failed'),
    assertUrl(value) {
      const url = new URL(value);
      if (url.toString() === resolveUrl) return url;
      if (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        allowlist.allows(url.toString(), account.getRegion())
      )
        return url;
      throw new AccountError('address');
    },
  });
  const account = createCherryAccount({
    client: 'mobile',
    platform: options.platform,
    configOrigin: options.configOrigin,
    ...(options.appVersion ? { appVersion: options.appVersion } : {}),
    storage,
    crypto: {
      randomBytes: Crypto.getRandomBytes,
      sha256: async (value) =>
        new Uint8Array(
          await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(value)),
        ),
    },
    async fetch(input, init) {
      const response = await bridge(input, init);
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (response.status === 200 && url.toString() === resolveUrl)
        await allowlist.learn(response.clone());
      return response;
    },
    legacyRegistration: readLegacy,
    ...(legacy.cached && { fallback: { [legacy.cached.region]: legacy.cached } }),
  });

  // Admission validates a candidate before the SDK commits it, so read its own region's context.
  const candidates = new WeakMap<AuthState, RegionRegistration>();
  const sessionContext = (session: AuthState): AccountSessionContext | null => {
    if (session._tag !== 'signedIn') return null;
    const region = candidates.get(session) ?? account.getRegion();
    return region ? regionContext(region) : null;
  };
  /** Region for reauthentication: the signed-in one, else the one with the profile's issuer. */
  const regionToKeep = async () => {
    const current = account.getRegion();
    if (account.getState()._tag === 'signedIn') return current;
    const issuer = options.issuer?.replace(/\/+$/, '');
    if (!issuer) return undefined;
    return [current, await readLegacy()].find((region) => region?.endpoints.issuer === issuer);
  };

  return {
    sessionContext,
    portal: {
      ready: account.ready,
      getState: () => account.getState(),
      subscribe: (listener) => account.subscribe(listener),
      getProductToken: (apiOrigin, profile) => account.getProductToken(apiOrigin, profile),
      getIdentityTokens: () => account.getIdentityTokens(),
      getAccount: () => account.getAccount(),
      listProfiles: (locale) => account.listProfiles(locale),
      signOut: () => account.signOut(),
      async beginSignIn({ forceLogin, keepRegion }) {
        const region = keepRegion ? await regionToKeep() : undefined;
        const started = await account
          .beginSignIn({
            forceLogin,
            ...(region && { resolved: { ...region, networkCountry: null, source: 'saved' } }),
          })
          .catch((error: unknown) => {
            throw configServiceFailure(error);
          });
        // Every region the browser may return from must call back into this build.
        if (started.redirectUris.some((uri) => uri !== redirectUri))
          throw new AccountError('response');
        return { url: started.url, redirectUri };
      },
      completeSignIn: (url, completion) =>
        account.completeSignIn(url, {
          validate: async (candidate) => {
            candidates.set(candidate.state, candidate.region);
            await completion?.validate?.(candidate);
          },
        }),
    },
  };
}

/** Product addresses of a region; addresses that are not plain HTTPS are left out. */
function regionContext(region: RegionRegistration): AccountSessionContext {
  const enterprise = ConfigServiceHttpsEndpointSchema.safeParse(region.endpoints.apiBaseUrl);
  return {
    issuer: region.endpoints.issuer,
    region: region.region,
    enterpriseApiBaseUrl: enterprise.success ? enterprise.data : undefined,
    cloudApiOrigin: configOrigin(region.endpoints.cloudApiOrigin),
  };
}

/**
 * Exact URLs the SDK may call besides Config Service: the endpoints of each region known from a
 * Config Service answer, the signed-in region or the single-region registration. Only answer
 * registrations that call back into this build count. The latest answer is kept across restarts, so
 * a sign-in started before a restart, or one that uses the SDK's copy of that answer while Config
 * Service is unreachable, can still exchange its code.
 */
function sdkAllowlist(store: MMKVStore, key: string, redirectUri: string) {
  const urls = new Set<string>();
  const saved = store.getString(key);
  if (saved) {
    try {
      const parsed = z.array(z.string()).safeParse(JSON.parse(saved));
      if (parsed.success) for (const url of parsed.data) urls.add(url);
    } catch {
      // A damaged copy forgets only the previous answer.
    }
  }
  return {
    add(registration: RegionRegistration | undefined) {
      for (const url of sdkUrls(registration)) urls.add(url);
    },
    allows: (url: string, signedIn: RegionRegistration | undefined) =>
      urls.has(url) || sdkUrls(signedIn).includes(url),
    /** Learns the regions of a Config Service answer; a malformed answer adds nothing. */
    async learn(response: Response) {
      let answer: string[];
      try {
        const resolved = parseResolved(await response.json());
        answer = [resolved, resolved.switchTarget]
          .filter((registration) => registration?.redirectUri === redirectUri)
          .flatMap((registration) => sdkUrls(registration));
      } catch {
        return;
      }
      if (!answer.length) return;
      store.set(key, JSON.stringify(answer));
      for (const url of answer) urls.add(url);
    },
  };
}

function sdkUrls(registration: RegionRegistration | undefined): string[] {
  if (!registration) return [];
  return Object.entries(SDK_PATHS).flatMap(([endpoint, paths]) => {
    const base = ConfigServiceHttpsEndpointSchema.safeParse(
      registration.endpoints[endpoint as keyof typeof SDK_PATHS],
    );
    return base.success ? paths.map((path) => new URL(`${base.data}${path}`).toString()) : [];
  });
}

/**
 * Registration that single-region builds saved in SecureStore, with an MMKV copy. Their SDK keys
 * are prefixed with `legacyPrefix` of it. MMKV also records when SecureStore has none, so later
 * starts skip the SecureStore read.
 */
function legacyRegistration(store: MMKVStore, origin: string, redirectUri: string) {
  const bindingKey = `accounts-portal.registration.${sha256HexOfText(JSON.stringify([origin, redirectUri]))}`;
  const configKey = `registration-config:${bindingKey}`;
  const stateKey = `registration-state:${bindingKey}`;
  const parse = (value: string | null | undefined): RegionRegistration | undefined => {
    if (!value) return undefined;
    try {
      const saved = parseResolved(JSON.parse(value));
      if (saved.redirectUri !== redirectUri) return undefined;
      const { region, endpoints, clientId, scopes } = saved;
      return { region, endpoints, clientId, redirectUri, scopes };
    } catch {
      return undefined;
    }
  };
  const readSecureStore = async () => {
    try {
      const value = await SecureStore.getItemAsync(bindingKey, STORAGE_OPTIONS);
      if (!value) {
        store.remove(configKey);
        store.set(stateKey, 'absent');
        return undefined;
      }
      const registration = parse(value);
      if (registration) {
        store.set(configKey, value);
        store.set(stateKey, 'present');
        return registration;
      }
    } catch {
      // A failed read is logged below, like an unusable registration.
    }
    loggerService
      .withContext('AccountRuntime')
      .error('Could not read the cloud login registration');
    return undefined;
  };
  const cached = parse(store.getString(configKey));
  let saved: Promise<RegionRegistration | undefined> | undefined;
  return {
    cached,
    read: () =>
      (saved ??=
        cached || store.getString(stateKey) === 'absent'
          ? Promise.resolve(cached)
          : readSecureStore()),
  };
}

function legacyPrefix(registration: RegionRegistration): string {
  return sha256HexOfText(
    JSON.stringify([
      registration.endpoints.issuer,
      registration.endpoints.portalUrl,
      registration.clientId,
      registration.redirectUri,
    ]),
  );
}
