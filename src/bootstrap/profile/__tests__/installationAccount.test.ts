import type { AuthState } from '@cherryinternal/accounts-portal/client';

import type { AccountRuntimeOptions } from '@/backend/services/enterprise';
import type { AccountSessionContext } from '@/shared/contracts/account';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { resolvePublicCatalogOrigin } from '../cloudLoginConfig';

type Call = { url: string; method: string; body: string };
type Route = (call: Call) => { status: number; body?: unknown };

const mockCreateRuntime = jest.fn();
const mockStore = new Map<string, string>();
const mockMmkv = new Map<string, boolean | string>();
const mockReadSecureItem = jest.fn(async (key: string) => mockStore.get(key) ?? null);
const mockRoutes = new Map<string, Route>();
const mockCalls: Call[] = [];
let mockAssertUrl: ((value: string) => URL) | undefined;
let mockScheme: string | undefined;
let mockOrigin: unknown;
let mockActive: { identity: null | { issuer: string } } = { identity: null };

jest.mock('expo', () => ({ reloadAppAsync: jest.fn() }));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return { scheme: mockScheme, version: '0.8.0', extra: { configServiceOrigin: mockOrigin } };
    },
  },
}));
jest.mock('expo-crypto', () => {
  const { createHash, randomBytes } =
    jest.requireActual<typeof import('node:crypto')>('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    getRandomBytes: (length: number) => new Uint8Array(randomBytes(length)),
    digest: async (_algorithm: string, data: Uint8Array) =>
      new Uint8Array(createHash('sha256').update(data).digest()).buffer,
  };
});
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only',
  getItemAsync: mockReadSecureItem,
  setItemAsync: async (key: string, value: string) => {
    mockStore.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    mockStore.delete(key);
  },
}));
jest.mock('@/frontend/utils/openExternalUrl', () => ({ openAuthBrowserSession: jest.fn() }));
jest.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getBoolean: (key: string) => mockMmkv.get(key),
    getString: (key: string) => mockMmkv.get(key),
    set: (key: string, value: boolean | string) => {
      mockMmkv.set(key, value);
    },
    remove: (key: string) => {
      mockMmkv.delete(key);
    },
  }),
}));
jest.mock('@/backend/services/enterprise/account/AccountRuntime', () => ({
  AccountRuntime: jest.fn((options: unknown) => mockCreateRuntime(options)),
}));
jest.mock('@/backend/services/http', () => ({
  // The SDK's requests reach the routes below through the caller's URL check.
  createFetchBridge: (options: { assertUrl(value: string): URL }) => {
    mockAssertUrl = options.assertUrl;
    return async (input: string, init?: RequestInit) => {
      const url = options.assertUrl(String(input));
      const call = {
        url: url.toString(),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : '',
      };
      mockCalls.push(call);
      const route = mockRoutes.get(`${call.method} ${url.origin}${url.pathname}`);
      if (!route) throw new TypeError('Network request failed');
      const { status, body } = route(call);
      return new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    };
  },
}));
jest.mock('@/shared/data/activeProfile', () => ({ getActiveProfile: () => mockActive }));
jest.mock('../installationProfiles', () => ({ installationProfiles: () => ({}) }));
jest.mock('../../runtime/diagnosticContext', () => ({ setDiagnosticAccountReader: jest.fn() }));

const CONFIG = 'https://config.test';

/** A Config Service answer for one region, as the app's Config Service registers mobile. */
function registration(region: 'CN' | 'GLOBAL', callback = `${mockScheme}://auth/callback`) {
  const sub = region.toLowerCase();
  return {
    region,
    oidc_client_id: `${sub}-mobile`,
    scopes: ['openid', 'profile', 'offline_access', `audience:${sub}`],
    redirect_uri: callback,
    endpoints: {
      portal_url: `https://portal.${sub}.test`,
      issuer: `https://auth.${sub}.test`,
      api_base_url: `https://api.${sub}.test/v2`,
      cloud_api_origin: `https://cloud.${sub}.test`,
      web_url: `https://admin.${sub}.test`,
    },
  };
}

