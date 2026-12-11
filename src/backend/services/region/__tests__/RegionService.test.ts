import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import { LATEST_PRIVACY_POLICY_VERSION } from '@/shared/utils/privacyConsent';

import { RegionService } from '../RegionService';

const mockRequest = jest.fn();
let mockConfigOrigin: unknown = 'https://config.test';
let mockPlatform: string = 'ios';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return { version: '0.8.0', extra: { configServiceOrigin: mockConfigOrigin } };
    },
  },
}));
jest.mock('react-native', () => ({
  Platform: {
    get OS() {
      return mockPlatform;
    },
  },
}));
// The Accounts Portal SDK reaches Config Service through the app's fetch bridge and HTTP client.
jest.mock('@/backend/services/http/createHttpClient', () => ({
  createHttpClient: () => ({ request: (request: unknown) => mockRequest(request) }),
}));

/** A Config Service answer for the mobile client, as the HTTP client returns it. */
function reply(data: unknown, status = 200) {
  return { status, data: JSON.stringify(data), headers: {} };
}

function answer(region: string, status = 200) {
  return reply(
    {
      schema_version: 1,
      requires_region_selection: false,
      region,
      oidc_client_id: 'mobile',
      redirect_uri: 'cherrystudio://auth/callback',
      scopes: ['openid', 'profile', 'offline_access'],
      endpoints: { issuer: 'https://auth.test', portal_url: 'https://portal.test' },
    },
    status,
  );
}

/** Holds the next Config Service request open until `finish` answers it. */
function holdRequest() {
  let answerFn!: (value: unknown) => void;
  const started = new Promise<void>((resolve) => {
    mockRequest.mockImplementation(() => {
      resolve();
      return new Promise((answered) => {
        answerFn = answered;
      });
    });
  });
  return { started, finish: (value: unknown) => answerFn(value) };
}
let region: RegionService;
let enabled: boolean;
let version: string;
const consentListeners = new Map<string, Set<() => void>>();
const preferences = {
  getCachedValue: () => version,
  getMultipleCached: () => ({ enabled, version }),
  subscribeChange: (key: string) => (listener: () => void) => {
    const listeners = consentListeners.get(key) ?? new Set();
    listeners.add(listener);
    consentListeners.set(key, listeners);
    return () => listeners.delete(listener);
  },
};

beforeEach(async () => {
  mockRequest.mockReset();
  mockConfigOrigin = 'https://config.test';
  mockPlatform = 'ios';
  enabled = true;
  version = LATEST_PRIVACY_POLICY_VERSION;
  consentListeners.clear();
  await installTestHost({ PreferenceService: preferences });
  region = new RegionService();
  await region._doInit();
});
afterEach(async () => {
  await region._doStop();
  await uninstallTestHost();
  jest.restoreAllMocks();
});

test('shares one Config Service resolve lookup across consumers and keeps it for the app session', async () => {
  let now = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  mockRequest.mockResolvedValueOnce(answer('CN')).mockResolvedValueOnce(answer('GLOBAL'));
  await expect(Promise.all([region.getRegion(), region.getRegion()])).resolves.toEqual([
    'CN',
    'CN',
  ]);
  now = 60 * 60 * 1_000;
  await expect(region.getRegion()).resolves.toBe('CN');
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockRequest).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'POST',
      path: '/v1/resolve',
      credentials: 'omit',
      redirect: 'error',
      maxResponseBytes: 32 * 1024,
      timeoutMs: 5_000,
    }),
  );
  expect(JSON.parse(mockRequest.mock.calls[0]![0].body)).toMatchObject({
    client: 'mobile',
    platform: 'ios',
    app_version: '0.8.0',
    signals: expect.any(Object),
  });
});

