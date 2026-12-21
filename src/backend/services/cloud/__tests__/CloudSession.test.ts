import { fetch as expoFetch } from 'expo/fetch';

import { AccountError } from '@/shared/contracts/account';
import { CloudAccessError, type CloudDistributionChannel } from '@/shared/contracts/cloud';

import { CloudSession, type CloudIdentity } from '../CloudSession';
import { cloudSnapshot } from './_cloudFixtures';

const mockRequest = jest.fn();
let mockNonce = 0;
let mockUseRealHttp = false;
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('@/backend/services/http', () => ({
  createHttpClient: (options: unknown) =>
    mockUseRealHttp
      ? jest.requireActual('@/backend/services/http').createHttpClient(options)
      : { request: mockRequest },
  isHttpError: (error: unknown) => error instanceof Error && error.name === 'HttpError',
}));
jest.mock('@/backend/utils/defaultAppHeaders', () => ({ defaultAppHeaders: () => ({}) }));
jest.mock('../cloudDevice', () => ({
  cloudSignatureHeaders: (
    _device: unknown,
    id: string,
    method: string,
    path: string,
    body: string,
  ) => ({
    'Cherry-Device-ID': id,
    'Cherry-Request-ID': String(++mockNonce),
    ...(!mockUseRealHttp && { signatureInput: [method, path, body].join('\n') }),
  }),
}));

function setup(
  origin = 'https://cloud.example',
  distributionChannel: CloudDistributionChannel | null = null,
) {
  const source = {
    getIdentity: jest.fn(
      (): CloudIdentity => ({
        key: 'a',
        profileId: 'account-a',
        apiOrigin: origin,
      }),
    ),
    getTokens: jest.fn(async () => ({ accessToken: 'idp-access', idToken: 'idp-id' })),
    subscribe: () => () => {},
  };
  const controller = new AbortController();
  const session = new CloudSession(
    origin,
    source.getIdentity(),
    source,
    { publicKey: 'public', machineCode: 'machine', platform: 'ios', sign: () => 'signature' },
    '0.5.1',
    controller.signal,
    distributionChannel,
  );
  return { session, source, controller };
}
const entry = (expiresIn = 3600) => ({
  data: {
    token_set: {
      access_token: 'cloud-access',
      refresh_token: 'cloud-refresh',
      session_id: 'session-id',
      expires_in: expiresIn,
    },
    account: cloudSnapshot().account,
  },
});
beforeEach(() => mockRequest.mockReset());

test.each([
  { retryAfter: undefined, cooldownMs: 30_000 },
  { retryAfter: 'invalid', cooldownMs: 30_000 },
  { retryAfter: '5', cooldownMs: 5_000 },
  { retryAfter: 'Thu, 01 Jan 2026 00:01:00 GMT', cooldownMs: 60_000 },
])('honors a bounded per-path 429 cooldown for $retryAfter', async ({ retryAfter, cooldownMs }) => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  try {
    const { session } = setup();
    const path = '/api/v1/account';
    const failure = Object.assign(new Error('Rate limited'), {
      name: 'HttpError',
      status: 429,
      retryAfter,
    });
    mockRequest
      .mockResolvedValueOnce(entry())
      .mockRejectedValueOnce(failure)
      .mockResolvedValue({ data: {} });
    await expect(session.get(path)).rejects.toBe(failure);
    clock.mockReturnValue(now + cooldownMs - 1);
    await expect(session.get(path)).rejects.toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
      retryable: false,
    });
    expect(mockRequest).toHaveBeenCalledTimes(2);
    await expect(session.get('/api/v1/account/plans')).resolves.toEqual({});
    clock.mockReturnValue(now + cooldownMs);
    await expect(session.get(path)).resolves.toEqual({});
    expect(mockRequest).toHaveBeenCalledTimes(4);
  } finally {
    clock.mockRestore();
  }
});