function answer(region: 'CN' | 'GLOBAL', switchTo?: 'CN' | 'GLOBAL') {
  return {
    schema_version: 1,
    requires_region_selection: false,
    source: 'geoip',
    network_country: null,
    ...registration(region),
    ...(switchTo && { switch_target: registration(switchTo) }),
  };
}

const idToken = (claims: Record<string, unknown>) =>
  `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;

function serveRegions() {
  for (const region of ['CN', 'GLOBAL'] as const) {
    const sub = region.toLowerCase();
    let issued = 0;
    mockRoutes.set(`POST https://auth.${sub}.test/oauth/v2/token`, () => ({
      status: 200,
      body: {
        access_token: `${sub}-access-${++issued}`,
        id_token: idToken({ iss: `https://auth.${sub}.test`, sub: `${sub}-user` }),
        refresh_token: `${sub}-refresh-${issued}`,
        expires_in: 3600,
        token_type: 'Bearer',
      },
    }));
  }
}

function resolveTo(region: 'CN' | 'GLOBAL', switchTo?: 'CN' | 'GLOBAL') {
  mockRoutes.set(`POST ${CONFIG}/v1/resolve`, () => ({
    status: 200,
    body: answer(region, switchTo),
  }));
}

function launch() {
  jest.isolateModules(() => {
    const { installationAccount } =
      jest.requireActual<typeof import('../installationAccount')>('../installationAccount');
    installationAccount();
  });
  return mockCreateRuntime.mock.lastCall![0] as AccountRuntimeOptions;
}

function portalOf(options: AccountRuntimeOptions) {
  if (!options.portal) throw new Error('No cloud sign-in');
  return options.portal;
}

/** The browser comes back from `authorizeUrl` with the person's pick. */
function callbackFrom(authorizeUrl: string, profile = 'p1') {
  const authorize = new URL(authorizeUrl);
  const result = new URL(`${mockScheme}://auth/callback`);
  result.search = new URLSearchParams({
    code: 'code',
    state: authorize.searchParams.get('state') ?? '',
    iss: authorize.origin,
    product: 'cloud',
    profile,
  }).toString();
  return result.toString();
}

const resolveCalls = () => mockCalls.filter((call) => call.url === `${CONFIG}/v1/resolve`);

/** What a single-region build (Accounts Portal 0.2.1) stored for a signed-in cloud account. */
function storeSingleRegionSignIn(region: 'CN' | 'GLOBAL', { cache = true } = {}) {
  const saved = { schema_version: 1, requires_region_selection: false, ...registration(region) };
  const binding = `accounts-portal.registration.${sha256HexOfText(
    JSON.stringify([CONFIG, saved.redirect_uri]),
  )}`;
  mockStore.set(binding, JSON.stringify(saved));
  if (cache) {
    mockMmkv.set(`registration-config:${binding}`, JSON.stringify(saved));
    mockMmkv.set(`registration-state:${binding}`, 'present');
  }
  const prefix = sha256HexOfText(
    JSON.stringify([
      saved.endpoints.issuer,
      saved.endpoints.portal_url,
      saved.oidc_client_id,
      saved.redirect_uri,
    ]),
  );
  const sub = region.toLowerCase();
  const keys = {
    [`${prefix}.accounts-portal.access-token`]: JSON.stringify({
      token: 'old-access',
      expiresAt: 0,
    }),
    [`${prefix}.accounts-portal.id-token`]: idToken({
      iss: saved.endpoints.issuer,
      sub: `${sub}-user`,
      name: 'Ada',
    }),
    [`${prefix}.accounts-portal.refresh-token`]: 'old-refresh',
    [`${prefix}.accounts-portal.profile`]: JSON.stringify({ product: 'cloud', profileId: 'p1' }),
  };
  for (const [key, value] of Object.entries(keys)) mockStore.set(key, value);
  return { keys: Object.keys(keys), binding };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  mockMmkv.clear();
  mockRoutes.clear();
  mockCalls.length = 0;
  mockAssertUrl = undefined;
  mockScheme = 'cherrystudio-preview';
  mockOrigin = CONFIG;
  mockActive = { identity: null };
  serveRegions();
  resolveTo('CN');
});