test('retries a failed cold-start lookup after the 30-second backoff and pins the eventual success', async () => {
  let now = 100_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  mockRequest.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(answer('GLOBAL'));
  await expect(region.getRegion()).resolves.toBeNull();
  now += 29_999;
  await expect(region.getRegion()).resolves.toBeNull();
  expect(mockRequest).toHaveBeenCalledTimes(1);

  now += 2;
  await expect(region.getRegion()).resolves.toBe('GLOBAL');
  await expect(region.getRegion()).resolves.toBe('GLOBAL');
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

test('non-200 Config Service responses stay unknown during backoff and stay retryable afterward', async () => {
  let now = 100_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  mockRequest.mockResolvedValueOnce(answer('CN', 503)).mockResolvedValueOnce(answer('CN'));

  await expect(region.getRegion()).resolves.toBeNull();
  await expect(region.getRegion()).resolves.toBeNull();
  expect(mockRequest).toHaveBeenCalledTimes(1);

  now += 30_001;
  await expect(region.getRegion()).resolves.toBe('CN');
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

test.each([JSON.parse(answer('EU').data), { region: 'CN' }, { country_code: 'US' }, null])(
  'malformed Config Service response %j keeps the region unknown without pinning failure',
  async (data) => {
    let now = 100_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    mockRequest.mockResolvedValueOnce(reply(data)).mockResolvedValueOnce(answer('GLOBAL'));
    await expect(region.getRegion()).resolves.toBeNull();
    await expect(region.getRegion()).resolves.toBeNull();
    expect(mockRequest).toHaveBeenCalledTimes(1);

    now += 30_001;
    await expect(region.getRegion()).resolves.toBe('GLOBAL');
  },
);

test.each([undefined, 'http://config.test', 'https://config.test/subpath'])(
  'missing or invalid Config Service origin (%s) skips requests and returns null',
  async (origin) => {
    mockConfigOrigin = origin;
    await expect(region.getRegion()).resolves.toBeNull();
    expect(mockRequest).not.toHaveBeenCalled();
  },
);

test('unsupported platforms skip Config Service requests and return null', async () => {
  mockPlatform = 'web';
  await expect(region.getRegion()).resolves.toBeNull();
  expect(mockRequest).not.toHaveBeenCalled();
});

test.each([
  { decision: 'unanswered', consentEnabled: false, policyVersion: '' },
  { decision: 'declined', consentEnabled: false, policyVersion: LATEST_PRIVACY_POLICY_VERSION },
  { decision: 'accepted', consentEnabled: true, policyVersion: LATEST_PRIVACY_POLICY_VERSION },
])(
  'detects the session region with an $decision privacy disclosure',
  async ({ consentEnabled, policyVersion }) => {
    enabled = consentEnabled;
    version = policyVersion;
    mockRequest.mockResolvedValue(answer('GLOBAL'));
    await expect(region.getRegion()).resolves.toBe('GLOBAL');
    await expect(region.getRegion()).resolves.toBe('GLOBAL');
    expect(mockRequest).toHaveBeenCalledTimes(1);
  },
);

test('changing consent neither aborts a lookup nor resets the session region', async () => {
  const { started, finish } = holdRequest();
  const detected = region.getRegion();
  await started;
  enabled = false;
  consentListeners.get('app.privacy.data_collection.enabled')?.forEach((listener) => listener());
  expect(mockRequest.mock.calls[0]![0].signal.aborted).toBe(false);
  finish(answer('CN'));
  await expect(detected).resolves.toBe('CN');
  enabled = true;
  consentListeners.get('app.privacy.data_collection.enabled')?.forEach((listener) => listener());
  enabled = false;
  consentListeners.get('app.privacy.data_collection.enabled')?.forEach((listener) => listener());
  await expect(region.getRegion()).resolves.toBe('CN');
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

test('disposal aborts a pending lookup and rejects its late region', async () => {
  const { started, finish } = holdRequest();
  const detected = region.getRegion();
  await started;
  const rejected = expect(detected).rejects.toMatchObject({ name: 'AbortError' });
  const stopping = region._doStop();
  finish(answer('CN'));
  await Promise.all([rejected, stopping]);
  expect(mockRequest.mock.calls[0]![0].signal.aborted).toBe(true);
});