test('shares the 429 cooldown across parameterized requests with the same log path', async () => {
  const { session } = setup();
  const logPath = '/api/v1/account/billing/alipay/quote';
  const firstPath = `${logPath}?plan_id=plus`;
  const secondPath = `${logPath}?plan_id=pro`;
  const failure = Object.assign(new Error('Rate limited'), {
    name: 'HttpError',
    status: 429,
    retryAfter: '5',
  });
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  try {
    mockRequest
      .mockResolvedValueOnce(entry())
      .mockRejectedValueOnce(failure)
      .mockResolvedValue({ data: {} });
    await expect(session.get(firstPath, { logPath })).rejects.toBe(failure);
    await expect(session.get(secondPath, { logPath })).rejects.toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
    });
    expect(mockRequest).toHaveBeenCalledTimes(2);

    clock.mockReturnValue(now + 5_000);
    await expect(session.get(secondPath, { logPath })).resolves.toEqual({});
    expect(mockRequest).toHaveBeenLastCalledWith(expect.objectContaining({ path: secondPath }));
  } finally {
    clock.mockRestore();
  }
});

test('keeps the longer 429 cooldown when a concurrent response arrives with a shorter delay', async () => {
  const { session } = setup();
  const path = '/api/v1/account';
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const longer = Promise.withResolvers<never>();
  const shorter = Promise.withResolvers<never>();
  const bothStarted = Promise.withResolvers<void>();
  const rateLimit = (retryAfter: string) =>
    Object.assign(new Error('Rate limited'), { name: 'HttpError', status: 429, retryAfter });
  try {
    mockRequest
      .mockResolvedValueOnce(entry())
      .mockReturnValueOnce(longer.promise)
      .mockImplementationOnce(() => {
        bothStarted.resolve();
        return shorter.promise;
      })
      .mockResolvedValue({ data: {} });
    const first = expect(session.get(path)).rejects.toMatchObject({ retryAfter: '60' });
    const second = expect(session.get(path)).rejects.toMatchObject({ retryAfter: '5' });
    await bothStarted.promise;
    longer.reject(rateLimit('60'));
    await first;
    shorter.reject(rateLimit('5'));
    await second;

    clock.mockReturnValue(now + 59_999);
    await expect(session.get(path)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(mockRequest).toHaveBeenCalledTimes(3);

    clock.mockReturnValue(now + 60_000);
    await expect(session.get(path)).resolves.toEqual({});
  } finally {
    clock.mockRestore();
  }
});

test('concurrent reads share device-bound product entry and never send IdP credentials to model routes', async () => {
  const { session } = setup();
  mockRequest.mockImplementation(async ({ path }) =>
    path === '/accounts-portal/v1/enter' ? entry() : { data: {} },
  );
  await Promise.all([
    session.get('/api/v1/account'),
    session.get('/v1/models?limit=1000&catalog=full'),
  ]);
  const requests = mockRequest.mock.calls.map(([request]) => request);
  expect(requests.filter((request) => request.path === '/accounts-portal/v1/enter')).toEqual([
    expect.objectContaining({
      redirect: 'error',
      headers: expect.objectContaining({ authorization: 'Bearer idp-access' }),
      body: expect.objectContaining({
        id_token: 'idp-id',
        profile: 'account-a',
        device_public_key: 'public',
        machine_code: 'machine',
        platform: 'ios',
        client_version: '0.5.1',
      }),
    }),
  ]);
  expect(requests.filter((request) => request.method === 'GET')).toEqual([
    expect.objectContaining({
      headers: expect.objectContaining({
        authorization: 'Bearer cloud-access',
        'Cherry-Device-ID': 'device-id',
      }),
    }),
    expect.objectContaining({
      headers: expect.objectContaining({
        authorization: 'Bearer cloud-access',
        'Cherry-Device-ID': 'device-id',
      }),
    }),
  ]);
});

test('rotation signs exact refresh JSON without a bearer header', async () => {
  const { session } = setup(undefined, 'production-ios');
  mockRequest.mockResolvedValueOnce(entry(1));
  await session.headers('GET', '/v1/models?limit=1000&catalog=full');
  mockRequest.mockResolvedValueOnce({
    data: { token_set: { ...entry().data.token_set, access_token: 'rotated-access' } },
  });
  expect(await session.headers('GET', '/v1/models?limit=1000&catalog=full')).toMatchObject({
    authorization: 'Bearer rotated-access',
  });
  const request = mockRequest.mock.calls[1][0];
  expect(mockRequest.mock.calls[0][0].body.distribution_channel).toBe('production-ios');
  expect(request.path).toBe('/api/v1/product-sessions/refresh');
  expect(request.headers).not.toHaveProperty('authorization');
  expect(request.headers.signatureInput).toBe(`POST\n${request.path}\n${request.body}`);
  expect(JSON.parse(request.body)).toEqual({
    session_id: 'session-id',
    refresh_token: 'cloud-refresh',
  });
});

test('omits distribution_channel from device entry when no channel is configured', async () => {
  const { session } = setup();
  mockRequest.mockResolvedValueOnce(entry());
  await session.reenter();
  expect(mockRequest.mock.calls[0][0].body).not.toHaveProperty('distribution_channel');
});

test('concurrent re-entry replaces the active session through one fresh device entry', async () => {
  const { session, source } = setup(undefined, 'production-ios');
  mockRequest.mockResolvedValue(entry());
  await session.headers('GET', '/api/v1/account');

  await Promise.all([
    session.reenter(),
    session.reenter(),
    session.headers('GET', '/api/v1/account'),
  ]);

  expect(source.getTokens).toHaveBeenCalledTimes(2);
  expect(mockRequest).toHaveBeenCalledTimes(2);
  expect(mockRequest.mock.lastCall?.[0]).toMatchObject({
    path: '/accounts-portal/v1/enter',
    body: { distribution_channel: 'production-ios' },
  });
});

test('re-entry replaces an in-flight credential rotation before later signed requests', async () => {
  const { session } = setup();
  const rotated = { data: { token_set: entry().data.token_set } };
  let completeRotation!: (value: typeof rotated) => void;
  const rotation = new Promise<typeof rotated>((resolve) => {
    completeRotation = resolve;
  });
  const entered = entry();
  entered.data.token_set.access_token = 'fresh-entry';
  mockRequest
    .mockResolvedValueOnce(entry(1))
    .mockReturnValueOnce(rotation)
    .mockResolvedValueOnce(entered);

  await session.headers('GET', '/api/v1/account');
  const rotating = session.headers('GET', '/api/v1/account');
  const reentering = Promise.all([session.reenter(), session.reenter()]);
  completeRotation(rotated);
  await Promise.all([rotating, reentering]);

  expect(await session.headers('GET', '/api/v1/account')).toMatchObject({
    authorization: 'Bearer fresh-entry',
  });
  expect(mockRequest.mock.calls.map(([request]) => request.path)).toEqual([
    '/accounts-portal/v1/enter',
    '/api/v1/product-sessions/refresh',
    '/accounts-portal/v1/enter',
  ]);
});

test('a queued re-entry stops when the in-flight rotation reports ACCOUNT_CLOSED', async () => {
  const { session } = setup();
  const rotation = Promise.withResolvers<never>();
  mockRequest.mockResolvedValueOnce(entry(1)).mockReturnValueOnce(rotation.promise);
  await session.headers('GET', '/api/v1/account');

  const rotating = session.headers('GET', '/api/v1/account');
  const reentering = session.reenter();
  const refusal = Object.assign(new Error('ACCOUNT_CLOSED'), {
    name: 'HttpError',
    status: 401,
    code: 'ACCOUNT_CLOSED',
  });
  rotation.reject(refusal);
  await expect(rotating).rejects.toBe(refusal);
  await expect(reentering).rejects.toBe(refusal);
  expect(mockRequest.mock.calls.map(([request]) => request.path)).toEqual([
    '/accounts-portal/v1/enter',
    '/api/v1/product-sessions/refresh',
  ]);
});

test('serializes a signed JSON POST once and retries it with a fresh signature', async () => {
  const { session } = setup();
  const path = '/api/v1/account/billing/web-checkout';
  const body = { toJSON: jest.fn(() => ({ plan_id: 'plus' })) };
  const replay = Object.assign(new Error('Replayed'), {
    name: 'HttpError',
    status: 409,
    code: 'REQUEST_REPLAYED',
  });
  mockRequest
    .mockResolvedValueOnce(entry())
    .mockRejectedValueOnce(replay)
    .mockResolvedValueOnce({ data: { accepted: true } });

  await expect(
    session.postJson<{ accepted: boolean }>(path, body, { logPath: path, timeoutMs: 5000 }),
  ).resolves.toEqual({ accepted: true });
  expect(body.toJSON).toHaveBeenCalledTimes(1);
  const [first, second] = mockRequest.mock.calls.slice(1).map(([request]) => request);
  for (const request of [first, second]) {
    expect(request).toMatchObject({
      method: 'POST',
      path,
      logPath: path,
      timeoutMs: 5000,
      credentials: 'omit',
      redirect: 'error',
      body: '{"plan_id":"plus"}',
      maxResponseBytes: 2 * 1024 * 1024,
      headers: {
        'content-type': 'application/json',
        signatureInput: `POST\n${path}\n{"plan_id":"plus"}`,
      },
    });
    expect(request.headers).not.toHaveProperty('content-encoding');
  }
  expect(first.headers['Cherry-Request-ID']).not.toBe(second.headers['Cherry-Request-ID']);
});

test('shares the per-path cooldown between signed JSON and empty POSTs', async () => {
  const { session } = setup();
  const path = '/api/v1/account/billing/web-checkout';
  const failure = Object.assign(new Error('Rate limited'), { name: 'HttpError', status: 429 });
  mockRequest
    .mockResolvedValueOnce(entry())
    .mockRejectedValueOnce(failure)
    .mockResolvedValue({ data: {} });
  await expect(session.postJson(path, null)).rejects.toBe(failure);
  expect(mockRequest.mock.lastCall?.[0].body).toBe('{}');
  await expect(session.postEmpty(path)).rejects.toMatchObject({
    code: 'RATE_LIMITED',
    statusCode: 429,
  });
  expect(mockRequest).toHaveBeenCalledTimes(2);
  await expect(session.postJson('/api/v1/account/billing/store/associate', {})).resolves.toEqual(
    {},
  );
});

test('signs the AMD entry POST with zero body bytes and the Product Session', async () => {
  const { session } = setup();
  mockRequest.mockResolvedValueOnce(entry()).mockResolvedValueOnce({ data: {} });
  const path = '/api/v1/amd/desktop/entry';
  await session.postEmpty(path);
  const request = mockRequest.mock.calls[1][0];
  expect(request).toMatchObject({
    method: 'POST',
    path,
    redirect: 'error',
    credentials: 'omit',
    headers: { authorization: 'Bearer cloud-access', signatureInput: `POST\n${path}\n` },
  });
  expect(request).not.toHaveProperty('body');
});

test('a late product-entry response cannot reopen an account after replacement', async () => {
  const { session, source } = setup();
  let resolve!: (value: ReturnType<typeof entry>) => void;
  mockRequest.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const pending = session.headers('GET', '/v1/models?limit=1000&catalog=full');
  await Promise.resolve();
  source.getIdentity.mockReturnValue({ ...source.getIdentity(), key: 'b', profileId: 'account-b' });
  resolve(entry());
  await expect(pending).rejects.toMatchObject({ code: 'cloud_signed_out' });
});

test.each([{ apiOrigin: 'https://replacement.example' }])(
  'a service address change invalidates a session even when the source identity key is unchanged: %j',
  async (service) => {
    const { session, source } = setup();
    source.getIdentity.mockReturnValue({ ...source.getIdentity(), ...service });
    await expect(session.get('/v1/models?limit=1000&catalog=full')).rejects.toMatchObject({
      code: 'cloud_signed_out',
    });
    expect(mockRequest).not.toHaveBeenCalled();
  },
);

test.each(['SESSION_EXPIRED', 'REAUTH_REQUIRED', 'REQUEST_REPLAYED'])(
  'recovers %s once and signs the same catalog target again',
  async (code) => {
    const { session } = setup();
    const path = '/v1/models?limit=1000&catalog=full';
    const failure = Object.assign(new Error(code), {
      name: 'HttpError',
      status: code === 'REQUEST_REPLAYED' ? 409 : 401,
      code,
    });
    mockRequest.mockResolvedValueOnce(entry()).mockRejectedValueOnce(failure);
    if (code !== 'REQUEST_REPLAYED') mockRequest.mockResolvedValueOnce(entry());
    mockRequest.mockResolvedValueOnce({ data: { data: [] } });
    await expect(session.get(path)).resolves.toEqual({ data: [] });
    const calls = mockRequest.mock.calls.map(([request]) => request);
    expect(calls.filter((request) => request.path === path)).toHaveLength(2);
    if (code === 'SESSION_EXPIRED') expect(calls[2].path).toBe('/api/v1/product-sessions/refresh');
    if (code === 'REAUTH_REQUIRED') expect(calls[2].path).toBe('/accounts-portal/v1/enter');
  },
);

test('falls back to device entry when refresh returns SESSION_EXPIRED', async () => {
  const { session } = setup();
  mockRequest
    .mockResolvedValueOnce(entry(1))
    .mockRejectedValueOnce(
      Object.assign(new Error('SESSION_EXPIRED'), {
        name: 'HttpError',
        status: 401,
        code: 'SESSION_EXPIRED',
      }),
    )
    .mockResolvedValueOnce(entry(3600));
  await session.headers('GET', '/api/v1/account');
  await expect(session.headers('GET', '/api/v1/account')).resolves.toMatchObject({
    authorization: 'Bearer cloud-access',
  });
  expect(mockRequest.mock.calls.map(([request]) => request.path)).toEqual([
    '/accounts-portal/v1/enter',
    '/api/v1/product-sessions/refresh',
    '/accounts-portal/v1/enter',
  ]);
});

test.each([
  [
    '409 REQUEST_REPLAYED',
    Object.assign(new Error('REQUEST_REPLAYED'), {
      name: 'HttpError',
      kind: 'http',
      status: 409,
      code: 'REQUEST_REPLAYED',
    }),
  ],
  [
    '503 http error',
    Object.assign(new Error('Unavailable'), {
      name: 'HttpError',
      kind: 'http',
      status: 503,
    }),
  ],
  [
    'network error',
    Object.assign(new Error('Network down'), {
      name: 'HttpError',
      kind: 'network',
    }),
  ],
  [
    'timeout error',
    Object.assign(new Error('Timed out'), {
      name: 'HttpError',
      kind: 'timeout',
    }),
  ],
])(
  'retries refresh after %s with the same refresh token and a new signature',
  async (_label, failure) => {
    jest.useFakeTimers();
    try {
      const { session } = setup();
      mockRequest
        .mockResolvedValueOnce(entry(1))
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce({
          data: { token_set: { ...entry(3600).data.token_set, access_token: 'recovered-access' } },
        });

      await session.headers('GET', '/api/v1/account');
      const pending = session.headers('GET', '/api/v1/account');
      await jest.runAllTimersAsync();
      await expect(pending).resolves.toMatchObject({
        authorization: 'Bearer recovered-access',
      });

      const refreshes = mockRequest.mock.calls
        .slice(1)
        .map(([request]) => request)
        .filter((request) => request.path === '/api/v1/product-sessions/refresh');
      expect(refreshes).toHaveLength(2);
      expect(refreshes.map((request) => JSON.parse(request.body).refresh_token)).toEqual([
        'cloud-refresh',
        'cloud-refresh',
      ]);
      expect(refreshes[0].headers['Cherry-Request-ID']).not.toBe(
        refreshes[1].headers['Cherry-Request-ID'],
      );
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  },
);

test('stops retrying refresh before the 45-second window expires with no leaked timers', async () => {
  jest.useFakeTimers();
  try {
    const { session } = setup();
    const failure = Object.assign(new Error('Unavailable'), {
      name: 'HttpError',
      kind: 'http',
      status: 503,
    });
    mockRequest.mockResolvedValueOnce(entry(1)).mockRejectedValue(failure);

    await session.headers('GET', '/api/v1/account');
    const pending = session.headers('GET', '/api/v1/account');
    const expectation = expect(pending).rejects.toBe(failure);
    await jest.runAllTimersAsync();
    await expectation;

    const refreshes = mockRequest.mock.calls.filter(
      ([request]) => request.path === '/api/v1/product-sessions/refresh',
    );
    expect(refreshes.length).toBeGreaterThan(1);
    expect(refreshes.length).toBeLessThanOrEqual(6);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test('does not retry refresh on 403 or when aborted during backoff', async () => {
  jest.useFakeTimers();
  try {
    const { session } = setup();
    const forbidden = Object.assign(new Error('Forbidden'), {
      name: 'HttpError',
      kind: 'http',
      status: 403,
    });
    mockRequest.mockResolvedValueOnce(entry(1)).mockRejectedValueOnce(forbidden);
    await session.headers('GET', '/api/v1/account');
    await expect(session.headers('GET', '/api/v1/account')).rejects.toBe(forbidden);
    expect(
      mockRequest.mock.calls.filter(
        ([request]) => request.path === '/api/v1/product-sessions/refresh',
      ),
    ).toHaveLength(1);

    const { session: abortedSession, controller } = setup();
    const replay = Object.assign(new Error('REQUEST_REPLAYED'), {
      name: 'HttpError',
      kind: 'http',
      status: 409,
      code: 'REQUEST_REPLAYED',
    });
    mockRequest.mockResolvedValueOnce(entry(1)).mockRejectedValueOnce(replay);
    await abortedSession.headers('GET', '/api/v1/account');
    const pending = abortedSession.headers('GET', '/api/v1/account');
    await Promise.resolve();
    controller.abort(new Error('cancelled'));
    await expect(pending).rejects.toThrow();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test.each(['ACCOUNT_DISABLED', 'ACCOUNT_CLOSED'])(
  'stops the signed request when refresh returns %s',
  async (code) => {
    const { session } = setup();
    mockRequest
      .mockResolvedValueOnce(entry(1))
      .mockRejectedValueOnce(
        Object.assign(new Error(code), { name: 'HttpError', status: 401, code }),
      );
    await session.headers('GET', '/api/v1/account');
    await expect(session.get('/api/v1/account')).rejects.toMatchObject({ status: 401, code });
    expect(mockRequest.mock.calls.map(([request]) => request.path)).toEqual([
      '/accounts-portal/v1/enter',
      '/api/v1/product-sessions/refresh',
    ]);
  },
);

test('does not retry an account read refused with ACCOUNT_CLOSED', async () => {
  const { session } = setup();
  const error = Object.assign(new Error('ACCOUNT_CLOSED'), {
    name: 'HttpError',
    status: 401,
    code: 'ACCOUNT_CLOSED',
  });
  mockRequest.mockResolvedValueOnce(entry()).mockRejectedValueOnce(error);
  await expect(session.get('/api/v1/account')).rejects.toBe(error);
  expect(mockRequest.mock.calls.map(([request]) => request.path)).toEqual([
    '/accounts-portal/v1/enter',
    '/api/v1/account',
  ]);
});

const officialOrigin = 'https://cherry-studio-relay.cherryai.com';
const cloudOrigin = 'https://cloud.cherryai.com';
const grantPath = '/api/v1/relay/grants';
const grantResponse = (
  grant: string,
  audience = officialOrigin,
  expiresAt = Date.now() + 120_000,
) => ({
  data: {
    grant_type: 'cherry-relay-grant/v1',
    grant,
    audience,
    expires_at: new Date(expiresAt).toISOString(),
  },
});

test('signs the empty official Relay request and coalesces grant issuance and replacement', async () => {
  const { session, controller } = setup(cloudOrigin);
  mockRequest
    .mockResolvedValueOnce(entry())
    .mockResolvedValueOnce(grantResponse('first.signature'))
    .mockResolvedValueOnce(grantResponse('second.signature'));

  const request = () => session.getRelayGrant(officialOrigin);
  await expect(Promise.all([request(), request(), request()])).resolves.toEqual(
    Array.from({ length: 3 }, () => ({ value: 'first.signature', signal: controller.signal })),
  );
  expect(mockRequest).toHaveBeenCalledTimes(2);
  expect(mockRequest.mock.calls[1][0]).toMatchObject({
    method: 'POST',
    path: grantPath,
    headers: {
      authorization: 'Bearer cloud-access',
      signatureInput: `POST\n${grantPath}\n`,
    },
    redirect: 'error',
    credentials: 'omit',
  });
  expect(mockRequest.mock.calls[1][0]).not.toHaveProperty('body');

  const replace = () => session.getRelayGrant(officialOrigin, 'first.signature');
  await expect(Promise.all([replace(), replace()])).resolves.toEqual(
    Array.from({ length: 2 }, () => ({ value: 'second.signature', signal: controller.signal })),
  );
  await expect(request()).resolves.toMatchObject({ value: 'second.signature' });
  expect(mockRequest).toHaveBeenCalledTimes(3);
});

test('refreshes a near-expiry Relay grant and rejects a late answer after sign-out', async () => {
  const { session, controller } = setup(cloudOrigin);
  const firstExpiry = Date.now() + 1000;
  mockRequest
    .mockResolvedValueOnce(entry())
    .mockResolvedValueOnce(grantResponse('expiring.signature', officialOrigin, firstExpiry));
  let reply!: (response: ReturnType<typeof grantResponse>) => void;
  let started!: () => void;
  const startedRequest = new Promise<void>((resolve) => {
    started = resolve;
  });
  mockRequest.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        reply = resolve;
        started();
      }),
  );
  await expect(session.getRelayGrant(officialOrigin)).resolves.toMatchObject({
    value: 'expiring.signature',
  });
  const pending = session.getRelayGrant(officialOrigin);
  await startedRequest;
  controller.abort();
  reply(grantResponse('late.signature'));
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
});

test('rejects wrong-region and invalid grant responses before exposing a credential', async () => {
  const { session } = setup(cloudOrigin);
  await expect(
    session.getRelayGrant('https://cherry-studio-relay.cherryai.com.cn'),
  ).rejects.toMatchObject({
    reason: 'relay-region-mismatch',
    retryable: false,
  });
  expect(mockRequest).not.toHaveBeenCalled();
  mockRequest
    .mockResolvedValueOnce(entry())
    .mockResolvedValueOnce(grantResponse('first.signature', 'https://other.example'));
  await expect(session.getRelayGrant(officialOrigin)).rejects.toMatchObject({
    reason: 'relay-unavailable',
  });
  mockRequest.mockRejectedValueOnce(
    Object.assign(new Error('Denied'), {
      name: 'HttpError',
      status: 403,
      code: 'ENTITLEMENT_INACTIVE',
    }),
  );
  await expect(session.getRelayGrant(officialOrigin)).rejects.toMatchObject({
    reason: 'relay-entitlement-required',
    retryable: false,
  });
});

test.each([
  new AccountError('rejected'),
  new CloudAccessError('signed_out'),
  Object.assign(new Error('Signed out'), { name: 'AccountsPortalError', code: 'signed_out' }),
  Object.assign(new Error('Unauthorized'), { name: 'AccountsPortalError', status: 401 }),
  Object.assign(new Error('Forbidden'), { name: 'AccountsPortalError', status: 403 }),
])('requires sign-in when portal token retrieval rejects with %s', async (error) => {
  const { session, source } = setup(cloudOrigin);
  source.getTokens.mockRejectedValueOnce(error);
  await expect(session.getRelayGrant(officialOrigin)).rejects.toMatchObject({
    reason: 'relay-sign-in-required',
    retryable: false,
  });
  expect(mockRequest).not.toHaveBeenCalled();
});

test('keeps portal transport failures retryable', async () => {
  const { session, source } = setup(cloudOrigin);
  source.getTokens.mockRejectedValueOnce(
    Object.assign(new Error('Offline'), {
      name: 'AccountsPortalError',
      code: 'network_error',
    }),
  );
  await expect(session.getRelayGrant(officialOrigin)).rejects.toMatchObject({
    reason: 'relay-unavailable',
    retryable: true,
  });
});

test.each([201, 202])(
  'accepts Alipay create HTTP %d and emits bodyless order actions',
  async (status) => {
    mockUseRealHttp = true;
    const native = jest.mocked(expoFetch);
    const requests: Request[] = [];
    const base = '/api/v1/account/billing/alipay';
    const purchase = {
      purchase_id: 'purchase',
      status: status === 201 ? 'awaiting_payment' : 'creating',
    };
    native.mockImplementation(async (input, init) => {
      const request = new Request(input as Request | string, init as RequestInit);
      requests.push(request);
      const isEntry = request.url.endsWith('/accounts-portal/v1/enter');
      const isCreate = request.url.endsWith('/purchases');
      return new Response(JSON.stringify(isEntry ? entry().data : { purchase }), {
        status: isCreate ? status : 200,
        headers: { 'Content-Type': 'application/json' },
      }) as unknown as Awaited<ReturnType<typeof expoFetch>>;
    });
    try {
      const { session } = setup();
      const path = `${base}/purchases`;
      const body = { plan_id: 'plus', quote_version: 'version', offer_type: 'regular' };
      await expect(session.postJson(path, body)).resolves.toEqual({ purchase });
      expect(await requests[1].text()).toBe(JSON.stringify(body));
      for (const action of ['check', 'refresh', 'cancel']) {
        await expect(session.postEmpty(`${path}/purchase/${action}`)).resolves.toEqual({
          purchase,
        });
        const request = requests.at(-1)!;
        expect(request.method).toBe('POST');
        expect(request.headers.get('content-type')).toBeNull();
        expect(await request.text()).toBe('');
      }
    } finally {
      mockUseRealHttp = false;
      native.mockReset();
    }
  },
);

test('signs the whole Alipay quote query and sends no body or content-type for order actions', async () => {
  const { session } = setup();
  mockRequest.mockResolvedValueOnce(entry()).mockResolvedValue({ data: {} });
  const base = '/api/v1/account/billing/alipay';
  const quotePath = `${base}/quote?plan_id=plus+plan&flow_id=flow`;
  await session.get(quotePath, { logPath: `${base}/quote` });
  for (const action of ['check', 'refresh', 'cancel']) {
    const options = { logPath: `${base}/purchases/[purchase-id]/${action}` };
    await session.postEmpty(`${base}/purchases/purchase%2Fid/${action}`, options);
    const request = mockRequest.mock.lastCall?.[0];
    expect(request).toMatchObject({ method: 'POST', ...options });
    expect(request).not.toHaveProperty('body');
    expect(request.headers).not.toHaveProperty('content-type');
    expect(request.headers.signatureInput).toBe(`POST\n${request.path}\n`);
  }
  expect(mockRequest.mock.calls[1][0]).toMatchObject({
    path: quotePath,
    logPath: `${base}/quote`,
    headers: { signatureInput: `GET\n${quotePath}\n` },
  });
});