test.each(['cherrystudio', 'cherrystudio-dev', 'cherrystudio-preview'])(
  'starts the installed %s app with the region Config Service resolves',
  async (scheme) => {
    mockScheme = scheme;
    const portal = portalOf(launch());
    expect(mockCalls).toEqual([]);
    const { url, redirectUri } = await portal.beginSignIn({ forceLogin: false, keepRegion: false });
    expect(JSON.parse(resolveCalls()[0]!.body)).toMatchObject({
      client: 'mobile',
      platform: expect.stringMatching(/^(ios|android)$/),
      app_version: '0.8.0',
    });
    const authorize = new URL(url);
    expect(authorize.origin + authorize.pathname).toBe('https://auth.cn.test/oauth/v2/authorize');
    expect(authorize.searchParams.get('client_id')).toBe('cn-mobile');
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${scheme}://auth/callback`);
    expect(authorize.searchParams.get('scope')).toContain('audience:cn');
    expect(redirectUri).toBe(`${scheme}://auth/callback`);
  },
);

test.each([undefined, 'exp'])('has no cloud sign-in without a native callback (%s)', (scheme) => {
  mockScheme = scheme;
  expect(launch().portal).toBeNull();
});

test.each([
  undefined,
  'not a URL',
  'http://config.test',
  'https://user@config.test',
  'https://config.test/?secret=value',
])('has no cloud sign-in with an invalid config origin (%s)', (origin) => {
  mockOrigin = origin;
  expect(launch().portal).toBeNull();
});

test('refuses a registration that calls back into another build', async () => {
  mockRoutes.set(`POST ${CONFIG}/v1/resolve`, () => ({
    status: 200,
    body: { ...answer('CN'), redirect_uri: 'cherrystudio://auth/callback' },
  }));
  const portal = portalOf(launch());
  await expect(portal.beginSignIn({ forceLogin: false, keepRegion: false })).rejects.toMatchObject({
    code: 'response',
  });
});

test('lets a device in mainland China switch to the domestic region on the international login page', async () => {
  resolveTo('GLOBAL', 'CN');
  const options = launch();
  const portal = portalOf(options);
  const { url } = await portal.beginSignIn({ forceLogin: false, keepRegion: false });
  const start = new URL(url);
  expect(start.origin + start.pathname).toBe('https://portal.global.test/app/start');
  const domestic = start.searchParams.get('switch')!;
  expect(new URL(domestic).searchParams.get('client_id')).toBe('cn-mobile');

  let candidate: AccountSessionContext | null = null;
  const session = await portal.completeSignIn(callbackFrom(domestic), {
    validate: async ({ state }) => {
      candidate = options.resolveSessionContext(state);
    },
  });
  expect(candidate).toEqual({
    issuer: 'https://auth.cn.test',
    region: 'CN',
    enterpriseApiBaseUrl: 'https://api.cn.test/v2',
    cloudApiOrigin: 'https://cloud.cn.test',
  });
  expect(session).toMatchObject({ _tag: 'signedIn', subject: 'cn-user' });
  expect(options.resolveSessionContext(session)?.issuer).toBe('https://auth.cn.test');

  // The region outlives the network: a restart signs in to CN without asking Config Service.
  mockCalls.length = 0;
  const restarted = launch();
  await portalOf(restarted).ready;
  expect(portalOf(restarted).getState()).toMatchObject({ subject: 'cn-user' });
  expect(restarted.resolveSessionContext(portalOf(restarted).getState())).toMatchObject({
    issuer: 'https://auth.cn.test',
    region: 'CN',
    cloudApiOrigin: 'https://cloud.cn.test',
  });
  expect(resolveCalls()).toEqual([]);
});

test('signs in to the international region when the person stays there', async () => {
  resolveTo('GLOBAL', 'CN');
  const options = launch();
  const portal = portalOf(options);
  const { url } = await portal.beginSignIn({ forceLogin: false, keepRegion: false });
  const international = new URL(url).searchParams.get('authorize')!;
  const session = await portal.completeSignIn(callbackFrom(international));
  expect(session).toMatchObject({ _tag: 'signedIn', subject: 'global-user' });
  expect(options.resolveSessionContext(session)).toEqual({
    issuer: 'https://auth.global.test',
    region: 'GLOBAL',
    enterpriseApiBaseUrl: 'https://api.global.test/v2',
    cloudApiOrigin: 'https://cloud.global.test',
  });
});

test('a workspace switch or reauthentication stays in the signed-in region', async () => {
  const portal = portalOf(launch());
  const first = await portal.beginSignIn({ forceLogin: false, keepRegion: false });
  await portal.completeSignIn(callbackFrom(first.url));
  // From here on, Config Service resolves to the other region.
  resolveTo('GLOBAL', 'CN');
  mockCalls.length = 0;
  const again = await portal.beginSignIn({ forceLogin: true, keepRegion: true });
  expect(new URL(again.url).origin).toBe('https://auth.cn.test');
  expect(resolveCalls()).toEqual([]);
});

test('reauthenticates an enterprise profile at its own issuer', async () => {
  storeSingleRegionSignIn('GLOBAL');
  // Its session is gone; only the saved registration knows the issuer.
  for (const key of [...mockStore.keys()])
    if (key.includes('.accounts-portal.')) mockStore.delete(key);
  mockActive = { identity: { issuer: 'https://auth.global.test' } };
  const portal = portalOf(launch());
  await portal.ready;
  expect(sdkEndpoints('GLOBAL').filter(allows)).toEqual(sdkEndpoints('GLOBAL'));
  const { url } = await portal.beginSignIn({ forceLogin: true, keepRegion: true });
  expect(new URL(url).origin).toBe('https://auth.global.test');
  expect(resolveCalls()).toEqual([]);
});

test.each(['CN', 'GLOBAL'] as const)(
  'keeps a %s sign-in from a single-region build signed in after upgrading',
  async (region) => {
    const { keys } = storeSingleRegionSignIn(region);
    const sub = region.toLowerCase();
    const options = launch();
    const portal = portalOf(options);
    await portal.ready;
    const session = portal.getState();
    expect(session).toMatchObject({
      _tag: 'signedIn',
      subject: `${sub}-user`,
      profile: { product: 'cloud', profileId: 'p1' },
    });
    expect(options.resolveSessionContext(session)).toEqual({
      issuer: `https://auth.${sub}.test`,
      region,
      enterpriseApiBaseUrl: `https://api.${sub}.test/v2`,
      cloudApiOrigin: `https://cloud.${sub}.test`,
    });
    // Offline: the saved registration places the sign-in without Config Service.
    expect(resolveCalls()).toEqual([]);
    for (const key of keys) expect(mockStore.has(key)).toBe(false);

    // The old refresh token renews at the issuer and client it was issued for.
    await expect(portal.getIdentityTokens()).resolves.toMatchObject({
      accessToken: `${sub}-access-1`,
    });
    const refresh = new URLSearchParams(mockCalls.at(-1)!.body);
    expect(mockCalls.at(-1)!.url).toBe(`https://auth.${sub}.test/oauth/v2/token`);
    expect(Object.fromEntries(refresh)).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'old-refresh',
      client_id: `${sub}-mobile`,
    });

    // Later launches read the moved sign-in.
    const restarted = portalOf(launch());
    await restarted.ready;
    expect(restarted.getState()).toMatchObject({ _tag: 'signedIn', subject: `${sub}-user` });
  },
);

test('keeps a single-region sign-in whose registration is only in SecureStore', async () => {
  storeSingleRegionSignIn('GLOBAL', { cache: false });
  const portal = portalOf(launch());
  await portal.ready;
  expect(portal.getState()).toMatchObject({ _tag: 'signedIn', subject: 'global-user' });
  expect(mockReadSecureItem).toHaveBeenCalledWith(
    expect.stringMatching(/^accounts-portal\.registration\./),
    expect.anything(),
  );
});

test('signs in with the saved registration when Config Service cannot be reached', async () => {
  storeSingleRegionSignIn('GLOBAL');
  mockRoutes.delete(`POST ${CONFIG}/v1/resolve`);
  const portal = portalOf(launch());
  await portal.ready;
  await portal.signOut();
  const { url } = await portal.beginSignIn({ forceLogin: false, keepRegion: false });
  expect(new URL(url).origin).toBe('https://auth.global.test');
  expect(resolveCalls()).toHaveLength(1);
});

test('keeps non-HTTPS and path-bearing product addresses out of the session context', async () => {
  mockRoutes.set(`POST ${CONFIG}/v1/resolve`, () => {
    const data = answer('CN');
    return {
      status: 200,
      body: {
        ...data,
        endpoints: {
          ...data.endpoints,
          api_base_url: 'http://api.cn.test',
          cloud_api_origin: 'https://cloud.cn.test/v1',
        },
      },
    };
  });
  const options = launch();
  const portal = portalOf(options);
  const { url } = await portal.beginSignIn({ forceLogin: false, keepRegion: false });
  const session = await portal.completeSignIn(callbackFrom(url));
  expect(options.resolveSessionContext(session)).toEqual({
    issuer: 'https://auth.cn.test',
    region: 'CN',
    enterpriseApiBaseUrl: undefined,
    cloudApiOrigin: undefined,
  });
  expect(options.resolveSessionContext({ _tag: 'signedOut' } as AuthState)).toBeNull();
});

/** Every URL the SDK calls in one region of `registration`. */
function sdkEndpoints(region: 'CN' | 'GLOBAL') {
  const sub = region.toLowerCase();
  return [
    `https://auth.${sub}.test/oauth/v2/token`,
    `https://auth.${sub}.test/oauth/v2/revoke`,
    `https://auth.${sub}.test/oidc/v1/userinfo`,
    `https://portal.${sub}.test/api/v1/logout`,
    `https://portal.${sub}.test/api/v1/profiles`,
    `https://api.${sub}.test/v2/accounts-portal/v1/enter`,
  ];
}

function allows(url: string) {
  try {
    return mockAssertUrl!(url).toString() === url;
  } catch {
    return false;
  }
}

test('lets the SDK reach Config Service and the region it resolved', async () => {
  const portal = portalOf(launch());
  expect(allows(`${CONFIG}/v1/resolve`)).toBe(true);
  expect(sdkEndpoints('CN').filter(allows)).toEqual([]);
  await portal.beginSignIn({ forceLogin: false, keepRegion: false });
  expect(sdkEndpoints('CN').filter(allows)).toEqual(sdkEndpoints('CN'));
  expect(sdkEndpoints('GLOBAL').filter(allows)).toEqual([]);
});

test('lets the SDK reach the switch target of a Config Service answer', async () => {
  resolveTo('GLOBAL', 'CN');
  const portal = portalOf(launch());
  await portal.beginSignIn({ forceLogin: false, keepRegion: false });
  expect(sdkEndpoints('GLOBAL').filter(allows)).toEqual(sdkEndpoints('GLOBAL'));
  expect(sdkEndpoints('CN').filter(allows)).toEqual(sdkEndpoints('CN'));
});

test('lets the SDK reach the signed-in region after a restart', async () => {
  const portal = portalOf(launch());
  const { url } = await portal.beginSignIn({ forceLogin: false, keepRegion: false });
  await portal.completeSignIn(callbackFrom(url));
  // Without the saved answer, only the SDK's restored region is known.
  mockMmkv.clear();
  mockCalls.length = 0;
  const restarted = portalOf(launch());
  expect(sdkEndpoints('CN').filter(allows)).toEqual([]);
  await restarted.ready;
  expect(sdkEndpoints('CN').filter(allows)).toEqual(sdkEndpoints('CN'));
  expect(resolveCalls()).toEqual([]);
});

test('completes a sign-in that was started before a restart', async () => {
  resolveTo('GLOBAL', 'CN');
  const { url } = await portalOf(launch()).beginSignIn({ forceLogin: false, keepRegion: false });
  const domestic = new URL(url).searchParams.get('switch')!;
  const restarted = portalOf(launch());
  await expect(restarted.completeSignIn(callbackFrom(domestic))).resolves.toMatchObject({
    _tag: 'signedIn',
    subject: 'cn-user',
  });
});

test('rejects SDK requests outside the endpoints of known regions', async () => {
  const portal = portalOf(launch());
  await portal.beginSignIn({ forceLogin: false, keepRegion: false });
  for (const url of [
    'https://unknown.test/oauth/v2/token',
    'https://auth.cn.test/api/v1/profiles',
    'https://api.cn.test/accounts-portal/v1/enter',
    'https://portal.cn.test/api/v1/native/flows',
    'https://config.test/v1/other',
    'http://auth.cn.test/oauth/v2/token',
    'https://auth.cn.test/oauth/v2/token?leak=1',
    'https://user@auth.cn.test/oauth/v2/token',
  ])
    expect(() => mockAssertUrl!(url)).toThrow();
});

test('learns no endpoints from a malformed Config Service answer', async () => {
  mockRoutes.set(`POST ${CONFIG}/v1/resolve`, () => ({
    status: 200,
    body: { ...answer('CN'), region: 'ELSEWHERE' },
  }));
  const portal = portalOf(launch());
  await expect(portal.beginSignIn({ forceLogin: false, keepRegion: false })).rejects.toThrow();
  expect(sdkEndpoints('CN').filter(allows)).toEqual([]);
  launch();
  expect(sdkEndpoints('CN').filter(allows)).toEqual([]);
});

test.each(['CN', 'GLOBAL'] as const)(
  'guest browsing discovers the %s catalog without creating a login registration',
  async (region) => {
    resolveTo(region);
    const signal = new AbortController().signal;
    await expect(resolvePublicCatalogOrigin(CONFIG, 'ios', signal)).resolves.toBe(
      `https://cloud.${region.toLowerCase()}.test`,
    );
    expect(JSON.parse(resolveCalls()[0]!.body)).toMatchObject({
      client: 'mobile',
      platform: 'ios',
      app_version: '0.8.0',
    });
    expect(mockStore.size).toBe(0);
  },
);

const withEndpoints = (endpoints: Record<string, string | undefined>) => ({
  status: 200,
  body: { ...answer('CN'), endpoints: { ...answer('CN').endpoints, ...endpoints } },
});

test.each([
  ['a malformed answer', { status: 200, body: { ...answer('CN'), region: 'UNKNOWN' } }, 'response'],
  ['an unavailable Config Service', { status: 503, body: {} }, 'unavailable'],
  ['an unreachable Config Service', undefined, 'connection'],
  [
    'no region for this app',
    { status: 422, body: { error: { code: 'REGION_UNAVAILABLE' } } },
    'unavailable',
  ],
  [
    'an answer without a Cloud origin',
    withEndpoints({ cloud_api_origin: undefined }),
    'unavailable',
  ],
  [
    'a Cloud address with a path',
    withEndpoints({ cloud_api_origin: 'https://cloud.cn.test/v1' }),
    'unavailable',
  ],
] as const)('guest browsing reports %s as %s', async (_case, reply, code) => {
  if (reply) mockRoutes.set(`POST ${CONFIG}/v1/resolve`, () => reply);
  else mockRoutes.delete(`POST ${CONFIG}/v1/resolve`);
  const signal = new AbortController().signal;
  await expect(resolvePublicCatalogOrigin(CONFIG, 'ios', signal)).rejects.toMatchObject({ code });
});

test('pendingCommunitySignIn marks, clears, and consumes once via MMKV', () => {
  const options = launch();
  const pending = options.pendingCommunitySignIn;
  expect(pending).toBeDefined();
  expect(pending!.consume()).toBe(false);

  pending!.mark();
  expect(pending!.consume()).toBe(true);
  expect(pending!.consume()).toBe(false);

  pending!.mark();
  pending!.clear?.();
  expect(pending!.consume()).toBe(false);
});
